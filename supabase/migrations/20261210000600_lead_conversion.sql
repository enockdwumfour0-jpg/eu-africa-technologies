-- Lead conversion: a lead becomes a client account, and keeps its agent.
alter table public.agent_leads
  add column converted_client_id uuid references public.profiles(id) on delete set null,
  add column converted_at timestamptz;
create index agent_leads_converted_idx on public.agent_leads(converted_client_id) where converted_client_id is not null;

-- "converted" can only be reached through the convert-lead function (service role, no auth.uid()).
create or replace function private.lead_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'UPDATE' and old.converted_client_id is not null then
    new.converted_client_id := old.converted_client_id;
    new.converted_at := old.converted_at;
    new.status := 'converted';
    return new;
  end if;
  new.converted_client_id := null;
  new.converted_at := null;
  if new.status = 'converted' then
    raise exception 'Use "Convert to client" to convert a lead';
  end if;
  return new;
end $$;
create trigger agent_leads_guard before insert or update on public.agent_leads
  for each row execute function private.lead_guard();
