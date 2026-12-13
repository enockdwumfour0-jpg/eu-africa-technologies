-- Payroll: dated statutory rules (configurable), pay profiles, allowances, inputs, staff loans, runs, payslips,
-- Ghana PAYE / SSNIT / Tier 2 calculation and automatic journal posting. Extends employees; nothing is replaced.

-- ------------------------------------------------------------ statutory rules, effective-dated
create table public.payroll_rules (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code in ('paye_resident','ssnit','overtime_tax','bonus_tax','nonresident','provident','payroll_general','statutory_due','loan_policy')),
  effective_from date not null,
  config jsonb not null,
  source text check (source is null or char_length(source) <= 500),
  verified_on date,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (code, effective_from)
);
insert into public.payroll_rules(code, effective_from, config, source, verified_on) values
 ('paye_resident', '2026-09-01', '{"bands":[{"width":588,"rate":0},{"width":80,"rate":5},{"width":100,"rate":10},{"width":2900,"rate":17.5},{"width":16000,"rate":25},{"width":30332,"rate":30},{"width":null,"rate":35}]}',
   'GRA monthly PAYE table, Income Tax (Amendment) Act 2026 (Act 1178), effective 1 September 2026', '2026-12-11'),
 ('paye_resident', '2024-01-01', '{"bands":[{"width":490,"rate":0},{"width":110,"rate":5},{"width":130,"rate":10},{"width":3000,"rate":17.5},{"width":16461.67,"rate":25},{"width":29808.33,"rate":30},{"width":null,"rate":35}]}',
   'Previous GRA table, used only for pay periods before September 2026. Written from the earlier published schedule, not re-checked against GRA this time: confirm before running back-dated payroll.', null),
 ('ssnit', '2026-01-01', '{"employee_pct":5.5,"employer_pct":13,"tier2_pct":5,"min_insurable":587.80,"max_insurable":69000}',
   'SSNIT public notice of 13 January 2026 (minimum GHS 587.80, maximum GHS 69,000 a month). Rates 5.5% employee, 13% employer, 5% of insurable earnings to Tier 2.', '2026-12-11'),
 ('overtime_tax', '2015-01-01', '{"junior_annual_limit":18000,"low_rate":5,"high_rate":10,"threshold_pct_of_basic":50}',
   'GRA PAYE page: junior staff (qualifying annual income up to GHS 18,000); overtime up to 50% of monthly basic at 5%, excess at 10%', '2026-12-11'),
 ('bonus_tax', '2015-01-01', '{"rate":5,"cap_pct_of_annual_basic":15}',
   'GRA PAYE page: bonus up to 15% of annual basic taxed at 5%; excess taxed at graduated rates', '2026-12-11'),
 ('nonresident', '2015-01-01', '{"rate":25,"bonus_overtime_rate":20}', 'GRA PAYE page: non-residents 25%; bonus and overtime 20%', '2026-12-11'),
 ('provident', '2015-01-01', '{"max_pct_of_basic":16.5}', 'GRA PAYE page: provident/Tier 3 contributions deductible up to 16.5% of basic salary', '2026-12-11'),
 ('payroll_general', '2015-01-01', '{"hours_per_month":173.33,"working_days_per_month":22}', 'Company policy: 40-hour week for the overtime hourly rate; 22 working days for unpaid-leave deductions', null),
 ('statutory_due', '2015-01-01', '{"paye_day":15,"ssnit_day":14}', 'GRA: PAYE return by the 15th of the next month. SSNIT and Tier 2 by the 14th of the next month (per SSNIT guidance, confirm with SSNIT)', '2026-12-11'),
 ('loan_policy', '2015-01-01', '{"max_loan_multiple_of_basic":3,"max_advance_multiple_of_basic":1,"max_installments":24}', 'Company policy: change as you wish', null);

create or replace function private.rule(p_code text, p_period date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c jsonb;
begin
  select config into c from public.payroll_rules where code = p_code and effective_from <= p_period order by effective_from desc limit 1;
  if c is null then raise exception 'No % rule is effective for %. Add one under Payroll > Statutory rates.', p_code, to_char(p_period, 'Mon YYYY'); end if;
  return c;
end $$;

create or replace function private.paye_graduated(p_taxable numeric, p_bands jsonb) returns numeric
language plpgsql immutable set search_path = '' as $$
declare b jsonb; rem numeric := greatest(p_taxable, 0); tax numeric := 0; w numeric; sl numeric;
begin
  for b in select * from jsonb_array_elements(p_bands) loop
    exit when rem <= 0;
    w := (b->>'width')::numeric;
    sl := case when w is null then rem else least(rem, w) end;
    tax := tax + sl * (b->>'rate')::numeric / 100;
    rem := rem - sl;
  end loop;
  return round(tax, 2);
end $$;

-- ------------------------------------------------------------ pay setup
create table public.pay_profiles (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  basic_salary numeric(14,2) not null check (basic_salary >= 0),
  pay_grade text check (pay_grade is null or char_length(pay_grade) <= 40),
  resident boolean not null default true,
  provident_pct numeric(5,2) not null default 0 check (provident_pct between 0 and 100),
  tin text check (tin is null or char_length(tin) <= 30),
  ssnit_number text check (ssnit_number is null or char_length(ssnit_number) <= 30),
  tier2_trustee text check (tier2_trustee is null or char_length(tier2_trustee) <= 80),
  bank_name text check (bank_name is null or char_length(bank_name) <= 80),
  bank_account text check (bank_account is null or char_length(bank_account) <= 40),
  status text not null default 'active' check (status in ('active','stopped')),
  starts_on date, ends_on date,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create table public.pay_history (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  basic_salary numeric(14,2) not null,
  effective_from date not null default current_date,
  changed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create or replace function private.pay_profile_track() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.updated_by := auth.uid(); new.updated_at := now();
  if tg_op = 'INSERT' or new.basic_salary is distinct from old.basic_salary then
    insert into public.pay_history(employee_id, basic_salary, changed_by) values (new.employee_id, new.basic_salary, auth.uid());
  end if;
  return new;
end $$;
create trigger pay_profile_biu before insert or update on public.pay_profiles for each row execute function private.pay_profile_track();

create table public.allowance_types (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9_]{2,30}$'),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  kind text not null default 'allowance' check (kind in ('allowance','deduction')),
  taxable boolean not null default true,
  calc_mode text not null default 'fixed' check (calc_mode in ('fixed','pct_basic')),
  active boolean not null default true
);
insert into public.allowance_types(code, name, kind, taxable) values
 ('transport','Transport allowance','allowance',true), ('housing','Housing allowance','allowance',true),
 ('fuel','Fuel allowance','allowance',true), ('meal','Meal allowance','allowance',true),
 ('union_dues','Staff association dues','deduction',false), ('welfare','Welfare contribution','deduction',false);

create table public.employee_pay_items (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  type_id uuid not null references public.allowance_types(id),
  amount numeric(14,2) not null check (amount >= 0),
  effective_from date not null default current_date,
  effective_to date,
  note text check (note is null or char_length(note) <= 200),
  check (effective_to is null or effective_to >= effective_from)
);

create table public.payroll_inputs (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  period_month date not null check (period_month = date_trunc('month', period_month)::date),
  kind text not null check (kind in ('overtime','bonus','commission','arrears','other_earning','other_deduction')),
  description text not null check (char_length(btrim(description)) between 1 and 200),
  hours numeric(7,2) check (hours is null or hours > 0),
  multiplier numeric(4,2) check (multiplier is null or multiplier >= 1),
  amount numeric(14,2) check (amount is null or amount >= 0),
  taxable boolean not null default true,
  status text not null default 'pending' check (status in ('pending','approved','rejected','processed')),
  requested_by uuid references auth.users(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null,
  run_id uuid,
  created_at timestamptz not null default now(),
  check (amount is not null or (kind = 'overtime' and hours is not null))
);
create index payroll_inputs_period_idx on public.payroll_inputs(period_month, status);
create or replace function private.input_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated','anon') then
    if tg_op = 'INSERT' then new.status := 'pending'; new.requested_by := auth.uid(); new.run_id := null; new.decided_by := null;
    else raise exception 'Use the approve or reject buttons'; end if;
  end if;
  return new;
end $$;
create trigger input_guard_bi before insert on public.payroll_inputs for each row execute function private.input_guard();
create trigger input_guard_bu before update on public.payroll_inputs for each row execute function private.input_guard();

create or replace function public.decide_payroll_input(p_id uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.payroll_inputs;
begin
  select * into i from public.payroll_inputs where id = p_id for update;
  if i.id is null or i.status <> 'pending' then raise exception 'Already decided'; end if;
  if not private.can_approve(i.requested_by) then raise exception 'A different Administrator must approve this' using errcode = '42501'; end if;
  update public.payroll_inputs set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid() where id = p_id;
end $$;

-- ------------------------------------------------------------ staff loans and salary advances
create sequence public.loan_seq start 1;
create table public.staff_loans (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default ('LN-' || lpad(nextval('public.loan_seq')::text, 4, '0')),
  employee_id uuid not null references public.employees(id) on delete restrict,
  kind text not null check (kind in ('loan','advance')),
  principal numeric(14,2) not null check (principal > 0),
  installments int not null default 1 check (installments between 1 and 60),
  installment numeric(14,2) not null default 0,
  balance numeric(14,2) not null default 0 check (balance >= 0),
  status text not null default 'requested' check (status in ('requested','approved','active','repaid','rejected','cancelled')),
  reason text check (reason is null or char_length(reason) <= 500),
  start_period date,
  requested_by uuid references auth.users(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz, decision_note text check (decision_note is null or char_length(decision_note) <= 500),
  disbursed_on date, entry_group uuid,
  created_at timestamptz not null default now()
);
create table public.loan_repayments (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.staff_loans(id) on delete restrict,
  run_id uuid,
  amount numeric(14,2) not null check (amount > 0),
  balance_after numeric(14,2) not null,
  created_at timestamptz not null default now()
);

create or replace function private.my_employee() returns uuid
language sql stable security definer set search_path = '' as $$ select id from public.employees where profile_id = auth.uid() $$;

create or replace function public.request_loan(p_kind text, p_amount numeric, p_installments int, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare emp uuid := private.my_employee(); basic numeric; pol jsonb := private.rule('loan_policy', current_date); lid uuid; mx numeric;
begin
  if emp is null then raise exception 'Only staff can request a loan' using errcode = '42501'; end if;
  select basic_salary into basic from public.pay_profiles where employee_id = emp and status = 'active';
  if basic is null then raise exception 'Your pay is not set up yet. Ask HR.'; end if;
  if exists (select 1 from public.staff_loans where employee_id = emp and status in ('requested','approved','active')) then raise exception 'You already have an open loan or advance'; end if;
  mx := basic * case when p_kind = 'loan' then (pol->>'max_loan_multiple_of_basic')::numeric else (pol->>'max_advance_multiple_of_basic')::numeric end;
  if p_amount <= 0 or p_amount > mx then raise exception 'You can ask for up to GHS % as a %', mx, p_kind; end if;
  if p_kind = 'advance' then p_installments := 1; end if;
  if p_installments > (pol->>'max_installments')::int then raise exception 'At most % installments', pol->>'max_installments'; end if;
  insert into public.staff_loans(employee_id, kind, principal, installments, installment, reason, requested_by)
  values (emp, p_kind, round(p_amount, 2), p_installments, round(p_amount / p_installments, 2), left(p_reason, 500), auth.uid()) returning id into lid;
  perform private.notify_roles(array['super_admin','admin']::public.app_role[], 'approval', 'Staff ' || p_kind || ' request', 'GHS ' || p_amount, '/admin/payroll?tab=loans');
  return lid;
end $$;

create or replace function public.decide_loan(p_id uuid, p_approve boolean, p_installments int, p_start date, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.staff_loans; uid uuid;
begin
  select * into l from public.staff_loans where id = p_id for update;
  if l.id is null or l.status <> 'requested' then raise exception 'Already decided'; end if;
  if not private.can_approve(l.requested_by) then raise exception 'A different Administrator must approve this' using errcode = '42501'; end if;
  if p_approve then
    update public.staff_loans set status = 'approved', installments = greatest(1, coalesce(p_installments, installments)), installment = round(principal / greatest(1, coalesce(p_installments, installments)), 2),
      start_period = date_trunc('month', coalesce(p_start, current_date + interval '1 month'))::date, decided_by = auth.uid(), decided_at = now(), decision_note = p_note where id = p_id;
  else
    if coalesce(btrim(p_note), '') = '' then raise exception 'Say why it is rejected'; end if;
    update public.staff_loans set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = p_note where id = p_id;
  end if;
  select profile_id into uid from public.employees where id = l.employee_id;
  if uid is not null then perform private.notify(uid, 'loan', 'Your ' || l.kind || ' request was ' || (case when p_approve then 'approved' else 'declined' end), p_note, '/admin/me'); end if;
end $$;

create or replace function public.disburse_loan(p_id uuid, p_bank uuid, p_date date) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.staff_loans; bank text; g uuid;
begin
  perform private.need_finance();
  select * into l from public.staff_loans where id = p_id for update;
  if l.id is null or l.status <> 'approved' then raise exception 'Only approved loans can be paid out'; end if;
  select a.code into bank from public.bank_accounts k join public.ledger_accounts a on a.id = k.ledger_account_id where k.id = p_bank and k.active;
  if bank is null then raise exception 'Choose the account paid from'; end if;
  g := private.post_lines(p_date, 'Staff ' || l.kind || ' ' || l.number, jsonb_build_array(jsonb_build_object('code', '1300', 'debit', l.principal), jsonb_build_object('code', bank, 'credit', l.principal)), 'payroll_loan', l.id);
  update public.staff_loans set status = 'active', balance = principal, disbursed_on = p_date, entry_group = g where id = p_id;
end $$;

-- ------------------------------------------------------------ runs and payslips
create table public.payroll_runs (
  id uuid primary key default gen_random_uuid(),
  period_month date not null check (period_month = date_trunc('month', period_month)::date),
  status text not null default 'draft' check (status in ('draft','calculated','pending_approval','approved','paid','cancelled')),
  headcount int not null default 0,
  gross numeric(14,2) not null default 0, net numeric(14,2) not null default 0, paye numeric(14,2) not null default 0,
  ssnit_employee numeric(14,2) not null default 0, ssnit_employer numeric(14,2) not null default 0,
  tier1 numeric(14,2) not null default 0, tier2 numeric(14,2) not null default 0, provident numeric(14,2) not null default 0,
  loans numeric(14,2) not null default 0, other_deductions numeric(14,2) not null default 0, employer_cost numeric(14,2) not null default 0,
  note text check (note is null or char_length(note) <= 500),
  created_by uuid references auth.users(id) on delete set null,
  submitted_by uuid references auth.users(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null, decided_at timestamptz, decision_note text,
  paid_on date, entry_group uuid,
  created_at timestamptz not null default now()
);
create unique index payroll_runs_period_uq on public.payroll_runs(period_month) where status <> 'cancelled';
create table public.payroll_lines (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.payroll_runs(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete restrict,
  basic numeric(14,2) not null, allowances numeric(14,2) not null, overtime numeric(14,2) not null, bonus numeric(14,2) not null,
  commission numeric(14,2) not null, other_earnings numeric(14,2) not null, gross numeric(14,2) not null,
  ssnit_employee numeric(14,2) not null, ssnit_employer numeric(14,2) not null, tier1 numeric(14,2) not null, tier2 numeric(14,2) not null,
  provident numeric(14,2) not null, paye numeric(14,2) not null, loan numeric(14,2) not null, other_deductions numeric(14,2) not null,
  net numeric(14,2) not null, employer_cost numeric(14,2) not null,
  detail jsonb not null default '{}'::jsonb,
  unique (run_id, employee_id)
);

create or replace function private.payroll_calc(p_emp uuid, p_period date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pp public.pay_profiles; em public.employees; m date := date_trunc('month', p_period)::date; me date := (date_trunc('month', p_period) + interval '1 month - 1 day')::date;
  gen jsonb := private.rule('payroll_general', p_period); ss jsonb := private.rule('ssnit', p_period); bands jsonb := private.rule('paye_resident', p_period)->'bands';
  otr jsonb := private.rule('overtime_tax', p_period); bn jsonb := private.rule('bonus_tax', p_period); nr jsonb := private.rule('nonresident', p_period); pv jsonb := private.rule('provident', p_period);
  dim int := extract(day from me); a_from date; a_to date; factor numeric; basic numeric; unpaid numeric := 0; unpaid_days numeric := 0;
  al_tax numeric := 0; al_free numeric := 0; al_full_tax numeric := 0; ded_items numeric := 0; ot numeric := 0; bonus numeric := 0; comm numeric := 0; oth_tax numeric := 0; oth_free numeric := 0; ded_in numeric := 0;
  ins numeric; s_emp numeric; s_er numeric; s_t2 numeric; s_t1 numeric; prov numeric; ytd numeric; conc numeric; excess numeric;
  junior boolean; ot_low numeric := 0; ot_high numeric := 0; ot_norm numeric := 0; chg numeric; paye numeric; loan numeric; gross numeric; net numeric;
  r record; warn jsonb := '[]'::jsonb; earn jsonb := '[]'::jsonb; ded jsonb := '[]'::jsonb; amt numeric;
begin
  select * into pp from public.pay_profiles where employee_id = p_emp;
  select * into em from public.employees where id = p_emp;
  if pp.employee_id is null or pp.status <> 'active' then return null; end if;
  a_from := greatest(m, coalesce(pp.starts_on, em.hire_date, m)); a_to := least(me, coalesce(pp.ends_on, me));
  if a_from > a_to then return null; end if;
  factor := ((a_to - a_from) + 1)::numeric / dim;
  basic := round(pp.basic_salary * factor, 2);

  -- approved unpaid leave overlapping this month
  for r in select lr.start_date, lr.end_date, lr.days from public.leave_requests lr join public.leave_types lt on lt.id = lr.leave_type_id
           where lr.employee_id = p_emp and lr.status = 'approved' and not lt.paid and lr.start_date <= me and lr.end_date >= m loop
    unpaid_days := unpaid_days + r.days * (((least(r.end_date, me) - greatest(r.start_date, m)) + 1)::numeric / greatest((r.end_date - r.start_date) + 1, 1));
  end loop;
  if unpaid_days > 0 then
    unpaid := round(least(basic, pp.basic_salary * unpaid_days / (gen->>'working_days_per_month')::numeric), 2);
    basic := basic - unpaid;
    warn := warn || jsonb_build_array('Unpaid leave: ' || round(unpaid_days, 1) || ' days deducted from basic');
  end if;

  for r in select t.name, t.kind, t.taxable, case when t.calc_mode = 'pct_basic' then pp.basic_salary * i.amount / 100 else i.amount end * factor as amt
           from public.employee_pay_items i join public.allowance_types t on t.id = i.type_id
           where i.employee_id = p_emp and i.effective_from <= me and (i.effective_to is null or i.effective_to >= m) loop
    amt := round(r.amt, 2);
    if r.kind = 'allowance' then
      if r.taxable then al_tax := al_tax + amt; al_full_tax := al_full_tax + amt / factor; else al_free := al_free + amt; end if;
      earn := earn || jsonb_build_array(jsonb_build_object('label', r.name, 'amount', amt));
    else ded_items := ded_items + amt; ded := ded || jsonb_build_array(jsonb_build_object('label', r.name, 'amount', amt)); end if;
  end loop;

  for r in select i.kind, i.description, i.hours, i.multiplier, i.amount, i.taxable from public.payroll_inputs i where i.employee_id = p_emp and i.period_month = m and i.status = 'approved' and i.run_id is null loop
    amt := coalesce(r.amount, round(r.hours * pp.basic_salary / (gen->>'hours_per_month')::numeric * coalesce(r.multiplier, 1.5), 2));
    if r.kind = 'overtime' then ot := ot + amt; earn := earn || jsonb_build_array(jsonb_build_object('label', 'Overtime: ' || r.description, 'amount', amt));
    elsif r.kind = 'bonus' then bonus := bonus + amt; earn := earn || jsonb_build_array(jsonb_build_object('label', 'Bonus: ' || r.description, 'amount', amt));
    elsif r.kind = 'commission' then comm := comm + amt; earn := earn || jsonb_build_array(jsonb_build_object('label', 'Commission: ' || r.description, 'amount', amt));
    elsif r.kind = 'other_deduction' then ded_in := ded_in + amt; ded := ded || jsonb_build_array(jsonb_build_object('label', r.description, 'amount', amt));
    else if r.taxable then oth_tax := oth_tax + amt; else oth_free := oth_free + amt; end if; earn := earn || jsonb_build_array(jsonb_build_object('label', r.description, 'amount', amt)); end if;
  end loop;

  -- SSNIT / Tier 2 on basic salary, within the insurable band
  ins := case when basic > 0 then least((ss->>'max_insurable')::numeric, greatest((ss->>'min_insurable')::numeric, basic)) else 0 end;
  s_emp := round(ins * (ss->>'employee_pct')::numeric / 100, 2); s_er := round(ins * (ss->>'employer_pct')::numeric / 100, 2); s_t2 := round(ins * (ss->>'tier2_pct')::numeric / 100, 2);
  s_t1 := s_emp + s_er - s_t2;
  prov := round(basic * least(pp.provident_pct, (pv->>'max_pct_of_basic')::numeric) / 100, 2);

  ytd := coalesce((select sum(l.bonus) from public.payroll_lines l join public.payroll_runs pr on pr.id = l.run_id where l.employee_id = p_emp and pr.status in ('approved','paid') and extract(year from pr.period_month) = extract(year from m) and pr.period_month < m), 0);
  conc := least(bonus, greatest(pp.basic_salary * 12 * (bn->>'cap_pct_of_annual_basic')::numeric / 100 - ytd, 0)); excess := bonus - conc;
  junior := (pp.basic_salary + al_full_tax) * 12 <= (otr->>'junior_annual_limit')::numeric;
  if junior then ot_low := least(ot, pp.basic_salary * (otr->>'threshold_pct_of_basic')::numeric / 100); ot_high := ot - ot_low; else ot_norm := ot; end if;

  chg := greatest(basic + al_tax + comm + oth_tax + excess + ot_norm - s_emp - prov, 0);
  if pp.resident then
    paye := private.paye_graduated(chg, bands) + round(conc * (bn->>'rate')::numeric / 100, 2) + round(ot_low * (otr->>'low_rate')::numeric / 100, 2) + round(ot_high * (otr->>'high_rate')::numeric / 100, 2);
  else
    paye := round(greatest(chg - excess - ot_norm, 0) * (nr->>'rate')::numeric / 100, 2) + round((bonus + ot) * (nr->>'bonus_overtime_rate')::numeric / 100, 2);
  end if;
  loan := coalesce((select sum(least(l.installment, l.balance)) from public.staff_loans l where l.employee_id = p_emp and l.status = 'active' and l.start_period <= m), 0);
  gross := basic + al_tax + al_free + ot + bonus + comm + oth_tax + oth_free;
  net := gross - s_emp - prov - paye - loan - ded_items - ded_in;
  if net < 0 then warn := warn || jsonb_build_array('Net pay is negative: deductions exceed earnings'); end if;
  if basic = 0 then warn := warn || jsonb_build_array('No basic pay this month'); end if;

  earn := jsonb_build_array(jsonb_build_object('label', 'Basic salary' || case when factor < 1 then ' (pro-rated)' else '' end, 'amount', basic)) || earn;
  if s_emp > 0 then ded := jsonb_build_array(jsonb_build_object('label', 'SSNIT (employee 5.5%)', 'amount', s_emp)) || ded; end if;
  if paye > 0 then ded := ded || jsonb_build_array(jsonb_build_object('label', 'PAYE income tax', 'amount', paye)); end if;
  if prov > 0 then ded := ded || jsonb_build_array(jsonb_build_object('label', 'Provident fund (Tier 3)', 'amount', prov)); end if;
  if loan > 0 then ded := ded || jsonb_build_array(jsonb_build_object('label', 'Loan / advance repayment', 'amount', loan)); end if;

  return jsonb_build_object('basic', basic, 'allowances', al_tax + al_free, 'overtime', ot, 'bonus', bonus, 'commission', comm, 'other_earnings', oth_tax + oth_free, 'gross', gross,
    'ssnit_employee', s_emp, 'ssnit_employer', s_er, 'tier1', s_t1, 'tier2', s_t2, 'provident', prov, 'paye', paye, 'loan', loan, 'other_deductions', ded_items + ded_in, 'net', net,
    'employer_cost', gross + s_er,
    'detail', jsonb_build_object('earnings', earn, 'deductions', ded, 'warnings', warn, 'chargeable', chg, 'insurable', ins, 'junior_overtime_rate', junior, 'factor', factor, 'resident', pp.resident));
end $$;
revoke execute on function private.payroll_calc(uuid, date) from public, anon, authenticated;

create or replace function public.payroll_calculate(p_period date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare m date := date_trunc('month', p_period)::date; run public.payroll_runs; v jsonb; e record; n int := 0;
begin
  perform private.need_finance();
  select * into run from public.payroll_runs where period_month = m and status <> 'cancelled' for update;
  if run.id is not null and run.status not in ('draft','calculated') then raise exception 'This month''s payroll is already %', run.status; end if;
  if run.id is null then insert into public.payroll_runs(period_month, created_by) values (m, auth.uid()) returning * into run; end if;
  delete from public.payroll_lines where run_id = run.id;
  for e in select pp.employee_id from public.pay_profiles pp join public.employees em on em.id = pp.employee_id order by em.employee_no loop
    v := private.payroll_calc(e.employee_id, m);
    continue when v is null;
    insert into public.payroll_lines(run_id, employee_id, basic, allowances, overtime, bonus, commission, other_earnings, gross, ssnit_employee, ssnit_employer, tier1, tier2, provident, paye, loan, other_deductions, net, employer_cost, detail)
    values (run.id, e.employee_id, (v->>'basic')::numeric, (v->>'allowances')::numeric, (v->>'overtime')::numeric, (v->>'bonus')::numeric, (v->>'commission')::numeric, (v->>'other_earnings')::numeric, (v->>'gross')::numeric,
      (v->>'ssnit_employee')::numeric, (v->>'ssnit_employer')::numeric, (v->>'tier1')::numeric, (v->>'tier2')::numeric, (v->>'provident')::numeric, (v->>'paye')::numeric, (v->>'loan')::numeric, (v->>'other_deductions')::numeric,
      (v->>'net')::numeric, (v->>'employer_cost')::numeric, v->'detail');
    n := n + 1;
  end loop;
  update public.payroll_runs r set status = 'calculated', headcount = n,
    gross = coalesce((select sum(gross) from public.payroll_lines where run_id = r.id), 0), net = coalesce((select sum(net) from public.payroll_lines where run_id = r.id), 0),
    paye = coalesce((select sum(paye) from public.payroll_lines where run_id = r.id), 0), ssnit_employee = coalesce((select sum(ssnit_employee) from public.payroll_lines where run_id = r.id), 0),
    ssnit_employer = coalesce((select sum(ssnit_employer) from public.payroll_lines where run_id = r.id), 0), tier1 = coalesce((select sum(tier1) from public.payroll_lines where run_id = r.id), 0),
    tier2 = coalesce((select sum(tier2) from public.payroll_lines where run_id = r.id), 0), provident = coalesce((select sum(provident) from public.payroll_lines where run_id = r.id), 0),
    loans = coalesce((select sum(loan) from public.payroll_lines where run_id = r.id), 0), other_deductions = coalesce((select sum(other_deductions) from public.payroll_lines where run_id = r.id), 0),
    employer_cost = coalesce((select sum(employer_cost) from public.payroll_lines where run_id = r.id), 0) where r.id = run.id;
  return run.id;
end $$;

create or replace function public.payroll_submit(p_run uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.payroll_runs;
begin
  perform private.need_finance();
  select * into r from public.payroll_runs where id = p_run for update;
  if r.id is null or r.status <> 'calculated' then raise exception 'Calculate the payroll first'; end if;
  if r.headcount = 0 then raise exception 'No one is on this payroll'; end if;
  if exists (select 1 from public.payroll_lines where run_id = p_run and net < 0) then raise exception 'Fix the negative net pay lines before submitting'; end if;
  update public.payroll_runs set status = 'pending_approval', submitted_by = auth.uid() where id = p_run;
  perform private.notify_roles(array['super_admin','admin']::public.app_role[], 'approval', 'Payroll for ' || to_char(r.period_month, 'Mon YYYY') || ' needs approval', 'Net GHS ' || r.net, '/admin/payroll?tab=runs');
end $$;

create or replace function public.payroll_decide(p_run uuid, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.payroll_runs; t record; sums record; lines jsonb := '[]'::jsonb; g uuid; due jsonb; nxt date; l record; rem numeric; take numeric;
begin
  select * into r from public.payroll_runs where id = p_run for update;
  if r.id is null or r.status <> 'pending_approval' then raise exception 'Not waiting for approval'; end if;
  if not private.can_approve(coalesce(r.submitted_by, r.created_by)) then raise exception 'A different Administrator must approve payroll' using errcode = '42501'; end if;
  if not p_approve then
    if coalesce(btrim(p_note), '') = '' then raise exception 'Say what to fix'; end if;
    update public.payroll_runs set status = 'calculated', decided_by = auth.uid(), decided_at = now(), decision_note = p_note where id = p_run; return;
  end if;
  select sum(basic + other_earnings) basic, sum(allowances) allow, sum(overtime) ot, sum(bonus + commission) bon, sum(ssnit_employer) er, sum(paye) paye, sum(tier1) t1, sum(tier2) t2,
         sum(provident + other_deductions) oth, sum(loan) loan, sum(net) net into sums from public.payroll_lines where run_id = p_run;
  lines := jsonb_build_array(
    jsonb_build_object('code','5200','debit',sums.basic), jsonb_build_object('code','5240','debit',sums.allow), jsonb_build_object('code','5220','debit',sums.ot),
    jsonb_build_object('code','5230','debit',sums.bon), jsonb_build_object('code','5210','debit',sums.er),
    jsonb_build_object('code','2200','credit',sums.paye), jsonb_build_object('code','2210','credit',sums.t1), jsonb_build_object('code','2220','credit',sums.t2),
    jsonb_build_object('code','2230','credit',sums.oth), jsonb_build_object('code','1300','credit',sums.loan), jsonb_build_object('code','2300','credit',sums.net));
  g := private.post_lines((date_trunc('month', r.period_month) + interval '1 month - 1 day')::date, 'Payroll ' || to_char(r.period_month, 'Mon YYYY'), lines, 'payroll', r.id);
  update public.payroll_runs set status = 'approved', decided_by = auth.uid(), decided_at = now(), decision_note = p_note, entry_group = g where id = p_run;

  -- loan balances
  for l in select employee_id, loan from public.payroll_lines where run_id = p_run and loan > 0 loop
    rem := l.loan;
    for t in select * from public.staff_loans where employee_id = l.employee_id and status = 'active' and start_period <= r.period_month order by created_at loop
      exit when rem <= 0;
      take := least(t.installment, t.balance, rem); rem := rem - take;
      insert into public.loan_repayments(loan_id, run_id, amount, balance_after) values (t.id, p_run, take, t.balance - take);
      update public.staff_loans set balance = balance - take, status = case when balance - take <= 0 then 'repaid' else 'active' end where id = t.id;
    end loop;
  end loop;
  update public.payroll_inputs i set status = 'processed', run_id = p_run where i.status = 'approved' and i.run_id is null and i.period_month = r.period_month and i.employee_id in (select employee_id from public.payroll_lines where run_id = p_run);

  -- statutory filings
  due := private.rule('statutory_due', r.period_month); nxt := (r.period_month + interval '1 month')::date;
  insert into public.tax_filings(tax_type, period_month, amount_due, due_date, source) values
    ('PAYE', r.period_month, r.paye, nxt + ((due->>'paye_day')::int - 1), 'payroll'),
    ('SSNIT', r.period_month, r.tier1, nxt + ((due->>'ssnit_day')::int - 1), 'payroll'),
    ('TIER2', r.period_month, r.tier2, nxt + ((due->>'ssnit_day')::int - 1), 'payroll')
  on conflict (tax_type, period_month) do update set amount_due = excluded.amount_due, source = 'payroll' where public.tax_filings.status <> 'paid';

  for l in select e.profile_id from public.payroll_lines pl join public.employees e on e.id = pl.employee_id where pl.run_id = p_run loop
    if l.profile_id is not null then perform private.notify(l.profile_id, 'payslip', 'Your payslip for ' || to_char(r.period_month, 'Mon YYYY') || ' is ready', null, '/admin/me?tab=pay'); end if;
  end loop;
end $$;

create or replace function public.payroll_mark_paid(p_run uuid, p_bank uuid, p_date date) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.payroll_runs; bank text;
begin
  perform private.need_finance();
  select * into r from public.payroll_runs where id = p_run for update;
  if r.id is null or r.status <> 'approved' then raise exception 'Only approved payroll can be marked paid'; end if;
  select a.code into bank from public.bank_accounts k join public.ledger_accounts a on a.id = k.ledger_account_id where k.id = p_bank and k.active;
  if bank is null then raise exception 'Choose the account the salaries were paid from'; end if;
  perform private.post_lines(p_date, 'Salaries paid ' || to_char(r.period_month, 'Mon YYYY'), jsonb_build_array(jsonb_build_object('code','2300','debit',r.net), jsonb_build_object('code',bank,'credit',r.net)), 'payroll_payment', r.id);
  update public.payroll_runs set status = 'paid', paid_on = p_date where id = p_run;
end $$;

create or replace function public.payroll_cancel(p_run uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.need_finance();
  update public.payroll_runs set status = 'cancelled' where id = p_run and status in ('draft','calculated','pending_approval');
  if not found then raise exception 'Only a payroll that is not yet approved can be cancelled'; end if;
end $$;

-- ------------------------------------------------------------ security
create or replace function private.payslip_visible(p_run uuid, p_emp uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.employees e where e.id = p_emp and e.profile_id = auth.uid())
     and exists (select 1 from public.payroll_runs r where r.id = p_run and r.status in ('approved','paid'))
$$;

do $$ declare t text; begin
  foreach t in array array['payroll_rules','pay_profiles','pay_history','allowance_types','employee_pay_items','payroll_inputs','staff_loans','loan_repayments','payroll_runs','payroll_lines'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.audit()', 'audit_' || t, t);
  end loop;
end $$;
create policy payroll_rules_sel on public.payroll_rules for select to authenticated using (private.has_area('finance'));
create policy allowance_types_sel on public.allowance_types for select to authenticated using (private.is_staff());
create policy pay_profiles_sel on public.pay_profiles for select to authenticated using (private.has_area('finance') or employee_id = private.my_employee());
create policy pay_history_sel on public.pay_history for select to authenticated using (private.has_area('finance') or employee_id = private.my_employee());
create policy pay_items_sel on public.employee_pay_items for select to authenticated using (private.has_area('finance') or employee_id = private.my_employee());
create policy inputs_sel on public.payroll_inputs for select to authenticated using (private.has_area('finance') or employee_id = private.my_employee());
create policy loans_sel on public.staff_loans for select to authenticated using (private.has_area('finance') or employee_id = private.my_employee());
create policy repay_sel on public.loan_repayments for select to authenticated using (private.has_area('finance') or exists (select 1 from public.staff_loans l where l.id = loan_id and l.employee_id = private.my_employee()));
create policy runs_sel on public.payroll_runs for select to authenticated using (private.has_area('finance'));
create policy lines_sel on public.payroll_lines for select to authenticated using (private.has_area('finance') or private.payslip_visible(run_id, employee_id));

grant insert, update on public.payroll_rules, public.pay_profiles, public.allowance_types, public.employee_pay_items to authenticated;
grant delete on public.employee_pay_items to authenticated;
grant insert on public.payroll_inputs to authenticated;
create policy payroll_rules_w on public.payroll_rules for insert to authenticated with check (private.is_admin_or_above());
create policy payroll_rules_u on public.payroll_rules for update to authenticated using (private.is_admin_or_above()) with check (private.is_admin_or_above());
create policy pay_profiles_w on public.pay_profiles for insert to authenticated with check (private.is_admin_or_above());
create policy pay_profiles_u on public.pay_profiles for update to authenticated using (private.is_admin_or_above()) with check (private.is_admin_or_above());
create policy allowance_types_w on public.allowance_types for insert to authenticated with check (private.is_admin_or_above());
create policy allowance_types_u on public.allowance_types for update to authenticated using (private.is_admin_or_above()) with check (private.is_admin_or_above());
create policy pay_items_w on public.employee_pay_items for all to authenticated using (private.is_admin_or_above()) with check (private.is_admin_or_above());
create policy inputs_w on public.payroll_inputs for insert to authenticated with check (private.has_area('finance'));
