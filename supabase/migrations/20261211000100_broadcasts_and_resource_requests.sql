-- Broadcast messages (pop-up + scrolling ticker) and agent resource requests.

create table public.broadcasts (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  body text not null check (char_length(btrim(body)) between 1 and 600),
  audience public.app_role[] not null check (cardinality(audience) > 0),
  tone text not null default 'info' check (tone in ('info','success','warning','urgent')),
  display text not null default 'both' check (display in ('popup','ticker','both')),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at)
);
create index broadcasts_live_idx on public.broadcasts(active, starts_at);
alter table public.broadcasts enable row level security;
revoke all on public.broadcasts from anon, authenticated;
grant select, insert, update, delete on public.broadcasts to authenticated;
create policy broadcasts_select on public.broadcasts for select to authenticated using (
  private.is_admin_or_above()
  or (active and starts_at <= now() and (ends_at is null or ends_at > now())
      and private.user_role() = any (audience)));
create policy broadcasts_write on public.broadcasts for all to authenticated
  using (private.is_admin_or_above()) with check (private.is_admin_or_above());
create trigger audit_broadcasts after insert or update or delete on public.broadcasts for each row execute function private.audit();

create or replace function private.broadcast_before_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.created_by := coalesce(auth.uid(), new.created_by);
  return new;
end $$;
create trigger broadcasts_bi before insert on public.broadcasts for each row execute function private.broadcast_before_insert();

-- also drop it in each person's notification list so people who are offline see it later
create or replace function private.broadcast_after_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.active and new.starts_at <= now() + interval '1 minute' then
    perform private.notify_roles(new.audience, 'broadcast', new.title, new.body, null);
  end if;
  return null;
end $$;
create trigger broadcasts_ai after insert on public.broadcasts for each row execute function private.broadcast_after_insert();

-- who has closed which broadcast (so a closed pop-up stays closed on every device)
create table public.broadcast_dismissals (
  broadcast_id uuid not null references public.broadcasts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (broadcast_id, user_id)
);
alter table public.broadcast_dismissals enable row level security;
revoke all on public.broadcast_dismissals from anon, authenticated;
grant select, insert on public.broadcast_dismissals to authenticated;
create policy dismissals_select on public.broadcast_dismissals for select to authenticated using (user_id = auth.uid());
create policy dismissals_insert on public.broadcast_dismissals for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.broadcasts b where b.id = broadcast_id));

-- ---------------------------------------------------------------- agent resource requests
create table public.agent_resource_requests (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  details text check (details is null or char_length(details) <= 1000),
  status text not null default 'open' check (status in ('open','fulfilled','declined')),
  response text check (response is null or char_length(response) <= 1000),
  responded_by uuid references auth.users(id) on delete set null,
  responded_at timestamptz,
  created_at timestamptz not null default now()
);
create index agent_resource_requests_agent_idx on public.agent_resource_requests(agent_id, created_at desc);
alter table public.agent_resource_requests enable row level security;
revoke all on public.agent_resource_requests from anon, authenticated;
grant select, insert, update on public.agent_resource_requests to authenticated;
create policy arr_select on public.agent_resource_requests for select to authenticated
  using (private.is_admin_or_above() or (agent_id = auth.uid() and private.agent_ok()));
create policy arr_insert on public.agent_resource_requests for insert to authenticated
  with check (agent_id = auth.uid() and private.agent_ok() and status = 'open');
create policy arr_update on public.agent_resource_requests for update to authenticated
  using (private.is_admin_or_above()) with check (private.is_admin_or_above());
create trigger audit_arr after insert or update on public.agent_resource_requests for each row execute function private.audit();

create or replace function private.arr_after() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text;
begin
  if tg_op = 'INSERT' then
    select full_name into who from public.profiles where id = new.agent_id;
    perform private.notify_roles(array['super_admin','admin']::public.app_role[], 'resource_request',
      'Resource request from ' || coalesce(who, 'an agent'), new.title, '/admin/agents?tab=requests');
  elsif new.status <> old.status and new.status in ('fulfilled','declined') then
    insert into public.notifications(user_id, type, title, body, link)
    values (new.agent_id, 'resource_request', 'Your resource request was ' || new.status, left(coalesce(new.response, new.title), 1000), '/agent/resources');
  end if;
  return null;
end $$;
create trigger arr_ai after insert on public.agent_resource_requests for each row execute function private.arr_after();
create trigger arr_au after update on public.agent_resource_requests for each row execute function private.arr_after();

create or replace function private.arr_before_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.agent_id <> old.agent_id or new.title <> old.title or new.details is distinct from old.details then
    raise exception 'Only the response and status can be changed';
  end if;
  new.responded_by := coalesce(auth.uid(), new.responded_by);
  new.responded_at := case when new.status <> 'open' then coalesce(old.responded_at, now()) else null end;
  return new;
end $$;
create trigger arr_bu before update on public.agent_resource_requests for each row execute function private.arr_before_update();
