import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseSmsCode } from '../src/lib/smsProtocol';

let cachedGeoJson: GeoJSON.FeatureCollection | null = null;
function loadDistrictsGeoJson(): GeoJSON.FeatureCollection | null {
  if (cachedGeoJson) return cachedGeoJson;
  try {
    const filePath = path.join(process.cwd(), 'public', 'data', 'assam-districts.geojson');
    cachedGeoJson = JSON.parse(fs.readFileSync(filePath, 'utf8')) as GeoJSON.FeatureCollection;
    return cachedGeoJson;
  } catch {
    return null;
  }
}

function timingSafeMatch(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

function extractSecret(req: {
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  url?: string;
}): string {
  const rawHeader = req.headers?.['x-resq-secret'];
  if (typeof rawHeader === 'string' && rawHeader.trim()) return rawHeader.trim();

  const authHeader = req.headers?.authorization ?? req.headers?.Authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }

  const qToken = req.query?.token;
  if (typeof qToken === 'string' && qToken.trim()) return qToken.trim();

  if (req.url) {
    try {
      const u = new URL(req.url, 'http://localhost');
      return (u.searchParams.get('token') ?? '').trim();
    } catch {
      // Ignore invalid URL
    }
  }
  return '';
}

/**
 * Vercel Serverless Function: POST /api/sms-webhook
 * REQUIRES `SMS_WEBHOOK_SECRET` (fail-closed 503 if unset, 401 if invalid).
 * Accepts secret via:
 *   - Header: `x-resq-secret: <secret>`
 *   - Header: `Authorization: Bearer <secret>`
 *   - Query:  `?token=<secret>` (Twilio / SMS providers that only allow configuring a webhook URL)
 * Detects Assam district from `public/data/assam-districts.geojson`, using "Unknown" if outside.
 */
export default async function handler(
  req: {
    method?: string;
    url?: string;
    headers?: Record<string, string | string[] | undefined>;
    query?: Record<string, string | string[] | undefined>;
    body?: unknown;
  },
  res: { status: (code: number) => { json: (data: unknown) => void } }
) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed. Use POST.' });
  }

  const expectedSecret = (process.env.SMS_WEBHOOK_SECRET ?? '').trim();
  if (!expectedSecret) {
    return res.status(503).json({
      ok: false,
      error: 'Webhook disabled: SMS_WEBHOOK_SECRET is not configured on the server.'
    });
  }

  const providedSecret = extractSecret(req);
  if (!providedSecret || !timingSafeMatch(providedSecret, expectedSecret)) {
    return res.status(401).json({ ok: false, error: 'Unauthorized: invalid or missing webhook secret.' });
  }

  let bodyObj: Record<string, unknown> = {};
  if (typeof req.body === 'string') {
    try {
      bodyObj = JSON.parse(req.body) as Record<string, unknown>;
    } catch {
      const params = new URLSearchParams(req.body);
      bodyObj = Object.fromEntries(params.entries());
    }
  } else if (req.body && typeof req.body === 'object') {
    bodyObj = req.body as Record<string, unknown>;
  }

  const rawText = String(bodyObj.Body ?? bodyObj.message ?? bodyObj.text ?? '').trim();
  const parsed = parseSmsCode(rawText, loadDistrictsGeoJson());

  if (!parsed.ok || !parsed.report) {
    return res.status(400).json({ ok: false, error: parsed.error ?? 'Could not parse SMS code.' });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    return res.status(503).json({
      ok: false,
      error: 'Server missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.'
    });
  }

  const r = parsed.report;
  const isSos = r.type === 'sos';
  const table = isSos ? 'sos_requests' : 'reports';
  const row = isSos
    ? {
        id: r.id,
        people_count: r.peopleCount ?? 1,
        phone_number: typeof bodyObj.From === 'string' ? bodyObj.From : null,
        note: r.note,
        lat: r.lat,
        lng: r.lng,
        district: r.district,
        location_label: r.locationLabel ?? null,
        reporter_role: 'citizen',
        source: 'sms',
        status: 'open'
      }
    : {
        id: r.id,
        type: r.type,
        water_severity: r.waterSeverity ?? null,
        road_blocked_level: r.roadBlockedLevel ?? null,
        capacity: r.type === 'safe_zone' ? r.peopleCount ?? null : null,
        note: r.note,
        lat: r.lat,
        lng: r.lng,
        district: r.district,
        location_label: r.locationLabel ?? null,
        reporter_phone: typeof bodyObj.From === 'string' ? bodyObj.From : null,
        reporter_role: 'citizen',
        source: 'sms',
        status: 'active',
        expires_at: r.expiresAt
      };

  const resp = await fetch(`${supabaseUrl}/rest/v1/${table}`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal'
    },
    body: JSON.stringify(row)
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => 'Database insert failed');
    return res.status(500).json({ ok: false, error: errText });
  }

  return res.status(200).json({
    ok: true,
    table,
    storedInSupabase: true,
    report: r,
    replyMessage: `ResQ OK: Logged ${isSos ? 'SOS' : r.type.toUpperCase()} in ${r.district}.`
  });
}
