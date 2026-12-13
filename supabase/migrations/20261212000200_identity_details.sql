-- Ghana Card and identity details, kept apart from profiles so only the owner and admins can read them.
create table if not exists public.identity_details (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  ghana_card_number text not null check (ghana_card_number ~ '^GHA-[0-9]{9}-[0-9]$'),
  date_of_birth date not null check (date_of_birth <= (current_date - interval '16 years') and date_of_birth > date '1900-01-01'),
  residential_address text not null check (char_length(residential_address) between 5 and 300),
  digital_address text check (digital_address is null or char_length(digital_address) <= 20),
  nationality text check (nationality is null or char_length(nationality) <= 60),
  occupation text check (occupation is null or char_length(occupation) <= 120),
  next_of_kin_name text not null check (char_length(next_of_kin_name) between 2 and 120),
  next_of_kin_relationship text check (next_of_kin_relationship is null or char_length(next_of_kin_relationship) <= 60),
  next_of_kin_phone text not null check (char_length(next_of_kin_phone) between 6 and 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists identity_details_card_uq on public.identity_details (ghana_card_number);
alter table public.identity_details enable row level security;
revoke all on public.identity_details from anon;
create policy identity_select on public.identity_details for select using (user_id = (select auth.uid()) or private.is_admin_or_above());
create policy identity_insert on public.identity_details for insert with check (user_id = (select auth.uid()) or private.is_admin_or_above());
create policy identity_update on public.identity_details for update using (user_id = (select auth.uid()) or private.is_admin_or_above()) with check (user_id = (select auth.uid()) or private.is_admin_or_above());
-- The live database also has the identity_touch trigger and private.save_identity_from_metadata()
-- (trigger zz_save_identity on auth.users, after insert), which copies signup metadata into this table.

-- Follow-up (same day): a Ghana Card is optional for clients; compulsory for agents and staff (enforced in the app and edge functions).
alter table public.identity_details alter column ghana_card_number drop not null;
alter table public.identity_details alter column date_of_birth drop not null;
alter table public.identity_details alter column next_of_kin_name drop not null;
alter table public.identity_details alter column next_of_kin_phone drop not null;
-- private.save_identity_from_metadata() now only needs a residential address and validates the card when one is given.
