-- Department addresses (hr@, accounts@ ...): mail to one is delivered to everyone holding the listed roles.
-- Personal addresses become first-name only (a number is added if two people share a name).
create table public.mail_aliases (
  local_part text primary key check (local_part ~ '^[a-z0-9][a-z0-9._-]{0,30}$'),
  roles text[] not null check (cardinality(roles) > 0),
  label text
);
alter table public.mail_aliases enable row level security;
revoke all on public.mail_aliases from anon;
create policy mail_aliases_read on public.mail_aliases for select to authenticated using (private.is_staff());
create policy mail_aliases_admin on public.mail_aliases for all to authenticated using (private.is_admin_or_above()) with check (private.is_admin_or_above());
insert into public.mail_aliases(local_part, roles, label) values
  ('info', '{super_admin,admin,support_officer}', 'General enquiries'),
  ('admin', '{super_admin,admin}', 'Administration'),
  ('hr', '{super_admin,admin}', 'Human resources'),
  ('accounts', '{accountant,admin,super_admin}', 'Accounts and finance'),
  ('support', '{support_officer,admin,super_admin}', 'Customer support'),
  ('projects', '{project_manager,admin,super_admin}', 'Projects');

create or replace function private.ensure_mailbox(p_user uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare a text; nm text; base text; dom text; n int := 0; cand text;
begin
  select address into a from public.mailboxes where user_id = p_user; if found then return a; end if;
  select coalesce(nullif(btrim(full_name), ''), split_part(email, '@', 1)) into nm from public.profiles where id = p_user;
  base := left(regexp_replace(split_part(btrim(lower(coalesce(nm, 'staff'))), ' ', 1), '[^a-z0-9]+', '', 'g'), 30); if base = '' then base := 'staff'; end if;
  select coalesce(nullif(value #>> '{}', ''), 'alerts.eatl.co.com') into dom from public.app_settings where key = 'mail_domain'; dom := coalesce(dom, 'alerts.eatl.co.com');
  loop
    cand := base || case when n = 0 then '' else n::text end || '@' || dom;
    exit when not exists (select 1 from public.mailboxes where address = cand)
          and not exists (select 1 from public.mail_aliases where local_part = base || case when n = 0 then '' else n::text end);
    n := n + 1;
  end loop;
  insert into public.mailboxes(user_id, address) values (p_user, cand) on conflict (user_id) do nothing;
  select address into a from public.mailboxes where user_id = p_user; return a;
end $$;

-- Admin renames someone's address (the part before @).
create or replace function public.admin_set_mailbox(p_user uuid, p_local text) returns text
language plpgsql security definer set search_path = '' as $$
declare dom text; l text := lower(btrim(p_local)); a text;
begin
  if not private.is_admin_or_above() then raise exception 'Not allowed.'; end if;
  if l !~ '^[a-z0-9][a-z0-9._-]{0,30}$' then raise exception 'Use letters, numbers, dot, dash or underscore only.'; end if;
  if exists (select 1 from public.mail_aliases where local_part = l) then raise exception 'That name is a department address.'; end if;
  select coalesce(nullif(value #>> '{}', ''), 'alerts.eatl.co.com') into dom from public.app_settings where key = 'mail_domain'; dom := coalesce(dom, 'alerts.eatl.co.com');
  a := l || '@' || dom;
  if exists (select 1 from public.mailboxes where address = a and user_id <> p_user) then raise exception 'That address is already taken.'; end if;
  insert into public.mailboxes(user_id, address) values (p_user, a) on conflict (user_id) do update set address = excluded.address;
  return a;
end $$;
revoke all on function public.admin_set_mailbox(uuid, text) from public, anon; grant execute on function public.admin_set_mailbox(uuid, text) to authenticated;

-- Existing owner accounts: super admin gets enock@, the second admin account enock.admin@ (surname-first names can't be split reliably).
update public.mailboxes set address = 'enock@' || split_part(address, '@', 2) where user_id = '7d7a59a1-d808-43cb-b5d8-e4547de3b1f2';
update public.mailboxes set address = 'enock.admin@' || split_part(address, '@', 2) where user_id = '7f8ae7a8-110a-43d8-92f4-fe2df69c4b8d';
