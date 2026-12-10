-- 016: EU-AFRIC Drive (folders, files, permissions, activity log, private storage bucket).
-- Already applied to the live project on 10 Dec 2026; kept here so the repo matches the database.

create table public.drive_folders (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  parent_id uuid references public.drive_folders(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (parent_id is null or parent_id <> id)
);
create index drive_folders_parent_idx on public.drive_folders(parent_id);
create index drive_folders_owner_idx on public.drive_folders(owner_id);
create index drive_folders_project_idx on public.drive_folders(project_id);

create table public.drive_files (
  id uuid primary key default gen_random_uuid(),
  folder_id uuid references public.drive_folders(id) on delete set null,
  name text not null,
  storage_path text not null unique,
  mime_type text not null default 'application/octet-stream',
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  checksum text,
  version integer not null default 1,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  is_trashed boolean not null default false,
  trashed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index drive_files_folder_idx on public.drive_files(folder_id);
create index drive_files_owner_idx on public.drive_files(owner_id);
create index drive_files_project_idx on public.drive_files(project_id);

create table public.drive_permissions (
  id uuid primary key default gen_random_uuid(),
  file_id uuid references public.drive_files(id) on delete cascade,
  folder_id uuid references public.drive_folders(id) on delete cascade,
  grantee_user_id uuid references public.profiles(id) on delete cascade,
  grantee_role public.app_role,
  level text not null default 'view' check (level in ('view','download','edit','manage')),
  granted_by uuid references public.profiles(id) on delete set null,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  check ((file_id is null) <> (folder_id is null)),
  check ((grantee_user_id is null) <> (grantee_role is null))
);
create index drive_perm_file_idx on public.drive_permissions(file_id);
create index drive_perm_folder_idx on public.drive_permissions(folder_id);
create index drive_perm_user_idx on public.drive_permissions(grantee_user_id);
create index drive_perm_granter_idx on public.drive_permissions(granted_by);
create unique index drive_perm_unique_user on public.drive_permissions(coalesce(file_id, folder_id), grantee_user_id) where grantee_user_id is not null;
create unique index drive_perm_unique_role on public.drive_permissions(coalesce(file_id, folder_id), grantee_role) where grantee_role is not null;

create table public.drive_activity (
  id bigint generated always as identity primary key,
  file_id uuid references public.drive_files(id) on delete set null,
  file_name text,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null check (action in ('upload','download','view','rename','move','trash','restore','share','unshare','delete')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index drive_activity_file_idx on public.drive_activity(file_id, created_at desc);
create index drive_activity_actor_idx on public.drive_activity(actor_id, created_at desc);

-- ===== Permission helpers (security definer to avoid RLS recursion) =====
create or replace function private.drive_rank(l text) returns integer
language sql immutable set search_path = '' as $$
  select case l when 'view' then 1 when 'download' then 2 when 'edit' then 3 when 'manage' then 4 else 0 end
$$;

create or replace function private.drive_folder_level(p_folder uuid) returns integer
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.app_role := private.user_role(); lvl integer := 0; is_owner boolean;
begin
  if p_folder is null or uid is null then return 0; end if;
  if private.is_admin_or_above() then return 4; end if;
  with recursive anc as (
    select id, parent_id, owner_id from public.drive_folders where id = p_folder
    union all
    select d.id, d.parent_id, d.owner_id from public.drive_folders d join anc a on d.id = a.parent_id
  )
  select coalesce(bool_or(owner_id = uid), false) into is_owner from anc;
  if is_owner then return 4; end if;
  with recursive anc as (
    select id, parent_id from public.drive_folders where id = p_folder
    union all
    select d.id, d.parent_id from public.drive_folders d join anc a on d.id = a.parent_id
  )
  select coalesce(max(private.drive_rank(p.level)), 0) into lvl
    from public.drive_permissions p
   where p.folder_id in (select id from anc)
     and (p.expires_at is null or p.expires_at > now())
     and (p.grantee_user_id = uid or p.grantee_role = r);
  return lvl;
end $$;

create or replace function private.drive_file_level(p_file uuid) returns integer
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.app_role := private.user_role(); f record; lvl integer := 0;
begin
  if p_file is null or uid is null then return 0; end if;
  select owner_id, folder_id into f from public.drive_files where id = p_file;
  if not found then return 0; end if;
  if f.owner_id = uid or private.is_admin_or_above() then return 4; end if;
  select coalesce(max(private.drive_rank(p.level)), 0) into lvl
    from public.drive_permissions p
   where p.file_id = p_file
     and (p.expires_at is null or p.expires_at > now())
     and (p.grantee_user_id = uid or p.grantee_role = r);
  if f.folder_id is not null then
    lvl := greatest(lvl, private.drive_folder_level(f.folder_id));
  end if;
  return lvl;
end $$;

create or replace function private.drive_file_log() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.drive_activity(file_id, file_name, actor_id, action, metadata)
    values (new.id, new.name, auth.uid(), 'upload', jsonb_build_object('size_bytes', new.size_bytes, 'mime_type', new.mime_type));
  elsif tg_op = 'UPDATE' then
    if new.is_trashed and not old.is_trashed then
      new.trashed_at := coalesce(new.trashed_at, now());
      insert into public.drive_activity(file_id, file_name, actor_id, action) values (new.id, new.name, auth.uid(), 'trash');
    elsif old.is_trashed and not new.is_trashed then
      new.trashed_at := null;
      insert into public.drive_activity(file_id, file_name, actor_id, action) values (new.id, new.name, auth.uid(), 'restore');
    elsif new.name <> old.name then
      insert into public.drive_activity(file_id, file_name, actor_id, action, metadata) values (new.id, new.name, auth.uid(), 'rename', jsonb_build_object('from', old.name));
    elsif new.folder_id is distinct from old.folder_id then
      insert into public.drive_activity(file_id, file_name, actor_id, action) values (new.id, new.name, auth.uid(), 'move');
    end if;
  end if;
  return new;
end $$;
create trigger drive_file_log_ins after insert on public.drive_files for each row execute function private.drive_file_log();
create trigger drive_file_log_upd before update on public.drive_files for each row execute function private.drive_file_log();

create or replace function private.drive_perm_log() returns trigger
language plpgsql security definer set search_path = '' as $$
declare fid uuid; fname text;
begin
  fid := coalesce(new.file_id, old.file_id);
  select name into fname from public.drive_files where id = fid;
  insert into public.drive_activity(file_id, file_name, actor_id, action, metadata)
  values (fid, fname, auth.uid(), case when tg_op = 'DELETE' then 'unshare' else 'share' end,
          jsonb_build_object('level', coalesce(new.level, old.level), 'user', coalesce(new.grantee_user_id, old.grantee_user_id), 'role', coalesce(new.grantee_role, old.grantee_role)));
  if tg_op = 'INSERT' and new.grantee_user_id is not null and new.file_id is not null then
    perform private.notify(new.grantee_user_id, 'drive_share', 'A file was shared with you', fname, '/drive/files/' || new.file_id);
  end if;
  return coalesce(new, old);
end $$;
create trigger drive_perm_log after insert or delete on public.drive_permissions for each row execute function private.drive_perm_log();

create trigger guard_drive_files before update on public.drive_files for each row
  execute function private.guard_columns('name,folder_id,is_trashed,trashed_at,version,size_bytes,mime_type,checksum,updated_at','admin');
create trigger guard_drive_folders before update on public.drive_folders for each row
  execute function private.guard_columns('name,parent_id,updated_at','admin');

create trigger set_updated_at before update on public.drive_files for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.drive_folders for each row execute function private.set_updated_at();
create trigger audit_drive_permissions after insert or update or delete on public.drive_permissions for each row execute function private.audit();

-- ===== RLS =====
do $$ declare t text; begin
  foreach t in array array['drive_folders','drive_files','drive_permissions','drive_activity'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon', t);
  end loop;
end $$;

create policy drive_folders_select on public.drive_folders for select to authenticated
  using (owner_id = (select auth.uid()) or private.drive_folder_level(id) >= 1);
create policy drive_folders_insert on public.drive_folders for insert to authenticated
  with check (private.is_staff() and owner_id = (select auth.uid()) and (parent_id is null or private.drive_folder_level(parent_id) >= 3));
create policy drive_folders_update on public.drive_folders for update to authenticated
  using (private.drive_folder_level(id) >= 3) with check (private.drive_folder_level(id) >= 3);
create policy drive_folders_delete on public.drive_folders for delete to authenticated
  using (private.drive_folder_level(id) >= 4);

create policy drive_files_select on public.drive_files for select to authenticated
  using (owner_id = (select auth.uid()) or private.drive_file_level(id) >= 1);
create policy drive_files_insert on public.drive_files for insert to authenticated
  with check (private.is_staff() and owner_id = (select auth.uid()) and (folder_id is null or private.drive_folder_level(folder_id) >= 3));
create policy drive_files_update on public.drive_files for update to authenticated
  using (private.drive_file_level(id) >= 3)
  with check (private.drive_file_level(id) >= 3 and (folder_id is null or private.drive_folder_level(folder_id) >= 3));
create policy drive_files_delete on public.drive_files for delete to authenticated
  using (private.drive_file_level(id) >= 4);

create policy drive_perm_select on public.drive_permissions for select to authenticated
  using (grantee_user_id = (select auth.uid()) or granted_by = (select auth.uid())
         or (file_id is not null and private.drive_file_level(file_id) >= 4)
         or (folder_id is not null and private.drive_folder_level(folder_id) >= 4));
create policy drive_perm_insert on public.drive_permissions for insert to authenticated
  with check (granted_by = (select auth.uid())
         and ((file_id is not null and private.drive_file_level(file_id) >= 4)
           or (folder_id is not null and private.drive_folder_level(folder_id) >= 4)));
create policy drive_perm_update on public.drive_permissions for update to authenticated
  using ((file_id is not null and private.drive_file_level(file_id) >= 4) or (folder_id is not null and private.drive_folder_level(folder_id) >= 4))
  with check ((file_id is not null and private.drive_file_level(file_id) >= 4) or (folder_id is not null and private.drive_folder_level(folder_id) >= 4));
create policy drive_perm_delete on public.drive_permissions for delete to authenticated
  using ((file_id is not null and private.drive_file_level(file_id) >= 4) or (folder_id is not null and private.drive_folder_level(folder_id) >= 4));

create policy drive_activity_select on public.drive_activity for select to authenticated
  using (actor_id = (select auth.uid()) or private.is_admin_or_above()
         or (file_id is not null and private.drive_file_level(file_id) >= 4));
create policy drive_activity_insert on public.drive_activity for insert to authenticated
  with check (actor_id = (select auth.uid()) and action in ('download','view')
         and private.drive_file_level(file_id) >= case action when 'download' then 2 else 1 end);

-- ===== Storage bucket: path convention  <owner_uid>/<file_uuid>/<filename> =====
insert into storage.buckets (id, name, public, file_size_limit)
values ('drive', 'drive', false, 104857600)
on conflict (id) do nothing;

create policy "drive_objects_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'drive' and private.is_staff() and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "drive_objects_select" on storage.objects for select to authenticated
  using (bucket_id = 'drive' and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or exists (select 1 from public.drive_files f where f.storage_path = name and private.drive_file_level(f.id) >= 2)));
create policy "drive_objects_update" on storage.objects for update to authenticated
  using (bucket_id = 'drive' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "drive_objects_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'drive' and ((storage.foldername(name))[1] = (select auth.uid())::text or private.is_admin_or_above()));
