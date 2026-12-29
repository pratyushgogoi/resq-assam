import type { FloodReport, WaterSeverity } from '../types';

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Minimum distance in meters from point (lat,lng) to polyline segment AB */
export function pointToSegmentMeters(
  pLat: number,
  pLng: number,
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number
): number {
  const cosLat = Math.cos(((aLat + bLat) / 2) * (Math.PI / 180));
  const px = pLng * 111320 * cosLat;
  const py = pLat * 110540;
  const ax = aLng * 111320 * cosLat;
  const ay = aLat * 110540;
  const bx = bLng * 111320 * cosLat;
  const by = bLat * 110540;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > 0) {
    t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  }
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  return Math.hypot(px - projX, py - projY);
}

export function getReportAgeHours(isoDate: string): number {
  const ms = Date.now() - new Date(isoDate).getTime();
  return Math.max(0, ms / (1000 * 60 * 60));
}

export function formatRelativeAge(isoDate: string): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(isoDate).getTime()) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

/**
 * Returns visual freshness tier for fading/expiring old crowd-sourced reports.
 */
export function getReportFreshness(report: FloodReport): 'fresh' | 'aging' | 'expired' {
  if (report.status === 'expired') return 'expired';
  const now = Date.now();
  const expiresMs = new Date(report.expiresAt).getTime();
  if (now >= expiresMs) return 'expired';
  const ageHrs = getReportAgeHours(report.createdAt);
  if (ageHrs >= 10) return 'aging';
  return 'fresh';
}

export const SEVERITY_RANK: Record<WaterSeverity, number> = {
  ankle: 1,
  knee: 2,
  waist: 3,
  above_head: 4
};

export const SEVERITY_LABELS: Record<WaterSeverity, string> = {
  ankle: 'ANKLE',
  knee: 'KNEE',
  waist: 'WAIST',
  above_head: 'ABOVE HEAD'
};

/**
 * Groups a newly incoming non-SOS report into an existing nearby active incident of the same type
 * within BOTH radiusMeters (default 250m) AND timeWindowHours (default 6h).
 * Tracks distinct users/devices in `independentReporterIds` — repeat submissions from the
 * same user/device do NOT increment the independent count or confirmations!
 * SOS requests are NEVER auto-merged — every distress call stays separate and shows immediately.
 */
export function mergeOrAppendReport(
  existing: FloodReport[],
  incoming: FloodReport,
  radiusMeters = 250,
  timeWindowHours = 6
): { reports: FloodReport[]; mergedIntoId: string | null } {
  // Exact ID deduplication (e.g. realtime echo of own insert)
  if (existing.some((r) => r.id === incoming.id)) {
    return { reports: existing, mergedIntoId: null };
  }

  const incomingReporterId = incoming.reporterId || `anon-${incoming.id}`;
  const seededIncoming: FloodReport = {
    ...incoming,
    reporterId: incomingReporterId,
    independentReporterIds:
      incoming.independentReporterIds && incoming.independentReporterIds.length > 0
        ? [...new Set(incoming.independentReporterIds)]
        : [incomingReporterId]
  };

  // Never auto-merge SOS requests
  if (seededIncoming.type === 'sos') {
    return { reports: [seededIncoming, ...existing], mergedIntoId: null };
  }

  const incomingMs = new Date(seededIncoming.createdAt).getTime();
  const matchIndex = existing.findIndex((r) => {
    if (r.status !== 'active') return false;
    if (r.type !== seededIncoming.type) return false;
    const dist = haversineMeters(r.lat, r.lng, seededIncoming.lat, seededIncoming.lng);
    if (dist > radiusMeters) return false;
    const diffHours = Math.abs(new Date(r.createdAt).getTime() - incomingMs) / 3600000;
    return diffHours <= timeWindowHours;
  });

  if (matchIndex === -1) {
    return { reports: [seededIncoming, ...existing], mergedIntoId: null };
  }

  const target = existing[matchIndex];
  const existingReporters = new Set<string>(target.independentReporterIds ?? []);
  if (target.reporterId) existingReporters.add(target.reporterId);
  const wasAlreadyReporter = existingReporters.has(incomingReporterId);
  for (const id of seededIncoming.independentReporterIds ?? []) {
    existingReporters.add(id);
  }

  const mergedPeople = target.peopleCount ?? seededIncoming.peopleCount;

  let mergedSeverity = target.waterSeverity;
  if (seededIncoming.type === 'water_level' && seededIncoming.waterSeverity) {
    if (!target.waterSeverity || SEVERITY_RANK[seededIncoming.waterSeverity] >= SEVERITY_RANK[target.waterSeverity]) {
      mergedSeverity = seededIncoming.waterSeverity;
    }
  }

  const updated: FloodReport = {
    ...target,
    waterSeverity: mergedSeverity,
    peopleCount: mergedPeople,
    // Count only DIFFERENT users/devices for independent corroboration
    confirmations: wasAlreadyReporter ? target.confirmations : target.confirmations + 1,
    independentReporterIds: [...existingReporters],
    duplicateCount: (target.duplicateCount || 0) + 1,
    mergedIds: [...(target.mergedIds || []), seededIncoming.id],
    photoDataUrl: target.photoDataUrl || seededIncoming.photoDataUrl,
    photoCheck: target.photoCheck || seededIncoming.photoCheck,
    // Keep incident fresh when a DIFFERENT user corroborates it
    createdAt: wasAlreadyReporter ? target.createdAt : new Date().toISOString(),
    expiresAt: wasAlreadyReporter
      ? target.expiresAt
      : new Date(Date.now() + 18 * 3600 * 1000).toISOString(),
    note:
      seededIncoming.note && !target.note.includes(seededIncoming.note)
        ? `${target.note} | ${seededIncoming.note}`
        : target.note
  };

  const next = [...existing];
  next[matchIndex] = updated;
  return { reports: next, mergedIntoId: target.id };
}
