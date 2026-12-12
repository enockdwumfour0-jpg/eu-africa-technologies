-- Finance extras: budgets, quotations, fixed assets, statutory tax records, inventory accounting, reports.

insert into public.ledger_accounts(code, name, type, is_system) values ('2450','Income Tax Payable','liability',true) on conflict (code) do nothing;

create or replace function private.edate(d date, t timestamptz) returns date
language sql immutable set search_path = '' as $$ select coalesce(d, (t at time zone 'UTC')::date) $$;

-- ------------------------------------------------------------ budgets
create table public.budget_lines (
  id uuid primary key default gen_random_uuid(),
  fiscal_year int not null check (fiscal_year between 2020 and 2100),
  account_id uuid not null references public.ledger_accounts(id),
  project_id uuid references public.projects(id) on delete cascade,
  month int not null check (month between 1 and 12),
  amount numeric(14,2) not null check (amount >= 0),
  created_by uuid references auth.users(id) on delete set null,
  unique nulls not distinct (fiscal_year, account_id, project_id, month)
);

-- ------------------------------------------------------------ quotations
create sequence public.quotation_seq start 1;
create table public.quotations (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default ('QUO-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.quotation_seq')::text, 5, '0')),
  client_id uuid not null references public.clients(id) on delete restrict,
  project_id uuid references public.projects(id) on delete set null,
  status text not null default 'draft' check (status in ('draft','sent','accepted','declined','converted')),
  issue_date date not null default current_date,
  valid_until date,
  line_items jsonb not null default '[]'::jsonb,
  subtotal numeric(14,2) not null default 0 check (subtotal >= 0),
  tax numeric(14,2) not null default 0 check (tax >= 0),
  total numeric(14,2) not null default 0,
  notes text check (notes is null or char_length(notes) <= 1000),
  invoice_id uuid references public.invoices(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  check (total = subtotal + tax)
);
create or replace function private.quotation_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated','anon') then
    if tg_op = 'UPDATE' and (new.status = 'converted' or new.invoice_id is distinct from old.invoice_id) then raise exception 'Use Convert to invoice'; end if;
    if tg_op = 'UPDATE' and old.status = 'converted' then raise exception 'Converted quotations are locked'; end if;
  end if;
  return new;
end $$;
create trigger quotation_guard_bu before update on public.quotations for each row execute function private.quotation_guard();

create or replace function public.convert_quotation(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare q public.quotations; iid uuid;
begin
  perform private.need_finance();
  select * into q from public.quotations where id = p_id for update;
  if q.id is null or q.status in ('converted','declined') then raise exception 'This quotation cannot be converted'; end if;
  insert into public.invoices(client_id, project_id, line_items, subtotal, tax, total, notes, created_by)
  values (q.client_id, q.project_id, q.line_items, q.subtotal, q.tax, q.total, 'From quotation ' || q.number, auth.uid()) returning id into iid;
  update public.quotations set status = 'converted', invoice_id = iid where id = p_id;
  return iid;
end $$;

-- ------------------------------------------------------------ fixed assets
create sequence public.asset_seq start 1;
create table public.fixed_assets (
  id uuid primary key default gen_random_uuid(),
  tag text not null unique default ('FA-' || lpad(nextval('public.asset_seq')::text, 4, '0')),
  name text not null check (char_length(btrim(name)) between 1 and 160),
  category text check (category is null or char_length(category) <= 80),
  purchase_date date not null,
  cost numeric(14,2) not null check (cost > 0),
  salvage numeric(14,2) not null default 0 check (salvage >= 0),
  life_months int not null check (life_months between 1 and 600),
  accumulated numeric(14,2) not null default 0,
  status text not null default 'active' check (status in ('active','disposed')),
  project_id uuid references public.projects(id) on delete set null,
  supplier_id uuid references public.suppliers(id) on delete set null,
  disposed_on date, disposal_proceeds numeric(14,2),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (salvage < cost)
);
create table public.asset_depreciation (
  asset_id uuid not null references public.fixed_assets(id) on delete restrict,
  period_month date not null,
  amount numeric(14,2) not null check (amount > 0),
  entry_group uuid,
  primary key (asset_id, period_month)
);

create or replace function public.register_asset(p_name text, p_category text, p_date date, p_cost numeric, p_salvage numeric, p_life int, p_project uuid, p_supplier uuid, p_bank uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare aid uuid; bank text; g uuid; atag text;
begin
  perform private.need_finance();
  insert into public.fixed_assets(name, category, purchase_date, cost, salvage, life_months, project_id, supplier_id, created_by)
  values (btrim(p_name), p_category, p_date, p_cost, coalesce(p_salvage, 0), p_life, p_project, p_supplier, auth.uid()) returning id, public.fixed_assets.tag into aid, atag;
  if p_bank is not null then select a.code into bank from public.bank_accounts k join public.ledger_accounts a on a.id = k.ledger_account_id where k.id = p_bank and k.active; end if;
  g := private.post_lines(p_date, 'Asset ' || atag || ' ' || btrim(p_name), jsonb_build_array(
    jsonb_build_object('code', '1500', 'debit', p_cost, 'project_id', p_project, 'supplier_id', p_supplier),
    jsonb_build_object('code', coalesce(bank, '2000'), 'credit', p_cost, 'supplier_id', p_supplier)), 'asset', aid);
  return aid;
end $$;

create or replace function public.run_depreciation(p_month date) returns int
language plpgsql security definer set search_path = '' as $$
declare m date := date_trunc('month', p_month)::date; a record; amt numeric; n int := 0; g uuid;
begin
  perform private.need_finance();
  for a in select * from public.fixed_assets f where f.status = 'active' and date_trunc('month', f.purchase_date)::date <= m
           and not exists (select 1 from public.asset_depreciation d where d.asset_id = f.id and d.period_month = m) loop
    amt := least(round((a.cost - a.salvage) / a.life_months, 2), a.cost - a.salvage - a.accumulated);
    continue when amt <= 0;
    g := private.post_lines((m + interval '1 month - 1 day')::date, 'Depreciation ' || a.tag || ' ' || to_char(m, 'Mon YYYY'), jsonb_build_array(
      jsonb_build_object('code', '5500', 'debit', amt, 'project_id', a.project_id), jsonb_build_object('code', '1510', 'credit', amt)), 'depreciation', a.id);
    insert into public.asset_depreciation(asset_id, period_month, amount, entry_group) values (a.id, m, amt, g);
    update public.fixed_assets set accumulated = accumulated + amt where id = a.id;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.dispose_asset(p_asset uuid, p_date date, p_proceeds numeric, p_bank uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.fixed_assets; bank text; gain numeric; lines jsonb;
begin
  if not private.is_admin_or_above() then raise exception 'Only an Administrator can dispose of assets' using errcode = '42501'; end if;
  select * into a from public.fixed_assets where id = p_asset for update;
  if a.id is null or a.status <> 'active' then raise exception 'Asset is not active'; end if;
  p_proceeds := coalesce(p_proceeds, 0);
  if p_proceeds > 0 then select ac.code into bank from public.bank_accounts k join public.ledger_accounts ac on ac.id = k.ledger_account_id where k.id = p_bank and k.active; if bank is null then raise exception 'Choose where the proceeds were paid'; end if; end if;
  gain := p_proceeds - (a.cost - a.accumulated);
  lines := jsonb_build_array(jsonb_build_object('code', '1510', 'debit', a.accumulated), jsonb_build_object('code', '1500', 'credit', a.cost));
  if p_proceeds > 0 then lines := lines || jsonb_build_object('code', bank, 'debit', p_proceeds); end if;
  if gain > 0 then lines := lines || jsonb_build_object('code', '4100', 'credit', gain, 'memo', 'Gain on disposal ' || a.tag);
  elsif gain < 0 then lines := lines || jsonb_build_object('code', '5900', 'debit', -gain, 'memo', 'Loss on disposal ' || a.tag); end if;
  perform private.post_lines(p_date, 'Disposal of ' || a.tag || ' ' || a.name, lines, 'asset', a.id);
  update public.fixed_assets set status = 'disposed', disposed_on = p_date, disposal_proceeds = p_proceeds where id = p_asset;
end $$;

-- ------------------------------------------------------------ statutory tax records
create table public.tax_filings (
  id uuid primary key default gen_random_uuid(),
  tax_type text not null check (tax_type in ('PAYE','SSNIT','TIER2','VAT','WHT','CIT')),
  period_month date not null check (period_month = date_trunc('month', period_month)::date),
  amount_due numeric(14,2) not null default 0 check (amount_due >= 0),
  due_date date not null,
  status text not null default 'due' check (status in ('due','filed','paid')),
  filed_on date, paid_on date,
  reference text check (reference is null or char_length(reference) <= 120),
  note text check (note is null or char_length(note) <= 500),
  source text not null default 'manual',
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (tax_type, period_month)
);
create or replace function private.tax_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated','anon') and new.status = 'paid' and (tg_op = 'INSERT' or old.status <> 'paid') then raise exception 'Use Pay so the payment is recorded in the books'; end if;
  if current_user in ('authenticated','anon') and tg_op = 'UPDATE' and old.status = 'paid' then raise exception 'Paid filings are locked'; end if;
  return new;
end $$;
create trigger tax_guard_biu before insert or update on public.tax_filings for each row execute function private.tax_guard();

create or replace function public.pay_tax_filing(p_id uuid, p_bank uuid, p_date date, p_ref text, p_amount numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare f public.tax_filings; liab text; bank text;
begin
  perform private.need_finance();
  select * into f from public.tax_filings where id = p_id for update;
  if f.id is null or f.status = 'paid' then raise exception 'Nothing to pay'; end if;
  if p_amount <= 0 then raise exception 'Enter the amount paid'; end if;
  liab := case f.tax_type when 'PAYE' then '2200' when 'SSNIT' then '2210' when 'TIER2' then '2220' when 'VAT' then '2400' when 'WHT' then '2500' else '2450' end;
  select a.code into bank from public.bank_accounts k join public.ledger_accounts a on a.id = k.ledger_account_id where k.id = p_bank and k.active;
  if bank is null then raise exception 'Choose the account paid from'; end if;
  perform private.post_lines(p_date, f.tax_type || ' payment for ' || to_char(f.period_month, 'Mon YYYY'), jsonb_build_array(
    jsonb_build_object('code', liab, 'debit', p_amount), jsonb_build_object('code', bank, 'credit', p_amount)), 'tax', f.id);
  update public.tax_filings set status = 'paid', paid_on = p_date, reference = coalesce(p_ref, reference), amount_due = p_amount where id = p_id;
end $$;

-- ------------------------------------------------------------ inventory accounting (from the stores module)
create or replace function private.stock_avg_cost(mid uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(quantity * unit_cost) / nullif(sum(quantity), 0), 0)
  from public.stock_movements where material_id = mid and kind = 'receive' and unit_cost is not null
$$;

create or replace function private.stock_to_ledger() returns trigger
language plpgsql security definer set search_path = '' as $$
declare avg numeric; amt numeric; pid uuid; nm text; lines jsonb;
begin
  select name into nm from public.materials where id = new.material_id;
  if new.kind = 'receive' then
    if new.unit_cost is null then return null; end if;
    amt := round(new.quantity * new.unit_cost, 2);
    if amt <= 0 then return null; end if;
    perform private.post_lines(current_date, 'Stock received: ' || nm, jsonb_build_array(
      jsonb_build_object('code', '1200', 'debit', amt, 'supplier_id', new.supplier_id), jsonb_build_object('code', '2050', 'credit', amt, 'supplier_id', new.supplier_id)), 'stock', new.id);
    return null;
  end if;
  avg := private.stock_avg_cost(new.material_id);
  amt := round(abs(new.quantity) * avg, 2);
  if amt <= 0 then return null; end if;
  select project_id into pid from public.work_sites where id = new.site_id;
  if new.kind = 'issue' then
    lines := jsonb_build_array(jsonb_build_object('code', '5000', 'debit', amt, 'project_id', pid), jsonb_build_object('code', '1200', 'credit', amt));
  elsif new.kind = 'return' then
    lines := jsonb_build_array(jsonb_build_object('code', '1200', 'debit', amt), jsonb_build_object('code', '5000', 'credit', amt, 'project_id', pid));
  elsif new.kind = 'adjust' and new.quantity < 0 then
    lines := jsonb_build_array(jsonb_build_object('code', '5950', 'debit', amt), jsonb_build_object('code', '1200', 'credit', amt));
  elsif new.kind = 'adjust' then
    lines := jsonb_build_array(jsonb_build_object('code', '1200', 'debit', amt), jsonb_build_object('code', '5950', 'credit', amt));
  else return null; end if;
  perform private.post_lines(current_date, initcap(new.kind) || ': ' || nm, lines, 'stock', new.id);
  return null;
end $$;
create trigger stock_ledger_ai after insert on public.stock_movements for each row execute function private.stock_to_ledger();

-- ------------------------------------------------------------ reports (finance area only)
create or replace function public.fin_trial_balance(p_asof date) returns table(code text, name text, type text, debit numeric, credit numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.need_finance();
  return query select a.code, a.name, a.type, greatest(sum(e.debit) - sum(e.credit), 0)::numeric, greatest(sum(e.credit) - sum(e.debit), 0)::numeric
    from public.ledger_accounts a join public.ledger_entries e on e.account_id = a.id
    where private.edate(e.entry_date, e.created_at) <= p_asof group by a.id having sum(e.debit) <> sum(e.credit) order by a.code;
end $$;

create or replace function public.fin_income_statement(p_from date, p_to date, p_project uuid default null) returns table(code text, name text, type text, amount numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.need_finance();
  return query select a.code, a.name, a.type, (case when a.type = 'revenue' then sum(e.credit - e.debit) else sum(e.debit - e.credit) end)::numeric
    from public.ledger_accounts a join public.ledger_entries e on e.account_id = a.id left join public.invoices i on i.id = e.invoice_id
    where a.type in ('revenue','expense') and private.edate(e.entry_date, e.created_at) between p_from and p_to
      and (p_project is null or coalesce(e.project_id, i.project_id) = p_project)
    group by a.id having sum(e.debit) <> sum(e.credit) order by a.code;
end $$;

create or replace function public.fin_balance_sheet(p_asof date) returns table(code text, name text, type text, amount numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.need_finance();
  return query
    select a.code, a.name, a.type, (case when a.type = 'asset' then sum(e.debit - e.credit) else sum(e.credit - e.debit) end)::numeric
      from public.ledger_accounts a join public.ledger_entries e on e.account_id = a.id
      where a.type in ('asset','liability','equity') and private.edate(e.entry_date, e.created_at) <= p_asof group by a.id having sum(e.debit) <> sum(e.credit)
    union all
    select '9999', 'Profit and loss to date', 'equity', coalesce(sum(e.credit - e.debit), 0)::numeric
      from public.ledger_accounts a join public.ledger_entries e on e.account_id = a.id where a.type in ('revenue','expense') and private.edate(e.entry_date, e.created_at) <= p_asof
    order by 1;
end $$;

create or replace function public.fin_cash_flow(p_from date, p_to date) returns table(kind text, category text, amount numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.need_finance();
  return query
    select 'opening'::text, 'Cash at start'::text, coalesce(sum(e.debit - e.credit), 0)::numeric from public.ledger_entries e join public.ledger_accounts a on a.id = e.account_id
      where a.is_cash and private.edate(e.entry_date, e.created_at) < p_from
    union all
    select 'flow', case when e.source_type = 'cash_txn' and e.debit > 0 then 'Other income received' when e.source_type = 'cash_txn' then 'Expenses paid'
        when e.source_type is null and e.payment_id is not null then 'Customer receipts' when e.source_type = 'bill_payment' then 'Supplier payments' when e.source_type like 'payroll%' then 'Payroll and loans'
        when e.source_type = 'tax' then 'Tax and statutory payments' when e.source_type = 'asset' then 'Fixed assets' when e.source_type = 'journal' then 'Journals' else 'Other' end,
      sum(e.debit - e.credit)::numeric
      from public.ledger_entries e join public.ledger_accounts a on a.id = e.account_id
      where a.is_cash and private.edate(e.entry_date, e.created_at) between p_from and p_to group by 2
    union all
    select 'closing', 'Cash at end', coalesce(sum(e.debit - e.credit), 0)::numeric from public.ledger_entries e join public.ledger_accounts a on a.id = e.account_id
      where a.is_cash and private.edate(e.entry_date, e.created_at) <= p_to;
end $$;

create or replace function public.fin_gl(p_code text, p_from date, p_to date) returns table(entry_date date, description text, debit numeric, credit numeric, balance numeric, source_type text)
language plpgsql stable security definer set search_path = '' as $$
declare aid uuid; ty text; op numeric;
begin
  perform private.need_finance();
  select a.id, a.type into aid, ty from public.ledger_accounts a where a.code = p_code;
  if aid is null then raise exception 'Unknown account'; end if;
  select coalesce(sum(case when ty in ('asset','expense') then e.debit - e.credit else e.credit - e.debit end), 0) into op from public.ledger_entries e where e.account_id = aid and private.edate(e.entry_date, e.created_at) < p_from;
  return query select p_from, 'Opening balance'::text, 0::numeric, 0::numeric, op, null::text
    union all select * from (select private.edate(e.entry_date, e.created_at), e.description, e.debit, e.credit,
      op + sum(case when ty in ('asset','expense') then e.debit - e.credit else e.credit - e.debit end) over (order by private.edate(e.entry_date, e.created_at), e.created_at, e.id), e.source_type
      from public.ledger_entries e where e.account_id = aid and private.edate(e.entry_date, e.created_at) between p_from and p_to order by 1, e.created_at) t;
end $$;

create or replace function public.fin_project_profit(p_from date, p_to date) returns table(project_id uuid, code text, title text, revenue numeric, cost numeric, margin numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.need_finance();
  return query
    select p.id, p.code, p.title,
      coalesce(sum(e.credit - e.debit) filter (where a.type = 'revenue'), 0)::numeric,
      coalesce(sum(e.debit - e.credit) filter (where a.type = 'expense'), 0)::numeric,
      (coalesce(sum(e.credit - e.debit) filter (where a.type = 'revenue'), 0) - coalesce(sum(e.debit - e.credit) filter (where a.type = 'expense'), 0))::numeric
    from public.ledger_entries e join public.ledger_accounts a on a.id = e.account_id left join public.invoices i on i.id = e.invoice_id
    join public.projects p on p.id = coalesce(e.project_id, i.project_id)
    where a.type in ('revenue','expense') and private.edate(e.entry_date, e.created_at) between p_from and p_to
    group by p.id order by 6 desc;
end $$;

create or replace function public.fin_aging(p_kind text) returns table(party text, current_amt numeric, d30 numeric, d60 numeric, d90 numeric, d90plus numeric, total numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.need_finance();
  if p_kind = 'ar' then
    return query select coalesce(c.company_name, pr.full_name, 'Client'),
      sum(x.bal) filter (where x.late <= 0), sum(x.bal) filter (where x.late between 1 and 30), sum(x.bal) filter (where x.late between 31 and 60),
      sum(x.bal) filter (where x.late between 61 and 90), sum(x.bal) filter (where x.late > 90), sum(x.bal)
    from (select i.client_id, i.total - i.amount_paid bal, current_date - coalesce(i.due_date, i.issue_date, current_date) late from public.invoices i where i.status in ('issued','partially_paid','overdue') and i.total > i.amount_paid) x
    join public.clients c on c.id = x.client_id join public.profiles pr on pr.id = c.profile_id group by c.id, pr.full_name order by 7 desc;
  else
    return query select s.name, sum(x.bal) filter (where x.late <= 0), sum(x.bal) filter (where x.late between 1 and 30), sum(x.bal) filter (where x.late between 31 and 60),
      sum(x.bal) filter (where x.late between 61 and 90), sum(x.bal) filter (where x.late > 90), sum(x.bal)
    from (select b.supplier_id, b.total - b.wht - b.amount_paid bal, current_date - b.due_date late from public.bills b where b.status in ('approved','partially_paid')) x
    join public.suppliers s on s.id = x.supplier_id group by s.id order by 7 desc;
  end if;
end $$;

create or replace function public.fin_budget_report(p_year int, p_upto int, p_project uuid default null) returns table(code text, name text, type text, budget numeric, actual numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.need_finance();
  return query
    with b as (select bl.account_id, sum(bl.amount) amt from public.budget_lines bl where bl.fiscal_year = p_year and bl.month <= p_upto and bl.project_id is not distinct from p_project group by bl.account_id),
    a as (select e.account_id, sum(case when ac.type = 'revenue' then e.credit - e.debit else e.debit - e.credit end) amt
          from public.ledger_entries e join public.ledger_accounts ac on ac.id = e.account_id left join public.invoices i on i.id = e.invoice_id
          where ac.type in ('revenue','expense') and extract(year from private.edate(e.entry_date, e.created_at)) = p_year and extract(month from private.edate(e.entry_date, e.created_at)) <= p_upto
            and (p_project is null or coalesce(e.project_id, i.project_id) = p_project) group by e.account_id)
    select ac.code, ac.name, ac.type, coalesce(b.amt, 0)::numeric, coalesce(a.amt, 0)::numeric
    from public.ledger_accounts ac left join b on b.account_id = ac.id left join a on a.account_id = ac.id
    where ac.type in ('revenue','expense') and (b.amt is not null or a.amt is not null) order by ac.code;
end $$;

create or replace function public.fin_dashboard() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb; m date := date_trunc('month', current_date)::date;
begin
  perform private.need_finance();
  select jsonb_build_object(
    'cash', (select coalesce(sum(e.debit - e.credit), 0) from public.ledger_entries e join public.ledger_accounts a on a.id = e.account_id where a.is_cash),
    'receivable', (select coalesce(sum(total - amount_paid), 0) from public.invoices where status in ('issued','partially_paid','overdue')),
    'overdue_invoices', (select count(*) from public.invoices where status = 'overdue'),
    'payable', (select coalesce(sum(total - wht - amount_paid), 0) from public.bills where status in ('approved','partially_paid')),
    'bills_due_week', (select count(*) from public.bills where status in ('approved','partially_paid') and due_date <= current_date + 7),
    'month_revenue', (select coalesce(sum(e.credit - e.debit), 0) from public.ledger_entries e join public.ledger_accounts a on a.id = e.account_id where a.type = 'revenue' and private.edate(e.entry_date, e.created_at) >= m),
    'month_expenses', (select coalesce(sum(e.debit - e.credit), 0) from public.ledger_entries e join public.ledger_accounts a on a.id = e.account_id where a.type = 'expense' and private.edate(e.entry_date, e.created_at) >= m),
    'pending_approvals', (select (select count(*) from public.journals where status = 'pending') + (select count(*) from public.cash_txns where status = 'pending') + (select count(*) from public.bills where status = 'pending')),
    'taxes_due', (select count(*) from public.tax_filings where status <> 'paid' and due_date <= current_date + 7),
    'months', (select coalesce(jsonb_agg(x order by x.m), '[]'::jsonb) from (
        select to_char(g, 'Mon') as lbl, g as m,
          (select coalesce(sum(e.credit - e.debit), 0) from public.ledger_entries e join public.ledger_accounts a on a.id = e.account_id where a.type = 'revenue' and date_trunc('month', private.edate(e.entry_date, e.created_at)) = g) as revenue,
          (select coalesce(sum(e.debit - e.credit), 0) from public.ledger_entries e join public.ledger_accounts a on a.id = e.account_id where a.type = 'expense' and date_trunc('month', private.edate(e.entry_date, e.created_at)) = g) as expenses
        from generate_series(date_trunc('month', current_date) - interval '5 months', date_trunc('month', current_date), interval '1 month') g) x)
  ) into r;
  return r;
end $$;

-- ------------------------------------------------------------ security
do $$ declare t text; begin
  foreach t in array array['budget_lines','quotations','fixed_assets','asset_depreciation','tax_filings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.has_area(''finance''))', t || '_sel', t);
    if t <> 'asset_depreciation' then execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.audit()', 'audit_' || t, t); end if;
  end loop;
end $$;
-- simple records the finance team may edit directly (still audited); posting always goes through the functions above
grant insert, update, delete on public.budget_lines, public.quotations, public.tax_filings to authenticated;
create policy budget_lines_w on public.budget_lines for all to authenticated using (private.has_area('finance')) with check (private.has_area('finance'));
create policy quotations_w on public.quotations for all to authenticated using (private.has_area('finance') and status <> 'converted') with check (private.has_area('finance'));
create policy tax_filings_w on public.tax_filings for all to authenticated using (private.has_area('finance') and status <> 'paid') with check (private.has_area('finance'));
-- clients can see quotations addressed to them
create policy quotations_client on public.quotations for select to authenticated using (client_id = private.my_client_id() and status in ('sent','accepted','declined','converted'));
