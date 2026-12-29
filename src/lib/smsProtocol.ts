import type { FloodReport, ReportType, WaterSeverity } from '../types';
import { findDistrictByLatLng } from './districtUtils';

/**
 * SMS gateway number comes strictly from VITE_SMS_GATEWAY_NUMBER.
 * If unset, SMS sending UI is hidden automatically.
 */
export const SMS_GATEWAY_NUMBER = (
  (typeof import.meta !== 'undefined' && (import.meta.env?.VITE_SMS_GATEWAY_NUMBER as string | undefined)) ||
  ''
).trim();

export const isSmsGatewayConfigured = Boolean(SMS_GATEWAY_NUMBER);

/**
 * Compact SMS Protocol (shared by client sms: launcher, SMS Simulator, and /api/sms-webhook):
 *   FLD W <1|2|3|4> <LAT> <LNG> [NOTE]   -> water_level (1=ankle, 2=knee, 3=waist, 4=above_head)
 *   FLD B <1|2> <LAT> <LNG> [NOTE]       -> blocked_road (1=partial, 2=full)
 *   FLD S <CAP> <LAT> <LNG> [NOTE]       -> safe_zone (capacity)
 *   FLD SOS <PEOPLE> <LAT> <LNG> [NOTE]  -> sos (number of stranded people)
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

export function buildSmsUri(body: string, gatewayNumber = SMS_GATEWAY_NUMBER): string {
  const clean = gatewayNumber.trim();
  if (!clean) return '';
  return `sms:${clean}?body=${encodeURIComponent(body)}`;
}

export interface ParsedSmsResult {
  ok: boolean;
  error?: string;
  report?: FloodReport;
}

/**
 * Parses a compact SMS report code and detects its district from Assam GeoJSON boundaries.
 * Uses "Unknown" if the coordinates lie outside Assam (or if GeoJSON is unavailable).
 */
export function parseSmsCode(
  rawMessage: string,
  districtsGeoJson: GeoJSON.FeatureCollection | null = null
): ParsedSmsResult {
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

  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return {
      ok: false,
      error: 'Invalid latitude/longitude coordinates.'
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

  const district = findDistrictByLatLng(districtsGeoJson, lat, lng) ?? 'Unknown';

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
