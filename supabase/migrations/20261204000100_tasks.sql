-- Staff tasks. Adds two new tables only; nothing existing is altered.
-- Rollback: supabase/rollback/20261204000100_tasks.sql

create table public.tasks (
  id           uuid primary key default gen_random_uuid(),
  title        text not null check (char_length(btrim(title)) between 1 and 200),
  description  text check (char_length(description) <= 4000),
  status       text not null default 'todo' check (status in ('todo','in_progress','completed','cancelled')),
  priority     text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  due_date     date,
  project_id   uuid references public.projects(id) on delete set null,
  assignee_id  uuid references public.profiles(id) on delete set null,
  created_by   uuid default auth.uid() references public.profiles(id) on delete set null,
  completed_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index tasks_assignee_idx on public.tasks(assignee_id, status);
create index tasks_creator_idx  on public.tasks(created_by);
create index tasks_project_idx  on public.tasks(project_id);

create table public.task_updates (
  id         uuid primary key default gen_random_uuid(),
  task_id    uuid not null references public.tasks(id) on delete cascade,
  author_id  uuid default auth.uid() references public.profiles(id) on delete set null,
  note       text not null check (char_length(btrim(note)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index task_updates_task_idx   on public.task_updates(task_id, created_at);
create index task_updates_author_idx on public.task_updates(author_id);

-- The server enforces who may assign, link projects and edit.
create function private.tasks_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); manages boolean;
begin
  if tg_op = 'UPDATE' then new.updated_at := now(); end if;
  if new.status = 'completed' then
    new.completed_at := case when tg_op = 'UPDATE' and old.status = 'completed' then old.completed_at else now() end;
  else new.completed_at := null; end if;
  if uid is null then return new; end if;  -- service role / maintenance

  if tg_op = 'INSERT' then
    new.created_by := uid; new.created_at := now(); new.updated_at := now();
  else
    -- created_by may only be cleared (account removal), never reassigned
    if new.created_by is distinct from old.created_by and new.created_by is not null then
      raise exception 'The task creator cannot be changed' using errcode = '42501';
    end if;
    manages := private.is_admin_or_above() or old.created_by = uid
               or (old.project_id is not null and private.can_manage_project(old.project_id));
    if not manages and (new.title, new.description, new.priority, new.due_date, new.project_id, new.assignee_id, new.created_at)
        is distinct from (old.title, old.description, old.priority, old.due_date, old.project_id, old.assignee_id, old.created_at) then
      raise exception 'You can only change the status of this task' using errcode = '42501';
    end if;
  end if;

  if (tg_op = 'INSERT' or new.project_id is distinct from old.project_id)
     and new.project_id is not null and not private.can_view_project(new.project_id) then
    raise exception 'You do not have access to that project' using errcode = '42501';
  end if;

  if (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id) and new.assignee_id is not null then
    if not exists (select 1 from public.user_roles r join public.profiles p on p.id = r.user_id
                   where r.user_id = new.assignee_id and p.status = 'active' and r.role not in ('client','agent')) then
      raise exception 'Tasks can only be assigned to active staff';
    end if;
    if new.assignee_id <> uid and not (private.is_admin_or_above()
         or (new.project_id is not null and private.can_manage_project(new.project_id))) then
      raise exception 'Only administrators or the project manager can assign tasks to others' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger tasks_guard before insert or update on public.tasks
  for each row execute function private.tasks_guard();

create function private.tasks_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.assignee_id is not null and new.assignee_id is distinct from auth.uid()
     and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id) then
    perform private.notify(new.assignee_id, 'task_assigned', 'New task assigned', new.title, '/admin/tasks');
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status
     and new.created_by is not null and new.created_by is distinct from auth.uid() then
    perform private.notify(new.created_by, 'task_status', 'Task ' || replace(new.status, '_', ' '), new.title, '/admin/tasks');
  end if;
  return new;
end $$;
create trigger tasks_notify after insert or update on public.tasks
  for each row execute function private.tasks_notify();

create trigger audit_tasks after insert or update or delete on public.tasks
  for each row execute function private.audit();

alter table public.tasks        enable row level security;
alter table public.task_updates enable row level security;
revoke all on public.tasks, public.task_updates from anon, authenticated;
grant select, insert, update, delete on public.tasks to authenticated;
grant select, insert on public.task_updates to authenticated;

create policy tasks_select on public.tasks for select to authenticated using (
  private.is_admin_or_above()
  or (private.is_staff() and (assignee_id = (select auth.uid()) or created_by = (select auth.uid())
      or (project_id is not null and private.can_manage_project(project_id)))));
create policy tasks_insert on public.tasks for insert to authenticated
  with check (private.is_staff() and created_by = (select auth.uid()));
create policy tasks_update on public.tasks for update to authenticated
  using (private.is_admin_or_above()
    or (private.is_staff() and (assignee_id = (select auth.uid()) or created_by = (select auth.uid())
        or (project_id is not null and private.can_manage_project(project_id)))))
  with check (private.is_staff());
create policy tasks_delete on public.tasks for delete to authenticated using (private.is_admin_or_above());

create policy task_updates_select on public.task_updates for select to authenticated
  using (exists (select 1 from public.tasks t where t.id = task_id));
create policy task_updates_insert on public.task_updates for insert to authenticated
  with check (author_id = (select auth.uid()) and exists (select 1 from public.tasks t where t.id = task_id));

revoke all on function private.tasks_guard(), private.tasks_notify() from public;
