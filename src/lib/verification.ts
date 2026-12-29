import type { FloodReport, PhotoCheckResult, RiverStation, VerificationStatus } from '../types';
import { getReportFreshness, haversineMeters } from './geoUtils';

/**
 * Default incident grouping rules:
 * - Same report type (never SOS!)
 * - Close in distance (250m) AND close in time (6 hours)
 */
export const GROUP_RADIUS_METERS = 250;
export const GROUP_TIME_WINDOW_HOURS = 6;

export const VERIFICATION_LABELS: Record<VerificationStatus, string> = {
  unverified: 'Unverified',
  likely: 'Likely',
  verified: 'Verified',
  disputed: 'Disputed',
  expired: 'Expired'
};

/**
 * Returns the persistent anonymous device ID for counting unique users/devices
 * (separate from authenticated user ID in live mode).
 */
export function getOrCreateDeviceId(): string {
  const key = 'resq_device_id_v1';
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const generated = `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(key, generated);
    return generated;
  } catch {
    return `dev-anon-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function getIndependentReporterCount(report: FloodReport): number {
  const set = new Set<string>(report.independentReporterIds ?? []);
  if (report.reporterId) set.add(report.reporterId);
  // Seed/legacy reports without explicit IDs still count as at least 1 reporter
  return Math.max(1, set.size);
}

export function getDistinctRoadOpenCount(report: FloodReport): number {
  const set = new Set<string>((report.roadOpenReports ?? []).map((c) => c.reporterId));
  return set.size;
}

/**
 * Checks whether two non-SOS reports belong to the same incident cluster
 * (same type, close in distance AND close in time). Never groups SOS.
 */
export function areSameIncident(
  a: FloodReport,
  b: FloodReport,
  radiusMeters = GROUP_RADIUS_METERS,
  timeWindowHours = GROUP_TIME_WINDOW_HOURS
): boolean {
  if (a.type === 'sos' || b.type === 'sos') return false;
  if (a.status !== 'active' || b.status !== 'active') return false;
  if (a.type !== b.type) return false;
  const distM = haversineMeters(a.lat, a.lng, b.lat, b.lng);
  if (distM > radiusMeters) return false;
  const timeDiffHrs = Math.abs(new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) / 3600000;
  return timeDiffHrs <= timeWindowHours;
}

/**
 * Computes the AI-assisted verification status + human-readable reasons for any report.
 * Rules:
 * - Responder override ALWAYS wins.
 * - Expired reports (past expiresAt or status === 'expired') -> Expired.
 * - Demo river stations (`source === 'demo'`) are NEVER treated as official corroboration.
 * - Distinct user/device count drives corroboration, NOT repeat submissions from one device.
 * - Missing photo or AI failure never penalises a report.
 */
export function evaluateReportVerification(
  report: FloodReport,
  officialStations: RiverStation[] = []
): { status: VerificationStatus; reasons: string[] } {
  const reasons: string[] = [];

  // 1. Responder manual override always wins
  if (report.responderOverride) {
    reasons.push(
      `Responder override (${report.responderOverride.by}): ${
        report.responderOverride.reason || VERIFICATION_LABELS[report.responderOverride.status]
      }`
    );
    return { status: report.responderOverride.status, reasons };
  }

  // 2. Expiration / resolved check
  const freshness = getReportFreshness(report);
  if (report.status === 'expired' || freshness === 'expired') {
    reasons.push('Report passed its expiration window.');
    return { status: 'expired', reasons };
  }
  if (report.status === 'resolved') {
    reasons.push('Marked resolved by responder.');
    return { status: 'expired', reasons };
  }

  const independentCount = getIndependentReporterCount(report);
  const roadOpenCount = getDistinctRoadOpenCount(report);
  const photo = report.photoCheck;

  // 3. Cross-check against OFFICIAL river stations ONLY (strictly skip demo stations!)
  const realOfficialStations = officialStations.filter((s) => s.source !== 'demo');
  let officialMatch = false;
  if (report.type === 'water_level' && realOfficialStations.length > 0) {
    const nearby = realOfficialStations.find(
      (s) => s.district.toLowerCase() === report.district.toLowerCase() || haversineMeters(report.lat, report.lng, s.lat, s.lng) < 25000
    );
    if (nearby && nearby.currentLevelM >= nearby.warningLevelM) {
      officialMatch = true;
      reasons.push(`Cross-check: official gauge at ${nearby.station} is elevated (${nearby.source}).`);
    } else if (nearby) {
      reasons.push(`Cross-check: official gauge at ${nearby.station} is below warning mark.`);
    }
  } else if (report.type === 'water_level') {
    reasons.push('No official stage gauge feed connected (demo water levels ignored).');
  }

  // 4. Reporter role & independent corroboration summary
  if (report.reporterRole === 'responder') {
    reasons.push('Submitted by a verified responder.');
  }
  if (independentCount > 1) {
    reasons.push(`${independentCount} independent user(s)/device(s) reported this incident.`);
  } else {
    reasons.push('1 unique user/device so far (repeat submissions do not boost confidence).');
  }

  // 5. Timestamps
  if (freshness === 'aging') {
    reasons.push('Aging report (>10h old) — re-verification encouraged.');
  } else {
    reasons.push('Recent timestamp within active window.');
  }

  // 6. Photo verdict (missing/unclear NEVER penalises or blocks)
  if (photo) {
    if (photo.verdict === 'consistent') {
      reasons.push(`Photo check: consistent — ${photo.reason}`);
    } else if (photo.verdict === 'inconsistent') {
      reasons.push(`Photo check: inconsistent — ${photo.reason}`);
    } else {
      reasons.push(`Photo check: unclear (${photo.reason})`);
    }
  }

  // 7. "Road is open" corrections
  if (report.type === 'blocked_road' && roadOpenCount > 0) {
    reasons.push(
      `${roadOpenCount} user(s) marked this road as OPEN (routing remains blocked until responder confirms).`
    );
  }

  // 8. Final status decision
  // Disputed conditions: inconsistent photo OR outweighed by disputes OR road-is-open corrections on blocked road
  if (
    photo?.verdict === 'inconsistent' ||
    (report.type === 'blocked_road' && roadOpenCount >= 1) ||
    (report.disputes >= 2 && report.disputes >= report.confirmations)
  ) {
    return { status: 'disputed', reasons };
  }

  // Verified conditions: submitted by responder OR >= 3 independent users/devices (with consistent/neutral photo)
  if (report.reporterRole === 'responder' || independentCount >= 3) {
    return { status: 'verified', reasons };
  }

  // Likely conditions: 2 independent users OR consistent photo OR official non-demo gauge match OR confirmations >= 2
  if (
    independentCount >= 2 ||
    photo?.verdict === 'consistent' ||
    officialMatch ||
    report.confirmations >= 2
  ) {
    return { status: 'likely', reasons };
  }

  return { status: 'unverified', reasons };
}

/**
 * Applies computed status & reasons onto a report object cleanly.
 */
export function withVerification(
  report: FloodReport,
  officialStations: RiverStation[] = []
): FloodReport {
  const { status, reasons } = evaluateReportVerification(report, officialStations);
  return {
    ...report,
    verificationStatus: status,
    verificationReasons: reasons
  };
}

/**
 * Calls server-side `/api/verify-photo` asynchronously and NEVER throws or blocks report submission.
 */
export async function requestPhotoCheck(report: FloodReport): Promise<PhotoCheckResult> {
  const now = new Date().toISOString();
  if (!report.photoDataUrl || !report.photoDataUrl.startsWith('data:image/')) {
    return {
      verdict: 'unclear',
      reason: 'No photo attached.',
      checkedAt: now,
      source: 'unavailable'
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch('/api/verify-photo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        photoDataUrl: report.photoDataUrl,
        type: report.type,
        waterSeverity: report.waterSeverity,
        roadBlockedLevel: report.roadBlockedLevel,
        note: report.note
      })
    });
    clearTimeout(timer);
    if (!res.ok) {
      return {
        verdict: 'unclear',
        reason: `Photo check service unavailable (HTTP ${res.status}).`,
        checkedAt: now,
        source: 'unavailable'
      };
    }
    const json = (await res.json()) as Partial<PhotoCheckResult>;
    const verdict =
      json.verdict === 'consistent' || json.verdict === 'inconsistent' || json.verdict === 'unclear'
        ? json.verdict
        : 'unclear';
    return {
      verdict,
      reason: String(json.reason ?? 'Checked by vision model.'),
      checkedAt: String(json.checkedAt ?? now),
      source: json.source === 'vision_api' ? 'vision_api' : 'unavailable'
    };
  } catch {
    clearTimeout(timer);
    return {
      verdict: 'unclear',
      reason: 'Photo check unavailable offline or timed out; report accepted.',
      checkedAt: now,
      source: 'unavailable'
    };
  }
}
