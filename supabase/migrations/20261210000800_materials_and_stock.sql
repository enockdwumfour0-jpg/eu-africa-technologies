-- Materials & stock: register, suppliers, sites, stock movements, requests with approval, reports.
-- Stock only changes through the functions below; movements are an append-only history.

create sequence public.material_request_seq;

create table public.store_members (
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('storekeeper','supervisor')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (user_id, kind)
);

create table public.work_sites (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 160),
  location text check (location is null or char_length(location) <= 300),
  project_id uuid references public.projects(id) on delete set null,
  status text not null default 'active' check (status in ('active','on_hold','completed')),
  notes text check (notes is null or char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index work_sites_name_uq on public.work_sites(lower(btrim(name)));

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 160),
  contact_person text check (contact_person is null or char_length(contact_person) <= 120),
  phone text check (phone is null or char_length(phone) <= 40),
  email text check (email is null or char_length(email) <= 254),
  address text check (address is null or char_length(address) <= 300),
  notes text check (notes is null or char_length(notes) <= 1000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index suppliers_name_uq on public.suppliers(lower(btrim(name)));

create table public.materials (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 160),
  category text check (category is null or char_length(category) <= 80),
  unit text not null default 'pcs' check (char_length(btrim(unit)) between 1 and 24),
  reorder_level numeric(14,3) not null default 0 check (reorder_level >= 0),
  active boolean not null default true,
  notes text check (notes is null or char_length(notes) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index materials_name_uq on public.materials(lower(btrim(name)));

create table public.material_requests (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default ('MR-' || lpad(nextval('public.material_request_seq')::text, 4, '0')),
  site_id uuid not null references public.work_sites(id) on delete restrict,
  requested_by uuid references public.profiles(id) on delete set null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','partially_issued','issued','cancelled')),
  needed_by date,
  note text check (note is null or char_length(note) <= 1000),
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  decision_note text check (decision_note is null or char_length(decision_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index material_requests_by_idx on public.material_requests(requested_by, created_at desc);
create index material_requests_status_idx on public.material_requests(status, created_at desc);
create index material_requests_site_idx on public.material_requests(site_id);

create table public.material_request_items (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.material_requests(id) on delete cascade,
  material_id uuid not null references public.materials(id) on delete restrict,
  qty_requested numeric(14,3) not null check (qty_requested > 0),
  qty_approved numeric(14,3) not null default 0 check (qty_approved >= 0),
  qty_issued numeric(14,3) not null default 0 check (qty_issued >= 0),
  unique (request_id, material_id),
  check (qty_approved <= qty_requested),
  check (qty_issued <= qty_approved)
);

create table public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  material_id uuid not null references public.materials(id) on delete restrict,
  kind text not null check (kind in ('receive','issue','return','adjust')),
  quantity numeric(14,3) not null check (quantity <> 0), -- signed: positive adds stock, negative removes it
  site_id uuid references public.work_sites(id) on delete restrict,
  request_id uuid references public.material_requests(id) on delete set null,
  supplier_id uuid references public.suppliers(id) on delete set null,
  unit_cost numeric(14,2) check (unit_cost is null or unit_cost >= 0),
  reference text check (reference is null or char_length(reference) <= 120),
  note text check (note is null or char_length(note) <= 500),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check ((kind in ('receive','return') and quantity > 0) or (kind = 'issue' and quantity < 0) or kind = 'adjust')
);
create index stock_movements_material_idx on public.stock_movements(material_id, created_at desc);
create index stock_movements_site_idx on public.stock_movements(site_id, created_at desc);
create index stock_movements_supplier_idx on public.stock_movements(supplier_id) where supplier_id is not null;
create index stock_movements_request_idx on public.stock_movements(request_id) where request_id is not null;

-- ---------------------------------------------------------------- who may do what
-- Managers: Super Administrator, Administrator, Project Manager. Storekeepers and site supervisors are chosen by an Administrator.
create or replace function private.store_manager() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_role('super_admin', 'admin', 'project_manager') $$;
create or replace function private.store_is(k text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.store_members where user_id = (select auth.uid()) and kind = k) $$;
create or replace function private.store_keeper() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.store_manager() or private.store_is('storekeeper') $$;
create or replace function private.store_requester() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.store_manager() or private.store_is('supervisor') $$;
create or replace function private.store_reader() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.store_manager() or private.has_role('accountant')
      or exists (select 1 from public.store_members where user_id = (select auth.uid())) $$;
create or replace function private.request_visible(rid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.material_requests r where r.id = rid
    and (r.requested_by = (select auth.uid()) or private.store_manager() or private.store_is('storekeeper') or private.has_role('accountant'))) $$;
create or replace function public.my_store_access() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('manager', private.store_manager(), 'storekeeper', private.store_is('storekeeper'),
    'supervisor', private.store_is('supervisor'), 'reader', private.store_reader()) $$;
revoke all on function public.my_store_access() from public, anon;
grant execute on function public.my_store_access() to authenticated;

-- ---------------------------------------------------------------- stock history is append-only and never negative
create or replace function private.stock_movement_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare cur numeric;
begin
  if tg_op = 'UPDATE' and (new.material_id, new.kind, new.quantity, new.unit_cost, new.reference, new.note, new.created_at)
       is not distinct from (old.material_id, old.kind, old.quantity, old.unit_cost, old.reference, old.note, old.created_at) then
    return new; -- only a link was cleared because the person, site or supplier it pointed at was removed
  end if;
  if tg_op <> 'INSERT' then raise exception 'Stock history cannot be changed or deleted'; end if;
  perform 1 from public.materials where id = new.material_id for update; -- serialise concurrent movements of one material
  select coalesce(sum(quantity), 0) into cur from public.stock_movements where material_id = new.material_id;
  if cur + new.quantity < 0 then
    raise exception 'Not enough stock: % available, % requested', cur, -new.quantity;
  end if;
  return new;
end $$;
create trigger stock_movements_guard before insert or update or delete on public.stock_movements
  for each row execute function private.stock_movement_guard();

create view public.material_stock with (security_invoker = true) as
select m.id, m.name, m.category, m.unit, m.reorder_level, m.active,
  coalesce(s.on_hand, 0) as on_hand, coalesce(s.received, 0) as received, coalesce(s.issued, 0) as issued,
  coalesce(r.reserved, 0) as reserved, coalesce(s.on_hand, 0) - coalesce(r.reserved, 0) as available
from public.materials m
left join (select material_id, sum(quantity) as on_hand,
             coalesce(sum(quantity) filter (where kind = 'receive'), 0) as received,
             coalesce(-sum(quantity) filter (where kind = 'issue'), 0) as issued
           from public.stock_movements group by material_id) s on s.material_id = m.id
left join (select i.material_id, sum(i.qty_approved - i.qty_issued) as reserved
           from public.material_request_items i join public.material_requests q on q.id = i.request_id
           where q.status in ('approved','partially_issued') group by i.material_id) r on r.material_id = m.id;

-- ---------------------------------------------------------------- functions (the only way stock and requests change)
create or replace function public.store_receive(p_material uuid, p_qty numeric, p_supplier uuid, p_unit_cost numeric, p_reference text, p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare mid uuid;
begin
  if not private.store_keeper() then raise exception 'Only the storekeeper or a manager can record stock received' using errcode = '42501'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be more than zero'; end if;
  if not exists (select 1 from public.materials where id = p_material and active) then raise exception 'Unknown or inactive material'; end if;
  insert into public.stock_movements(material_id, kind, quantity, supplier_id, unit_cost, reference, note, created_by)
  values (p_material, 'receive', p_qty, p_supplier, p_unit_cost, nullif(left(btrim(coalesce(p_reference,'')), 120), ''), nullif(left(btrim(coalesce(p_note,'')), 500), ''), auth.uid())
  returning stock_movements.id into mid;
  return mid;
end $$;

create or replace function public.store_return(p_material uuid, p_qty numeric, p_site uuid, p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare mid uuid;
begin
  if not private.store_keeper() then raise exception 'Only the storekeeper or a manager can record returned materials' using errcode = '42501'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be more than zero'; end if;
  insert into public.stock_movements(material_id, kind, quantity, site_id, note, created_by)
  values (p_material, 'return', p_qty, p_site, nullif(left(btrim(coalesce(p_note,'')), 500), ''), auth.uid()) returning stock_movements.id into mid;
  return mid;
end $$;

create or replace function public.store_adjust(p_material uuid, p_delta numeric, p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare mid uuid;
begin
  if not private.store_manager() then raise exception 'Only a manager can correct stock' using errcode = '42501'; end if;
  if p_delta is null or p_delta = 0 then raise exception 'Enter the amount to add or remove'; end if;
  if char_length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Give a reason for the correction'; end if;
  insert into public.stock_movements(material_id, kind, quantity, note, created_by)
  values (p_material, 'adjust', p_delta, left(btrim(p_note), 500), auth.uid()) returning stock_movements.id into mid;
  return mid;
end $$;

create or replace function public.submit_material_request(p_site uuid, p_needed_by date, p_note text, p_items jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare rid uuid; n int; sname text; rnum text;
begin
  if not private.store_requester() then raise exception 'You are not set up to request materials. Ask an administrator.' using errcode = '42501'; end if;
  if not exists (select 1 from public.work_sites where id = p_site and status <> 'completed') then raise exception 'Choose an open site'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 40 then raise exception 'Add between 1 and 40 materials'; end if;
  insert into public.material_requests(site_id, requested_by, needed_by, note)
  values (p_site, auth.uid(), p_needed_by, nullif(left(btrim(coalesce(p_note,'')), 1000), '')) returning id, number into rid, rnum;
  insert into public.material_request_items(request_id, material_id, qty_requested)
  select rid, (x ->> 'material_id')::uuid, sum((x ->> 'qty')::numeric)
    from jsonb_array_elements(p_items) x
   where (x ->> 'qty')::numeric > 0 and exists (select 1 from public.materials m where m.id = (x ->> 'material_id')::uuid and m.active)
   group by 2;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Add at least one material with a quantity'; end if;
  select name into sname from public.work_sites where id = p_site;
  perform private.notify_roles(array['super_admin','admin','project_manager']::public.app_role[], 'material_request',
    'Material request ' || rnum, 'For ' || sname || ' (' || n || ' item' || case when n = 1 then '' else 's' end || ')', '/admin/materials?request=' || rid);
  return rid;
end $$;

create or replace function public.decide_material_request(p_request uuid, p_decision text, p_note text, p_items jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.material_requests; k int; n int;
begin
  if not private.store_manager() then raise exception 'Only a manager can approve or reject requests' using errcode = '42501'; end if;
  if p_decision not in ('approved','rejected') then raise exception 'Decision must be approved or rejected'; end if;
  select * into r from public.material_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if r.status <> 'pending' then raise exception 'This request has already been decided'; end if;
  if r.requested_by = auth.uid() and not private.has_role('super_admin') then raise exception 'You cannot approve your own request'; end if;
  if p_decision = 'rejected' and char_length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Say why the request is rejected'; end if;
  if p_decision = 'approved' then
    update public.material_request_items i
       set qty_approved = least(i.qty_requested, greatest(0, coalesce((select (x ->> 'qty')::numeric from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x where (x ->> 'item_id')::uuid = i.id), i.qty_requested)))
     where i.request_id = p_request;
    select count(*) into n from public.material_request_items where request_id = p_request and qty_approved > 0;
    if n = 0 then raise exception 'Approve a quantity for at least one item, or reject the request'; end if;
  end if;
  update public.material_requests set status = p_decision, decided_by = auth.uid(), decided_at = now(), decision_note = nullif(left(btrim(coalesce(p_note,'')), 1000), '') where id = p_request;
  perform private.notify(r.requested_by, 'material_decision', 'Request ' || r.number || ' ' || p_decision,
    coalesce(nullif(left(btrim(coalesce(p_note,'')), 200), ''), 'Open it to see the details'), '/admin/materials?request=' || p_request);
  if p_decision = 'approved' then
    insert into public.notifications(user_id, type, title, body, link)
    select m.user_id, 'material_approved', 'Issue materials for ' || r.number, 'Approved and waiting to be issued', '/admin/materials?request=' || p_request
      from public.store_members m join public.profiles p on p.id = m.user_id where m.kind = 'storekeeper' and p.status = 'active';
  end if;
end $$;

create or replace function public.issue_material_request(p_request uuid, p_items jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.material_requests; x jsonb; it public.material_request_items; q numeric; open_left int; any_issued int;
begin
  if not private.store_keeper() then raise exception 'Only the storekeeper or a manager can issue materials' using errcode = '42501'; end if;
  select * into r from public.material_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if r.status not in ('approved','partially_issued') then raise exception 'Only approved requests can be issued'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Choose what to issue'; end if;
  for x in select * from jsonb_array_elements(p_items) loop
    q := (x ->> 'qty')::numeric;
    if q is null or q <= 0 then continue; end if;
    select * into it from public.material_request_items where id = (x ->> 'item_id')::uuid and request_id = p_request for update;
    if it.id is null then raise exception 'Item does not belong to this request'; end if;
    if q > it.qty_approved - it.qty_issued then raise exception 'You can issue at most % more of an item', it.qty_approved - it.qty_issued; end if;
    insert into public.stock_movements(material_id, kind, quantity, site_id, request_id, reference, created_by)
    values (it.material_id, 'issue', -q, r.site_id, p_request, r.number, auth.uid()); -- raises if stock is short
    update public.material_request_items set qty_issued = qty_issued + q where id = it.id;
  end loop;
  select count(*) filter (where qty_issued < qty_approved), count(*) filter (where qty_issued > 0) into open_left, any_issued
    from public.material_request_items where request_id = p_request and qty_approved > 0;
  update public.material_requests set status = case when open_left = 0 then 'issued' when any_issued > 0 then 'partially_issued' else status end where id = p_request;
  perform private.notify(r.requested_by, 'material_issued', 'Materials issued for ' || r.number, case when open_left = 0 then 'Everything approved has been issued' else 'Part of the request has been issued' end, '/admin/materials?request=' || p_request);
end $$;

create or replace function public.cancel_material_request(p_request uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.material_requests;
begin
  select * into r from public.material_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if not ((r.requested_by = auth.uid() and r.status = 'pending') or (private.store_manager() and r.status in ('pending','approved'))) then
    raise exception 'This request cannot be cancelled' using errcode = '42501';
  end if;
  update public.material_requests set status = 'cancelled' where id = p_request;
end $$;

revoke all on function public.store_receive, public.store_return, public.store_adjust, public.submit_material_request,
  public.decide_material_request, public.issue_material_request, public.cancel_material_request from public, anon;
grant execute on function public.store_receive, public.store_return, public.store_adjust, public.submit_material_request,
  public.decide_material_request, public.issue_material_request, public.cancel_material_request to authenticated;

-- ---------------------------------------------------------------- triggers, RLS
do $$ declare t text; begin
  foreach t in array array['work_sites','suppliers','materials','material_requests'] loop
    execute format('create trigger set_updated_at before update on public.%I for each row execute function private.set_updated_at()', t);
  end loop;
  foreach t in array array['work_sites','suppliers','materials','material_requests','material_request_items','stock_movements','store_members'] loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I for each row execute function private.audit()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon', t);
    execute format('grant select on table public.%I to authenticated', t);
  end loop;
end $$;
grant select on public.material_stock to authenticated;
revoke all on public.material_stock from anon;
grant insert, update, delete on public.materials, public.suppliers, public.work_sites, public.store_members to authenticated;

create policy store_members_select on public.store_members for select to authenticated
  using (user_id = (select auth.uid()) or private.store_manager());
create policy store_members_write on public.store_members for all to authenticated
  using (private.is_admin_or_above()) with check (private.is_admin_or_above());

create policy work_sites_select on public.work_sites for select to authenticated using (private.store_reader());
create policy work_sites_write on public.work_sites for all to authenticated
  using (private.store_manager()) with check (private.store_manager());

create policy suppliers_select on public.suppliers for select to authenticated using (private.store_reader());
create policy suppliers_write on public.suppliers for all to authenticated
  using (private.store_keeper()) with check (private.store_keeper());

create policy materials_select on public.materials for select to authenticated using (private.store_reader());
create policy materials_write on public.materials for all to authenticated
  using (private.store_keeper()) with check (private.store_keeper());

create policy stock_movements_select on public.stock_movements for select to authenticated
  using (private.store_manager() or private.has_role('accountant') or private.store_is('storekeeper'));

create policy material_requests_select on public.material_requests for select to authenticated using (private.request_visible(id));
create policy material_request_items_select on public.material_request_items for select to authenticated using (private.request_visible(request_id));

-- ---------------------------------------------------------------- starter data (names and units can be edited; set reorder levels)
insert into public.materials(name, category, unit) values
  ('Cement', 'Construction', 'bags'), ('Iron rods', 'Construction', 'pcs'), ('Sand', 'Construction', 'tonnes'),
  ('Blocks', 'Construction', 'pcs'), ('Roofing sheets', 'Roofing', 'sheets'), ('Tiles', 'Finishing', 'boxes');

-- AI: stock questions
insert into public.ai_permission_rules(role, capability, allowed, scope) values
  ('super_admin','read_materials',true,'all'), ('admin','read_materials',true,'all'), ('project_manager','read_materials',true,'all'),
  ('accountant','read_materials',true,'all'), ('support_officer','read_materials',false,'own')
on conflict (role, capability) do nothing;

-- stock and requests change only through the functions above
revoke insert, update, delete, truncate on public.stock_movements, public.material_requests, public.material_request_items from authenticated;
