-- HR policy: the late cut-off is a setting, and leave entitlements can be edited by administrators.
insert into public.app_settings(key, value)
values ('hr', '{"work_start":"08:30","late_grace_minutes":0}'::jsonb)
on conflict (key) do nothing;

-- Latest clock-in time that still counts as on time (work start + grace). Falls back to 08:30 on bad input.
create or replace function private.work_start() returns time
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb; t time; g int;
begin
  select value into v from public.app_settings where key = 'hr';
  begin
    t := coalesce((v ->> 'work_start')::time, time '08:30');
    g := greatest(0, least(120, coalesce((v ->> 'late_grace_minutes')::int, 0)));
  exception when others then
    t := time '08:30'; g := 0;
  end;
  return t + make_interval(mins => g);
end $$;

-- When an entitlement changes, balances that still hold the old standard value follow it (individual overrides are kept).
create or replace function private.leave_type_sync() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.days_per_year is distinct from old.days_per_year then
    update public.leave_balances set entitled = new.days_per_year
     where leave_type_id = new.id and year = extract(year from now())::int and entitled = old.days_per_year;
  end if;
  return new;
end $$;
create trigger leave_types_sync after update on public.leave_types
  for each row execute function private.leave_type_sync();
