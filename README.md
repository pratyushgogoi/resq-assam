# ResQ — Assam Flood Mapping & Relief Routing

Crowd-sourced flood mapping, hazard-aware A* relief routing, offline PWA + SMS fallback, and MCP-powered AI agents for Assam — piloted in **Dibrugarh**.

> **Design System:** Strictly **Black (`#000000`)**, **White (`#FFFFFF`)**, and **Cyan (`#00E5FF`)** for maximum contrast in emergency conditions. Every map pin combines a distinct **SVG icon**, border treatment, and **text label** (never color alone).

---

## Features

- **Animated Start Screen Popup:** Closable full-screen water-flow canvas over black showing Assam river water levels (`Open-Meteo GloFAS` live discharge when online + clearly labelled **DEMO** stage heights alongside reference CWC danger marks), plus **Open Assam Map**, **Report**, **Need Help (SOS)**, and **112**.
- **Interactive Assam Map (Leaflet + OpenStreetMap):**
  - Prominent **Assam Map** button for instant reset to the full state view.
  - Bundled **35-district Assam GeoJSON** (`public/data/assam-districts.geojson`). Tap any district to zoom smoothly and filter its reports.
  - Instant local search for districts, towns, villages, and landmarks (plus optional online Nominatim lookup).
  - **My Location** GPS button with accuracy ring.
- **Crowd-Sourced Reporting:** Drop pins for water level (`ankle`, `knee`, `waist`, `above head`), blocked road (`partial`/`full`), safe zone (capacity), or SOS (people count). Includes optional photo, timestamp, GPS, confirm/dispute voting, age-based visual fading/expiry, and automatic nearby duplicate merging.
- **Hazard-Aware A* Relief Routing (Dibrugarh Pilot):**
  - Runs client-side A* directly on a **real OpenStreetMap road graph** for Dibrugarh (`public/data/dibrugarh-roads.json` — 2,276 nodes, 2,759 edges).
  - Excludes fully blocked roads and `waist` / `above head` flooded segments; penalises `ankle` / `knee` and partially blocked roads.
  - Auto-recalculates whenever reports change.
  - Multi-stop relief planning prioritised by SOS urgency and people count.
  - Always labelled **ADVISORY ONLY** with report data freshness timestamp.
- **Offline PWA & SMS Fallback:**
  - `vite-plugin-pwa` caches the app shell, Assam district GeoJSON, and Dibrugarh road graph (explicitly **does not** bulk-cache public OSM tiles to respect OSM Tile Usage Policy).
  - Offline reports queue in **IndexedDB** and automatically sync on reconnect.
  - Offline `sms:` launcher generates compact codes like `FLD W 3 27.4728 94.9120`.
  - Shared parser powers both `api/sms-webhook.ts` and the built-in **SMS Simulator**.
- **AI Agents & MCP Server:**
  - Shared MCP tool registry (`src/lib/mcpTools.ts`) exposing `reports`, `routing`, and `inventory`.
  - **Agent 1:** Verify & Deduplicate reports.
  - **Agent 2:** Rank SOS urgency.
  - **Agent 3:** Propose dispatch plans with **human-in-the-loop approval** (Approve / Reject before deducting inventory).
  - Exposed via HTTP (`/api/mcp`) and standalone stdio server (`mcp-server/index.ts`).
- **Extras:** English / Assamese (`অসমীয়া`) toggle, role switcher (`Citizen` / `Volunteer` / `Responder`), Responder Dashboard, seeded demo dataset, and prominent **112** emergency call button.

---

## Local Development

```bash
npm install
npm run dev
```

The app runs immediately in **Local Demo Mode** (persisting to `localStorage` + `IndexedDB`) with zero configuration required.

---

## Supabase Setup (Optional Live Realtime Backend)

Follow the complete step-by-step guide in [`SUPABASE_SETUP.md`](./SUPABASE_SETUP.md):

1. Create a Supabase project.
2. Run the ordered migrations in **SQL Editor**:
   - [`supabase/migrations/0001_schema.sql`](./supabase/migrations/0001_schema.sql) — tables (`profiles`, `reports`, `sos_requests`, `confirmations`, `resources`), role triggers, and non-PII views.
   - [`supabase/migrations/0002_rls_policies.sql`](./supabase/migrations/0002_rls_policies.sql) — table-level `REVOKE` + column-level `GRANT`, strict RLS, `report-photos` Storage bucket, and `supabase_realtime`.
   - [`supabase/seed.sql`](./supabase/seed.sql) — optional demo data (for non-live demos only).
3. Copy `.env.example` to `.env` and fill in:
   ```env
   # Browser-safe public keys
   VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR_ANON_KEY
   VITE_SMS_GATEWAY_NUMBER=+91XXXXXXXXXX   # Optional — hides SMS sending UI if unset

   # Server-only secrets (NEVER prefix with VITE_)
   SUPABASE_URL=https://YOUR_PROJECT.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVICE_ROLE_KEY
   SMS_WEBHOOK_SECRET=choose-a-strong-random-secret
   MCP_API_KEY=choose-a-strong-mcp-api-key
   ```
4. Restart `npm run dev` — the status strip switches from `LOCAL DEMO STORE` to `SUPABASE LIVE`, hides the demo role dropdown, disables demo data, and enables **Responder Login** inside the Responder Dashboard.

---

## SMS Protocol & Webhook

Compact format:
```text
FLD <W|B|S|SOS> <VALUE> <LAT> <LNG> [NOTE]
```
Examples:
- `FLD W 3 27.4728 94.9120 Chowkidingee` — Waist-deep water (`1`=ankle, `2`=knee, `3`=waist, `4`=above head)
- `FLD B 2 27.4775 94.9225 Tree fallen` — Fully blocked road (`1`=partial, `2`=full)
- `FLD S 90 27.4680 94.9080 School hall` — Safe zone (capacity 90)
- `FLD SOS 6 27.4920 94.9305 Need boat` — SOS for 6 stranded people

Test `POST /api/sms-webhook` (`SMS_WEBHOOK_SECRET` is mandatory — accepted via `x-resq-secret`, `Authorization: Bearer <secret>`, or `?token=<secret>`):
```bash
curl -X POST "https://your-app.vercel.app/api/sms-webhook?token=YOUR_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"Body":"FLD W 3 27.4728 94.9120"}'
```

---

## Standalone MCP Server

```bash
cd mcp-server
npm install
npm start
```

Or query the **protected** serverless HTTP endpoint (requires `Authorization: Bearer <MCP_API_KEY>` or `x-mcp-api-key`):
```bash
curl -H "Authorization: Bearer YOUR_MCP_API_KEY" https://your-app.vercel.app/api/mcp
curl -X POST https://your-app.vercel.app/api/mcp \
  -H "Authorization: Bearer YOUR_MCP_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"tool":"rank_sos_reports","arguments":{"district":"Dibrugarh"}}'
```

---

## Deploy to Vercel

1. Push this folder to a GitHub repository.
2. Import the repository in [Vercel](https://vercel.com/new) (Vite preset is auto-detected).
3. Add environment variables from `.env.example` under **Settings → Environment Variables**.
4. Deploy. `vercel.json` handles SPA rewrites, `/api/*` serverless functions, and service worker cache headers.

---

## Data Attribution & Safety Notice

- District boundaries: Open Assam 35-district GeoJSON (`axomrank/assam-maps`).
- Dibrugarh road network: © OpenStreetMap contributors (Overpass API extract).
- River water levels: Reference CWC danger/warning marks paired with optional Open-Meteo GloFAS discharge; stage heights (m) are clearly labelled **DEMO DATA** when live CWC telemetry is unavailable.
- Routing output is **ADVISORY ONLY** — always verify ground conditions and dial **112** for life-threatening emergencies.
