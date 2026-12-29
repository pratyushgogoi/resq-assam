-- =====================================================================
-- ResQ Assam — Migration 0001: Core Schema
-- Tables: profiles, reports, sos_requests, confirmations, resources
-- Roles: citizen, volunteer, responder
-- =====================================================================

create extension if not exists "pgcrypto";

-- 1. Role & domain enums (safe idempotent creation)
do $$ begin
  create type public.user_role as enum ('citizen', 'volunteer', 'responder');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.report_type as enum ('water_level', 'blocked_road', 'safe_zone');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.water_severity as enum ('ankle', 'knee', 'waist', 'above_head');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.blocked_level as enum ('partial', 'full');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.report_source as enum ('app', 'sms', 'offline_sync', 'seed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.record_status as enum ('active', 'resolved', 'expired');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.sos_status as enum ('open', 'assigned', 'rescued', 'cancelled');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.confirmation_vote as enum ('confirm', 'dispute');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.resource_category as enum (
    'boat',
    'food_kit',
    'medical_kit',
    'volunteer_team',
    'drinking_water'
  );
exception when duplicate_object then null; end $$;

-- 2. Profiles (extends auth.users; phone numbers restricted to self & responders)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'ResQ User',
  role public.user_role not null default 'citizen',
  phone_number text,
  district text not null default 'Dibrugarh',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Public Flood / Road / Safe Zone Reports
-- Note: `reporter_phone` is stored here if provided, but NEVER exposed in `public_reports`
-- view or to non-responders.
create table if not exists public.reports (
  id text primary key default ('rep-' || gen_random_uuid()::text),
  type public.report_type not null,
  water_severity public.water_severity,
  road_blocked_level public.blocked_level,
  capacity integer check (capacity is null or capacity >= 1),
  note text not null default '',
  lat double precision not null check (lat between 23.5 and 28.5),
  lng double precision not null check (lng between 89.0 and 96.5),
  district text not null default 'Dibrugarh',
  location_label text,
  photo_path text,               -- path inside Storage bucket `report-photos`
  photo_url text,                -- public display URL from Storage
  reporter_phone text,           -- PII: responder-only via RLS / protected column
  reporter_role public.user_role not null default 'citizen',
  created_by uuid references auth.users(id) on delete set null,
  source public.report_source not null default 'app',
  status public.record_status not null default 'active',
  confirmations integer not null default 0,
  disputes integer not null default 0,
  duplicate_count integer not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '18 hours'),
  constraint reports_water_check check (
    (type = 'water_level' and water_severity is not null)
    or (type <> 'water_level')
  )
);

create index if not exists idx_reports_district_status on public.reports (district, status);
create index if not exists idx_reports_created_at on public.reports (created_at desc);

-- 4. SOS Requests (Sensitive PII & rescue details — SELECT/UPDATE/DELETE restricted to responders!)
create table if not exists public.sos_requests (
  id text primary key default ('sos-' || gen_random_uuid()::text),
  people_count integer not null default 1 check (people_count between 1 and 500),
  contact_name text,             -- PII: responder-only
  phone_number text,             -- PII: responder-only
  medical_needs text,            -- sensitive: responder-only
  note text not null default '', -- sensitive: responder-only
  lat double precision not null check (lat between 23.5 and 28.5),
  lng double precision not null check (lng between 89.0 and 96.5),
  district text not null default 'Dibrugarh',
  location_label text,
  photo_path text,
  photo_url text,
  reporter_role public.user_role not null default 'citizen',
  created_by uuid references auth.users(id) on delete set null,
  assigned_responder_id uuid references public.profiles(id) on delete set null,
  source public.report_source not null default 'app',
  status public.sos_status not null default 'open',
  urgency_score integer check (urgency_score is null or urgency_score between 0 and 100),
  confirmations integer not null default 0,
  disputes integer not null default 0,
  duplicate_count integer not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);

create index if not exists idx_sos_district_status on public.sos_requests (district, status);
create index if not exists idx_sos_created_at on public.sos_requests (created_at desc);

-- 5. Confirmations & Disputes (audit log + atomic count trigger)
create table if not exists public.confirmations (
  id uuid primary key default gen_random_uuid(),
  report_id text references public.reports(id) on delete cascade,
  sos_request_id text references public.sos_requests(id) on delete cascade,
  vote public.confirmation_vote not null,
  voter_id uuid references auth.users(id) on delete set null,
  voter_role public.user_role not null default 'citizen',
  note text,
  created_at timestamptz not null default now(),
  constraint confirmations_single_target check (
    (report_id is not null and sos_request_id is null)
    or (report_id is null and sos_request_id is not null)
  )
);

create index if not exists idx_confirmations_report on public.confirmations (report_id);
create index if not exists idx_confirmations_sos on public.confirmations (sos_request_id);

-- 6. Relief Resources (inventory — responder-only management)
create table if not exists public.resources (
  id text primary key default ('res-' || gen_random_uuid()::text),
  name text not null,
  name_as text,
  category public.resource_category not null,
  total integer not null check (total >= 0),
  available integer not null check (available >= 0 and available <= total),
  depot_name text not null,
  district text not null default 'Dibrugarh',
  lat double precision not null,
  lng double precision not null,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- =====================================================================
-- Security Helper Functions (SECURITY DEFINER to safely query profiles)
-- =====================================================================

create or replace function public.current_user_role()
returns public.user_role
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select role from public.profiles where id = auth.uid()),
    'citizen'::public.user_role
  );
$$;

create or replace function public.is_responder()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'responder'::public.user_role
  );
$$;

-- Automatically create a `citizen` profile when a new auth user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name, role, phone_number)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)),
    'citizen',
    new.phone
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Prevent non-responders from escalating their own profile role.
-- Allows trusted SQL Editor / service_role / postgres sessions (where auth.uid() is null
-- or role is postgres/service_role/supabase_admin) to promote the first responder.
create or replace function public.prevent_role_self_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role <> old.role then
    if not (
      public.is_responder()
      or auth.uid() is null
      or current_setting('request.jwt.claim.role', true) = 'service_role'
      or current_user in ('postgres', 'supabase_admin')
    ) then
      raise exception 'Only responders (or SQL admin) can change user roles.';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_prevent_role_escalation on public.profiles;
create trigger trg_prevent_role_escalation
  before update on public.profiles
  for each row execute function public.prevent_role_self_escalation();

-- Increment confirmations/disputes counters automatically when a confirmation row is inserted
create or replace function public.apply_confirmation_vote()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.report_id is not null then
    if new.vote = 'confirm' then
      update public.reports set confirmations = confirmations + 1 where id = new.report_id;
    else
      update public.reports set disputes = disputes + 1 where id = new.report_id;
    end if;
  elsif new.sos_request_id is not null then
    if new.vote = 'confirm' then
      update public.sos_requests set confirmations = confirmations + 1 where id = new.sos_request_id;
    else
      update public.sos_requests set disputes = disputes + 1 where id = new.sos_request_id;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_apply_confirmation_vote on public.confirmations;
create trigger trg_apply_confirmation_vote
  after insert on public.confirmations
  for each row execute function public.apply_confirmation_vote();

-- =====================================================================
-- Non-PII Public Map Views (ZERO phone numbers or private SOS details!)
-- =====================================================================

-- Public reports view intentionally omits `reporter_phone`
create or replace view public.public_reports as
select
  id,
  type,
  water_severity,
  road_blocked_level,
  capacity,
  note,
  lat,
  lng,
  district,
  location_label,
  photo_path,
  photo_url,
  reporter_role,
  source,
  status,
  confirmations,
  disputes,
  duplicate_count,
  created_at,
  expires_at
from public.reports
where status = 'active';

-- Optional anonymous SOS pin view for situational awareness (NO phone, NO name, NO medical notes)
create or replace view public.public_sos_pins as
select
  id,
  people_count,
  lat,
  lng,
  district,
  location_label,
  status,
  confirmations,
  disputes,
  duplicate_count,
  created_at,
  expires_at
from public.sos_requests
where status in ('open', 'assigned');

-- Explicitly lock down views to SELECT only (no insert/update/delete/truncate)
revoke all on public.public_reports from anon, authenticated;
revoke all on public.public_sos_pins from anon, authenticated;
grant select on public.public_reports to anon, authenticated;
grant select on public.public_sos_pins to anon, authenticated;
