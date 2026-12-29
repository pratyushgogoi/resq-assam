// =====================================================================
// ResQ Assam — Supabase Edge Function: `sms-webhook`
// Receives incoming SMS webhooks (JSON or Twilio form-urlencoded),
// REQUIRES `SMS_WEBHOOK_SECRET` (fail-closed 503 if unset, 401 if invalid),
// accepts secret via `x-resq-secret`, `Authorization: Bearer <secret>`,
// or `?token=<secret>` (for SMS providers like Twilio that only set a URL).
// Detects district from real Assam GeoJSON polygons; returns "Unknown" if outside.
// Saves:
//   - W / B / S -> `public.reports`
//   - SOS       -> `public.sos_requests`
// Secret keys stay strictly on the server via Deno.env.get().
// =====================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import districtsGeoJson from './assam-districts.json' with { type: 'json' };

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-resq-secret'
};

type WaterSeverity = 'ankle' | 'knee' | 'waist' | 'above_head';

const CODE_TO_WATER: Record<string, WaterSeverity> = {
  '1': 'ankle',
  '2': 'knee',
  '3': 'waist',
  '4': 'above_head'
};

function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

function pointInRing(lng: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPolygon(lng: number, lat: number, rings: number[][][]): boolean {
  if (rings.length === 0 || !pointInRing(lng, lat, rings[0])) return false;
  for (let h = 1; h < rings.length; h++) {
    if (pointInRing(lng, lat, rings[h])) return false;
  }
  return true;
}

function detectDistrict(lat: number, lng: number): string {
  const fc = districtsGeoJson as {
    features?: { properties?: { name?: string }; geometry?: { type: string; coordinates: unknown } }[];
  };
  for (const feature of fc.features ?? []) {
    const geom = feature.geometry;
    const rawName = String(feature.properties?.name ?? '').replace(/\s+/g, ' ').trim();
    if (!geom || !rawName) continue;
    if (geom.type === 'Polygon') {
      if (pointInPolygon(lng, lat, geom.coordinates as number[][][])) return rawName;
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates as number[][][][]) {
        if (pointInPolygon(lng, lat, poly)) return rawName;
      }
    }
  }
  return 'Unknown';
}

function parseSms(rawMessage: string, senderPhone?: string) {
  const rawParts = rawMessage.trim().split(/\s+/);
  const parts = rawMessage.trim().toUpperCase().split(/\s+/);

  if (parts.length < 5 || parts[0] !== 'FLD') {
    return {
      ok: false as const,
      error: 'Invalid format. Expected: FLD <W|B|S|SOS> <VALUE> <LAT> <LNG> [NOTE]'
    };
  }

  const typeCode = parts[1];
  const valStr = parts[2];
  const lat = Number.parseFloat(parts[3]);
  const lng = Number.parseFloat(parts[4]);
  const note = rawParts.slice(5).join(' ').trim();

  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return { ok: false as const, error: 'Invalid latitude/longitude coordinates.' };
  }

  const district = detectDistrict(lat, lng);
  const locationLabel = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;

  if (typeCode === 'SOS') {
    const peopleCount = Math.max(1, Number.parseInt(valStr, 10) || 1);
    return {
      ok: true as const,
      target: 'sos_requests' as const,
      record: {
        id: `sms-sos-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        people_count: peopleCount,
        phone_number: senderPhone ?? null,
        note: note || `SMS SOS — ${peopleCount} stranded`,
        lat,
        lng,
        district,
        location_label: locationLabel,
        reporter_role: 'citizen',
        source: 'sms',
        status: 'open'
      }
    };
  }

  if (typeCode === 'W') {
    const sev = CODE_TO_WATER[valStr];
    if (!sev) {
      return { ok: false as const, error: 'Water code must be 1 (ankle), 2 (knee), 3 (waist), or 4 (above_head).' };
    }
    return {
      ok: true as const,
      target: 'reports' as const,
      record: {
        id: `sms-rep-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        type: 'water_level',
        water_severity: sev,
        note: note || `SMS water report (${sev.replace('_', ' ')})`,
        lat,
        lng,
        district,
        location_label: locationLabel,
        reporter_phone: senderPhone ?? null,
        reporter_role: 'citizen',
        source: 'sms',
        status: 'active'
      }
    };
  }

  if (typeCode === 'B') {
    const level = valStr === '1' ? 'partial' : 'full';
    return {
      ok: true as const,
      target: 'reports' as const,
      record: {
        id: `sms-rep-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        type: 'blocked_road',
        road_blocked_level: level,
        note: note || `SMS blocked road (${level})`,
        lat,
        lng,
        district,
        location_label: locationLabel,
        reporter_phone: senderPhone ?? null,
        reporter_role: 'citizen',
        source: 'sms',
        status: 'active'
      }
    };
  }

  if (typeCode === 'S') {
    const cap = Math.max(1, Number.parseInt(valStr, 10) || 40);
    return {
      ok: true as const,
      target: 'reports' as const,
      record: {
        id: `sms-rep-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        type: 'safe_zone',
        capacity: cap,
        note: note || `SMS safe zone (capacity ${cap})`,
        lat,
        lng,
        district,
        location_label: locationLabel,
        reporter_phone: senderPhone ?? null,
        reporter_role: 'citizen',
        source: 'sms',
        status: 'active'
      }
    };
  }

  return { ok: false as const, error: `Unknown SMS code "${typeCode}". Use W, B, S, or SOS.` };
}

function extractProvidedSecret(req: Request): string {
  const headerSecret = req.headers.get('x-resq-secret');
  if (headerSecret) return headerSecret.trim();

  const authHeader = req.headers.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }

  const url = new URL(req.url);
  return (url.searchParams.get('token') ?? '').trim();
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Use POST.' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }

  // MANDATORY server-only webhook secret (fail-closed if unset)
  const expectedSecret = (Deno.env.get('SMS_WEBHOOK_SECRET') ?? '').trim();
  if (!expectedSecret) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Webhook disabled: SMS_WEBHOOK_SECRET is not configured on the server.' }),
      { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  const providedSecret = extractProvidedSecret(req);
  if (!providedSecret || !timingSafeEqualStr(providedSecret, expectedSecret)) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized: invalid or missing webhook secret.' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }

  let rawText = '';
  let senderPhone: string | undefined;
  const contentType = req.headers.get('content-type') || '';

  if (contentType.includes('application/x-www-form-urlencoded')) {
    const params = new URLSearchParams(await req.text());
    rawText = params.get('Body') ?? params.get('message') ?? params.get('text') ?? '';
    senderPhone = params.get('From') ?? params.get('sender') ?? undefined;
  } else {
    const json = await req.json().catch(() => ({}));
    rawText = String(json.Body ?? json.message ?? json.text ?? '');
    senderPhone = json.From ?? json.sender ?? undefined;
  }

  const parsed = parseSms(rawText, senderPhone);
  if (!parsed.ok) {
    return new Response(JSON.stringify({ ok: false, error: parsed.error }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }

  // Server-only Service Role key (NEVER exposed to browser)
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Server missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  const { data, error } = await adminClient
    .from(parsed.target)
    .insert(parsed.record)
    .select('id, district, lat, lng')
    .single();

  if (error) {
    return new Response(JSON.stringify({ ok: false, error: error.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }

  return new Response(
    JSON.stringify({
      ok: true,
      table: parsed.target,
      pin: data,
      replyMessage: `ResQ OK: Logged ${parsed.target === 'sos_requests' ? 'SOS' : 'report'} in ${data.district}.`
    }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
});
