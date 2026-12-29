# ResQ Assam — Supabase Backend Setup Guide

This guide walks through setting up the complete **Supabase** backend for ResQ:
- **Tables:** `profiles`, `reports`, `sos_requests`, `confirmations`, `resources`
- **Roles:** `citizen`, `volunteer`, `responder`
- **Row Level Security (RLS):** Anyone can submit reports/SOS; **only responders** can view phone numbers, read full SOS details, and manage resources.
- **Realtime:** Live map pins, votes, and resource updates with zero refresh.
- **Storage:** `report-photos` bucket (images only, max 5 MB).
- **Edge Function:** `supabase/functions/sms-webhook` parses incoming compact SMS codes and writes to `reports` / `sos_requests`.
- **Secrets:** Service-role and SMS webhook keys stay strictly on the server — never in the browser bundle.

---

## Step 1 — Create a Supabase Project

1. Go to [supabase.com](https://supabase.com/dashboard) and click **New Project**.
2. Choose a name (e.g. `resq-assam`), pick the **Mumbai (`ap-south-1`)** region (lowest latency for Assam), and set a strong DB password.
3. Wait ~1 minute for provisioning.

---

## Step 2 — Run SQL Migrations & Seed Data

Open **SQL Editor → New Query** and run these three files **in order**:

1. [`supabase/migrations/0001_schema.sql`](./supabase/migrations/0001_schema.sql)  
   Creates enums, `profiles`, `reports`, `sos_requests`, `confirmations`, `resources`, helper functions (`is_responder()`, `current_user_role()`), vote-counting triggers, role-escalation protection, and non-PII views (`public_reports`, `public_sos_pins`).
2. [`supabase/migrations/0002_rls_policies.sql`](./supabase/migrations/0002_rls_policies.sql)  
   Enables strict RLS on all 5 tables, locks `reporter_phone` column access, creates `report-photos` Storage bucket + policies, and adds tables to `supabase_realtime`.
3. [`supabase/seed.sql`](./supabase/seed.sql)  
   Seeds realistic Assam/Dibrugarh demo reports, SOS requests, confirmations, and relief inventory.

*(Or via Supabase CLI: `supabase link --project-ref <REF>` → `supabase db push` → run `seed.sql`.)*

---

## Step 3 — Verify Storage Bucket

1. Go to **Storage → Buckets** and confirm **`report-photos`** exists (`Public`, `5 MB` limit, image MIME types only).
2. Confirm upload (`INSERT`) and public read (`SELECT`) policies are active under **Storage → Policies**.

---

## Step 4 — Create a Responder Account

1. Go to **Authentication → Users → Add User** and create an email/password account (e.g. `responder@assam.gov.in`).
   - A trigger automatically creates a `profiles` row with role `citizen`.
2. Promote that user to `responder` in the **SQL Editor**:
   ```sql
   update public.profiles
   set role = 'responder', display_name = 'Dibrugarh Control Room'
   where id = (
     select id from auth.users where email = 'responder@assam.gov.in'
   );
   ```
3. Non-responders **cannot** change their own role — trigger `trg_prevent_role_escalation` blocks it.

---

## Step 5 — Configure Frontend Environment Variables (Public Keys Only)

Copy `.env.example` to `.env` and fill **ONLY** the two `VITE_*` browser-safe keys from **Settings → API**:

```env
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=eyJ...your-anon-public-key...
# Optional: SMS gateway number (e.g. +91XXXXXXXXXX). SMS sending UI stays hidden if blank.
VITE_SMS_GATEWAY_NUMBER=
```

> **Never** prefix `SUPABASE_SERVICE_ROLE_KEY`, `SMS_WEBHOOK_SECRET`, or `MCP_API_KEY` with `VITE_`. Vite bundles every `VITE_*` variable into client JavaScript.

Restart the app (`npm run dev`). The status strip badge switches from **`LOCAL DEMO STORE`** to **`SUPABASE LIVE`**, hides the demo role dropdown, disables demo data, and enables **Responder Login** inside the Responder Dashboard.

---

## Step 6 — Deploy the SMS Webhook Edge Function (Server Secrets Only)

Install the [Supabase CLI](https://supabase.com/docs/guides/cli), then run:

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF

# Set server-only secret (REQUIRED — webhook returns 503 if unset, 401 if invalid)
supabase secrets set SMS_WEBHOOK_SECRET="choose-a-strong-random-secret"

# Deploy Edge Function (verify_jwt = false so SMS gateways can POST with secret)
supabase functions deploy sms-webhook
```

*(Supabase automatically injects `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` into the Edge Function runtime.)*

The webhook accepts `SMS_WEBHOOK_SECRET` in **any** of three provider-compatible forms:
- Header: `x-resq-secret: <secret>`
- Header: `Authorization: Bearer <secret>`
- Query param: `?token=<secret>` *(best for Twilio / Textlocal / gateways that only configure a URL)*

Test it with `curl`:

```bash
# Public water-level pin -> saved in public.reports (district auto-detected; "Unknown" if outside)
curl -X POST "https://YOUR_PROJECT_REF.supabase.co/functions/v1/sms-webhook?token=choose-a-strong-random-secret" \
  -H "Content-Type: application/json" \
  -d '{"Body":"FLD W 3 27.4728 94.9120 Graham Bazar test","From":"+919864000111"}'

# SOS pin -> saved in public.sos_requests (phone number visible to responders only)
curl -X POST "https://YOUR_PROJECT_REF.supabase.co/functions/v1/sms-webhook" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer choose-a-strong-random-secret" \
  -d '{"Body":"FLD SOS 5 27.4912 94.9288 Need boat","From":"+919864000222"}'
```

---

## Step 7 — Verify RLS Security Rules

Run these quick checks:
1. **Unauthenticated (`anon`) query on `sos_requests`:** Returns `0` rows (phone numbers & medical notes hidden).
2. **Unauthenticated query on `public_reports`:** Returns active pins **without** `reporter_phone`.
3. **Unauthenticated `UPDATE` on `resources`:** Blocked by RLS (`403` / `0` rows updated).
4. **Authenticated `responder` query on `sos_requests`:** Returns full SOS queue including `phone_number`, `contact_name`, `medical_needs`.

---

## Step 8 — Test Live Realtime Across Two Devices

1. Open the app on **Device A** (phone or browser tab 1) and **Device B** (laptop or browser tab 2).
2. On **Device A**, open **Report**, drop a `Water Level` pin in `Dibrugarh` (e.g. `Landmark: Realtime Sync Test`).
3. Watch **Device B** — **without refreshing**, the new pin appears immediately on the map with a live toast notification.
4. Click **Confirm** on Device B — the confirmation count increments live on Device A.

> **Note:** Before adding Supabase credentials, the app mirrors this exact UX across multiple browser tabs on the same device using `BroadcastChannel('resq-assam-live')` + `localStorage` storage events. Once `VITE_SUPABASE_URL` & `VITE_SUPABASE_ANON_KEY` are set, Supabase Realtime automatically takes over across different physical devices over the internet.

---

## Security Summary

| Secret / Key | Where It Lives | Exposed to Browser? |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | `.env` / Vercel Env | Yes (public) |
| `VITE_SUPABASE_ANON_KEY` | `.env` / Vercel Env | Yes (safe because RLS protects all tables) |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Edge Function runtime / Vercel Server Env | **NO — Server only** |
| `SMS_WEBHOOK_SECRET` | Supabase Secrets / Vercel Server Env | **NO — Server only** |
