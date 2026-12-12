-- 019: integrity fixes and wiring for the new modules.
--  * every staff member gets an employee record (backfill + automatic for new staff)
--  * attendance and field check-in times are stamped by the server, never trusted from the browser
--  * notification links point at the real portal pages
--  * a queued workflow run is dispatched to the workflow-runner edge function (fire-and-forget)

-- ===== Employee records =====
create sequence if not exists public.employee_no_seq;
revoke all on sequence public.employee_no_seq from anon, authenticated;

insert into public.employees(profile_id, employee_no)
select ur.user_id, 'EA-' || lpad(nextval('public.employee_no_seq')::text, 4, '0')
from public.user_roles ur
join public.profiles p on p.id = ur.user_id and p.deleted_at is null
where ur.role in ('super_admin','admin','project_manager','accountant','support_officer')
order by ur.created_at
on conflict (profile_id) do nothing;

create or replace function private.employee_for_staff() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role in ('super_admin','admin','project_manager','accountant','support_officer') then
    insert into public.employees(profile_id, employee_no)
    values (new.user_id, 'EA-' || lpad(nextval('public.employee_no_seq')::text, 4, '0'))
    on conflict (profile_id) do nothing;
  end if;
  return null;
end $$;
create trigger employee_for_staff after insert or update of role on public.user_roles
  for each row execute function private.employee_for_staff();

create or replace function public.ensure_my_employee() returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); eid uuid;
begin
  if uid is null or not private.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  select id into eid from public.employees where profile_id = uid;
  if eid is null then
    insert into public.employees(profile_id, employee_no)
    values (uid, 'EA-' || lpad(nextval('public.employee_no_seq')::text, 4, '0')) returning id into eid;
  end if;
  return eid;
end $$;

-- ===== Attendance: one server-timed clock button =====
-- Staff are "late" after this time (Africa/Accra). Change the value here if working hours change.
create or replace function private.work_start() returns time
language sql immutable set search_path = '' as $$ select time '08:30' $$;

create or replace function public.attendance_clock(p_lat numeric default null, p_lng numeric default null, p_source text default 'web')
returns public.attendance_records
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); rec public.attendance_records; today date := (now() at time zone 'Africa/Accra')::date;
begin
  if uid is null or not private.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  if p_source not in ('web','mobile','field') then p_source := 'web'; end if;
  select * into rec from public.attendance_records where employee_id = uid and work_date = today;
  if not found then
    insert into public.attendance_records(employee_id, work_date, clock_in, status, source, in_lat, in_lng)
    values (uid, today, now(),
            case when (now() at time zone 'Africa/Accra')::time > private.work_start() then 'late' else 'present' end,
            p_source, p_lat, p_lng)
    returning * into rec;
  elsif rec.clock_out is null then
    update public.attendance_records set clock_out = now(), out_lat = p_lat, out_lng = p_lng where id = rec.id returning * into rec;
  else
    raise exception 'You have already clocked out today';
  end if;
  return rec;
end $$;

revoke all on function public.ensure_my_employee(), public.attendance_clock(numeric, numeric, text) from public, anon;
grant execute on function public.ensure_my_employee(), public.attendance_clock(numeric, numeric, text) to authenticated;

-- ===== Field check-ins: server-stamped times =====
create or replace function private.checkin_before_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t record;
begin
  select latitude, longitude, geofence_radius_m, assigned_to into t from public.field_tasks where id = new.task_id;
  if not found then raise exception 'Task not found'; end if;
  if t.assigned_to <> new.employee_id then raise exception 'Task is not assigned to this employee'; end if;
  new.checked_in_at := now();
  new.checked_out_at := null;
  new.in_distance_m := null; new.within_geofence := null;
  if t.latitude is not null and t.longitude is not null and new.in_lat is not null and new.in_lng is not null then
    new.in_distance_m := round(private.distance_m(new.in_lat::float8, new.in_lng::float8, t.latitude::float8, t.longitude::float8)::numeric, 1);
    new.within_geofence := new.in_distance_m <= t.geofence_radius_m;
  end if;
  return new;
end $$;

create or replace function private.checkin_before_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is null or private.is_admin_or_above() then return new; end if;
  if old.checked_out_at is not null then new.checked_out_at := old.checked_out_at;
  elsif new.checked_out_at is not null then new.checked_out_at := now();
  end if;
  return new;
end $$;
create trigger checkin_stamp before update on public.field_checkins for each row execute function private.checkin_before_update();

-- ===== Notification links -> real routes =====
do $$
declare f text; d text;
begin
  foreach f in array array['field_task_notify','field_report_notify','leave_after','drive_perm_log','attendee_notify','participant_notify','workflow_run_after'] loop
    select pg_get_functiondef(p.oid) into d
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'private' and p.proname = f;
    d := replace(d, quote_literal('/field/tasks/'), quote_literal('/admin/field?task='));
    d := replace(d, quote_literal('/field/reports/'), quote_literal('/admin/field?report='));
    d := replace(d, 'new.start_date, ' || quote_literal('/hr/leave'), 'new.start_date, ' || quote_literal('/admin/hr?tab=leave'));
    d := replace(d, quote_literal('/hr/leave'), quote_literal('/admin/me?tab=leave'));
    d := replace(d, quote_literal('/drive/files/'), quote_literal('/admin/drive?file='));
    d := replace(d, quote_literal('/calendar/events/'), quote_literal('/admin/calendar?event='));
    d := replace(d, quote_literal('/meetings/'), quote_literal('/admin/meetings?meeting='));
    d := replace(d, quote_literal('/workflows/runs/'), quote_literal('/admin/workflows?run='));
    execute d;
  end loop;
end $$;

-- ===== Workflow dispatch (same fire-and-forget pattern as notification email) =====
insert into public.app_settings(key, value)
select 'workflows', jsonb_build_object('functions_url', 'https://enlkrucktzppkyxrljpr.supabase.co/functions/v1/workflow-runner')
where not exists (select 1 from public.app_settings where key = 'workflows');

create or replace function private.workflow_dispatch() returns trigger
language plpgsql security definer set search_path = '' as $$
declare url text;
begin
  select value ->> 'functions_url' into url from public.app_settings where key = 'workflows';
  if url is null or to_regnamespace('net') is null then return null; end if;
  begin
    execute 'select net.http_post(url := $1, body := $2, headers := $3)'
      using url, jsonb_build_object('run_id', new.id), '{"Content-Type":"application/json"}'::jsonb;
  exception when others then
    null; -- the run stays queued and is picked up by the next sweep
  end;
  return null;
end $$;
create trigger workflow_dispatch after insert on public.workflow_runs
  for each row when (new.status = 'queued') execute function private.workflow_dispatch();
