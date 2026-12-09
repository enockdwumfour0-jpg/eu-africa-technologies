-- Reports becomes an access area that can be ticked per person (default: every staff role has it).
alter table public.staff_area_access drop constraint if exists staff_area_access_area_check;
alter table public.staff_area_access add constraint staff_area_access_area_check
  check (area in ('clients','agents','finance','requests','documents','reports'));

create or replace function private.area_default(a text, r public.app_role) returns boolean
language sql immutable set search_path = '' as $$
  select case a
    when 'clients'   then r in ('support_officer','accountant')
    when 'agents'    then r = 'accountant'
    when 'finance'   then r = 'accountant'
    when 'requests'  then r = 'support_officer'
    when 'documents' then r = 'support_officer'
    when 'reports'   then r in ('project_manager','accountant','support_officer')
    else false end
$$;

create or replace function public.my_areas() returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(a), '{}') from unnest(array['clients','agents','finance','requests','documents','reports']) a where private.has_area(a)
$$;

create or replace function public.set_staff_area(p_user uuid, p_area text, p_allowed boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.app_role;
begin
  if not private.is_admin_or_above() then raise exception 'Only an Administrator can change staff access'; end if;
  select role into r from public.user_roles where user_id = p_user;
  if r is null or r in ('client','agent') then raise exception 'Not a staff account'; end if;
  if r in ('super_admin','admin') then raise exception 'Administrators always have full access'; end if;
  if p_area not in ('clients','agents','finance','requests','documents','reports') then raise exception 'Unknown area'; end if;
  if p_allowed is null then
    delete from public.staff_area_access where user_id = p_user and area = p_area;
  else
    insert into public.staff_area_access (user_id, area, allowed, set_by) values (p_user, p_area, p_allowed, auth.uid())
    on conflict (user_id, area) do update set allowed = excluded.allowed, set_by = excluded.set_by, updated_at = now();
  end if;
end $$;
