/**
 * Vercel Serverless Function: POST /api/verify-photo
 * Sends an uploaded report photo + claimed report details to Gemini Vision
 * and returns: { verdict: "consistent" | "unclear" | "inconsistent", reason: string }
 *
 * SECURITY: Uses server-only `GEMINI_API_KEY` (never exposed to the browser).
 * SAFETY: Missing photo, missing key, timeout, or AI failure NEVER blocks a report —
 * always responds gracefully with verdict: "unclear".
 */

type Verdict = 'consistent' | 'unclear' | 'inconsistent';

interface VerifyPhotoBody {
  photoDataUrl?: string;
  type?: string;
  waterSeverity?: string;
  roadBlockedLevel?: string;
  note?: string;
}

function parseDataUrl(dataUrl: string): { mimeType: string; base64: string } | null {
  const match = /^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/.exec(dataUrl);
  if (!match) return null;
  return { mimeType: match[1], base64: match[2] };
}

function sanitizeVerdict(raw: unknown): Verdict {
  const s = String(raw ?? '').toLowerCase().trim();
  if (s === 'consistent' || s === 'unclear' || s === 'inconsistent') return s;
  return 'unclear';
}

export default async function handler(
  req: { method?: string; body?: VerifyPhotoBody | string },
  res: { status: (code: number) => { json: (data: unknown) => void } }
) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Use POST.' });
  }

  let body: VerifyPhotoBody = {};
  if (typeof req.body === 'string') {
    try {
      body = JSON.parse(req.body) as VerifyPhotoBody;
    } catch {
      body = {};
    }
  } else if (req.body && typeof req.body === 'object') {
    body = req.body;
  }

  const now = new Date().toISOString();
  const rawPhoto = String(body.photoDataUrl ?? '').trim();
  if (!rawPhoto) {
    return res.status(200).json({
      ok: true,
      verdict: 'unclear' as Verdict,
      reason: 'No photo attached.',
      checkedAt: now,
      source: 'unavailable'
    });
  }

  const parsed = parseDataUrl(rawPhoto);
  if (!parsed) {
    return res.status(200).json({
      ok: true,
      verdict: 'unclear' as Verdict,
      reason: 'Photo format could not be inspected; report accepted.',
      checkedAt: now,
      source: 'unavailable'
    });
  }

  // Server-only API key (never prefixed with VITE_)
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) {
    return res.status(200).json({
      ok: true,
      verdict: 'unclear' as Verdict,
      reason: 'AI photo check key not configured on server; report accepted.',
      checkedAt: now,
      source: 'unavailable'
    });
  }

  const claimed = [
    `Report type: ${body.type ?? 'unknown'}`,
    body.waterSeverity ? `Claimed water depth: ${body.waterSeverity}` : '',
    body.roadBlockedLevel ? `Claimed road blockage: ${body.roadBlockedLevel}` : '',
    body.note ? `User note: ${String(body.note).slice(0, 200)}` : ''
  ]
    .filter(Boolean)
    .join('\n');

  const prompt = `You are verifying a crowd-sourced flood report photo in Assam, India.
Compare the image against the claimed report details below:
${claimed}

Respond with STRICT JSON only: {"verdict":"consistent|unclear|inconsistent","reason":"short 1-sentence explanation"}.
- "consistent": photo clearly matches the claimed flood/road/shelter/SOS condition.
- "unclear": blurry, dark, ambiguous, too close-up, or hard to judge.
- "inconsistent": photo clearly shows something unrelated (e.g., dry sunny road when waist-deep flood is claimed, indoor selfie, meme, screenshot, unrelated object).`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(
      apiKey
    )}`;
    const apiRes = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: parsed.mimeType,
                  data: parsed.base64
                }
              }
            ]
          }
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1,
          maxOutputTokens: 120
        }
      })
    });
    clearTimeout(timer);

    if (!apiRes.ok) {
      return res.status(200).json({
        ok: true,
        verdict: 'unclear' as Verdict,
        reason: `AI service returned HTTP ${apiRes.status}; report accepted without blocking.`,
        checkedAt: now,
        source: 'unavailable'
      });
    }

    const payload = (await apiRes.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const text = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
    const cleanJson = text.replace(/```json|```/g, '').trim();
    const out = JSON.parse(cleanJson) as { verdict?: string; reason?: string };

    return res.status(200).json({
      ok: true,
      verdict: sanitizeVerdict(out.verdict),
      reason: String(out.reason ?? 'Checked against submitted photo.').slice(0, 180),
      checkedAt: now,
      source: 'vision_api'
    });
  } catch {
    clearTimeout(timer);
    return res.status(200).json({
      ok: true,
      verdict: 'unclear' as Verdict,
      reason: 'AI photo check timed out or failed; report accepted without blocking.',
      checkedAt: now,
      source: 'unavailable'
    });
  }
}
