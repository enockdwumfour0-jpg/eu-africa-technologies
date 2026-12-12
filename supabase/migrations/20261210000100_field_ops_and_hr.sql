-- 015: field operations, employee self-service, attendance and leave.
-- Already applied to the live project on 10 Dec 2026; kept here so the repo matches the database.

-- ===== Shared helpers =====
create or replace function private.can_supervise() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_role('super_admin','admin','project_manager')
$$;

create or replace function private.distance_m(lat1 float8, lng1 float8, lat2 float8, lng2 float8) returns float8
language sql immutable set search_path = '' as $$
  select 2*6371000*asin(sqrt(power(sin(radians(lat2-lat1)/2),2)
    + cos(radians(lat1))*cos(radians(lat2))*power(sin(radians(lng2-lng1)/2),2)))
$$;

-- Generic column guard: non-privileged users may only change the listed columns.
-- tg_argv[0] = comma list of allowed columns, tg_argv[1] = 'admin' | 'supervise' (who bypasses)
create or replace function private.guard_columns() returns trigger
language plpgsql set search_path = '' as $$
declare allowed text[] := string_to_array(tg_argv[0], ',');
begin
  if auth.uid() is null then return new; end if;
  if tg_argv[1] = 'admin' then
    if private.is_admin_or_above() then return new; end if;
  else
    if private.can_supervise() then return new; end if;
  end if;
  if (to_jsonb(new) - allowed) is distinct from (to_jsonb(old) - allowed) then
    raise exception 'You may only change: %', tg_argv[0] using errcode = '42501';
  end if;
  return new;
end $$;

-- ===== Employees (self-service profile) =====
create table public.employees (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null unique references public.profiles(id) on delete cascade,
  employee_no text unique,
  department text,
  position text,
  manager_id uuid references public.profiles(id) on delete set null,
  hire_date date,
  employment_type text not null default 'full_time' check (employment_type in ('full_time','part_time','contract','intern','field_agent')),
  status text not null default 'active' check (status in ('active','on_leave','suspended','terminated')),
  address text,
  emergency_contact_name text,
  emergency_contact_phone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index employees_manager_idx on public.employees(manager_id);

create table public.employee_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id) on delete cascade,
  request_type text not null check (request_type in ('profile_update','document','payslip','equipment','access','other')),
  subject text not null,
  details text,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','in_review','approved','rejected','completed','cancelled')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index employee_requests_emp_idx on public.employee_requests(employee_id, status);
create index employee_requests_reviewed_by_idx on public.employee_requests(reviewed_by);

-- ===== Field operations =====
create table public.field_tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  project_id uuid references public.projects(id) on delete set null,
  assigned_to uuid not null references public.profiles(id) on delete cascade,
  assigned_by uuid references public.profiles(id) on delete set null,
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  status text not null default 'assigned' check (status in ('assigned','accepted','in_progress','completed','cancelled')),
  site_name text,
  address text,
  latitude numeric(9,6) check (latitude between -90 and 90),
  longitude numeric(9,6) check (longitude between -180 and 180),
  geofence_radius_m integer not null default 200 check (geofence_radius_m > 0),
  due_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index field_tasks_assignee_idx on public.field_tasks(assigned_to, status);
create index field_tasks_assigner_idx on public.field_tasks(assigned_by);
create index field_tasks_project_idx on public.field_tasks(project_id);

create table public.field_checkins (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.field_tasks(id) on delete cascade,
  employee_id uuid not null references public.profiles(id) on delete cascade,
  checked_in_at timestamptz not null default now(),
  in_lat numeric(9,6) check (in_lat between -90 and 90),
  in_lng numeric(9,6) check (in_lng between -180 and 180),
  in_accuracy_m numeric(8,1),
  in_distance_m numeric(10,1),
  within_geofence boolean,
  checked_out_at timestamptz,
  out_lat numeric(9,6) check (out_lat between -90 and 90),
  out_lng numeric(9,6) check (out_lng between -180 and 180),
  out_accuracy_m numeric(8,1),
  notes text,
  device_info jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (checked_out_at is null or checked_out_at >= checked_in_at)
);
create index field_checkins_task_idx on public.field_checkins(task_id);
create index field_checkins_emp_idx on public.field_checkins(employee_id, checked_in_at desc);
create unique index field_checkins_one_open on public.field_checkins(employee_id) where checked_out_at is null;

create table public.field_reports (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.field_tasks(id) on delete cascade,
  employee_id uuid not null references public.profiles(id) on delete cascade,
  checkin_id uuid references public.field_checkins(id) on delete set null,
  title text not null,
  summary text,
  findings text,
  attachments jsonb not null default '[]'::jsonb,
  status text not null default 'draft' check (status in ('draft','submitted','reviewed','rejected')),
  submitted_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index field_reports_task_idx on public.field_reports(task_id);
create index field_reports_emp_idx on public.field_reports(employee_id, status);
create index field_reports_checkin_idx on public.field_reports(checkin_id);
create index field_reports_reviewer_idx on public.field_reports(reviewed_by);

-- ===== Attendance =====
create table public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id) on delete cascade,
  work_date date not null default current_date,
  clock_in timestamptz,
  clock_out timestamptz,
  status text not null default 'present' check (status in ('present','late','absent','half_day','on_leave','holiday')),
  source text not null default 'web' check (source in ('web','mobile','field','manual')),
  in_lat numeric(9,6), in_lng numeric(9,6),
  out_lat numeric(9,6), out_lng numeric(9,6),
  note text,
  edited_by uuid references public.profiles(id) on delete set null,
  worked_minutes integer generated always as (
    case when clock_in is not null and clock_out is not null
      then (extract(epoch from (clock_out - clock_in)) / 60)::integer end) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (employee_id, work_date),
  check (clock_out is null or clock_in is null or clock_out >= clock_in)
);
create index attendance_date_idx on public.attendance_records(work_date);
create index attendance_edited_by_idx on public.attendance_records(edited_by);

-- ===== Leave =====
create table public.leave_types (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null unique,
  days_per_year numeric(5,1) not null default 0,
  paid boolean not null default true,
  requires_approval boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.leave_balances (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id) on delete cascade,
  leave_type_id uuid not null references public.leave_types(id) on delete cascade,
  year integer not null,
  entitled numeric(5,1) not null default 0,
  used numeric(5,1) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (employee_id, leave_type_id, year)
);
create index leave_balances_type_idx on public.leave_balances(leave_type_id);

create table public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id) on delete cascade,
  leave_type_id uuid not null references public.leave_types(id),
  start_date date not null,
  end_date date not null,
  days numeric(5,1) not null default 0,
  reason text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index leave_requests_emp_idx on public.leave_requests(employee_id, status);
create index leave_requests_type_idx on public.leave_requests(leave_type_id);
create index leave_requests_reviewer_idx on public.leave_requests(reviewed_by);
create index leave_requests_dates_idx on public.leave_requests(start_date, end_date);

insert into public.leave_types(code, name, days_per_year, paid) values
  ('annual','Annual Leave',15,true),
  ('sick','Sick Leave',10,true),
  ('maternity','Maternity Leave',84,true),
  ('paternity','Paternity Leave',5,true),
  ('compassionate','Compassionate Leave',5,true),
  ('unpaid','Unpaid Leave',0,false)
on conflict do nothing;

-- ===== Triggers =====
create or replace function private.checkin_before_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t record;
begin
  select latitude, longitude, geofence_radius_m, assigned_to into t from public.field_tasks where id = new.task_id;
  if not found then raise exception 'Task not found'; end if;
  if t.assigned_to <> new.employee_id then raise exception 'Task is not assigned to this employee'; end if;
  new.in_distance_m := null; new.within_geofence := null;
  if t.latitude is not null and t.longitude is not null and new.in_lat is not null and new.in_lng is not null then
    new.in_distance_m := round(private.distance_m(new.in_lat::float8, new.in_lng::float8, t.latitude::float8, t.longitude::float8)::numeric, 1);
    new.within_geofence := new.in_distance_m <= t.geofence_radius_m;
  end if;
  return new;
end $$;

create or replace function private.checkin_after_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.field_tasks
     set status = 'in_progress', started_at = coalesce(started_at, new.checked_in_at)
   where id = new.task_id and status in ('assigned','accepted');
  return new;
end $$;

create or replace function private.field_task_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.assigned_to is distinct from new.assigned_by then
    perform private.notify(new.assigned_to, 'field_task', 'New field task: ' || new.title, new.site_name, '/field/tasks/' || new.id);
  elsif tg_op = 'UPDATE' and new.status = 'completed' and old.status <> 'completed' then
    new.completed_at := coalesce(new.completed_at, now());
    perform private.notify(new.assigned_by, 'field_task', 'Field task completed: ' || new.title, null, '/field/tasks/' || new.id);
  end if;
  return new;
end $$;

create or replace function private.field_report_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t record;
begin
  if new.status = 'submitted' and (tg_op = 'INSERT' or old.status is distinct from 'submitted') then
    new.submitted_at := coalesce(new.submitted_at, now());
    select assigned_by, title into t from public.field_tasks where id = new.task_id;
    perform private.notify(t.assigned_by, 'field_report', 'Field report submitted: ' || new.title, t.title, '/field/reports/' || new.id);
  elsif tg_op = 'UPDATE' and new.status in ('reviewed','rejected') and old.status = 'submitted' then
    new.reviewed_at := coalesce(new.reviewed_at, now());
    perform private.notify(new.employee_id, 'field_report', 'Field report ' || new.status || ': ' || new.title, new.review_note, '/field/reports/' || new.id);
  end if;
  return new;
end $$;

create or replace function private.leave_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.days is null or new.days <= 0 then
    select count(*) into new.days from generate_series(new.start_date, new.end_date, interval '1 day') d
     where extract(isodow from d) < 6;
  end if;
  if tg_op = 'INSERT' and exists (
      select 1 from public.leave_requests r
       where r.employee_id = new.employee_id and r.status in ('pending','approved')
         and r.start_date <= new.end_date and r.end_date >= new.start_date) then
    raise exception 'Leave request overlaps an existing request';
  end if;
  if tg_op = 'UPDATE' and new.status in ('approved','rejected') and old.status = 'pending' then
    new.reviewed_by := coalesce(new.reviewed_by, auth.uid());
    new.reviewed_at := coalesce(new.reviewed_at, now());
  end if;
  return new;
end $$;

create or replace function private.leave_after() returns trigger
language plpgsql security definer set search_path = '' as $$
declare y integer := extract(year from new.start_date)::integer;
begin
  if tg_op = 'INSERT' then
    perform private.notify_roles(array['super_admin','admin','project_manager']::public.app_role[],
      'leave_request', 'New leave request', new.days || ' day(s) from ' || new.start_date, '/hr/leave');
    return new;
  end if;
  if new.status is distinct from old.status then
    if new.status = 'approved' then
      insert into public.leave_balances(employee_id, leave_type_id, year, entitled, used)
      select new.employee_id, new.leave_type_id, y, lt.days_per_year, new.days
        from public.leave_types lt where lt.id = new.leave_type_id
      on conflict (employee_id, leave_type_id, year) do update set used = public.leave_balances.used + excluded.used;
    elsif old.status = 'approved' then
      update public.leave_balances set used = greatest(used - new.days, 0)
       where employee_id = new.employee_id and leave_type_id = new.leave_type_id and year = y;
    end if;
    if new.status in ('approved','rejected') then
      perform private.notify(new.employee_id, 'leave_request', 'Leave request ' || new.status, new.review_note, '/hr/leave');
    end if;
  end if;
  return new;
end $$;

create trigger checkin_before before insert on public.field_checkins for each row execute function private.checkin_before_insert();
create trigger checkin_after after insert on public.field_checkins for each row execute function private.checkin_after_insert();
create trigger field_task_notify_ins after insert on public.field_tasks for each row execute function private.field_task_notify();
create trigger field_task_notify_upd before update on public.field_tasks for each row execute function private.field_task_notify();
create trigger field_report_notify_ins before insert on public.field_reports for each row execute function private.field_report_notify();
create trigger field_report_notify_upd before update on public.field_reports for each row execute function private.field_report_notify();
create trigger leave_before_ins before insert or update on public.leave_requests for each row execute function private.leave_before();
create trigger leave_after_ins after insert or update on public.leave_requests for each row execute function private.leave_after();

create trigger guard_employees before update on public.employees for each row
  execute function private.guard_columns('address,emergency_contact_name,emergency_contact_phone,updated_at','admin');
create trigger guard_field_tasks before update on public.field_tasks for each row
  execute function private.guard_columns('status,started_at,completed_at,updated_at','supervise');
create trigger guard_field_checkins before update on public.field_checkins for each row
  execute function private.guard_columns('checked_out_at,out_lat,out_lng,out_accuracy_m,notes','admin');
create trigger guard_field_reports before update on public.field_reports for each row
  execute function private.guard_columns('title,summary,findings,attachments,status,submitted_at,updated_at','supervise');
create trigger guard_attendance before update on public.attendance_records for each row
  execute function private.guard_columns('clock_out,out_lat,out_lng,note,updated_at','admin');
create trigger guard_leave_requests before update on public.leave_requests for each row
  execute function private.guard_columns('status,reason,start_date,end_date,days,updated_at','supervise');
create trigger guard_employee_requests before update on public.employee_requests for each row
  execute function private.guard_columns('subject,details,payload,status,updated_at','supervise');

do $$ declare t text; begin
  foreach t in array array['employees','employee_requests','field_tasks','field_reports','attendance_records','leave_types','leave_balances','leave_requests'] loop
    execute format('create trigger set_updated_at before update on public.%I for each row execute function private.set_updated_at()', t);
  end loop;
  foreach t in array array['employees','field_tasks','field_reports','attendance_records','leave_types','leave_balances','leave_requests','employee_requests'] loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I for each row execute function private.audit()', t);
  end loop;
end $$;

-- ===== RLS =====
do $$ declare t text; begin
  foreach t in array array['employees','employee_requests','field_tasks','field_checkins','field_reports','attendance_records','leave_types','leave_balances','leave_requests'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon', t);
  end loop;
end $$;

create policy employees_select on public.employees for select to authenticated
  using (profile_id = (select auth.uid()) or private.can_supervise());
create policy employees_insert on public.employees for insert to authenticated with check (private.is_admin_or_above());
create policy employees_update on public.employees for update to authenticated
  using (profile_id = (select auth.uid()) or private.is_admin_or_above())
  with check (profile_id = (select auth.uid()) or private.is_admin_or_above());
create policy employees_delete on public.employees for delete to authenticated using (private.is_admin_or_above());

create policy emp_req_select on public.employee_requests for select to authenticated
  using (employee_id = (select auth.uid()) or private.can_supervise());
create policy emp_req_insert on public.employee_requests for insert to authenticated
  with check (employee_id = (select auth.uid()) and private.is_staff() and status = 'pending');
create policy emp_req_update on public.employee_requests for update to authenticated
  using ((employee_id = (select auth.uid()) and status = 'pending') or private.can_supervise())
  with check ((employee_id = (select auth.uid()) and status in ('pending','cancelled')) or private.can_supervise());
create policy emp_req_delete on public.employee_requests for delete to authenticated using (private.is_admin_or_above());

create policy field_tasks_select on public.field_tasks for select to authenticated
  using (assigned_to = (select auth.uid()) or assigned_by = (select auth.uid()) or private.can_supervise());
create policy field_tasks_insert on public.field_tasks for insert to authenticated
  with check (private.can_supervise() and assigned_by = (select auth.uid()));
create policy field_tasks_update on public.field_tasks for update to authenticated
  using (assigned_to = (select auth.uid()) or private.can_supervise())
  with check (assigned_to = (select auth.uid()) or private.can_supervise());
create policy field_tasks_delete on public.field_tasks for delete to authenticated using (private.is_admin_or_above());

create policy checkins_select on public.field_checkins for select to authenticated
  using (employee_id = (select auth.uid()) or private.can_supervise());
create policy checkins_insert on public.field_checkins for insert to authenticated
  with check (employee_id = (select auth.uid()) and private.is_staff());
create policy checkins_update on public.field_checkins for update to authenticated
  using ((employee_id = (select auth.uid()) and checked_out_at is null) or private.is_admin_or_above())
  with check (employee_id = (select auth.uid()) or private.is_admin_or_above());
create policy checkins_delete on public.field_checkins for delete to authenticated using (private.is_admin_or_above());

create policy reports_select on public.field_reports for select to authenticated
  using (employee_id = (select auth.uid()) or private.can_supervise());
create policy reports_insert on public.field_reports for insert to authenticated
  with check (employee_id = (select auth.uid()) and private.is_staff() and status in ('draft','submitted'));
create policy reports_update on public.field_reports for update to authenticated
  using ((employee_id = (select auth.uid()) and status in ('draft','rejected')) or private.can_supervise())
  with check ((employee_id = (select auth.uid()) and status in ('draft','submitted')) or private.can_supervise());
create policy reports_delete on public.field_reports for delete to authenticated
  using ((employee_id = (select auth.uid()) and status = 'draft') or private.is_admin_or_above());

create policy attendance_select on public.attendance_records for select to authenticated
  using (employee_id = (select auth.uid()) or private.can_supervise());
create policy attendance_insert on public.attendance_records for insert to authenticated
  with check ((employee_id = (select auth.uid()) and private.is_staff() and source <> 'manual') or private.is_admin_or_above());
create policy attendance_update on public.attendance_records for update to authenticated
  using ((employee_id = (select auth.uid()) and clock_out is null) or private.is_admin_or_above())
  with check (employee_id = (select auth.uid()) or private.is_admin_or_above());
create policy attendance_delete on public.attendance_records for delete to authenticated using (private.is_admin_or_above());

create policy leave_types_select on public.leave_types for select to authenticated using (private.is_staff());
create policy leave_types_write on public.leave_types for all to authenticated
  using (private.is_admin_or_above()) with check (private.is_admin_or_above());
create policy leave_balances_select on public.leave_balances for select to authenticated
  using (employee_id = (select auth.uid()) or private.can_supervise());
create policy leave_balances_write on public.leave_balances for all to authenticated
  using (private.is_admin_or_above()) with check (private.is_admin_or_above());
create policy leave_requests_select on public.leave_requests for select to authenticated
  using (employee_id = (select auth.uid()) or private.can_supervise());
create policy leave_requests_insert on public.leave_requests for insert to authenticated
  with check (employee_id = (select auth.uid()) and private.is_staff() and status = 'pending');
create policy leave_requests_update on public.leave_requests for update to authenticated
  using ((employee_id = (select auth.uid()) and status = 'pending')
         or (private.can_supervise() and (employee_id <> (select auth.uid()) or private.is_admin_or_above())))
  with check ((employee_id = (select auth.uid()) and status in ('pending','cancelled'))
         or (private.can_supervise() and (employee_id <> (select auth.uid()) or private.is_admin_or_above())));
create policy leave_requests_delete on public.leave_requests for delete to authenticated using (private.is_admin_or_above());
