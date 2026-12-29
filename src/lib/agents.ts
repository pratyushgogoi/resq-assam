import type { DispatchPlan, FloodReport, ResourceInventoryItem, RoadGraph } from '../types';
import { computeReliefRoute } from './astar';
import { executeMcpTool } from './mcpTools';
import { withVerification } from './verification';
import type { RiverStation } from '../types';

export interface AgentLogEntry {
  agent: 'dedupe' | 'urgency' | 'dispatch';
  timestamp: string;
  toolCalls: string[];
  summary: string;
}

/**
 * Agent 1: Verify & Deduplicate crowd-sourced reports using MCP `list_reports` + `find_duplicate_reports`,
 * reusing the shared verification engine (`withVerification`) for timestamps, photo check,
 * independent reporter counts, "road is open" corrections, and non-demo official gauges.
 */
export function runVerifyDedupeAgent(
  reports: FloodReport[],
  inventory: ResourceInventoryItem[],
  roadGraph: RoadGraph | null,
  officialStations: RiverStation[] = []
): {
  updatedReports: FloodReport[];
  duplicatePairs: { primaryId: string; duplicateId: string; type: string; distanceM: number; district: string }[];
  log: AgentLogEntry;
} {
  const dupRes = executeMcpTool('find_duplicate_reports', { radiusMeters: 250, timeWindowHours: 6 }, { reports, inventory, roadGraph });
  const pairs = (dupRes.duplicatePairs as { primaryId: string; duplicateId: string; type: string; distanceM: number; district: string }[]) || [];
  const dupIds = new Set(pairs.map((p) => p.duplicateId));

  const updated = reports.map((raw) => {
    const r = withVerification(raw, officialStations);
    if (dupIds.has(r.id)) {
      const pair = pairs.find((p) => p.duplicateId === r.id);
      return {
        ...r,
        aiFlag: 'duplicate_candidate' as const,
        aiNote: `Near duplicate of ${pair?.primaryId} (${pair?.distanceM}m away). Suggest merge.`
      };
    }
    if (r.verificationStatus === 'disputed') {
      return {
        ...r,
        aiFlag: 'needs_review' as const,
        aiNote: (r.verificationReasons ?? []).slice(0, 2).join(' ')
      };
    }
    if (r.verificationStatus === 'verified') {
      return {
        ...r,
        aiFlag: 'verified' as const,
        aiNote: (r.verificationReasons ?? []).slice(0, 2).join(' ')
      };
    }
    return { ...r, aiFlag: undefined, aiNote: r.verificationReasons?.[0] };
  });

  const verifiedCount = updated.filter((r) => r.verificationStatus === 'verified').length;
  const disputedCount = updated.filter((r) => r.verificationStatus === 'disputed').length;
  return {
    updatedReports: updated,
    duplicatePairs: pairs,
    log: {
      agent: 'dedupe',
      timestamp: new Date().toISOString(),
      toolCalls: ['list_reports', 'find_duplicate_reports(radiusMeters=250, timeWindowHours=6)'],
      summary: `Flagged ${pairs.length} duplicate(s), verified ${verifiedCount}, disputed ${disputedCount} (SOS never auto-merged).`
    }
  };
}

/**
 * Agent 2: Rank SOS Urgency using MCP `rank_sos_reports`.
 */
export function runUrgencyRankerAgent(reports: FloodReport[], inventory: ResourceInventoryItem[], roadGraph: RoadGraph | null): {
  updatedReports: FloodReport[];
  ranked: { id: string; locationLabel: string; district: string; peopleCount: number; urgencyScore: number; reason: string }[];
  log: AgentLogEntry;
} {
  const rankRes = executeMcpTool('rank_sos_reports', {}, { reports, inventory, roadGraph });
  const ranked = (rankRes.ranked as { id: string; locationLabel: string; district: string; peopleCount: number; urgencyScore: number; reason: string }[]) || [];
  const scoreMap = new Map(ranked.map((item) => [item.id, item]));

  const updated = reports.map((r) => {
    const hit = scoreMap.get(r.id);
    if (!hit) return r;
    return {
      ...r,
      urgencyScore: hit.urgencyScore,
      urgencyReason: hit.reason
    };
  });

  const top = ranked[0];
  return {
    updatedReports: updated,
    ranked,
    log: {
      agent: 'urgency',
      timestamp: new Date().toISOString(),
      toolCalls: ['rank_sos_reports()'],
      summary: top
        ? `Ranked ${ranked.length} active SOS pin(s). Top priority: ${top.locationLabel} (${top.urgencyScore}/100, ${top.peopleCount} people).`
        : 'No active SOS reports to rank.'
    }
  };
}

/**
 * Agent 3: Propose a multi-stop rescue & relief Dispatch Plan (ALWAYS requires human approval).
 */
export function runDispatchProposalAgent(
  reports: FloodReport[],
  inventory: ResourceInventoryItem[],
  roadGraph: RoadGraph | null
): {
  plan: DispatchPlan | null;
  log: AgentLogEntry;
} {
  const ctx = { reports, inventory, roadGraph };
  const rankRes = executeMcpTool('rank_sos_reports', { district: 'Dibrugarh' }, ctx);
  const rankedAll = (rankRes.ranked as { id: string; locationLabel: string; district: string; peopleCount: number; urgencyScore: number; reason: string; lat: number; lng: number }[]) || [];
  // Exclude reports flagged as duplicate candidates so we don't double-dispatch
  const dedupedTargets = rankedAll.filter((item) => {
    const orig = reports.find((r) => r.id === item.id);
    return orig && orig.aiFlag !== 'duplicate_candidate';
  });

  if (dedupedTargets.length === 0) {
    return {
      plan: null,
      log: {
        agent: 'dispatch',
        timestamp: new Date().toISOString(),
        toolCalls: ['rank_sos_reports(district="Dibrugarh")'],
        summary: 'No unmerged Dibrugarh SOS stops require dispatch right now.'
      }
    };
  }

  const totalPeople = dedupedTargets.reduce((sum, s) => sum + s.peopleCount, 0);
  const allocRes = executeMcpTool('estimate_dispatch_allocation', { totalPeople }, ctx);
  const rec = allocRes.recommended as {
    boats: number;
    foodKits: number;
    waterJerrycans: number;
    medicalKits: number;
    volunteerTeams: number;
  };

  const depot = { lat: 27.4728, lng: 94.9120, label: 'Chowkidingee Relief Depot' };
  const routeResult = roadGraph
    ? computeReliefRoute({
        graph: roadGraph,
        origin: depot,
        stops: dedupedTargets.map((s) => ({
          id: s.id,
          label: s.locationLabel,
          lat: s.lat,
          lng: s.lng,
          peopleCount: s.peopleCount,
          urgencyScore: s.urgencyScore
        })),
        reports,
        prioritiseStops: true
      })
    : null;

  const pickItem = (category: ResourceInventoryItem['category'], want: number) => {
    const item = inventory.find((i) => i.category === category);
    if (!item) return null;
    const qty = Math.min(item.available, want);
    return qty > 0 ? { itemId: item.id, name: item.name, qty } : null;
  };

  const allocated = [
    pickItem('boat', rec.boats),
    pickItem('food_kit', rec.foodKits),
    pickItem('drinking_water', rec.waterJerrycans),
    pickItem('medical_kit', rec.medicalKits),
    pickItem('volunteer_team', rec.volunteerTeams)
  ].filter(Boolean) as DispatchPlan['resourcesAllocated'];

  let runningEta = 0;
  const stops = dedupedTargets.map((s, idx) => {
    const leg = routeResult?.stopsOrder[idx]?.legDistanceKm ?? 2.4;
    runningEta += Math.max(6, Math.round(leg * 3.8)) + 4;
    return {
      reportId: s.id,
      label: s.locationLabel,
      district: s.district,
      peopleCount: s.peopleCount,
      urgencyScore: s.urgencyScore,
      lat: s.lat,
      lng: s.lng,
      etaMinutes: runningEta,
      notes: s.reason
    };
  });

  const plan: DispatchPlan = {
    id: `plan-${Date.now()}`,
    createdAt: new Date().toISOString(),
    status: 'pending_approval',
    prioritySummary: `${stops.length} SOS stop(s) covering ${totalPeople} people in Dibrugarh`,
    assignedDepot: depot.label,
    resourcesAllocated: allocated,
    stops,
    totalDistanceKm: routeResult?.ok ? routeResult.distanceKm : Number((stops.length * 3.1).toFixed(2)),
    estimatedTotalMinutes: routeResult?.ok ? routeResult.estimatedMinutes : runningEta,
    avoidedHazards: routeResult?.hazardsAvoided.length ?? 0,
    rationale:
      'Ordered by AI urgency score and people count. Routes exclude blocked/waist+/above-head flooded edges. Awaiting responder sign-off before allocating inventory.'
  };

  return {
    plan,
    log: {
      agent: 'dispatch',
      timestamp: new Date().toISOString(),
      toolCalls: [
        'rank_sos_reports(district="Dibrugarh")',
        `estimate_dispatch_allocation(totalPeople=${totalPeople})`,
        'compute_safe_route(prioritiseStops=true)',
        'get_inventory()'
      ],
      summary: `Proposed advisory dispatch plan for ${stops.length} stop(s), ${totalPeople} people, ${plan.avoidedHazards} hazard(s) avoided. Pending human approval.`
    }
  };
}
