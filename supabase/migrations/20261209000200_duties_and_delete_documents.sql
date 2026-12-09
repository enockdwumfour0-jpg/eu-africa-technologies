-- 1) Duties note per staff member (internal; readable by staff, written by administrators).
create table if not exists public.staff_duties (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  duties text not null default '' check (char_length(duties) <= 1500),
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);
alter table public.staff_duties enable row level security;
create policy staff_duties_select on public.staff_duties for select
  using (user_id = (select auth.uid()) or private.is_staff());
revoke all on public.staff_duties from anon, authenticated;
grant select on public.staff_duties to authenticated;

create or replace function public.set_staff_duties(p_user uuid, p_duties text) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.app_role;
begin
  if not private.is_admin_or_above() then raise exception 'Only an Administrator can assign duties'; end if;
  select role into r from public.user_roles where user_id = p_user;
  if r is null or r in ('client','agent') then raise exception 'Not a staff account'; end if;
  if r = 'super_admin' then raise exception 'Not allowed'; end if;
  if r = 'admin' and not private.has_role('super_admin') then raise exception 'Only the Super Administrator can edit an Administrator'; end if;
  insert into public.staff_duties (user_id, duties, updated_by) values (p_user, left(coalesce(trim(p_duties), ''), 1500), auth.uid())
  on conflict (user_id) do update set duties = excluded.duties, updated_by = excluded.updated_by, updated_at = now();
end $$;
revoke all on function public.set_staff_duties(uuid, text) from public, anon;
grant execute on function public.set_staff_duties(uuid, text) to authenticated;

-- 2) Deleting documents. Administrators can delete any document. Clients can delete their own uploads
--    that are still pending or were rejected (never approved ones, which are part of the record).
alter policy documents_delete on public.documents using (
  private.is_admin_or_above()
  or ((client_id = private.my_client_id()) and (direction = 'from_client') and (status in ('pending','rejected'))));

drop policy if exists docs_obj_delete on storage.objects;
create policy docs_obj_delete on storage.objects for delete to authenticated using (
  bucket_id = 'documents' and (
    private.is_admin_or_above()
    or exists (select 1 from public.documents d
               where d.storage_path = storage.objects.name and d.client_id = private.my_client_id()
                 and d.direction = 'from_client' and d.status in ('pending','rejected'))));
