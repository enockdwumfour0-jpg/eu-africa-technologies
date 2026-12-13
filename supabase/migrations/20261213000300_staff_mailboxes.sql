-- Personal work mailboxes: every staff member gets their own address on the verified mail domain.
-- The domain comes from app_settings key 'mail_domain' (default alerts.eatl.co.com, verified in Resend).
create table public.mailboxes (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  address text not null unique check (address = lower(address) and address ~ '^[a-z0-9][a-z0-9._-]{0,40}@[a-z0-9.-]+\.[a-z]{2,}$'),
  created_at timestamptz not null default now()
);
alter table public.mailboxes enable row level security;
revoke all on public.mailboxes from anon;
create policy mailboxes_read on public.mailboxes for select to authenticated using (user_id = (select auth.uid()) or private.is_admin_or_above());
create policy mailboxes_admin on public.mailboxes for all to authenticated using (private.is_admin_or_above()) with check (private.is_admin_or_above());

create or replace function private.ensure_mailbox(p_user uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare a text; nm text; base text; dom text; n int := 0; cand text;
begin
  select address into a from public.mailboxes where user_id = p_user; if found then return a; end if;
  select coalesce(nullif(btrim(full_name), ''), split_part(email, '@', 1)) into nm from public.profiles where id = p_user;
  base := left(btrim(regexp_replace(lower(coalesce(nm, 'staff')), '[^a-z0-9]+', '.', 'g'), '.'), 30); if base = '' then base := 'staff'; end if;
  select coalesce(nullif(value #>> '{}', ''), 'alerts.eatl.co.com') into dom from public.app_settings where key = 'mail_domain'; dom := coalesce(dom, 'alerts.eatl.co.com');
  loop
    cand := base || case when n = 0 then '' else n::text end || '@' || dom;
    exit when not exists (select 1 from public.mailboxes where address = cand);
    n := n + 1;
  end loop;
  insert into public.mailboxes(user_id, address) values (p_user, cand) on conflict (user_id) do nothing;
  select address into a from public.mailboxes where user_id = p_user; return a;
end $$;

create or replace function public.my_mailbox() returns text
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_staff() then raise exception 'Not allowed.'; end if;
  return private.ensure_mailbox(auth.uid());
end $$;
revoke all on function public.my_mailbox() from public, anon; grant execute on function public.my_mailbox() to authenticated;

-- Give every current staff member a mailbox.
select private.ensure_mailbox(ur.user_id) from public.user_roles ur join public.profiles p on p.id = ur.user_id
 where ur.role in ('super_admin','admin','project_manager','accountant','support_officer') and p.status = 'active';
