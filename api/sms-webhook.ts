import { parseSmsCode } from '../src/lib/smsProtocol';

/**
 * Vercel Serverless Function: POST /api/sms-webhook
 * Accepts JSON or form-encoded SMS payloads (Twilio / Textlocal / MSG91 compatible):
 *   { Body: "FLD W 3 27.4728 94.9120", From: "+91..." }
 * Optionally inserts the parsed pin into Supabase when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set.
 */
export default async function handler(req: { method?: string; headers?: Record<string, string | undefined>; body?: unknown }, res: { status: (code: number) => { json: (data: unknown) => void } }) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed. Use POST.' });
  }

  const secret = process.env.SMS_WEBHOOK_SECRET;
  if (secret && req.headers?.['x-resq-secret'] !== secret) {
    return res.status(401).json({ ok: false, error: 'Invalid webhook secret.' });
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
  const parsed = parseSmsCode(rawText);

  if (!parsed.ok || !parsed.report) {
    return res.status(400).json({ ok: false, error: parsed.error ?? 'Could not parse SMS code.' });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  let storedInSupabase = false;

  if (supabaseUrl && serviceKey) {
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
    storedInSupabase = resp.ok;
  }

  return res.status(200).json({
    ok: true,
    storedInSupabase,
    report: parsed.report,
    replyMessage: `ResQ OK: Logged ${parsed.report.type.toUpperCase()} in ${parsed.report.district}.`
  });
}
