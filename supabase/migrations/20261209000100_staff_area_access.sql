-- Per-person access for staff. An Administrator ticks which areas a staff member can use; the role supplies
-- the default. Enforced in Row Level Security (private.has_area), not just in the menus.
-- Areas: clients, agents, finance, requests, documents. Super Administrator and Administrator always have all.

create table if not exists public.staff_area_access (
  user_id uuid not null references public.profiles(id) on delete cascade,
  area text not null check (area in ('clients','agents','finance','requests','documents')),
  allowed boolean not null,
  set_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  primary key (user_id, area)
);
alter table public.staff_area_access enable row level security;
create policy staff_area_select on public.staff_area_access for select
  using (user_id = (select auth.uid()) or private.is_admin_or_above());
revoke all on public.staff_area_access from anon, authenticated;
grant select on public.staff_area_access to authenticated;

create or replace function private.area_default(a text, r public.app_role) returns boolean
language sql immutable set search_path = '' as $$
  select case a
    when 'clients'   then r in ('support_officer','accountant')
    when 'agents'    then r = 'accountant'
    when 'finance'   then r = 'accountant'
    when 'requests'  then r = 'support_officer'
    when 'documents' then r = 'support_officer'
    else false end
$$;

create or replace function private.has_area(a text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when private.has_role('super_admin','admin') then true
    when not private.is_staff() then false
    else coalesce(
      (select s.allowed from public.staff_area_access s where s.user_id = auth.uid() and s.area = a),
      private.area_default(a, private.user_role()))
  end
$$;

create or replace function public.my_areas() returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(a), '{}') from unnest(array['clients','agents','finance','requests','documents']) a where private.has_area(a)
$$;

create or replace function public.set_staff_area(p_user uuid, p_area text, p_allowed boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.app_role;
begin
  if not private.is_admin_or_above() then raise exception 'Only an Administrator can change staff access'; end if;
  select role into r from public.user_roles where user_id = p_user;
  if r is null or r in ('client','agent') then raise exception 'Not a staff account'; end if;
  if r in ('super_admin','admin') then raise exception 'Administrators always have full access'; end if;
  if p_area not in ('clients','agents','finance','requests','documents') then raise exception 'Unknown area'; end if;
  if p_allowed is null then
    delete from public.staff_area_access where user_id = p_user and area = p_area;
  else
    insert into public.staff_area_access (user_id, area, allowed, set_by) values (p_user, p_area, p_allowed, auth.uid())
    on conflict (user_id, area) do update set allowed = excluded.allowed, set_by = excluded.set_by, updated_at = now();
  end if;
end $$;
revoke all on function public.my_areas(), public.set_staff_area(uuid, text, boolean) from public, anon;
grant execute on function public.my_areas(), public.set_staff_area(uuid, text, boolean) to authenticated;

-- Point the existing role-based policies at areas. Defaults reproduce today's behaviour exactly.
do $$
declare
  F3 constant text := $s$private.has_role(VARIADIC ARRAY['super_admin'::app_role, 'admin'::app_role, 'accountant'::app_role])$s$;
  S3 constant text := $s$private.has_role(VARIADIC ARRAY['super_admin'::app_role, 'admin'::app_role, 'support_officer'::app_role])$s$;
  C4 constant text := $s$private.has_role(VARIADIC ARRAY['super_admin'::app_role, 'admin'::app_role, 'support_officer'::app_role, 'accountant'::app_role])$s$;
  AC constant text := $s$private.has_role(VARIADIC ARRAY['accountant'::app_role])$s$;
  m jsonb := jsonb_build_object(
    'agents', jsonb_build_array(F3, $s$private.has_area('agents')$s$),
    'agent_rates', jsonb_build_array(F3, $s$private.has_area('agents')$s$),
    'commission_entries', jsonb_build_array(F3, $s$private.has_area('agents')$s$),
    'commission_payouts', jsonb_build_array(F3, $s$private.has_area('agents')$s$),
    'commission_tiers', jsonb_build_array(F3, $s$private.has_area('agents')$s$),
    'invoices', jsonb_build_array(F3, $s$private.has_area('finance')$s$),
    'payments', jsonb_build_array(F3, $s$private.has_area('finance')$s$),
    'deposits', jsonb_build_array(F3, $s$private.has_area('finance')$s$),
    'ledger_accounts', jsonb_build_array(F3, $s$private.has_area('finance')$s$),
    'ledger_entries', jsonb_build_array(F3, $s$private.has_area('finance')$s$),
    'online_payments', jsonb_build_array(F3, $s$private.has_area('finance')$s$),
    'audit_logs', jsonb_build_array(AC, $s$private.has_area('finance')$s$),
    'clients', jsonb_build_array(C4, $s$private.has_area('clients')$s$),
    'client_applications', jsonb_build_array(S3, $s$(private.is_admin_or_above() OR (private.has_role('support_officer') AND private.has_area('clients')))$s$),
    'documents', jsonb_build_array(S3, $s$private.has_area('documents')$s$),
    'project_requests', jsonb_build_array(S3, $s$private.has_area('requests')$s$),
    'project_request_notes', jsonb_build_array(S3, $s$private.has_area('requests')$s$),
    'support_tickets', jsonb_build_array(S3, $s$private.has_area('requests')$s$));
  p record; q text; w text; n int := 0;
begin
  for p in select * from pg_policies where schemaname = 'public' and tablename in (select jsonb_object_keys(m)) loop
    q := p.qual; w := p.with_check;
    if (coalesce(q,'') || coalesce(w,'')) not like '%' || (m -> p.tablename ->> 0) || '%' then continue; end if;
    q := replace(q, m -> p.tablename ->> 0, m -> p.tablename ->> 1);
    w := replace(w, m -> p.tablename ->> 0, m -> p.tablename ->> 1);
    execute format('alter policy %I on public.%I%s%s', p.policyname, p.tablename,
      case when q is not null then ' using (' || q || ')' else '' end,
      case when w is not null then ' with check (' || w || ')' else '' end);
    n := n + 1;
  end loop;
  raise notice 'rewrote % policies', n;
end $$;
