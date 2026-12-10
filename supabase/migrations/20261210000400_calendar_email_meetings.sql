-- 018: calendar, staff email (Resend) and audio/video meetings.
-- Already applied to the live project on 10 Dec 2026; kept here so the repo matches the database.

create table public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  location text,
  start_at timestamptz not null,
  end_at timestamptz not null,
  all_day boolean not null default false,
  timezone text not null default 'Africa/Accra',
  event_type text not null default 'meeting' check (event_type in ('meeting','task','leave','reminder','holiday','other')),
  status text not null default 'confirmed' check (status in ('confirmed','tentative','cancelled')),
  visibility text not null default 'attendees' check (visibility in ('private','attendees','staff')),
  recurrence_rule text,
  organizer_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  field_task_id uuid references public.field_tasks(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_at >= start_at)
);
create index calendar_events_range_idx on public.calendar_events(start_at, end_at);
create index calendar_events_org_idx on public.calendar_events(organizer_id);
create index calendar_events_project_idx on public.calendar_events(project_id);
create index calendar_events_task_idx on public.calendar_events(field_task_id);

create table public.calendar_event_attendees (
  event_id uuid not null references public.calendar_events(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  response text not null default 'pending' check (response in ('pending','accepted','declined','tentative')),
  is_required boolean not null default true,
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
create index calendar_attendees_user_idx on public.calendar_event_attendees(user_id);

create table public.email_messages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  thread_id uuid not null default gen_random_uuid(),
  direction text not null check (direction in ('inbound','outbound')),
  folder text not null default 'inbox' check (folder in ('inbox','sent','drafts','archive','trash','spam')),
  status text not null default 'received' check (status in ('draft','queued','sent','delivered','bounced','failed','received')),
  from_address text,
  from_name text,
  to_addresses text[] not null default '{}',
  cc_addresses text[] not null default '{}',
  bcc_addresses text[] not null default '{}',
  reply_to text,
  subject text not null default '',
  body_text text,
  body_html text,
  attachments jsonb not null default '[]'::jsonb,
  in_reply_to uuid references public.email_messages(id) on delete set null,
  provider text not null default 'resend',
  provider_message_id text,
  project_id uuid references public.projects(id) on delete set null,
  is_read boolean not null default false,
  is_starred boolean not null default false,
  error text,
  sent_at timestamptz,
  received_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index email_owner_folder_idx on public.email_messages(owner_id, folder, created_at desc);
create index email_thread_idx on public.email_messages(thread_id);
create index email_reply_idx on public.email_messages(in_reply_to);
create index email_project_idx on public.email_messages(project_id);
create unique index email_provider_msg_uidx on public.email_messages(provider, provider_message_id) where provider_message_id is not null;

create table public.meetings (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  meeting_type text not null default 'video' check (meeting_type in ('audio','video')),
  event_id uuid references public.calendar_events(id) on delete set null,
  host_id uuid not null references public.profiles(id) on delete cascade,
  room_name text not null unique default ('eatl-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
  provider text not null default 'webrtc',
  join_url text,
  status text not null default 'scheduled' check (status in ('scheduled','live','ended','cancelled')),
  scheduled_start timestamptz,
  scheduled_end timestamptz,
  started_at timestamptz,
  ended_at timestamptz,
  recording_enabled boolean not null default false,
  recording_path text,
  transcript text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (scheduled_end is null or scheduled_start is null or scheduled_end >= scheduled_start)
);
create index meetings_host_idx on public.meetings(host_id);
create index meetings_event_idx on public.meetings(event_id);
create index meetings_start_idx on public.meetings(scheduled_start);

create table public.meeting_participants (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  guest_name text,
  guest_email text,
  role text not null default 'participant' check (role in ('host','co_host','participant')),
  invited_at timestamptz not null default now(),
  joined_at timestamptz,
  left_at timestamptz,
  duration_seconds integer generated always as (
    case when joined_at is not null and left_at is not null
      then extract(epoch from (left_at - joined_at))::integer end) stored,
  check (user_id is not null or guest_email is not null)
);
create unique index meeting_participants_user_uidx on public.meeting_participants(meeting_id, user_id) where user_id is not null;
create index meeting_participants_user_idx on public.meeting_participants(user_id);

create or replace function private.event_visible(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.calendar_events e
     where e.id = p_event
       and (e.organizer_id = auth.uid()
         or private.is_admin_or_above()
         or exists (select 1 from public.calendar_event_attendees a where a.event_id = e.id and a.user_id = auth.uid())
         or (e.visibility = 'staff' and private.is_staff())))
$$;

create or replace function private.event_managed(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.calendar_events e where e.id = p_event and (e.organizer_id = auth.uid() or private.is_admin_or_above()))
$$;

create or replace function private.meeting_visible(p_meeting uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.meetings m
     where m.id = p_meeting
       and (m.host_id = auth.uid() or private.is_admin_or_above()
         or exists (select 1 from public.meeting_participants p where p.meeting_id = m.id and p.user_id = auth.uid())))
$$;

create or replace function private.meeting_managed(p_meeting uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.meetings m
     where m.id = p_meeting
       and (m.host_id = auth.uid() or private.is_admin_or_above()
         or exists (select 1 from public.meeting_participants p where p.meeting_id = m.id and p.user_id = auth.uid() and p.role in ('host','co_host'))))
$$;

create or replace function private.attendee_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare e record;
begin
  if tg_op = 'INSERT' then
    select title, start_at, organizer_id into e from public.calendar_events where id = new.event_id;
    if new.user_id <> e.organizer_id then
      perform private.notify(new.user_id, 'calendar_invite', 'Invitation: ' || e.title, to_char(e.start_at at time zone 'Africa/Accra', 'DD Mon YYYY HH24:MI'), '/calendar/events/' || new.event_id);
    end if;
  elsif new.response is distinct from old.response then
    new.responded_at := now();
  end if;
  return new;
end $$;
create trigger attendee_notify_ins after insert on public.calendar_event_attendees for each row execute function private.attendee_notify();
create trigger attendee_notify_upd before update on public.calendar_event_attendees for each row execute function private.attendee_notify();

create or replace function private.event_defaults() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.calendar_event_attendees(event_id, user_id, response, responded_at)
  values (new.id, new.organizer_id, 'accepted', now()) on conflict do nothing;
  return new;
end $$;
create trigger event_defaults after insert on public.calendar_events for each row execute function private.event_defaults();

create or replace function private.meeting_defaults() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.meeting_participants(meeting_id, user_id, role) values (new.id, new.host_id, 'host') on conflict do nothing;
  else
    if new.status = 'live' and old.status <> 'live' then new.started_at := coalesce(new.started_at, now()); end if;
    if new.status = 'ended' and old.status <> 'ended' then new.ended_at := coalesce(new.ended_at, now()); end if;
  end if;
  return new;
end $$;
create trigger meeting_defaults_ins after insert on public.meetings for each row execute function private.meeting_defaults();
create trigger meeting_defaults_upd before update on public.meetings for each row execute function private.meeting_defaults();

create or replace function private.participant_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  select title, host_id, scheduled_start into m from public.meetings where id = new.meeting_id;
  if new.user_id is not null and new.user_id <> m.host_id then
    perform private.notify(new.user_id, 'meeting_invite', 'Meeting invitation: ' || m.title,
      case when m.scheduled_start is not null then to_char(m.scheduled_start at time zone 'Africa/Accra', 'DD Mon YYYY HH24:MI') end,
      '/meetings/' || new.meeting_id);
  end if;
  return new;
end $$;
create trigger participant_notify after insert on public.meeting_participants for each row execute function private.participant_notify();

create trigger guard_email before update on public.email_messages for each row
  execute function private.guard_columns('folder,is_read,is_starred,subject,to_addresses,cc_addresses,bcc_addresses,body_text,body_html,attachments,status,updated_at','admin');
create trigger guard_meeting_participants before update on public.meeting_participants for each row
  execute function private.guard_columns('joined_at,left_at,guest_name','admin');
create trigger guard_attendees before update on public.calendar_event_attendees for each row
  execute function private.guard_columns('response,responded_at','admin');

create trigger set_updated_at before update on public.calendar_events for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.email_messages for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.meetings for each row execute function private.set_updated_at();

do $$ declare t text; begin
  foreach t in array array['calendar_events','calendar_event_attendees','email_messages','meetings','meeting_participants'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon', t);
  end loop;
end $$;

create policy cal_events_select on public.calendar_events for select to authenticated
  using (organizer_id = (select auth.uid()) or private.event_visible(id));
create policy cal_events_insert on public.calendar_events for insert to authenticated
  with check (private.is_staff() and organizer_id = (select auth.uid()));
create policy cal_events_update on public.calendar_events for update to authenticated
  using (organizer_id = (select auth.uid()) or private.is_admin_or_above())
  with check (organizer_id = (select auth.uid()) or private.is_admin_or_above());
create policy cal_events_delete on public.calendar_events for delete to authenticated
  using (organizer_id = (select auth.uid()) or private.is_admin_or_above());

create policy cal_att_select on public.calendar_event_attendees for select to authenticated
  using (user_id = (select auth.uid()) or private.event_visible(event_id));
create policy cal_att_insert on public.calendar_event_attendees for insert to authenticated
  with check (private.event_managed(event_id));
create policy cal_att_update on public.calendar_event_attendees for update to authenticated
  using (user_id = (select auth.uid()) or private.event_managed(event_id))
  with check (user_id = (select auth.uid()) or private.event_managed(event_id));
create policy cal_att_delete on public.calendar_event_attendees for delete to authenticated
  using (user_id = (select auth.uid()) or private.event_managed(event_id));

create policy email_select on public.email_messages for select to authenticated using (owner_id = (select auth.uid()));
create policy email_insert on public.email_messages for insert to authenticated
  with check (owner_id = (select auth.uid()) and private.is_staff() and direction = 'outbound' and status in ('draft','queued'));
create policy email_update on public.email_messages for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy email_delete on public.email_messages for delete to authenticated using (owner_id = (select auth.uid()));

create policy meetings_select on public.meetings for select to authenticated
  using (host_id = (select auth.uid()) or private.meeting_visible(id));
create policy meetings_insert on public.meetings for insert to authenticated
  with check (private.is_staff() and host_id = (select auth.uid()));
create policy meetings_update on public.meetings for update to authenticated
  using (host_id = (select auth.uid()) or private.is_admin_or_above())
  with check (host_id = (select auth.uid()) or private.is_admin_or_above());
create policy meetings_delete on public.meetings for delete to authenticated
  using (host_id = (select auth.uid()) or private.is_admin_or_above());

create policy meeting_part_select on public.meeting_participants for select to authenticated
  using (user_id = (select auth.uid()) or private.meeting_visible(meeting_id));
create policy meeting_part_insert on public.meeting_participants for insert to authenticated
  with check (private.meeting_managed(meeting_id));
create policy meeting_part_update on public.meeting_participants for update to authenticated
  using (user_id = (select auth.uid()) or private.meeting_managed(meeting_id))
  with check (user_id = (select auth.uid()) or private.meeting_managed(meeting_id));
create policy meeting_part_delete on public.meeting_participants for delete to authenticated
  using (private.meeting_managed(meeting_id));
