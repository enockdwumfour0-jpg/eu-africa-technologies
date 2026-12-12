-- Finance core: extends the existing double-entry ledger (never replaces it).
-- Chart of accounts, period locks, approved journals, banks, income/expense, supplier bills, reconciliation.

alter table public.ledger_accounts
  add column if not exists active boolean not null default true,
  add column if not exists description text,
  add column if not exists is_cash boolean not null default false,
  add column if not exists is_system boolean not null default false;
update public.ledger_accounts set is_system = true, is_cash = (code = '1000');

insert into public.ledger_accounts(code, name, type, is_system) values
 ('1200','Inventory (Materials)','asset',true), ('1300','Staff Loans and Advances','asset',true),
 ('1500','Fixed Assets at Cost','asset',true), ('1510','Accumulated Depreciation','asset',true),
 ('1600','Input VAT and Levies','asset',true),
 ('2000','Accounts Payable','liability',true), ('2050','Goods Received Not Invoiced','liability',true),
 ('2200','PAYE Payable','liability',true), ('2210','SSNIT Tier 1 Payable','liability',true),
 ('2220','Tier 2 Pension Payable','liability',true), ('2230','Other Payroll Deductions Payable','liability',true),
 ('2300','Net Salaries Payable','liability',true), ('2400','Output VAT and Levies Payable','liability',true),
 ('2500','Withholding Tax Payable','liability',true),
 ('3000','Owner Equity','equity',true), ('3100','Retained Earnings','equity',true),
 ('4100','Other Income','revenue',true),
 ('5000','Materials Used','expense',true), ('5100','Subcontractors','expense',true),
 ('5200','Salaries and Wages','expense',true), ('5210','Employer SSNIT Contribution','expense',true),
 ('5220','Overtime','expense',true), ('5230','Bonuses and Commissions','expense',true),
 ('5240','Staff Allowances','expense',true), ('5300','Rent and Utilities','expense',true),
 ('5400','Transport and Fuel','expense',true), ('5500','Depreciation','expense',true),
 ('5600','Office and Admin','expense',true), ('5700','Marketing','expense',true),
 ('5800','Professional Fees','expense',true), ('5900','Other Expenses','expense',true),
 ('5950','Inventory Adjustments','expense',true)
on conflict (code) do nothing;

alter table public.ledger_entries
  add column if not exists entry_date date,
  add column if not exists source_type text,
  add column if not exists source_id uuid,
  add column if not exists project_id uuid references public.projects(id) on delete set null,
  add column if not exists supplier_id uuid references public.suppliers(id) on delete set null;
create index if not exists ledger_entries_account_idx on public.ledger_entries(account_id);
create index if not exists ledger_entries_project_idx on public.ledger_entries(project_id) where project_id is not null;

alter table public.suppliers add column if not exists tin text, add column if not exists payment_terms_days int not null default 30;
alter table public.work_sites add column if not exists project_id uuid references public.projects(id) on delete set null;

-- ------------------------------------------------------------ helpers
create or replace function private.can_approve(maker uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_admin_or_above() and (maker is distinct from auth.uid() or private.has_role('super_admin'))
$$;

create table public.fin_periods (
  period_month date primary key check (period_month = date_trunc('month', period_month)::date),
  closed boolean not null default true,
  closed_by uuid references auth.users(id) on delete set null,
  closed_at timestamptz not null default now()
);

create or replace function private.ledger_period_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.fin_periods p where p.closed and p.period_month = date_trunc('month', coalesce(new.entry_date, current_date))::date) then
    raise exception 'The accounting period % is closed', to_char(coalesce(new.entry_date, current_date), 'Mon YYYY');
  end if;
  return new;
end $$;
create trigger ledger_period_bi before insert on public.ledger_entries for each row execute function private.ledger_period_guard();

-- the only way anything is written to the ledger from the new modules
create or replace function private.post_lines(p_date date, p_desc text, p_lines jsonb, p_src text, p_src_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare g uuid := gen_random_uuid(); l jsonb; d numeric := 0; c numeric := 0; aid uuid; dd numeric; cc numeric;
begin
  for l in select * from jsonb_array_elements(p_lines) loop
    d := d + coalesce((l->>'debit')::numeric, 0); c := c + coalesce((l->>'credit')::numeric, 0);
  end loop;
  if d = 0 or round(d, 2) <> round(c, 2) then raise exception 'Entry does not balance: debits % credits %', round(d, 2), round(c, 2); end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    dd := round(coalesce((l->>'debit')::numeric, 0), 2); cc := round(coalesce((l->>'credit')::numeric, 0), 2);
    continue when dd = 0 and cc = 0;
    aid := private.acct(l->>'code');
    if aid is null then raise exception 'Unknown account %', l->>'code'; end if;
    insert into public.ledger_entries(entry_group, account_id, client_id, project_id, supplier_id, debit, credit, description, created_by, entry_date, source_type, source_id)
    values (g, aid, nullif(l->>'client_id', '')::uuid, nullif(l->>'project_id', '')::uuid, nullif(l->>'supplier_id', '')::uuid, dd, cc,
            left(coalesce(l->>'memo', p_desc), 300), auth.uid(), p_date, p_src, p_src_id);
  end loop;
  return g;
end $$;
revoke execute on function private.post_lines(date, text, jsonb, text, uuid) from public, anon, authenticated;

create or replace function private.check_lines(p_lines jsonb) returns void
language plpgsql set search_path = '' as $$
declare l jsonb; d numeric := 0; c numeric := 0;
begin
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 2 then raise exception 'A journal needs at least two lines'; end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    if private.acct(l->>'code') is null then raise exception 'Unknown account %', l->>'code'; end if;
    d := d + coalesce((l->>'debit')::numeric, 0); c := c + coalesce((l->>'credit')::numeric, 0);
    if coalesce((l->>'debit')::numeric, 0) < 0 or coalesce((l->>'credit')::numeric, 0) < 0 then raise exception 'Amounts cannot be negative'; end if;
  end loop;
  if d = 0 or round(d, 2) <> round(c, 2) then raise exception 'Debits (%) and credits (%) must be equal', round(d, 2), round(c, 2); end if;
end $$;

create or replace function private.need_finance() returns void
language plpgsql stable security definer set search_path = '' as $$
begin if not private.has_area('finance') then raise exception 'Not allowed' using errcode = '42501'; end if; end $$;

-- ------------------------------------------------------------ chart of accounts
create or replace function public.upsert_ledger_account(p_code text, p_name text, p_type text, p_description text, p_active boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a public.ledger_accounts; rid uuid;
begin
  if not private.is_admin_or_above() then raise exception 'Only an Administrator can change the chart of accounts' using errcode = '42501'; end if;
  if p_code !~ '^[0-9]{4,6}$' then raise exception 'Account codes are 4 to 6 digits'; end if;
  if char_length(btrim(p_name)) = 0 then raise exception 'Name is required'; end if;
  select * into a from public.ledger_accounts where code = p_code;
  if a.id is null then
    insert into public.ledger_accounts(code, name, type, description, active) values (p_code, btrim(p_name), p_type, p_description, true) returning id into rid;
  else
    if a.type <> p_type and exists (select 1 from public.ledger_entries where account_id = a.id) then raise exception 'This account already has entries; its type cannot change'; end if;
    update public.ledger_accounts set name = btrim(p_name), type = p_type, description = p_description, active = p_active where id = a.id returning id into rid;
  end if;
  return rid;
end $$;

-- ------------------------------------------------------------ bank and cash accounts
create table public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  kind text not null default 'bank' check (kind in ('bank','cash','momo')),
  institution text check (institution is null or char_length(institution) <= 120),
  account_number text check (account_number is null or char_length(account_number) <= 60),
  ledger_account_id uuid not null unique references public.ledger_accounts(id),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
insert into public.bank_accounts(name, kind, ledger_account_id) select 'Main bank account', 'bank', id from public.ledger_accounts where code = '1000';

create or replace function public.create_bank_account(p_name text, p_kind text, p_institution text, p_number text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare code text; lid uuid; bid uuid;
begin
  if not private.is_admin_or_above() then raise exception 'Only an Administrator can add bank accounts' using errcode = '42501'; end if;
  select lpad((coalesce(max(a.code::int) filter (where a.code ~ '^10[1-9][0-9]$'), 1009) + 1)::text, 4, '0') into code from public.ledger_accounts a;
  if code::int > 1099 then raise exception 'No more bank account codes are free'; end if;
  insert into public.ledger_accounts(code, name, type, is_cash, is_system) values (code, btrim(p_name), 'asset', true, true) returning id into lid;
  insert into public.bank_accounts(name, kind, institution, account_number, ledger_account_id) values (btrim(p_name), p_kind, p_institution, p_number, lid) returning id into bid;
  return bid;
end $$;

-- ------------------------------------------------------------ manual journals with approval
create sequence public.journal_seq start 1;
create table public.journals (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default ('JV-' || lpad(nextval('public.journal_seq')::text, 5, '0')),
  entry_date date not null,
  description text not null check (char_length(btrim(description)) between 1 and 300),
  lines jsonb not null,
  status text not null default 'pending' check (status in ('pending','posted','rejected')),
  prepared_by uuid references auth.users(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  decision_note text check (decision_note is null or char_length(decision_note) <= 500),
  entry_group uuid,
  created_at timestamptz not null default now()
);

create or replace function public.submit_journal(p_date date, p_desc text, p_lines jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare jid uuid; num text;
begin
  perform private.need_finance(); perform private.check_lines(p_lines);
  insert into public.journals(entry_date, description, lines, prepared_by) values (p_date, btrim(p_desc), p_lines, auth.uid()) returning id, number into jid, num;
  perform private.notify_roles(array['super_admin','admin']::public.app_role[], 'approval', 'Journal ' || num || ' needs approval', left(p_desc, 200), '/admin/accounts?tab=journals');
  return jid;
end $$;

create or replace function public.decide_journal(p_id uuid, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.journals; g uuid;
begin
  select * into j from public.journals where id = p_id for update;
  if j.id is null or j.status <> 'pending' then raise exception 'This journal has already been decided'; end if;
  if not private.can_approve(j.prepared_by) then raise exception 'A different Administrator must approve this journal' using errcode = '42501'; end if;
  if p_approve then
    g := private.post_lines(j.entry_date, j.description, j.lines, 'journal', j.id);
    update public.journals set status = 'posted', decided_by = auth.uid(), decided_at = now(), decision_note = p_note, entry_group = g where id = p_id;
  else
    if coalesce(btrim(p_note), '') = '' then raise exception 'Say why it is rejected'; end if;
    update public.journals set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = p_note where id = p_id;
  end if;
  if j.prepared_by is not null then
    perform private.notify(j.prepared_by, 'approval', 'Journal ' || j.number || (case when p_approve then ' posted' else ' rejected' end), p_note, '/admin/accounts?tab=journals');
  end if;
end $$;

-- ------------------------------------------------------------ income and expense (approved before they hit the books)
create sequence public.cash_txn_seq start 1;
create table public.cash_txns (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default ('TXN-' || lpad(nextval('public.cash_txn_seq')::text, 5, '0')),
  kind text not null check (kind in ('income','expense')),
  txn_date date not null,
  account_code text not null,
  description text not null check (char_length(btrim(description)) between 1 and 300),
  amount numeric(14,2) not null check (amount > 0),
  party text check (party is null or char_length(party) <= 160),
  project_id uuid references public.projects(id) on delete set null,
  supplier_id uuid references public.suppliers(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  bank_account_id uuid not null references public.bank_accounts(id),
  receipt_path text check (receipt_path is null or char_length(receipt_path) <= 400),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  submitted_by uuid references auth.users(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  decision_note text check (decision_note is null or char_length(decision_note) <= 500),
  entry_group uuid,
  created_at timestamptz not null default now()
);
create index cash_txns_status_idx on public.cash_txns(status, txn_date);

create or replace function public.submit_cash_txn(p_kind text, p_date date, p_code text, p_desc text, p_amount numeric, p_party text, p_project uuid, p_supplier uuid, p_client uuid, p_bank uuid, p_receipt text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare t text; tid uuid; num text;
begin
  if p_kind = 'income' then perform private.need_finance(); elsif not private.is_staff() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select type into t from public.ledger_accounts where code = p_code and active;
  if t is null or (p_kind = 'income' and t <> 'revenue') or (p_kind = 'expense' and t <> 'expense') then raise exception 'Choose a % account', case when p_kind = 'income' then 'revenue' else 'expense' end; end if;
  if not exists (select 1 from public.bank_accounts where id = p_bank and active) then raise exception 'Choose the bank or cash account'; end if;
  insert into public.cash_txns(kind, txn_date, account_code, description, amount, party, project_id, supplier_id, client_id, bank_account_id, receipt_path, submitted_by)
  values (p_kind, p_date, p_code, btrim(p_desc), p_amount, p_party, p_project, p_supplier, p_client, p_bank, p_receipt, auth.uid()) returning id, number into tid, num;
  perform private.notify_roles(array['super_admin','admin']::public.app_role[], 'approval', initcap(p_kind) || ' ' || num || ' needs approval', 'GHS ' || p_amount || ' ' || left(p_desc, 120), '/admin/accounts?tab=cash');
  return tid;
end $$;

create or replace function public.decide_cash_txn(p_id uuid, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.cash_txns; bank text; g uuid; lines jsonb;
begin
  select * into t from public.cash_txns where id = p_id for update;
  if t.id is null or t.status <> 'pending' then raise exception 'Already decided'; end if;
  if not private.can_approve(t.submitted_by) then raise exception 'A different Administrator must approve this' using errcode = '42501'; end if;
  if p_approve then
    select a.code into bank from public.bank_accounts b join public.ledger_accounts a on a.id = b.ledger_account_id where b.id = t.bank_account_id;
    lines := case when t.kind = 'income'
      then jsonb_build_array(jsonb_build_object('code', bank, 'debit', t.amount, 'client_id', t.client_id), jsonb_build_object('code', t.account_code, 'credit', t.amount, 'project_id', t.project_id, 'client_id', t.client_id))
      else jsonb_build_array(jsonb_build_object('code', t.account_code, 'debit', t.amount, 'project_id', t.project_id, 'supplier_id', t.supplier_id), jsonb_build_object('code', bank, 'credit', t.amount, 'supplier_id', t.supplier_id)) end;
    g := private.post_lines(t.txn_date, t.number || ' ' || t.description, lines, 'cash_txn', t.id);
    update public.cash_txns set status = 'approved', decided_by = auth.uid(), decided_at = now(), decision_note = p_note, entry_group = g where id = p_id;
  else
    if coalesce(btrim(p_note), '') = '' then raise exception 'Say why it is rejected'; end if;
    update public.cash_txns set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = p_note where id = p_id;
  end if;
  if t.submitted_by is not null then
    perform private.notify(t.submitted_by, 'approval', t.number || (case when p_approve then ' approved' else ' rejected' end), p_note, '/admin/accounts?tab=cash');
  end if;
end $$;

-- ------------------------------------------------------------ supplier bills (accounts payable)
create sequence public.bill_seq start 1;
create table public.bills (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default ('BILL-' || lpad(nextval('public.bill_seq')::text, 5, '0')),
  supplier_id uuid not null references public.suppliers(id) on delete restrict,
  supplier_ref text check (supplier_ref is null or char_length(supplier_ref) <= 80),
  bill_date date not null,
  due_date date not null,
  project_id uuid references public.projects(id) on delete set null,
  lines jsonb not null,
  subtotal numeric(14,2) not null check (subtotal > 0),
  vat numeric(14,2) not null default 0 check (vat >= 0),
  wht numeric(14,2) not null default 0 check (wht >= 0),
  total numeric(14,2) not null,
  amount_paid numeric(14,2) not null default 0 check (amount_paid >= 0),
  status text not null default 'pending' check (status in ('pending','approved','partially_paid','paid','rejected')),
  submitted_by uuid references auth.users(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  decision_note text check (decision_note is null or char_length(decision_note) <= 500),
  entry_group uuid,
  created_at timestamptz not null default now(),
  check (total = subtotal + vat), check (wht <= subtotal), check (amount_paid <= total - wht)
);
create index bills_status_idx on public.bills(status, due_date);
create table public.bill_payments (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.bills(id) on delete restrict,
  bank_account_id uuid not null references public.bank_accounts(id),
  amount numeric(14,2) not null check (amount > 0),
  paid_at date not null,
  reference text check (reference is null or char_length(reference) <= 120),
  entry_group uuid,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create or replace function public.submit_bill(p_supplier uuid, p_ref text, p_date date, p_due date, p_project uuid, p_lines jsonb, p_vat numeric, p_wht numeric) returns uuid
language plpgsql security definer set search_path = '' as $$
declare l jsonb; sub numeric := 0; bid uuid; num text;
begin
  perform private.need_finance();
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one line'; end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    if not exists (select 1 from public.ledger_accounts where code = l->>'code' and type in ('expense','asset') and active) then raise exception 'Choose an expense or asset account for every line'; end if;
    if coalesce((l->>'amount')::numeric, 0) <= 0 then raise exception 'Every line needs an amount above zero'; end if;
    sub := sub + (l->>'amount')::numeric;
  end loop;
  insert into public.bills(supplier_id, supplier_ref, bill_date, due_date, project_id, lines, subtotal, vat, wht, total, submitted_by)
  values (p_supplier, p_ref, p_date, p_due, p_project, p_lines, round(sub, 2), round(coalesce(p_vat, 0), 2), round(coalesce(p_wht, 0), 2), round(sub, 2) + round(coalesce(p_vat, 0), 2), auth.uid()) returning id, number into bid, num;
  perform private.notify_roles(array['super_admin','admin']::public.app_role[], 'approval', 'Bill ' || num || ' needs approval', 'GHS ' || round(sub + coalesce(p_vat, 0), 2), '/admin/accounts?tab=payables');
  return bid;
end $$;

create or replace function public.decide_bill(p_id uuid, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.bills; l jsonb; lines jsonb := '[]'::jsonb; g uuid;
begin
  select * into b from public.bills where id = p_id for update;
  if b.id is null or b.status <> 'pending' then raise exception 'Already decided'; end if;
  if not private.can_approve(b.submitted_by) then raise exception 'A different Administrator must approve this bill' using errcode = '42501'; end if;
  if p_approve then
    for l in select * from jsonb_array_elements(b.lines) loop
      lines := lines || jsonb_build_object('code', l->>'code', 'debit', (l->>'amount')::numeric, 'project_id', coalesce(nullif(l->>'project_id', ''), b.project_id::text), 'supplier_id', b.supplier_id, 'memo', coalesce(l->>'description', 'Bill ' || b.number));
    end loop;
    if b.vat > 0 then lines := lines || jsonb_build_object('code', '1600', 'debit', b.vat, 'supplier_id', b.supplier_id); end if;
    lines := lines || jsonb_build_object('code', '2000', 'credit', b.total - b.wht, 'supplier_id', b.supplier_id, 'memo', 'Bill ' || b.number);
    if b.wht > 0 then lines := lines || jsonb_build_object('code', '2500', 'credit', b.wht, 'supplier_id', b.supplier_id, 'memo', 'Withholding on ' || b.number); end if;
    g := private.post_lines(b.bill_date, 'Bill ' || b.number, lines, 'bill', b.id);
    update public.bills set status = 'approved', decided_by = auth.uid(), decided_at = now(), decision_note = p_note, entry_group = g where id = p_id;
  else
    if coalesce(btrim(p_note), '') = '' then raise exception 'Say why it is rejected'; end if;
    update public.bills set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = p_note where id = p_id;
  end if;
end $$;

create or replace function public.pay_bill(p_bill uuid, p_bank uuid, p_amount numeric, p_date date, p_ref text) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.bills; bank text; g uuid; due numeric;
begin
  perform private.need_finance();
  select * into b from public.bills where id = p_bill for update;
  if b.id is null or b.status not in ('approved','partially_paid') then raise exception 'Only approved bills can be paid'; end if;
  due := b.total - b.wht - b.amount_paid;
  if p_amount <= 0 or p_amount > due then raise exception 'Enter an amount up to %', due; end if;
  select a.code into bank from public.bank_accounts k join public.ledger_accounts a on a.id = k.ledger_account_id where k.id = p_bank and k.active;
  if bank is null then raise exception 'Choose the account paid from'; end if;
  g := private.post_lines(p_date, 'Payment of ' || b.number, jsonb_build_array(
    jsonb_build_object('code', '2000', 'debit', p_amount, 'supplier_id', b.supplier_id), jsonb_build_object('code', bank, 'credit', p_amount, 'supplier_id', b.supplier_id)), 'bill_payment', b.id);
  insert into public.bill_payments(bill_id, bank_account_id, amount, paid_at, reference, entry_group, created_by) values (p_bill, p_bank, p_amount, p_date, p_ref, g, auth.uid());
  update public.bills set amount_paid = amount_paid + p_amount, status = case when amount_paid + p_amount >= total - wht then 'paid' else 'partially_paid' end where id = p_bill;
end $$;

-- ------------------------------------------------------------ bank reconciliation
create table public.bank_recs (
  id uuid primary key default gen_random_uuid(),
  bank_account_id uuid not null references public.bank_accounts(id),
  statement_date date not null,
  statement_balance numeric(14,2) not null,
  cleared_count int not null default 0,
  note text check (note is null or char_length(note) <= 500),
  completed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create table public.ledger_clearing (
  entry_id uuid primary key references public.ledger_entries(id),
  rec_id uuid not null references public.bank_recs(id) on delete restrict
);

create or replace function public.complete_reconciliation(p_bank uuid, p_date date, p_balance numeric, p_entries uuid[], p_note text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare lid uuid; prev numeric; add numeric; rid uuid; bad int;
begin
  perform private.need_finance();
  select ledger_account_id into lid from public.bank_accounts where id = p_bank;
  if lid is null then raise exception 'Unknown account'; end if;
  select count(*) into bad from unnest(p_entries) e(id) where not exists (select 1 from public.ledger_entries x where x.id = e.id and x.account_id = lid and not exists (select 1 from public.ledger_clearing c where c.entry_id = x.id));
  if bad > 0 then raise exception 'Some selected lines are not open items of this account'; end if;
  select coalesce(sum(x.debit - x.credit), 0) into prev from public.ledger_entries x join public.ledger_clearing c on c.entry_id = x.id where x.account_id = lid;
  select coalesce(sum(x.debit - x.credit), 0) into add from public.ledger_entries x where x.id = any (p_entries);
  if round(prev + add, 2) <> round(p_balance, 2) then
    raise exception 'Not balanced: the lines you ticked give % but the statement says %. Difference %', round(prev + add, 2), round(p_balance, 2), round(p_balance - prev - add, 2);
  end if;
  insert into public.bank_recs(bank_account_id, statement_date, statement_balance, cleared_count, note, completed_by) values (p_bank, p_date, p_balance, coalesce(array_length(p_entries, 1), 0), p_note, auth.uid()) returning id into rid;
  insert into public.ledger_clearing(entry_id, rec_id) select e, rid from unnest(p_entries) e;
  return rid;
end $$;

-- ------------------------------------------------------------ period close
create or replace function public.set_period_closed(p_month date, p_closed boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare m date := date_trunc('month', p_month)::date;
begin
  if not private.is_admin_or_above() then raise exception 'Only an Administrator can close or reopen a period' using errcode = '42501'; end if;
  if p_closed then insert into public.fin_periods(period_month, closed, closed_by) values (m, true, auth.uid()) on conflict (period_month) do update set closed = true, closed_by = auth.uid(), closed_at = now();
  else delete from public.fin_periods where period_month = m; end if;
  insert into public.audit_logs(actor_id, action, table_name, record_id, new_data) values (auth.uid(), case when p_closed then 'CLOSE_PERIOD' else 'REOPEN_PERIOD' end, 'fin_periods', m::text, jsonb_build_object('period', m));
end $$;

-- ------------------------------------------------------------ security
do $$ declare t text; begin
  foreach t in array array['fin_periods','bank_accounts','journals','cash_txns','bills','bill_payments','bank_recs','ledger_clearing'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.has_area(''finance''))', t || '_sel', t);
    if t not in ('ledger_clearing','fin_periods') then execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.audit()', 'audit_' || t, t); end if;
  end loop;
end $$;
drop policy cash_txns_sel on public.cash_txns;
create policy cash_txns_sel on public.cash_txns for select to authenticated using (private.has_area('finance') or submitted_by = auth.uid());
