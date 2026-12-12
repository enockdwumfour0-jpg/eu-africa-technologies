-- 017: workflow automation (runs, steps, failures) and the AI assistant / analyst.
-- Already applied to the live project on 10 Dec 2026; kept here so the repo matches the database.

-- ===== Workflows =====
create table public.workflows (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  trigger_type text not null default 'manual' check (trigger_type in ('manual','schedule','event','webhook')),
  trigger_config jsonb not null default '{}'::jsonb,
  definition jsonb not null default '{"steps":[]}'::jsonb,
  enabled boolean not null default false,
  version integer not null default 1,
  max_retries integer not null default 3 check (max_retries >= 0),
  retry_backoff_seconds integer not null default 60 check (retry_backoff_seconds >= 0),
  on_failure text not null default 'notify' check (on_failure in ('notify','retry','stop')),
  created_by uuid references public.profiles(id) on delete set null,
  last_run_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index workflows_creator_idx on public.workflows(created_by);

create table public.workflow_runs (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued','running','succeeded','failed','cancelled','retrying')),
  trigger_source text not null default 'manual' check (trigger_source in ('manual','schedule','event','webhook','retry')),
  triggered_by uuid references public.profiles(id) on delete set null,
  attempt integer not null default 1,
  input jsonb not null default '{}'::jsonb,
  output jsonb,
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
create index workflow_runs_wf_idx on public.workflow_runs(workflow_id, created_at desc);
create index workflow_runs_status_idx on public.workflow_runs(status) where status in ('queued','running','retrying');
create index workflow_runs_trigger_idx on public.workflow_runs(triggered_by);

create table public.workflow_run_steps (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.workflow_runs(id) on delete cascade,
  step_key text not null,
  step_index integer not null,
  status text not null default 'pending' check (status in ('pending','running','succeeded','failed','skipped')),
  input jsonb,
  output jsonb,
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  unique (run_id, step_index)
);

create table public.workflow_failures (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.workflow_runs(id) on delete cascade,
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  step_key text,
  error_message text not null,
  error_details jsonb not null default '{}'::jsonb,
  retry_count integer not null default 0,
  next_retry_at timestamptz,
  status text not null default 'open' check (status in ('open','retrying','resolved','ignored')),
  resolved_by uuid references public.profiles(id) on delete set null,
  resolved_at timestamptz,
  resolution_note text,
  created_at timestamptz not null default now()
);
create index workflow_failures_run_idx on public.workflow_failures(run_id);
create index workflow_failures_wf_idx on public.workflow_failures(workflow_id, status);
create index workflow_failures_resolver_idx on public.workflow_failures(resolved_by);

create or replace function private.workflow_run_after() returns trigger
language plpgsql security definer set search_path = '' as $$
declare wf record;
begin
  if new.status in ('succeeded','failed','cancelled') and new.finished_at is null then
    update public.workflow_runs set finished_at = now() where id = new.id;
  end if;
  update public.workflows set last_run_at = coalesce(new.started_at, new.created_at) where id = new.workflow_id;
  if new.status = 'failed' and (tg_op = 'INSERT' or old.status is distinct from 'failed') then
    select name, max_retries, retry_backoff_seconds, on_failure into wf from public.workflows where id = new.workflow_id;
    if not exists (select 1 from public.workflow_failures where run_id = new.id) then
      insert into public.workflow_failures(run_id, workflow_id, error_message, retry_count, next_retry_at)
      values (new.id, new.workflow_id, coalesce(new.error, 'Unknown error'), new.attempt - 1,
              case when wf.on_failure = 'retry' and new.attempt <= wf.max_retries
                   then now() + make_interval(secs => wf.retry_backoff_seconds * new.attempt) end);
    end if;
    perform private.notify_roles(array['super_admin','admin']::public.app_role[],
      'workflow_failed', 'Workflow failed: ' || wf.name, left(coalesce(new.error, ''), 300), '/workflows/runs/' || new.id);
  end if;
  return new;
end $$;
create trigger workflow_run_after after insert or update on public.workflow_runs for each row execute function private.workflow_run_after();

create or replace function public.start_workflow(p_workflow uuid, p_input jsonb default '{}'::jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare rid uuid; wf record;
begin
  if not private.can_supervise() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select id, enabled into wf from public.workflows where id = p_workflow;
  if not found then raise exception 'Workflow not found'; end if;
  if not wf.enabled then raise exception 'Workflow is disabled'; end if;
  insert into public.workflow_runs(workflow_id, trigger_source, triggered_by, input)
  values (p_workflow, 'manual', auth.uid(), coalesce(p_input, '{}'::jsonb)) returning id into rid;
  return rid;
end $$;

create or replace function public.retry_workflow_failure(p_failure uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare f record; r record; rid uuid;
begin
  if not private.is_admin_or_above() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into f from public.workflow_failures where id = p_failure;
  if not found then raise exception 'Failure not found'; end if;
  select * into r from public.workflow_runs where id = f.run_id;
  insert into public.workflow_runs(workflow_id, trigger_source, triggered_by, attempt, input)
  values (f.workflow_id, 'retry', auth.uid(), r.attempt + 1, r.input) returning id into rid;
  update public.workflow_failures set status = 'retrying', retry_count = retry_count + 1, next_retry_at = null where id = p_failure;
  return rid;
end $$;

-- ===== AI assistant / analyst =====
create table public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null default 'New conversation',
  context jsonb not null default '{}'::jsonb,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ai_conversations_user_idx on public.ai_conversations(user_id, updated_at desc);

create table public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  role text not null check (role in ('user','assistant','system','tool')),
  content text not null default '',
  tool_calls jsonb,
  model text,
  tokens_in integer,
  tokens_out integer,
  status text not null default 'ok' check (status in ('ok','blocked','error')),
  blocked_reason text,
  created_at timestamptz not null default now()
);
create index ai_messages_conv_idx on public.ai_messages(conversation_id, created_at);

create table public.ai_permission_rules (
  id uuid primary key default gen_random_uuid(),
  role public.app_role not null,
  capability text not null,
  allowed boolean not null default false,
  scope text not null default 'own' check (scope in ('own','team','all')),
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (role, capability)
);
create index ai_rules_updater_idx on public.ai_permission_rules(updated_by);

create table public.ai_permission_denials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  conversation_id uuid references public.ai_conversations(id) on delete set null,
  capability text not null,
  requested_action text,
  reason text,
  created_at timestamptz not null default now()
);
create index ai_denials_user_idx on public.ai_permission_denials(user_id, created_at desc);
create index ai_denials_conv_idx on public.ai_permission_denials(conversation_id);

create table public.ai_analyst_reports (
  id uuid primary key default gen_random_uuid(),
  requested_by uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  report_type text not null check (report_type in ('attendance','field_ops','leave','finance','projects','workflow','custom')),
  params jsonb not null default '{}'::jsonb,
  period_start date,
  period_end date,
  status text not null default 'queued' check (status in ('queued','running','ready','failed')),
  summary text,
  content jsonb,
  file_path text,
  model text,
  error text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ai_reports_user_idx on public.ai_analyst_reports(requested_by, created_at desc);

create or replace function private.ai_allowed(cap text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when auth.uid() is null then false
    when private.has_role('super_admin') then true
    else coalesce((select r.allowed from public.ai_permission_rules r
                    where r.role = private.user_role() and r.capability = cap), false)
  end
$$;

create or replace function public.ai_can(cap text) returns boolean
language sql stable security invoker set search_path = '' as $$ select private.ai_allowed(cap) $$;
revoke all on function public.ai_can(text) from public, anon;
grant execute on function public.ai_can(text) to authenticated;
revoke all on function public.start_workflow(uuid, jsonb), public.retry_workflow_failure(uuid) from public, anon;
grant execute on function public.start_workflow(uuid, jsonb), public.retry_workflow_failure(uuid) to authenticated;

create or replace function private.ai_blocked_log() returns trigger
language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  if new.status = 'blocked' then
    select user_id into uid from public.ai_conversations where id = new.conversation_id;
    insert into public.ai_permission_denials(user_id, conversation_id, capability, requested_action, reason)
    values (uid, new.conversation_id, 'unspecified', left(new.content, 500), new.blocked_reason);
  end if;
  update public.ai_conversations set updated_at = now() where id = new.conversation_id;
  return new;
end $$;
create trigger ai_blocked_log after insert on public.ai_messages for each row execute function private.ai_blocked_log();

insert into public.ai_permission_rules(role, capability, allowed, scope)
select r.role, c.cap, true, r.scope
from (values
  ('super_admin'::public.app_role,'all'),
  ('admin'::public.app_role,'all'),
  ('project_manager'::public.app_role,'team')
) as r(role, scope)
cross join (values ('read_attendance'),('read_leave'),('read_field_ops'),('read_drive'),('run_workflow'),('send_email'),('create_calendar_event'),('generate_report')) as c(cap)
union all
select 'admin', 'read_finance', true, 'all'
union all
select 'accountant', c.cap, true, 'all' from (values ('read_finance'),('generate_report')) c(cap)
union all
select 'accountant', c.cap, true, 'own' from (values ('create_calendar_event'),('read_drive')) c(cap)
union all
select 'support_officer', c.cap, true, 'own' from (values ('read_field_ops'),('create_calendar_event'),('send_email'),('read_drive')) c(cap)
on conflict (role, capability) do nothing;

create trigger set_updated_at before update on public.workflows for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.ai_conversations for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.ai_permission_rules for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.ai_analyst_reports for each row execute function private.set_updated_at();
create trigger audit_workflows after insert or update or delete on public.workflows for each row execute function private.audit();
create trigger audit_ai_permission_rules after insert or update or delete on public.ai_permission_rules for each row execute function private.audit();
create trigger audit_workflow_failures after update on public.workflow_failures for each row execute function private.audit();

do $$ declare t text; begin
  foreach t in array array['workflows','workflow_runs','workflow_run_steps','workflow_failures','ai_conversations','ai_messages','ai_permission_rules','ai_permission_denials','ai_analyst_reports'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon', t);
  end loop;
end $$;

create policy workflows_select on public.workflows for select to authenticated using (private.is_staff());
create policy workflows_write on public.workflows for all to authenticated
  using (private.is_admin_or_above()) with check (private.is_admin_or_above());

create policy wf_runs_select on public.workflow_runs for select to authenticated using (private.is_staff());
create policy wf_runs_insert on public.workflow_runs for insert to authenticated
  with check (private.can_supervise() and status = 'queued' and triggered_by = (select auth.uid()));
create policy wf_runs_update on public.workflow_runs for update to authenticated
  using (private.is_admin_or_above()) with check (private.is_admin_or_above());

create policy wf_steps_select on public.workflow_run_steps for select to authenticated using (private.is_staff());

create policy wf_failures_select on public.workflow_failures for select to authenticated using (private.is_staff());
create policy wf_failures_update on public.workflow_failures for update to authenticated
  using (private.is_admin_or_above()) with check (private.is_admin_or_above());

create policy ai_conv_select on public.ai_conversations for select to authenticated using (user_id = (select auth.uid()));
create policy ai_conv_insert on public.ai_conversations for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_staff());
create policy ai_conv_update on public.ai_conversations for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy ai_conv_delete on public.ai_conversations for delete to authenticated using (user_id = (select auth.uid()));

create policy ai_msg_select on public.ai_messages for select to authenticated
  using (exists (select 1 from public.ai_conversations c where c.id = conversation_id and c.user_id = (select auth.uid())));
create policy ai_msg_insert on public.ai_messages for insert to authenticated
  with check (role = 'user' and status = 'ok'
    and exists (select 1 from public.ai_conversations c where c.id = conversation_id and c.user_id = (select auth.uid())));

create policy ai_rules_select on public.ai_permission_rules for select to authenticated using (private.is_staff());
create policy ai_rules_write on public.ai_permission_rules for all to authenticated
  using (private.is_admin_or_above()) with check (private.is_admin_or_above());

create policy ai_denials_select on public.ai_permission_denials for select to authenticated
  using (user_id = (select auth.uid()) or private.is_admin_or_above());
create policy ai_denials_insert on public.ai_permission_denials for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy ai_reports_select on public.ai_analyst_reports for select to authenticated
  using (requested_by = (select auth.uid()) or private.is_admin_or_above());
create policy ai_reports_insert on public.ai_analyst_reports for insert to authenticated
  with check (requested_by = (select auth.uid()) and status = 'queued' and private.ai_allowed('generate_report'));
create policy ai_reports_delete on public.ai_analyst_reports for delete to authenticated
  using (requested_by = (select auth.uid()) or private.is_admin_or_above());
