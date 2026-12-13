-- HR extended: recruitment, onboarding/offboarding, contracts, history, personnel files, shifts, timesheets,
-- appraisals and KPIs, training, disciplinary and grievance cases, workforce analytics. Builds on public.employees.

create or replace function private.manages(p_emp uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.employees e where e.id = p_emp and e.manager_id = private.my_employee())
$$;

-- ------------------------------------------------------------ recruitment
create table public.job_openings (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  department text check (department is null or char_length(department) <= 80),
  location text check (location is null or char_length(location) <= 120),
  employment_type text not null default 'full_time' check (employment_type in ('full_time','part_time','contract','intern','field_agent')),
  description text check (description is null or char_length(description) <= 4000),
  openings int not null default 1 check (openings between 1 and 100),
  status text not null default 'open' check (status in ('draft','open','closed')),
  closes_on date,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create table public.applicants (
  id uuid primary key default gen_random_uuid(),
  opening_id uuid not null references public.job_openings(id) on delete cascade,
  full_name text not null check (char_length(btrim(full_name)) between 1 and 160),
  email text check (email is null or char_length(email) <= 254),
  phone text check (phone is null or char_length(phone) <= 40),
  stage text not null default 'applied' check (stage in ('applied','screening','interview','offer','hired','rejected')),
  rating int check (rating between 1 and 5),
  source text check (source is null or char_length(source) <= 80),
  expected_salary numeric(14,2),
  interview_at timestamptz,
  notes text check (notes is null or char_length(notes) <= 2000),
  cv_path text check (cv_path is null or char_length(cv_path) <= 400),
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------ employment records
create table public.employment_contracts (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  kind text not null check (kind in ('permanent','fixed_term','probation','internship','casual')),
  start_on date not null, end_on date, probation_end date,
  position text check (position is null or char_length(position) <= 120),
  notes text check (notes is null or char_length(notes) <= 1000),
  file_path text check (file_path is null or char_length(file_path) <= 400),
  status text not null default 'active' check (status in ('active','expired','terminated')),
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  check (end_on is null or end_on >= start_on)
);
create table public.employment_history (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  event text not null check (event in ('hired','confirmed','promotion','transfer','salary_change','contract_change','disciplinary','exit','other')),
  effective_on date not null default current_date,
  details text check (details is null or char_length(details) <= 1000),
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create table public.employee_files (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  category text not null default 'other' check (category in ('id','certificate','contract','tax','medical','reference','other')),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  storage_path text not null check (char_length(storage_path) <= 400),
  file_name text not null check (char_length(file_name) <= 200),
  expires_on date,
  confidential boolean not null default true,
  uploaded_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('hr-files', 'hr-files', false, 15728640, array['application/pdf','image/jpeg','image/png','application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do nothing;
create policy hr_files_admin on storage.objects for all to authenticated
  using (bucket_id = 'hr-files' and private.is_admin_or_above()) with check (bucket_id = 'hr-files' and private.is_admin_or_above());
create policy hr_files_own on storage.objects for select to authenticated
  using (bucket_id = 'hr-files' and (storage.foldername(name))[1] = private.my_employee()::text
         and exists (select 1 from public.employee_files f where f.storage_path = name and not f.confidential));

-- ------------------------------------------------------------ onboarding / offboarding
create table public.hr_checklists (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  kind text not null check (kind in ('onboarding','offboarding')),
  item text not null check (char_length(btrim(item)) between 1 and 200),
  due_on date,
  done boolean not null default false,
  done_by uuid references auth.users(id) on delete set null,
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create or replace function public.start_checklist(p_emp uuid, p_kind text) returns int
language plpgsql security definer set search_path = '' as $$
declare items text[]; i text; n int := 0;
begin
  if not private.is_admin_or_above() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if exists (select 1 from public.hr_checklists where employee_id = p_emp and kind = p_kind) then raise exception 'This checklist already exists'; end if;
  items := case when p_kind = 'onboarding' then array['Signed contract on file','Copy of ID and certificates collected','TIN and SSNIT numbers recorded','Bank details recorded for payroll','Pay profile set up','Staff account and access created','Equipment and tools issued','Orientation and safety briefing','Probation review date set']
    else array['Resignation or termination letter received','Handover notes completed','Equipment and keys returned','Accounts and access removed','Outstanding loan or advance settled','Final pay and leave payout calculated','Exit interview held','Certificate of service issued'] end;
  foreach i in array items loop insert into public.hr_checklists(employee_id, kind, item, due_on) values (p_emp, p_kind, i, current_date + 14); n := n + 1; end loop;
  return n;
end $$;

create or replace function public.offboard_employee(p_emp uuid, p_last_day date, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin_or_above() then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.employees set status = 'terminated' where id = p_emp;
  update public.pay_profiles set ends_on = p_last_day where employee_id = p_emp;
  update public.employment_contracts set status = 'terminated', end_on = coalesce(end_on, p_last_day) where employee_id = p_emp and status = 'active';
  insert into public.employment_history(employee_id, event, effective_on, details) values (p_emp, 'exit', p_last_day, left(p_reason, 1000));
  if not exists (select 1 from public.hr_checklists where employee_id = p_emp and kind = 'offboarding') then perform public.start_checklist(p_emp, 'offboarding'); end if;
end $$;

-- ------------------------------------------------------------ shifts and timesheets
create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  start_time time not null, end_time time not null,
  active boolean not null default true
);
insert into public.shifts(name, start_time, end_time) values ('Day','08:30','17:00'), ('Early','06:00','14:00'), ('Late','14:00','22:00');
create table public.shift_assignments (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_date date not null,
  shift_id uuid not null references public.shifts(id) on delete restrict,
  note text check (note is null or char_length(note) <= 200),
  unique (employee_id, work_date)
);
create table public.timesheets (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  week_start date not null check (extract(isodow from week_start) = 1),
  regular_hours numeric(5,2) not null default 0 check (regular_hours between 0 and 168),
  overtime_hours numeric(5,2) not null default 0 check (overtime_hours between 0 and 100),
  note text check (note is null or char_length(note) <= 500),
  status text not null default 'submitted' check (status in ('submitted','approved','rejected')),
  decided_by uuid references auth.users(id) on delete set null, decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (employee_id, week_start)
);
create or replace function public.timesheet_prefill(p_week date) returns table(regular numeric, overtime numeric)
language plpgsql stable security definer set search_path = '' as $$
declare emp uuid := private.my_employee(); mins numeric;
begin
  select coalesce(sum(worked_minutes), 0) into mins from public.attendance_records where employee_id = emp and work_date between p_week and p_week + 6;
  return query select round(least(mins / 60, 40), 2), round(greatest(mins / 60 - 40, 0), 2);
end $$;
create or replace function public.submit_timesheet(p_week date, p_regular numeric, p_overtime numeric, p_note text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare emp uuid := private.my_employee(); tid uuid; ex public.timesheets;
begin
  if emp is null then raise exception 'Only staff can submit timesheets' using errcode = '42501'; end if;
  select * into ex from public.timesheets where employee_id = emp and week_start = p_week;
  if ex.id is not null and ex.status = 'approved' then raise exception 'This week is already approved'; end if;
  insert into public.timesheets(employee_id, week_start, regular_hours, overtime_hours, note) values (emp, p_week, p_regular, p_overtime, left(p_note, 500))
  on conflict (employee_id, week_start) do update set regular_hours = excluded.regular_hours, overtime_hours = excluded.overtime_hours, note = excluded.note, status = 'submitted', decided_by = null, decided_at = null
  returning id into tid;
  return tid;
end $$;
create or replace function public.decide_timesheet(p_id uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.timesheets;
begin
  select * into t from public.timesheets where id = p_id for update;
  if t.id is null or t.status <> 'submitted' then raise exception 'Already decided'; end if;
  if not (private.is_admin_or_above() or private.manages(t.employee_id)) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if t.employee_id = private.my_employee() and not private.has_role('super_admin') then raise exception 'You cannot approve your own timesheet' using errcode = '42501'; end if;
  update public.timesheets set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now() where id = p_id;
  if p_approve and t.overtime_hours > 0 then
    insert into public.payroll_inputs(employee_id, period_month, kind, description, hours, multiplier, status, requested_by, decided_by)
    values (t.employee_id, date_trunc('month', t.week_start + 6)::date, 'overtime', 'Week of ' || to_char(t.week_start, 'DD Mon'), t.overtime_hours, 1.5, 'approved', auth.uid(), auth.uid());
  end if;
end $$;

-- ------------------------------------------------------------ performance
create table public.appraisal_cycles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  period_start date not null, period_end date not null,
  status text not null default 'open' check (status in ('open','closed')),
  created_at timestamptz not null default now(),
  check (period_end >= period_start)
);
create table public.kpis (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  cycle_id uuid not null references public.appraisal_cycles(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  target numeric(14,2) not null check (target > 0),
  actual numeric(14,2) not null default 0 check (actual >= 0),
  unit text check (unit is null or char_length(unit) <= 30),
  weight numeric(5,2) not null default 1 check (weight > 0),
  note text check (note is null or char_length(note) <= 500)
);
create table public.appraisals (
  id uuid primary key default gen_random_uuid(),
  cycle_id uuid not null references public.appraisal_cycles(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  reviewer_id uuid references public.employees(id) on delete set null,
  self_score int check (self_score between 1 and 5), self_comment text check (self_comment is null or char_length(self_comment) <= 2000),
  manager_score int check (manager_score between 1 and 5), manager_comment text check (manager_comment is null or char_length(manager_comment) <= 2000),
  status text not null default 'draft' check (status in ('draft','self_done','reviewed','acknowledged')),
  created_at timestamptz not null default now(),
  unique (cycle_id, employee_id)
);
create or replace function public.open_appraisal_cycle(p_name text, p_start date, p_end date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare cid uuid;
begin
  if not private.is_admin_or_above() then raise exception 'Not allowed' using errcode = '42501'; end if;
  insert into public.appraisal_cycles(name, period_start, period_end) values (btrim(p_name), p_start, p_end) returning id into cid;
  insert into public.appraisals(cycle_id, employee_id, reviewer_id) select cid, e.id, e.manager_id from public.employees e where e.status in ('active','on_leave');
  insert into public.notifications(user_id, type, title, body, link) select e.profile_id, 'appraisal', 'Appraisal open: ' || btrim(p_name), 'Please complete your self-review', '/admin/me?tab=perf' from public.employees e where e.status in ('active','on_leave') and e.profile_id is not null;
  return cid;
end $$;
create or replace function public.appraisal_self(p_id uuid, p_score int, p_comment text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.appraisals set self_score = p_score, self_comment = left(p_comment, 2000), status = 'self_done' where id = p_id and employee_id = private.my_employee() and status in ('draft','self_done');
  if not found then raise exception 'Cannot update this appraisal'; end if;
end $$;
create or replace function public.appraisal_review(p_id uuid, p_score int, p_comment text) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.appraisals;
begin
  select * into a from public.appraisals where id = p_id for update;
  if a.id is null or a.status not in ('self_done','draft','reviewed') then raise exception 'Cannot review'; end if;
  if not (private.is_admin_or_above() or a.reviewer_id = private.my_employee()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if a.employee_id = private.my_employee() and not private.has_role('super_admin') then raise exception 'You cannot review yourself' using errcode = '42501'; end if;
  update public.appraisals set manager_score = p_score, manager_comment = left(p_comment, 2000), status = 'reviewed' where id = p_id;
end $$;
create or replace function public.appraisal_ack(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.appraisals set status = 'acknowledged' where id = p_id and employee_id = private.my_employee() and status = 'reviewed';
  if not found then raise exception 'Nothing to acknowledge'; end if;
end $$;

-- ------------------------------------------------------------ training
create table public.training_courses (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  provider text check (provider is null or char_length(provider) <= 120),
  hours numeric(6,1), cost numeric(14,2) check (cost is null or cost >= 0),
  mandatory boolean not null default false,
  active boolean not null default true
);
create table public.training_records (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  course_id uuid not null references public.training_courses(id) on delete restrict,
  scheduled_on date, completed_on date,
  status text not null default 'planned' check (status in ('planned','completed','cancelled','failed')),
  score numeric(5,2), expires_on date,
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------ disciplinary and grievances
create table public.hr_cases (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('disciplinary','grievance')),
  employee_id uuid not null references public.employees(id) on delete cascade,
  summary text not null check (char_length(btrim(summary)) between 1 and 200),
  details text check (details is null or char_length(details) <= 4000),
  severity text not null default 'low' check (severity in ('low','medium','high')),
  status text not null default 'open' check (status in ('open','investigating','resolved','closed','appealed')),
  outcome text check (outcome is null or char_length(outcome) <= 1000),
  action text check (action is null or char_length(action) <= 200),
  raised_by uuid references auth.users(id) on delete set null default auth.uid(),
  handled_by uuid references auth.users(id) on delete set null,
  opened_on date not null default current_date, closed_on date,
  created_at timestamptz not null default now()
);
create or replace function public.raise_grievance(p_summary text, p_details text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare emp uuid := private.my_employee(); cid uuid;
begin
  if emp is null then raise exception 'Only staff can raise a grievance' using errcode = '42501'; end if;
  insert into public.hr_cases(kind, employee_id, summary, details, raised_by) values ('grievance', emp, left(btrim(p_summary), 200), left(p_details, 4000), auth.uid()) returning id into cid;
  perform private.notify_roles(array['super_admin','admin']::public.app_role[], 'hr', 'A grievance was raised', null, '/admin/people?tab=cases');
  return cid;
end $$;

-- ------------------------------------------------------------ analytics
create or replace function public.hr_analytics() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if not private.is_admin_or_above() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select jsonb_build_object(
    'headcount', (select count(*) from public.employees where status in ('active','on_leave')),
    'by_department', (select coalesce(jsonb_agg(jsonb_build_object('label', coalesce(department, 'Unassigned'), 'n', n)), '[]'::jsonb) from (select department, count(*) n from public.employees where status in ('active','on_leave') group by 1 order by 2 desc) x),
    'by_type', (select coalesce(jsonb_agg(jsonb_build_object('label', employment_type, 'n', n)), '[]'::jsonb) from (select employment_type, count(*) n from public.employees where status in ('active','on_leave') group by 1) x),
    'hires_12m', (select count(*) from public.employees where hire_date >= current_date - 365),
    'exits_12m', (select count(*) from public.employment_history where event = 'exit' and effective_on >= current_date - 365),
    'avg_tenure_years', (select coalesce(round(avg((current_date - hire_date) / 365.25)::numeric, 1), 0) from public.employees where status in ('active','on_leave') and hire_date is not null),
    'leave_days_ytd', (select coalesce(sum(days), 0) from public.leave_requests where status = 'approved' and extract(year from start_date) = extract(year from current_date)),
    'absent_days_ytd', (select count(*) from public.attendance_records where status = 'absent' and extract(year from work_date) = extract(year from current_date)),
    'late_days_ytd', (select count(*) from public.attendance_records where status = 'late' and extract(year from work_date) = extract(year from current_date)),
    'open_vacancies', (select coalesce(sum(openings), 0) from public.job_openings where status = 'open'),
    'applicants', (select coalesce(jsonb_agg(jsonb_build_object('label', stage, 'n', n)), '[]'::jsonb) from (select stage, count(*) n from public.applicants group by 1) x),
    'training_done_pct', (select coalesce(round(100.0 * count(*) filter (where status = 'completed') / nullif(count(*) filter (where status <> 'cancelled'), 0)), 0) from public.training_records),
    'avg_appraisal', (select coalesce(round(avg(manager_score)::numeric, 2), 0) from public.appraisals where manager_score is not null),
    'open_cases', (select count(*) from public.hr_cases where status in ('open','investigating','appealed')),
    'payroll_trend', (select coalesce(jsonb_agg(jsonb_build_object('label', to_char(period_month, 'Mon YY'), 'gross', gross, 'employer_cost', employer_cost) order by period_month), '[]'::jsonb) from (select * from public.payroll_runs where status in ('approved','paid') order by period_month desc limit 6) x),
    'contracts_expiring', (select count(*) from public.employment_contracts where status = 'active' and end_on between current_date and current_date + 60)
  ) into r;
  return r;
end $$;

-- ------------------------------------------------------------ security
do $$ declare t text; begin
  foreach t in array array['job_openings','applicants','employment_contracts','employment_history','employee_files','hr_checklists','shifts','shift_assignments','timesheets','appraisal_cycles','kpis','appraisals','training_courses','training_records','hr_cases'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.audit()', 'audit_' || t, t);
  end loop;
  -- admin full control
  foreach t in array array['job_openings','applicants','employment_contracts','employment_history','employee_files','hr_checklists','shifts','shift_assignments','appraisal_cycles','kpis','training_courses','training_records','hr_cases','appraisals','timesheets'] loop
    execute format('grant insert, update, delete on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for all to authenticated using (private.is_admin_or_above()) with check (private.is_admin_or_above())', t || '_admin', t);
  end loop;
  -- what each person may read
  foreach t in array array['employment_contracts','employment_history','hr_checklists','kpis','training_records'] loop
    execute format('create policy %I on public.%I for select to authenticated using (employee_id = private.my_employee() or private.manages(employee_id))', t || '_own', t);
  end loop;
end $$;
create policy employee_files_own on public.employee_files for select to authenticated using (employee_id = private.my_employee() and not confidential);
create policy shifts_sel on public.shifts for select to authenticated using (private.is_staff());
create policy shift_assign_own on public.shift_assignments for select to authenticated using (employee_id = private.my_employee() or private.manages(employee_id));
create policy timesheets_own on public.timesheets for select to authenticated using (employee_id = private.my_employee() or private.manages(employee_id));
create policy cycles_sel on public.appraisal_cycles for select to authenticated using (private.is_staff());
create policy appraisals_own on public.appraisals for select to authenticated using (employee_id = private.my_employee() or reviewer_id = private.my_employee());
create policy courses_sel on public.training_courses for select to authenticated using (private.is_staff());
create policy cases_own on public.hr_cases for select to authenticated using (
  (kind = 'grievance' and raised_by = auth.uid()) or (kind = 'disciplinary' and employee_id = private.my_employee() and status in ('resolved','closed')));
-- KPI actuals may be updated by the employee's manager
create policy kpis_mgr_upd on public.kpis for update to authenticated using (private.manages(employee_id)) with check (private.manages(employee_id));
grant update on public.kpis to authenticated;
