-- =====================================================================
-- ResQ Assam — Migration 0002: Row Level Security, Storage & Realtime
-- Rules:
--   1. Anyone can submit a report or SOS request.
--   2. Only responders can see phone numbers, full SOS details, and manage resources.
--   3. Volunteers & citizens can read non-PII reports and vote via confirmations.
--   4. Realtime broadcasts new pins live without page refresh.
-- =====================================================================

alter table public.profiles enable row level security;
alter table public.reports enable row level security;
alter table public.sos_requests enable row level security;
alter table public.confirmations enable row level security;
alter table public.resources enable row level security;

-- ---------------- PROFILES ----------------
drop policy if exists "Users read own profile or responder reads all" on public.profiles;
create policy "Users read own profile or responder reads all"
  on public.profiles for select
  using (auth.uid() = id or public.is_responder());

drop policy if exists "Users update own profile" on public.profiles;
create policy "Users update own profile"
  on public.profiles for update
  using (auth.uid() = id or public.is_responder())
  with check (auth.uid() = id or public.is_responder());

-- ---------------- REPORTS ----------------
-- First revoke ALL table-level SELECT from anon and authenticated,
-- then explicitly grant SELECT ONLY on non-private columns (omitting `reporter_phone`).
revoke select on table public.reports from anon, authenticated;
grant select (
  id, type, water_severity, road_blocked_level, capacity, note,
  lat, lng, district, location_label, photo_path, photo_url,
  reporter_role, created_by, source, status, confirmations, disputes,
  duplicate_count, created_at, expires_at
) on public.reports to anon, authenticated;

-- Explicitly revoke ALL privileges on public views, then grant SELECT only
revoke all on public.public_reports from anon, authenticated;
revoke all on public.public_sos_pins from anon, authenticated;
grant select on public.public_reports to anon, authenticated;
grant select on public.public_sos_pins to anon, authenticated;

-- Responders can read phone numbers via a dedicated SECURITY DEFINER RPC below
create or replace function public.responder_get_report_contacts()
returns table (
  report_id text,
  reporter_phone text,
  district text,
  location_label text
)
language sql
stable
security definer
set search_path = public
as $$
  select id, reporter_phone, district, location_label
  from public.reports
  where public.is_responder() and reporter_phone is not null;
$$;

grant execute on function public.responder_get_report_contacts() to authenticated;

drop policy if exists "Anyone can read active reports" on public.reports;
create policy "Anyone can read active reports"
  on public.reports for select
  using (status = 'active' or public.is_responder());

drop policy if exists "Anyone can submit a report" on public.reports;
create policy "Anyone can submit a report"
  on public.reports for insert
  with check (true);

drop policy if exists "Only responders update or delete reports" on public.reports;
create policy "Only responders update or delete reports"
  on public.reports for update
  using (public.is_responder())
  with check (public.is_responder());

drop policy if exists "Only responders delete reports" on public.reports;
create policy "Only responders delete reports"
  on public.reports for delete
  using (public.is_responder());

-- ---------------- SOS REQUESTS ----------------
-- Anyone can submit an SOS request, ONLY responders can read/manage SOS details & phone numbers!
drop policy if exists "Anyone can submit an SOS request" on public.sos_requests;
create policy "Anyone can submit an SOS request"
  on public.sos_requests for insert
  with check (true);

drop policy if exists "Only responders can view SOS details" on public.sos_requests;
create policy "Only responders can view SOS details"
  on public.sos_requests for select
  using (public.is_responder());

drop policy if exists "Only responders can update SOS requests" on public.sos_requests;
create policy "Only responders can update SOS requests"
  on public.sos_requests for update
  using (public.is_responder())
  with check (public.is_responder());

drop policy if exists "Only responders can delete SOS requests" on public.sos_requests;
create policy "Only responders can delete SOS requests"
  on public.sos_requests for delete
  using (public.is_responder());

-- ---------------- CONFIRMATIONS ----------------
drop policy if exists "Anyone can read confirmation counts" on public.confirmations;
create policy "Anyone can read confirmation counts"
  on public.confirmations for select
  using (true);

drop policy if exists "Anyone can confirm or dispute" on public.confirmations;
create policy "Anyone can confirm or dispute"
  on public.confirmations for insert
  with check (true);

-- ---------------- RESOURCES ----------------
-- Read-only summary available for situational awareness; ONLY responders manage inventory
drop policy if exists "Authenticated or public can read resources" on public.resources;
create policy "Authenticated or public can read resources"
  on public.resources for select
  using (true);

drop policy if exists "Only responders insert resources" on public.resources;
create policy "Only responders insert resources"
  on public.resources for insert
  with check (public.is_responder());

drop policy if exists "Only responders update resources" on public.resources;
create policy "Only responders update resources"
  on public.resources for update
  using (public.is_responder())
  with check (public.is_responder());

drop policy if exists "Only responders delete resources" on public.resources;
create policy "Only responders delete resources"
  on public.resources for delete
  using (public.is_responder());

-- =====================================================================
-- Storage Bucket: report-photos (max 5 MB, images only)
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'report-photos',
  'report-photos',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic']
)
on conflict (id) do update
  set file_size_limit = 5242880,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic'];

drop policy if exists "Public can view report photos" on storage.objects;
create policy "Public can view report photos"
  on storage.objects for select
  using (bucket_id = 'report-photos');

drop policy if exists "Anyone can upload report photos" on storage.objects;
create policy "Anyone can upload report photos"
  on storage.objects for insert
  with check (bucket_id = 'report-photos');

drop policy if exists "Only responders can delete report photos" on storage.objects;
create policy "Only responders can delete report photos"
  on storage.objects for delete
  using (bucket_id = 'report-photos' and public.is_responder());

-- =====================================================================
-- Realtime Publication (live map pins without refresh)
-- Note: Supabase Realtime respects RLS automatically per subscriber!
-- =====================================================================
do $$ begin
  alter publication supabase_realtime add table public.reports;
exception when duplicate_object then null; end $$;

do $$ begin
  alter publication supabase_realtime add table public.sos_requests;
exception when duplicate_object then null; end $$;

do $$ begin
  alter publication supabase_realtime add table public.confirmations;
exception when duplicate_object then null; end $$;

do $$ begin
  alter publication supabase_realtime add table public.resources;
exception when duplicate_object then null; end $$;
