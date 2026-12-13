-- Business Resources & Generator: brochures, price lists, forms and the Training Centre.
-- Additive only. Reuses profiles, user_roles, employees, projects, drive_files, notifications, training_courses and training_records.

create or replace function private.br_audience() returns text[]
language sql stable security definer set search_path = '' as $$
  select case coalesce(private.user_role()::text, '')
    when '' then array[]::text[]
    when 'client' then array['client']
    when 'agent' then array['agent']
    else array['staff'] end
$$;

create sequence if not exists public.br_cert_seq start 1001;

-- Reusable templates saved by administrators (the built-in templates live in the app).
create table public.br_templates (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('brochure','price_list','form','course')),
  name text not null check (char_length(name) between 2 and 120),
  description text check (description is null or char_length(description) <= 500),
  config jsonb not null default '{}',
  active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

-- Generated brochures and price lists.
create table public.br_documents (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('brochure','price_list')),
  title text not null check (char_length(title) between 2 and 160),
  template_key text,
  content jsonb not null default '{}',
  status text not null default 'draft' check (status in ('draft','approved','published')),
  audience text[] not null default '{}' check (audience <@ array['client','agent','staff']),
  project_id uuid references public.projects(id) on delete set null,
  drive_file_id uuid references public.drive_files(id) on delete set null,
  version int not null default 1,
  approved_by uuid references public.profiles(id) on delete set null, approved_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

-- Prices that feed the price lists. Only approved prices appear in a price list.
create table public.br_price_items (
  id uuid primary key default gen_random_uuid(),
  category text not null check (char_length(category) between 2 and 60),
  name text not null check (char_length(name) between 2 and 160),
  description text check (description is null or char_length(description) <= 400),
  unit text check (unit is null or char_length(unit) <= 60),
  currency text not null default 'GHS' check (currency in ('GHS','USD','EUR','GBP')),
  amount numeric check (amount is null or amount >= 0),
  status text not null default 'draft' check (status in ('draft','approved')),
  approved_by uuid references public.profiles(id) on delete set null, approved_at timestamptz,
  sort_order int not null default 100,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(), created_at timestamptz not null default now()
);

create table public.br_forms (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 160),
  description text check (description is null or char_length(description) <= 1000),
  template_key text,
  fields jsonb not null default '[]',
  audience text[] not null default '{}' check (audience <@ array['client','agent','staff']),
  requires_approval boolean not null default true,
  route_to text not null default 'none' check (route_to in ('none','enquiries','agent_leads','identity','notify')),
  route_config jsonb not null default '{}',
  published boolean not null default false,
  version int not null default 1,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table public.br_form_submissions (
  id uuid primary key default gen_random_uuid(),
  form_id uuid not null references public.br_forms(id) on delete cascade,
  form_version int not null default 1,
  form_title text not null,
  submitted_by uuid not null references public.profiles(id) on delete cascade,
  data jsonb not null default '{}',
  files jsonb not null default '[]',
  status text not null default 'submitted' check (status in ('submitted','approved','rejected')),
  reviewed_by uuid references public.profiles(id) on delete set null, reviewed_at timestamptz, review_note text check (review_note is null or char_length(review_note) <= 1000),
  routed_to text, routed_ref uuid, routed_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.br_form_submissions (form_id, created_at desc);
create index on public.br_form_submissions (submitted_by);

create table public.br_courses (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 160),
  description text check (description is null or char_length(description) <= 1000),
  audience text[] not null default '{}' check (audience <@ array['client','agent','staff']),
  department text,
  lessons jsonb not null default '[]',
  materials jsonb not null default '[]',
  pass_mark int not null default 70 check (pass_mark between 1 and 100),
  certificate boolean not null default true,
  mandatory boolean not null default false,
  published boolean not null default false,
  hr_course_id uuid references public.training_courses(id) on delete set null,
  version int not null default 1,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

-- Quiz questions, kept apart so learners never receive the answers.
create table public.br_questions (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.br_courses(id) on delete cascade,
  position int not null default 0,
  prompt text not null check (char_length(prompt) between 3 and 500),
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 2 and 6),
  answer int not null check (answer between 0 and 5)
);
create index on public.br_questions (course_id, position);

create table public.br_assignments (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.br_courses(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  assigned_by uuid references public.profiles(id) on delete set null,
  due_on date,
  status text not null default 'assigned' check (status in ('assigned','in_progress','completed','failed')),
  last_lesson int not null default 0,
  score int, attempts int not null default 0,
  completed_at timestamptz, certificate_no text unique,
  course_version int not null default 1,
  created_at timestamptz not null default now(),
  unique (course_id, user_id)
);
create index on public.br_assignments (user_id);

create table public.br_versions (
  id bigint generated always as identity primary key,
  entity text not null check (entity in ('document','form','course')),
  entity_id uuid not null, version int not null,
  snapshot jsonb not null, note text,
  created_by uuid, created_at timestamptz not null default now()
);
create index on public.br_versions (entity, entity_id, version desc);

-- ---------------------------------------------------------------- triggers
create or replace function private.br_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

-- Version history: when the content changes, keep the old content and bump the version.
create or replace function private.br_snapshot() returns trigger language plpgsql security definer set search_path = '' as $$
declare ent text := tg_argv[0]; changed boolean;
begin
  if ent = 'document' then changed := (old.content, old.title) is distinct from (new.content, new.title);
  elsif ent = 'form' then changed := (old.fields, old.title, old.description, old.requires_approval, old.route_to, old.route_config) is distinct from (new.fields, new.title, new.description, new.requires_approval, new.route_to, new.route_config);
  else changed := (old.lessons, old.title, old.description, old.pass_mark) is distinct from (new.lessons, new.title, new.description, new.pass_mark); end if;
  if changed then
    insert into public.br_versions(entity, entity_id, version, snapshot, created_by) values (ent, old.id, old.version, to_jsonb(old), auth.uid());
    new.version := old.version + 1;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger br_documents_snap before update on public.br_documents for each row execute function private.br_snapshot('document');
create trigger br_forms_snap before update on public.br_forms for each row execute function private.br_snapshot('form');
create trigger br_courses_snap before update on public.br_courses for each row execute function private.br_snapshot('course');
create trigger br_templates_touch before update on public.br_templates for each row execute function private.br_touch();

-- A price that is edited by anyone but an administrator goes back to draft; only administrators can approve.
create or replace function private.br_price_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'approved' and not private.is_admin_or_above() then new.status := 'draft'; end if;
  else
    if (old.amount, old.unit, old.currency, old.name) is distinct from (new.amount, new.unit, new.currency, new.name) and not private.is_admin_or_above() then
      new.status := 'draft';
    end if;
    if new.status = 'approved' and old.status <> 'approved' and not private.is_admin_or_above() then
      raise exception 'Only an administrator can approve a price.';
    end if;
  end if;
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status <> 'approved') then new.approved_by := auth.uid(); new.approved_at := now();
  elsif new.status = 'draft' then new.approved_by := null; new.approved_at := null; end if;
  new.updated_by := auth.uid(); new.updated_at := now();
  return new;
end $$;
create trigger br_price_guard before insert or update on public.br_price_items for each row execute function private.br_price_guard();

-- Submissions: check the form is open to this person and the answers are valid.
create or replace function private.br_check_submission() returns trigger language plpgsql security definer set search_path = '' as $$
declare f public.br_forms; fld jsonb; v text; fl jsonb;
begin
  select * into f from public.br_forms where id = new.form_id;
  if not found or (not f.published and not private.is_admin_or_above()) then raise exception 'This form is not available.'; end if;
  if not private.is_admin_or_above() and not (f.audience && private.br_audience()) then raise exception 'This form is not available to you.'; end if;
  if length(new.data::text) > 40000 then raise exception 'The answers are too long.'; end if;
  for fld in select * from jsonb_array_elements(f.fields) loop
    if (fld ->> 'type') in ('heading','note') then continue; end if;
    v := nullif(btrim(coalesce(new.data ->> (fld ->> 'id'), '')), '');
    if (fld ->> 'type') = 'file' then
      select e into fl from jsonb_array_elements(new.files) e where e ->> 'field' = fld ->> 'id' limit 1;
      if coalesce((fld ->> 'required')::boolean, false) and fl is null then raise exception 'Please attach a file for "%".', fld ->> 'label'; end if;
      continue;
    end if;
    if coalesce((fld ->> 'required')::boolean, false) and v is null then raise exception 'Please fill in "%".', fld ->> 'label'; end if;
    if v is not null and (fld ->> 'type') = 'ghana_card' and upper(v) !~ '^GHA-[0-9]{9}-[0-9]$' then raise exception 'The Ghana Card number must look like GHA-000000000-0.'; end if;
    if v is not null and (fld ->> 'type') = 'email' and v !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid email address for "%".', fld ->> 'label'; end if;
  end loop;
  new.form_version := f.version; new.form_title := f.title; new.submitted_by := auth.uid();
  new.status := 'submitted'; new.reviewed_by := null; new.reviewed_at := null; new.routed_to := null; new.routed_ref := null; new.routed_at := null;
  return new;
end $$;
create trigger br_submission_check before insert on public.br_form_submissions for each row execute function private.br_check_submission();

-- Send the answers to the module named by the form.
create or replace function private.br_route(s public.br_form_submissions) returns void language plpgsql security definer set search_path = '' as $$
declare f public.br_forms; fld jsonb; m jsonb := '{}'; ref uuid; p public.profiles; k text; roles public.app_role[];
begin
  select * into f from public.br_forms where id = s.form_id;
  select * into p from public.profiles where id = s.submitted_by;
  for fld in select * from jsonb_array_elements(f.fields) loop
    if nullif(fld ->> 'map', '') is not null and nullif(btrim(s.data ->> (fld ->> 'id')), '') is not null then
      m := m || jsonb_build_object(fld ->> 'map', btrim(s.data ->> (fld ->> 'id')));
    end if;
  end loop;
  if f.route_to = 'enquiries' then
    insert into public.enquiries(name, phone, country, topic, message, email)
    values (left(coalesce(m ->> 'name', p.full_name, 'Portal user'), 120), left(coalesce(m ->> 'phone', p.phone, 'not given'), 40), left(coalesce(m ->> 'country', 'Ghana'), 120),
            left(coalesce(m ->> 'topic', f.title), 80), left(coalesce(m ->> 'message', s.data::text), 2000), left(coalesce(m ->> 'email', p.email), 160))
    returning id into ref;
    update public.br_form_submissions set routed_to = 'enquiries', routed_ref = ref, routed_at = now() where id = s.id;
  elsif f.route_to = 'agent_leads' then
    if exists (select 1 from public.agents where user_id = s.submitted_by) then
      insert into public.agent_leads(agent_id, name, phone, email, interest, notes)
      values (s.submitted_by, left(coalesce(m ->> 'name', 'Lead'), 120), left(m ->> 'phone', 40), left(m ->> 'email', 254), left(coalesce(m ->> 'interest', f.title), 160), left(m ->> 'notes', 1000))
      returning id into ref;
      update public.br_form_submissions set routed_to = 'agent_leads', routed_ref = ref, routed_at = now() where id = s.id;
    end if;
  elsif f.route_to = 'identity' then
    if m ? 'residential_address' then
      insert into public.identity_details(user_id, ghana_card_number, date_of_birth, residential_address, digital_address, nationality, occupation, next_of_kin_name, next_of_kin_relationship, next_of_kin_phone)
      values (s.submitted_by, nullif(upper(m ->> 'ghana_card_number'), ''), nullif(m ->> 'date_of_birth', '')::date, left(m ->> 'residential_address', 300), left(m ->> 'digital_address', 20), left(m ->> 'nationality', 60), left(m ->> 'occupation', 120), left(m ->> 'next_of_kin_name', 120), left(m ->> 'next_of_kin_relationship', 60), left(m ->> 'next_of_kin_phone', 40))
      on conflict (user_id) do update set ghana_card_number = coalesce(excluded.ghana_card_number, public.identity_details.ghana_card_number), date_of_birth = coalesce(excluded.date_of_birth, public.identity_details.date_of_birth),
        residential_address = excluded.residential_address, digital_address = coalesce(excluded.digital_address, public.identity_details.digital_address), nationality = coalesce(excluded.nationality, public.identity_details.nationality),
        occupation = coalesce(excluded.occupation, public.identity_details.occupation), next_of_kin_name = coalesce(excluded.next_of_kin_name, public.identity_details.next_of_kin_name),
        next_of_kin_relationship = coalesce(excluded.next_of_kin_relationship, public.identity_details.next_of_kin_relationship), next_of_kin_phone = coalesce(excluded.next_of_kin_phone, public.identity_details.next_of_kin_phone);
      update public.br_form_submissions set routed_to = 'identity', routed_ref = s.submitted_by, routed_at = now() where id = s.id;
    end if;
  elsif f.route_to = 'notify' then
    select coalesce(array_agg(x::public.app_role), array['admin']::public.app_role[]) into roles from jsonb_array_elements_text(coalesce(f.route_config -> 'roles', '["admin"]'::jsonb)) x
      where x in ('super_admin','admin','project_manager','accountant','support_officer');
    perform private.notify_roles(roles, 'form_routed', f.title || ' from ' || coalesce(p.full_name, p.email), 'Form submission ready for action.', '/admin/resources?tab=forms');
    update public.br_form_submissions set routed_to = 'notify', routed_at = now() where id = s.id;
  end if;
end $$;

create or replace function private.br_submission_after() returns trigger language plpgsql security definer set search_path = '' as $$
declare f public.br_forms; p public.profiles;
begin
  select * into f from public.br_forms where id = new.form_id;
  select * into p from public.profiles where id = new.submitted_by;
  if tg_op = 'INSERT' then
    if f.requires_approval then
      perform private.notify_roles(array['super_admin','admin']::public.app_role[], 'form_submitted', 'New form: ' || f.title, coalesce(p.full_name, p.email) || ' submitted a form for approval.', '/admin/resources?tab=forms');
    else
      perform private.br_route(new);
      if f.route_to = 'none' then perform private.notify_roles(array['super_admin','admin']::public.app_role[], 'form_submitted', 'New form: ' || f.title, coalesce(p.full_name, p.email) || ' submitted a form.', '/admin/resources?tab=forms'); end if;
    end if;
  elsif old.status = 'submitted' and new.status = 'approved' then
    perform private.br_route(new);
    perform private.notify(new.submitted_by, 'form_approved', 'Your form was approved', f.title, null);
  elsif old.status = 'submitted' and new.status = 'rejected' then
    perform private.notify(new.submitted_by, 'form_rejected', 'Your form was not approved', coalesce(new.review_note, f.title), null);
  end if;
  return null;
end $$;
create trigger br_submission_after after insert or update of status on public.br_form_submissions for each row execute function private.br_submission_after();

-- Reviewers may only change the decision columns.
create or replace function private.br_submission_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (old.status, old.review_note, old.reviewed_by) is not distinct from (new.status, new.review_note, new.reviewed_by) then return new; end if; -- routing columns only
  if not private.is_admin_or_above() then raise exception 'Not allowed.'; end if;
  if (old.form_id, old.submitted_by, old.data, old.files, old.form_title) is distinct from (new.form_id, new.submitted_by, new.data, new.files, new.form_title) then raise exception 'Submitted answers cannot be changed.'; end if;
  if old.status <> 'submitted' then raise exception 'This submission has already been reviewed.'; end if;
  if new.status <> old.status then new.reviewed_by := auth.uid(); new.reviewed_at := now(); end if;
  return new;
end $$;
create trigger br_submission_guard before update on public.br_form_submissions for each row execute function private.br_submission_guard();

-- ---------------------------------------------------------------- Training RPCs
create or replace function public.br_assign(p_course uuid, p_users uuid[], p_due date default null) returns int
language plpgsql security definer set search_path = '' as $$
declare c public.br_courses; n int := 0; u uuid;
begin
  if not private.is_admin_or_above() then raise exception 'Only administrators can assign courses.'; end if;
  select * into c from public.br_courses where id = p_course;
  if not found then raise exception 'Course not found.'; end if;
  foreach u in array coalesce(p_users, array[]::uuid[]) loop
    insert into public.br_assignments(course_id, user_id, assigned_by, due_on, course_version) values (p_course, u, auth.uid(), p_due, c.version)
    on conflict (course_id, user_id) do nothing;
    if found then n := n + 1; perform private.notify(u, 'course_assigned', 'New training: ' || c.title, case when p_due is not null then 'Due ' || p_due else null end, null); end if;
  end loop;
  return n;
end $$;

create or replace function public.br_learner_questions(p_assignment uuid) returns table(id uuid, "position" int, prompt text, options jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.br_assignments a where a.id = p_assignment and a.user_id = auth.uid()) then raise exception 'Not allowed.'; end if;
  return query select q.id, q.position, q.prompt, q.options from public.br_questions q join public.br_assignments a on a.course_id = q.course_id where a.id = p_assignment order by q.position, q.id;
end $$;

create or replace function public.br_set_progress(p_assignment uuid, p_lesson int) returns void
language sql security definer set search_path = '' as $$
  update public.br_assignments set last_lesson = greatest(last_lesson, p_lesson), status = case when status in ('assigned') then 'in_progress' else status end
  where id = p_assignment and user_id = auth.uid() and status <> 'completed'
$$;

create or replace function public.br_grade(p_assignment uuid, p_answers int[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.br_assignments; c public.br_courses; total int; right_n int := 0; sc int; passed boolean; cert text; q record; i int := 0; emp uuid; hc uuid;
begin
  select * into a from public.br_assignments where id = p_assignment and user_id = auth.uid();
  if not found then raise exception 'Not allowed.'; end if;
  if a.status = 'completed' then raise exception 'You have already completed this course.'; end if;
  select * into c from public.br_courses where id = a.course_id;
  select count(*) into total from public.br_questions where course_id = a.course_id;
  for q in select * from public.br_questions where course_id = a.course_id order by position, id loop
    i := i + 1;
    if p_answers is not null and i <= array_length(p_answers, 1) and p_answers[i] = q.answer then right_n := right_n + 1; end if;
  end loop;
  sc := case when total = 0 then 100 else round(100.0 * right_n / total) end;
  passed := sc >= c.pass_mark;
  if passed and c.certificate then cert := 'EUA-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.br_cert_seq')::text, 5, '0'); end if;
  update public.br_assignments set attempts = attempts + 1, score = sc, status = case when passed then 'completed' else 'failed' end,
    completed_at = case when passed then now() else null end, certificate_no = coalesce(cert, certificate_no) where id = a.id;
  if passed then
    select id into emp from public.employees where profile_id = auth.uid();
    if emp is not null then
      hc := c.hr_course_id;
      if hc is null then
        insert into public.training_courses(title, provider, mandatory, active) values (left(c.title, 160), 'EU-AFRIC Training Centre', c.mandatory, true) returning id into hc;
        update public.br_courses set hr_course_id = hc where id = c.id;
      end if;
      insert into public.training_records(employee_id, course_id, completed_on, status, score, note) values (emp, hc, current_date, 'completed', sc, left('Certificate ' || coalesce(cert, 'n/a'), 500));
    end if;
    perform private.notify(auth.uid(), 'course_completed', 'You passed: ' || c.title, case when cert is not null then 'Certificate ' || cert else null end, null);
  end if;
  return jsonb_build_object('score', sc, 'passed', passed, 'pass_mark', c.pass_mark, 'certificate_no', cert, 'correct', right_n, 'total', total);
end $$;

revoke all on function public.br_assign(uuid, uuid[], date), public.br_learner_questions(uuid), public.br_set_progress(uuid, int), public.br_grade(uuid, int[]) from public, anon;
grant execute on function public.br_assign(uuid, uuid[], date), public.br_learner_questions(uuid), public.br_set_progress(uuid, int), public.br_grade(uuid, int[]) to authenticated;

-- ---------------------------------------------------------------- RLS
alter table public.br_templates enable row level security;
alter table public.br_documents enable row level security;
alter table public.br_price_items enable row level security;
alter table public.br_forms enable row level security;
alter table public.br_form_submissions enable row level security;
alter table public.br_courses enable row level security;
alter table public.br_questions enable row level security;
alter table public.br_assignments enable row level security;
alter table public.br_versions enable row level security;
revoke all on public.br_templates, public.br_documents, public.br_price_items, public.br_forms, public.br_form_submissions, public.br_courses, public.br_questions, public.br_assignments, public.br_versions from anon;

create policy br_templates_read on public.br_templates for select to authenticated using (private.is_staff());
create policy br_templates_write on public.br_templates for all to authenticated using (private.is_admin_or_above()) with check (private.is_admin_or_above());

create policy br_documents_read on public.br_documents for select to authenticated using (private.is_admin_or_above() or (status = 'published' and audience && private.br_audience()));
create policy br_documents_write on public.br_documents for all to authenticated using (private.is_admin_or_above()) with check (private.is_admin_or_above());

create policy br_price_read on public.br_price_items for select to authenticated using (private.is_staff() or status = 'approved');
create policy br_price_write on public.br_price_items for all to authenticated
  using (private.has_role('super_admin','admin','accountant')) with check (private.has_role('super_admin','admin','accountant'));

create policy br_forms_read on public.br_forms for select to authenticated using (private.is_admin_or_above() or (published and audience && private.br_audience()));
create policy br_forms_write on public.br_forms for all to authenticated using (private.is_admin_or_above()) with check (private.is_admin_or_above());

create policy br_sub_read on public.br_form_submissions for select to authenticated using (submitted_by = (select auth.uid()) or private.is_admin_or_above());
create policy br_sub_insert on public.br_form_submissions for insert to authenticated with check (submitted_by = (select auth.uid()));
create policy br_sub_review on public.br_form_submissions for update to authenticated using (private.is_admin_or_above()) with check (private.is_admin_or_above());
create policy br_sub_delete on public.br_form_submissions for delete to authenticated using (private.is_admin());

create policy br_courses_read on public.br_courses for select to authenticated using (
  private.is_admin_or_above() or exists (select 1 from public.br_assignments a where a.course_id = br_courses.id and a.user_id = (select auth.uid())) or (published and audience && private.br_audience()));
create policy br_courses_write on public.br_courses for all to authenticated using (private.is_admin_or_above()) with check (private.is_admin_or_above());

create policy br_questions_admin on public.br_questions for all to authenticated using (private.is_admin_or_above()) with check (private.is_admin_or_above());

create policy br_assign_read on public.br_assignments for select to authenticated using (user_id = (select auth.uid()) or private.is_admin_or_above());
create policy br_assign_write on public.br_assignments for all to authenticated using (private.is_admin_or_above()) with check (private.is_admin_or_above());

create policy br_versions_read on public.br_versions for select to authenticated using (private.is_admin_or_above());

-- ---------------------------------------------------------------- storage
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('business-resources', 'business-resources', false, 20971520, array['application/pdf','image/jpeg','image/png','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.presentationml.presentation'])
on conflict (id) do nothing;
-- forms/<user id>/... : the person uploads, they and administrators read.  training/... and brochures/... : administrators upload, signed-in users read.
create policy br_files_insert on storage.objects for insert to authenticated with check (bucket_id = 'business-resources' and (
  ((storage.foldername(name))[1] = 'forms' and (storage.foldername(name))[2] = (select auth.uid())::text) or private.is_admin_or_above()));
create policy br_files_read on storage.objects for select to authenticated using (bucket_id = 'business-resources' and (
  (storage.foldername(name))[1] in ('training','brochures') or ((storage.foldername(name))[1] = 'forms' and (storage.foldername(name))[2] = (select auth.uid())::text) or private.is_admin_or_above()));
create policy br_files_delete on storage.objects for delete to authenticated using (bucket_id = 'business-resources' and private.is_admin_or_above());

-- ---------------------------------------------------------------- starter prices (approved website figures)
insert into public.br_price_items (category, name, description, unit, currency, amount, status, sort_order) values
 ('Teacher Dabre Housing', '2 bedroom house, 15-year plan', 'Rent, pay and own. Monthly payment.', 'per month', 'GHS', 1667, 'approved', 10),
 ('Teacher Dabre Housing', '3 bedroom house, 15-year plan', 'Rent, pay and own. Monthly payment.', 'per month', 'GHS', 2000, 'approved', 20),
 ('Solar Village (proposed project, estimate)', '2 bedroom home', 'Estimate only', 'per home', 'USD', 121596.13, 'approved', 10),
 ('Solar Village (proposed project, estimate)', '3 bedroom home', 'Estimate only', 'per home', 'USD', 143300.63, 'approved', 20),
 ('Solar Village (proposed project, estimate)', '4 bedroom home', 'Estimate only', 'per home', 'USD', 160132.24, 'approved', 30),
 ('Block factory', 'Solid and hollow blocks (5-inch to 9-inch) and glass blocks', 'Block prices are given in a written quote', null, 'GHS', null, 'approved', 10);
