import type { FloodReport, ReportType, WaterSeverity } from '../types';

/**
 * Compact SMS Protocol (shared by client sms: launcher, SMS Simulator, and /api/sms-webhook):
 *   FLD W <1|2|3|4> <LAT> <LNG> [NOTE]   -> water_level (1=ankle, 2=knee, 3=waist, 4=above_head)
 *   FLD B <1|2> <LAT> <LNG> [NOTE]       -> blocked_road (1=partial, 2=full)
 *   FLD S <CAP> <LAT> <LNG> [NOTE]       -> safe_zone (capacity)
 *   FLD SOS <PEOPLE> <LAT> <LNG> [NOTE]  -> sos (number of stranded people)
 *
 * Example: FLD W 3 27.4728 94.9120
 */

const CODE_TO_WATER: Record<string, WaterSeverity> = {
  '1': 'ankle',
  '2': 'knee',
  '3': 'waist',
  '4': 'above_head'
};

const WATER_TO_CODE: Record<WaterSeverity, string> = {
  ankle: '1',
  knee: '2',
  waist: '3',
  above_head: '4'
};

export function encodeSmsCode(params: {
  type: ReportType;
  waterSeverity?: WaterSeverity;
  roadBlockedLevel?: 'partial' | 'full';
  peopleCount?: number;
  lat: number;
  lng: number;
  note?: string;
}): string {
  const latStr = params.lat.toFixed(4);
  const lngStr = params.lng.toFixed(4);
  const cleanNote = params.note?.trim().replace(/\s+/g, ' ').slice(0, 32);

  let code = 'W';
  let val = '2';

  if (params.type === 'water_level') {
    code = 'W';
    val = WATER_TO_CODE[params.waterSeverity ?? 'knee'];
  } else if (params.type === 'blocked_road') {
    code = 'B';
    val = params.roadBlockedLevel === 'partial' ? '1' : '2';
  } else if (params.type === 'safe_zone') {
    code = 'S';
    val = String(Math.max(1, params.peopleCount ?? 50));
  } else if (params.type === 'sos') {
    code = 'SOS';
    val = String(Math.max(1, params.peopleCount ?? 1));
  }

  return cleanNote
    ? `FLD ${code} ${val} ${latStr} ${lngStr} ${cleanNote}`
    : `FLD ${code} ${val} ${latStr} ${lngStr}`;
}

export function buildSmsUri(body: string, gatewayNumber = '+919999911200'): string {
  return `sms:${gatewayNumber}?body=${encodeURIComponent(body)}`;
}

export interface ParsedSmsResult {
  ok: boolean;
  error?: string;
  report?: FloodReport;
}

export function parseSmsCode(rawMessage: string, guessDistrict = 'Dibrugarh'): ParsedSmsResult {
  const trimmed = rawMessage.trim().toUpperCase();
  const rawParts = rawMessage.trim().split(/\s+/);
  const parts = trimmed.split(/\s+/);

  if (parts.length < 5 || parts[0] !== 'FLD') {
    return {
      ok: false,
      error: 'Invalid format. Expected: FLD <W|B|S|SOS> <VALUE> <LAT> <LNG> [NOTE]'
    };
  }

  const typeCode = parts[1];
  const valStr = parts[2];
  const lat = Number.parseFloat(parts[3]);
  const lng = Number.parseFloat(parts[4]);
  const note = rawParts.slice(5).join(' ').trim();

  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 23.5 || lat > 28.5 || lng < 89 || lng > 96.5) {
    return {
      ok: false,
      error: 'Coordinates out of Assam bounds (lat 23.5–28.5, lng 89.0–96.5).'
    };
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + 18 * 3600 * 1000);
  const id = `sms-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

  let type: ReportType;
  let waterSeverity: WaterSeverity | undefined;
  let roadBlockedLevel: 'partial' | 'full' | undefined;
  let peopleCount: number | undefined;
  let defaultNote = '';

  if (typeCode === 'W') {
    type = 'water_level';
    waterSeverity = CODE_TO_WATER[valStr];
    if (!waterSeverity) {
      return { ok: false, error: 'Water severity must be 1 (ankle), 2 (knee), 3 (waist), or 4 (above head).' };
    }
    defaultNote = `SMS water report (${waterSeverity.replace('_', ' ')})`;
  } else if (typeCode === 'B') {
    type = 'blocked_road';
    roadBlockedLevel = valStr === '1' ? 'partial' : 'full';
    defaultNote = `SMS blocked road (${roadBlockedLevel})`;
  } else if (typeCode === 'S') {
    type = 'safe_zone';
    peopleCount = Math.max(1, Number.parseInt(valStr, 10) || 40);
    defaultNote = `SMS safe zone (capacity ${peopleCount})`;
  } else if (typeCode === 'SOS') {
    type = 'sos';
    peopleCount = Math.max(1, Number.parseInt(valStr, 10) || 1);
    defaultNote = `SMS SOS — ${peopleCount} stranded`;
  } else {
    return { ok: false, error: `Unknown code "${typeCode}". Use W, B, S, or SOS.` };
  }

  // Approximate district guess from coords for pilot + key Assam cities
  let district = guessDistrict;
  if (lat > 27.2 && lat < 27.65 && lng > 94.65 && lng < 95.3) district = 'Dibrugarh';
  else if (lat > 26.05 && lat < 26.3 && lng > 91.55 && lng < 91.95) district = 'Kamrup Metropolitan';
  else if (lat > 26.6 && lat < 27.0 && lng > 94.0 && lng < 94.45) district = 'Jorhat';
  else if (lat > 24.7 && lat < 25.0 && lng > 92.65 && lng < 92.95) district = 'Cachar';
  else if (lat > 26.55 && lat < 26.8 && lng > 92.65 && lng < 92.95) district = 'Sonitpur';
  else if (lat > 26.15 && lat < 26.5 && lng > 92.5 && lng < 92.9) district = 'Nagaon';

  return {
    ok: true,
    report: {
      id,
      type,
      waterSeverity,
      roadBlockedLevel,
      peopleCount,
      note: note || defaultNote,
      lat,
      lng,
      district,
      locationLabel: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      confirmations: 1,
      disputes: 0,
      duplicateCount: 0,
      source: 'sms',
      status: 'active',
      reporterRole: 'citizen',
      synced: true
    }
  };
}
