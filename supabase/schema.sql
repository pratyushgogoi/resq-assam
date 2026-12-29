-- ResQ Assam — Supabase PostgreSQL Schema
-- Run this in Supabase SQL Editor.

create extension if not exists "pgcrypto";

-- 1. Flood / Blocked Road / Safe Zone / SOS Reports
create table if not exists public.flood_reports (
  id text primary key,
  type text not null check (type in ('water_level', 'blocked_road', 'safe_zone', 'sos')),
  water_severity text check (water_severity in ('ankle', 'knee', 'waist', 'above_head')),
  road_blocked_level text check (road_blocked_level in ('partial', 'full')),
  people_count integer check (people_count >= 1),
  note text not null default '',
  lat double precision not null,
  lng double precision not null,
  district text not null default 'Dibrugarh',
  location_label text,
  photo_url text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '18 hours'),
  confirmations integer not null default 1,
  disputes integer not null default 0,
  duplicate_count integer not null default 0,
  source text not null default 'app' check (source in ('app', 'sms', 'offline_sync', 'seed')),
  status text not null default 'active' check (status in ('active', 'resolved', 'expired')),
  reporter_role text not null default 'citizen' check (reporter_role in ('citizen', 'volunteer', 'responder')),
  user_id uuid references auth.users(id) on delete set null
);

create index if not exists idx_reports_district_status on public.flood_reports (district, status);
create index if not exists idx_reports_created_at on public.flood_reports (created_at desc);

-- 2. Relief Resource Inventory
create table if not exists public.resource_inventory (
  id text primary key,
  name text not null,
  name_as text,
  category text not null check (category in ('boat', 'food_kit', 'medical_kit', 'volunteer_team', 'drinking_water')),
  total integer not null check (total >= 0),
  available integer not null check (available >= 0),
  depot_name text not null,
  lat double precision not null,
  lng double precision not null,
  updated_at timestamptz not null default now()
);

-- 3. AI-Proposed Dispatch Plans (Human-in-the-loop approval required)
create table if not exists public.dispatch_plans (
  id text primary key,
  status text not null default 'pending_approval' check (status in ('pending_approval', 'approved', 'rejected')),
  priority_summary text not null,
  assigned_depot text not null,
  payload jsonb not null,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now()
);

-- Row Level Security (RLS)
alter table public.flood_reports enable row level security;
alter table public.resource_inventory enable row level security;
alter table public.dispatch_plans enable row level security;

-- Public read access for disaster situational awareness
create policy "Public can read active reports"
  on public.flood_reports for select using (true);

create policy "Anyone can submit flood or SOS reports"
  on public.flood_reports for insert with check (true);

create policy "Anyone can vote/confirm/dispute reports"
  on public.flood_reports for update using (true);

create policy "Public can read resource inventory"
  on public.resource_inventory for select using (true);

create policy "Authenticated responders update inventory"
  on public.resource_inventory for update using (auth.role() = 'authenticated');

create policy "Public can read dispatch plans"
  on public.dispatch_plans for select using (true);

create policy "Authenticated responders manage dispatch plans"
  on public.dispatch_plans for all using (auth.role() = 'authenticated');

-- Enable Realtime broadcasts
alter publication supabase_realtime add table public.flood_reports;
alter publication supabase_realtime add table public.resource_inventory;
alter publication supabase_realtime add table public.dispatch_plans;

-- Seed Dibrugarh pilot resource inventory
insert into public.resource_inventory (id, name, name_as, category, total, available, depot_name, lat, lng)
values
  ('inv-boat-1', 'Inflatable Rescue Boats (SDRF)', 'উদ্ধাৰকাৰী নাও (SDRF)', 'boat', 8, 6, 'Chowkidingee Relief Depot', 27.4728, 94.9120),
  ('inv-food-1', 'Dry Ration Family Kits (7-day)', 'শুকান খাদ্যৰ টোপোলা (৭ দিন)', 'food_kit', 400, 265, 'Chowkidingee Relief Depot', 27.4728, 94.9120),
  ('inv-med-1', 'Emergency Medical & Insulin Kits', 'জৰুৰীকালীন চিকিৎসা কিট', 'medical_kit', 120, 84, 'AMCH Staging Hub', 27.4602, 94.9041),
  ('inv-water-1', 'Drinking Water Jerrycans (20L)', 'খোৱা পানীৰ জাৰ (২০ লিটাৰ)', 'drinking_water', 300, 210, 'Chowkidingee Relief Depot', 27.4728, 94.9120),
  ('inv-team-1', 'Trained Volunteer Squads (4-person)', 'প্ৰশিক্ষিত স্বেচ্ছাসেৱক দল', 'volunteer_team', 12, 7, 'DU Relief Camp', 27.4508, 94.8965)
on conflict (id) do nothing;
