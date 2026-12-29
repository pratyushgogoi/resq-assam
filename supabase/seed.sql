-- =====================================================================
-- ResQ Assam — Demo Seed Data
-- Run AFTER migrations 0001_schema.sql and 0002_rls_policies.sql.
-- =====================================================================

-- 1. Relief Resources (Dibrugarh pilot depot & staging hubs)
insert into public.resources (id, name, name_as, category, total, available, depot_name, district, lat, lng)
values
  ('inv-boat-1', 'Inflatable Rescue Boats (SDRF)', 'উদ্ধাৰকাৰী নাও (SDRF)', 'boat', 8, 6, 'Chowkidingee Relief Depot', 'Dibrugarh', 27.4728, 94.9120),
  ('inv-food-1', 'Dry Ration Family Kits (7-day)', 'শুকান খাদ্যৰ টোপোলা (৭ দিন)', 'food_kit', 400, 265, 'Chowkidingee Relief Depot', 'Dibrugarh', 27.4728, 94.9120),
  ('inv-med-1', 'Emergency Medical & Insulin Kits', 'জৰুৰীকালীন চিকিৎসা কিট', 'medical_kit', 120, 84, 'AMCH Staging Hub', 'Dibrugarh', 27.4602, 94.9041),
  ('inv-water-1', 'Drinking Water Jerrycans (20L)', 'খোৱা পানীৰ জাৰ (২০ লিটাৰ)', 'drinking_water', 300, 210, 'Chowkidingee Relief Depot', 'Dibrugarh', 27.4728, 94.9120),
  ('inv-team-1', 'Trained Volunteer Squads (4-person)', 'প্ৰশিক্ষিত স্বেচ্ছাসেৱক দল', 'volunteer_team', 12, 7, 'DU Relief Camp', 'Dibrugarh', 27.4508, 94.8965)
on conflict (id) do nothing;

-- 2. Flood / Blocked Road / Safe Zone Reports (Assam-wide + Dibrugarh pilot)
insert into public.reports (
  id, type, water_severity, road_blocked_level, capacity, note,
  lat, lng, district, location_label, reporter_phone, reporter_role, source, status,
  confirmations, disputes, duplicate_count
)
values
  ('seed-dib-water-1', 'water_level', 'waist', null, null,
   'Graham Bazar north junction flooded waist-deep. Small cars cannot pass.',
   27.4852, 94.9188, 'Dibrugarh', 'Graham Bazar Crossing', '+919864000101', 'volunteer', 'seed', 'active', 6, 0, 1),
  ('seed-dib-water-2', 'water_level', 'knee', null, null,
   'Knee-deep standing water near HS Road market stretch. High-clearance trucks only.',
   27.4760, 94.9155, 'Dibrugarh', 'HS Road Central', '+919864000102', 'citizen', 'seed', 'active', 3, 0, 0),
  ('seed-dib-water-3', 'water_level', 'ankle', null, null,
   'Ankle-deep runoff near Mancotta Road corner.',
   27.4695, 94.9180, 'Dibrugarh', 'Mancotta Road Corner', null, 'citizen', 'seed', 'active', 2, 1, 0),
  ('seed-dib-blocked-1', 'blocked_road', null, 'full', null,
   'Fallen tree & culvert washout blocking Paltan Bazar–Convoy Road link.',
   27.4810, 94.9268, 'Dibrugarh', 'Convoy Road Culvert', '+919864000103', 'responder', 'seed', 'active', 5, 0, 0),
  ('seed-dib-safe-1', 'safe_zone', null, null, 180,
   'Elevated relief shelter open with dry rations, solar charging & first aid desk.',
   27.4602, 94.9041, 'Dibrugarh', 'AMCH Campus Shelter', null, 'responder', 'seed', 'active', 9, 0, 0),
  ('seed-dib-safe-2', 'safe_zone', null, null, 120,
   'Dibrugarh University indoor auditorium open for evacuees.',
   27.4508, 94.8965, 'Dibrugarh', 'DU Relief Camp', null, 'volunteer', 'seed', 'active', 7, 0, 0),
  ('seed-ghy-1', 'water_level', 'knee', null, null,
   'Waterlogging on RG Baruah Road stretch after heavy overnight rain.',
   26.1710, 91.7730, 'Kamrup Metropolitan', 'Zoo Road Tiniali, Guwahati', null, 'citizen', 'seed', 'active', 4, 0, 0),
  ('seed-jor-1', 'water_level', 'waist', null, null,
   'Neamati Ghat approach road submerged; river crossing paused.',
   26.8540, 94.2440, 'Jorhat', 'Neamati Ghat', null, 'volunteer', 'seed', 'active', 5, 0, 0),
  ('seed-sil-1', 'blocked_road', null, 'full', null,
   'Barak overflow submerging low approach near Annapurna Ghat.',
   24.8350, 92.7890, 'Cachar', 'Annapurna Ghat, Silchar', null, 'responder', 'seed', 'active', 4, 0, 0),
  ('seed-dhe-1', 'safe_zone', null, null, 250,
   'High-school relief camp with clean water tankers.',
   27.4840, 94.5610, 'Dhemaji', 'Dhemaji HS Shelter', null, 'responder', 'seed', 'active', 6, 0, 0),
  ('seed-tez-1', 'water_level', 'above_head', null, null,
   'Low-lying riverine pocket submerged above head height near bank.',
   26.6250, 92.8120, 'Sonitpur', 'Jahajghat Pocket', null, 'volunteer', 'seed', 'active', 3, 0, 0)
on conflict (id) do nothing;

-- 3. SOS Requests (PII protected by RLS — visible ONLY to authenticated responders)
insert into public.sos_requests (
  id, people_count, contact_name, phone_number, medical_needs, note,
  lat, lng, district, location_label, reporter_role, source, status, urgency_score,
  confirmations, disputes, duplicate_count
)
values
  ('seed-dib-sos-1', 7, 'Demo Citizen A', '+919864000901', 'Elderly mobility assistance',
   'Elderly couple and 5 family members stranded on roof near Maijan embankment breach. Need boat.',
   27.4932, 94.9255, 'Dibrugarh', 'Maijan Ghat Embankment', 'citizen', 'seed', 'open', 86, 4, 0, 1),
  ('seed-dib-sos-2', 14, 'Demo Volunteer B', '+919864000902', 'Infant formula & drinking water',
   '14 people incl. 2 infants trapped in community school ground, drinking water exhausted.',
   27.4792, 94.9462, 'Dibrugarh', 'Lahoal East Lowlands', 'volunteer', 'seed', 'open', 95, 5, 0, 2),
  ('seed-dib-sos-3', 4, 'Demo Citizen C', '+919864000903', 'Insulin refrigeration needed',
   'Medical emergency — insulin needed, ankle-to-knee water around house near Jyoti Nagar.',
   27.4660, 94.9295, 'Dibrugarh', 'Jyoti Nagar Lane 4', 'citizen', 'sms', 'open', 79, 2, 0, 0),
  ('seed-maj-1', 11, 'Demo Citizen D', '+919864000904', 'Boat evacuation',
   'Chapori hamlet cut off by Brahmaputra swell; ferry suspended.',
   26.9520, 94.1580, 'Majuli', 'Kamalabari Chapori', 'citizen', 'sms', 'open', 82, 3, 0, 0)
on conflict (id) do nothing;

-- 4. Sample Confirmations (insert only if empty so re-running stays clean)
insert into public.confirmations (report_id, vote, voter_role, note)
select 'seed-dib-water-1', 'confirm', 'volunteer', 'Verified visually near market crossing'
where not exists (select 1 from public.confirmations where report_id = 'seed-dib-water-1');

insert into public.confirmations (report_id, vote, voter_role, note)
select 'seed-dib-blocked-1', 'confirm', 'responder', 'Road barricaded by SDRF team'
where not exists (select 1 from public.confirmations where report_id = 'seed-dib-blocked-1');
