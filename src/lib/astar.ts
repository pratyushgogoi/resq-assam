import type {
  ComputedRoute,
  FloodReport,
  RoadEdge,
  RoadGraph,
  RoadNode,
  RouteHazardInfo
} from '../types';
import { formatRelativeAge, getReportFreshness, haversineMeters, pointToSegmentMeters } from './geoUtils';

const HAZARD_SNAP_METERS = 95;

interface EdgeEvaluation {
  excluded: boolean;
  penaltyFactor: number;
  hazards: RouteHazardInfo[];
}

function evaluateEdgeHazards(edge: RoadEdge, reports: FloodReport[]): EdgeEvaluation {
  let excluded = false;
  let penaltyFactor = 1.0;
  const hazards: RouteHazardInfo[] = [];

  for (const r of reports) {
    if (r.status !== 'active') continue;
    if (r.type !== 'blocked_road' && r.type !== 'water_level') continue;

    // SAFETY RULE: Never reopen a blocked road on AI judgement or crowd "road is open" alone!
    // Only a human responder override explicitly setting status to 'expired' can reopen a blocked road.
    const humanReopened =
      r.responderOverride?.status === 'expired';
    if (r.type === 'blocked_road' && humanReopened) continue;
    if (r.type === 'water_level' && getReportFreshness(r) === 'expired') continue;

    // Fast bounding check before segment projection
    const minDist = (() => {
      let best = Infinity;
      for (let i = 0; i < edge.coords.length - 1; i++) {
        const [aLat, aLng] = edge.coords[i];
        const [bLat, bLng] = edge.coords[i + 1];
        const d = pointToSegmentMeters(r.lat, r.lng, aLat, aLng, bLat, bLng);
        if (d < best) best = d;
      }
      return best;
    })();

    if (minDist > HAZARD_SNAP_METERS) continue;

    if (r.type === 'blocked_road') {
      if (r.roadBlockedLevel === 'partial') {
        penaltyFactor = Math.max(penaltyFactor, 3.8);
        hazards.push({
          edgeId: edge.id,
          reportId: r.id,
          type: r.type,
          severity: 'partial',
          action: 'penalised',
          penaltyFactor: 3.8
        });
      } else {
        excluded = true;
        hazards.push({
          edgeId: edge.id,
          reportId: r.id,
          type: r.type,
          severity: 'full',
          action: 'excluded'
        });
      }
    } else if (r.type === 'water_level') {
      if (r.waterSeverity === 'above_head' || r.waterSeverity === 'waist') {
        excluded = true;
        hazards.push({
          edgeId: edge.id,
          reportId: r.id,
          type: r.type,
          severity: r.waterSeverity,
          action: 'excluded'
        });
      } else if (r.waterSeverity === 'knee') {
        penaltyFactor = Math.max(penaltyFactor, 3.2);
        hazards.push({
          edgeId: edge.id,
          reportId: r.id,
          type: r.type,
          severity: 'knee',
          action: 'penalised',
          penaltyFactor: 3.2
        });
      } else {
        // ankle
        penaltyFactor = Math.max(penaltyFactor, 1.55);
        hazards.push({
          edgeId: edge.id,
          reportId: r.id,
          type: r.type,
          severity: 'ankle',
          action: 'penalised',
          penaltyFactor: 1.55
        });
      }
    }
  }

  return { excluded, penaltyFactor, hazards };
}

function classSpeedKmh(roadClass: RoadEdge['roadClass']): number {
  switch (roadClass) {
    case 'primary':
    case 'bridge':
      return 34;
    case 'secondary':
      return 26;
    case 'tertiary':
      return 22;
    default:
      return 16;
  }
}

export function findNearestNode(graph: RoadGraph, lat: number, lng: number): RoadNode | null {
  let best: RoadNode | null = null;
  let bestDist = Infinity;
  for (const node of graph.nodes) {
    const d = haversineMeters(lat, lng, node.lat, node.lng);
    if (d < bestDist) {
      bestDist = d;
      best = node;
    }
  }
  return best;
}

interface LegResult {
  ok: boolean;
  edgeIds: string[];
  polyline: [number, number][];
  distanceM: number;
  estMinutes: number;
  hazardsAvoided: RouteHazardInfo[];
  hazardsCrossedRisky: RouteHazardInfo[];
}

function runAStarLeg(
  graph: RoadGraph,
  startNode: RoadNode,
  goalNode: RoadNode,
  edgeEvals: Map<string, EdgeEvaluation>
): LegResult {
  if (startNode.id === goalNode.id) {
    return {
      ok: true,
      edgeIds: [],
      polyline: [[startNode.lat, startNode.lng]],
      distanceM: 0,
      estMinutes: 0,
      hazardsAvoided: [],
      hazardsCrossedRisky: []
    };
  }

  const nodeById = new Map<string, RoadNode>(graph.nodes.map((n) => [n.id, n]));
  const adj = new Map<string, { to: string; edge: RoadEdge; reversed: boolean }[]>();
  const avoidedMap = new Map<string, RouteHazardInfo>();

  for (const edge of graph.edges) {
    const evalInfo = edgeEvals.get(edge.id);
    if (evalInfo?.excluded) {
      for (const h of evalInfo.hazards) {
        if (h.action === 'excluded') avoidedMap.set(`${h.edgeId}:${h.reportId}`, h);
      }
      continue;
    }
    if (!adj.has(edge.from)) adj.set(edge.from, []);
    if (!adj.has(edge.to)) adj.set(edge.to, []);
    adj.get(edge.from)!.push({ to: edge.to, edge, reversed: false });
    adj.get(edge.to)!.push({ to: edge.from, edge, reversed: true });
  }

  const open = new Set<string>([startNode.id]);
  const cameFrom = new Map<string, { prev: string; edge: RoadEdge; reversed: boolean }>();
  const gScore = new Map<string, number>([[startNode.id, 0]]);
  const fScore = new Map<string, number>([
    [startNode.id, haversineMeters(startNode.lat, startNode.lng, goalNode.lat, goalNode.lng)]
  ]);

  while (open.size > 0) {
    let current = '';
    let bestF = Infinity;
    for (const id of open) {
      const f = fScore.get(id) ?? Infinity;
      if (f < bestF) {
        bestF = f;
        current = id;
      }
    }

    if (current === goalNode.id) {
      // Reconstruct path
      const edgeIds: string[] = [];
      const segments: [number, number][][] = [];
      let distanceM = 0;
      let estMinutes = 0;
      const risky: RouteHazardInfo[] = [];

      let cursor = current;
      while (cameFrom.has(cursor)) {
        const step = cameFrom.get(cursor)!;
        edgeIds.unshift(step.edge.id);
        const pts = step.reversed ? [...step.edge.coords].reverse() : step.edge.coords;
        segments.unshift(pts);
        distanceM += step.edge.distanceM;
        const evalInfo = edgeEvals.get(step.edge.id);
        const penalty = evalInfo?.penaltyFactor ?? 1.0;
        const speedKmh = Math.max(5, classSpeedKmh(step.edge.roadClass) / penalty);
        estMinutes += (step.edge.distanceM / 1000 / speedKmh) * 60;
        if (evalInfo) {
          for (const h of evalInfo.hazards) {
            if (h.action === 'penalised') risky.push(h);
          }
        }
        cursor = step.prev;
      }

      const polyline: [number, number][] = [];
      for (const seg of segments) {
        for (let i = 0; i < seg.length; i++) {
          if (i === 0 && polyline.length > 0) continue;
          polyline.push(seg[i]);
        }
      }

      return {
        ok: true,
        edgeIds,
        polyline,
        distanceM,
        estMinutes,
        hazardsAvoided: [...avoidedMap.values()],
        hazardsCrossedRisky: risky
      };
    }

    open.delete(current);
    const neighbors = adj.get(current) || [];
    for (const { to, edge, reversed } of neighbors) {
      const penalty = edgeEvals.get(edge.id)?.penaltyFactor ?? 1.0;
      // Mild preference for higher-class roads in emergencies
      const classBias = edge.roadClass === 'primary' ? 0.92 : edge.roadClass === 'secondary' ? 0.97 : 1.04;
      const tentativeG = (gScore.get(current) ?? Infinity) + edge.distanceM * penalty * classBias;
      if (tentativeG < (gScore.get(to) ?? Infinity)) {
        cameFrom.set(to, { prev: current, edge, reversed });
        gScore.set(to, tentativeG);
        const toNode = nodeById.get(to)!;
        fScore.set(to, tentativeG + haversineMeters(toNode.lat, toNode.lng, goalNode.lat, goalNode.lng));
        open.add(to);
      }
    }
  }

  return {
    ok: false,
    edgeIds: [],
    polyline: [],
    distanceM: 0,
    estMinutes: 0,
    hazardsAvoided: [...avoidedMap.values()],
    hazardsCrossedRisky: []
  };
}

export function getDataFreshnessLabel(reports: FloodReport[]): string {
  const active = reports.filter((r) => r.status === 'active');
  if (active.length === 0) return 'no active reports';
  const newest = active.reduce((best, r) =>
    new Date(r.createdAt).getTime() > new Date(best.createdAt).getTime() ? r : best
  );
  return formatRelativeAge(newest.createdAt);
}

/**
 * Computes SOS priority score (0-100) based on people count, confirmations, age, and nearby flood depth.
 */
export function computeSosUrgencyScore(report: FloodReport, allReports: FloodReport[]): {
  score: number;
  reason: string;
} {
  let score = 45;
  const reasons: string[] = [];

  const people = report.peopleCount ?? 1;
  const peoplePts = Math.min(28, people * 2);
  score += peoplePts;
  reasons.push(`${people} people (+${peoplePts})`);

  const noteLower = report.note.toLowerCase();
  if (/infant|baby|pregnant|elderly|insulin|medical|oxygen|disabled|roof/.test(noteLower)) {
    score += 14;
    reasons.push('vulnerable/medical keyword (+14)');
  }

  const nearbyWater = allReports.find(
    (r) =>
      r.id !== report.id &&
      r.status === 'active' &&
      r.type === 'water_level' &&
      (r.waterSeverity === 'waist' || r.waterSeverity === 'above_head') &&
      haversineMeters(report.lat, report.lng, r.lat, r.lng) < 1200
  );
  if (nearbyWater) {
    score += 9;
    reasons.push(`near ${nearbyWater.waterSeverity?.replace('_', ' ')} water (+9)`);
  }

  const confPts = Math.min(8, report.confirmations * 2);
  score += confPts;
  if (confPts > 0) reasons.push(`${report.confirmations} confirms (+${confPts})`);

  return { score: Math.min(100, Math.round(score)), reason: reasons.join(', ') };
}

/**
 * Computes a single or multi-stop relief route on the Dibrugarh OSM road graph using A*.
 * Stops are automatically ordered by SOS urgency & people count (when multi-stop is used).
 */
export function computeReliefRoute(params: {
  graph: RoadGraph;
  origin: { lat: number; lng: number; label: string };
  stops: { id: string; label: string; lat: number; lng: number; peopleCount?: number; urgencyScore?: number }[];
  reports: FloodReport[];
  prioritiseStops?: boolean;
}): ComputedRoute {
  const { graph, origin, reports, prioritiseStops = true } = params;
  const edgeEvals = new Map<string, EdgeEvaluation>();
  for (const edge of graph.edges) {
    edgeEvals.set(edge.id, evaluateEdgeHazards(edge, reports));
  }

  const orderedStops = prioritiseStops
    ? [...params.stops].sort((a, b) => {
        const scoreDiff = (b.urgencyScore ?? 0) - (a.urgencyScore ?? 0);
        if (Math.abs(scoreDiff) > 4) return scoreDiff;
        return (b.peopleCount ?? 0) - (a.peopleCount ?? 0);
      })
    : [...params.stops];

  const startNode = findNearestNode(graph, origin.lat, origin.lng);
  if (!startNode || orderedStops.length === 0) {
    return {
      ok: false,
      reason: 'Missing road graph node or destination stop.',
      polyline: [],
      edgeIds: [],
      distanceKm: 0,
      estimatedMinutes: 0,
      hazardsAvoided: [],
      hazardsCrossedRisky: [],
      stopsOrder: [],
      computedAt: new Date().toISOString(),
      dataFreshnessLabel: getDataFreshnessLabel(reports),
      isAdvisory: true
    };
  }

  let currentNode = startNode;
  const combinedPolyline: [number, number][] = [];
  const combinedEdges: string[] = [];
  const avoidedSet = new Map<string, RouteHazardInfo>();
  const riskyList: RouteHazardInfo[] = [];
  const stopsOrder: ComputedRoute['stopsOrder'] = [];
  let totalDistM = 0;
  let totalMinutes = 0;

  for (const stop of orderedStops) {
    const goalNode = findNearestNode(graph, stop.lat, stop.lng);
    if (!goalNode) continue;
    const leg = runAStarLeg(graph, currentNode, goalNode, edgeEvals);
    if (!leg.ok) {
      return {
        ok: false,
        reason: `No passable road path to "${stop.label}" after excluding blocked/deeply flooded segments. Boat/air rescue required.`,
        polyline: combinedPolyline,
        edgeIds: combinedEdges,
        distanceKm: Number((totalDistM / 1000).toFixed(2)),
        estimatedMinutes: Math.round(totalMinutes),
        hazardsAvoided: [...avoidedSet.values()],
        hazardsCrossedRisky: riskyList,
        stopsOrder,
        computedAt: new Date().toISOString(),
        dataFreshnessLabel: getDataFreshnessLabel(reports),
        isAdvisory: true
      };
    }

    for (let i = 0; i < leg.polyline.length; i++) {
      if (i === 0 && combinedPolyline.length > 0) continue;
      combinedPolyline.push(leg.polyline[i]);
    }
    combinedEdges.push(...leg.edgeIds);
    for (const h of leg.hazardsAvoided) avoidedSet.set(`${h.edgeId}:${h.reportId}`, h);
    riskyList.push(...leg.hazardsCrossedRisky);
    totalDistM += leg.distanceM;
    totalMinutes += leg.estMinutes + 4; // +4 min drop-off buffer per stop

    stopsOrder.push({
      ...stop,
      legDistanceKm: Number((leg.distanceM / 1000).toFixed(2))
    });
    currentNode = goalNode;
  }

  return {
    ok: true,
    polyline: combinedPolyline,
    edgeIds: combinedEdges,
    distanceKm: Number((totalDistM / 1000).toFixed(2)),
    estimatedMinutes: Math.round(totalMinutes),
    hazardsAvoided: [...avoidedSet.values()],
    hazardsCrossedRisky: riskyList,
    stopsOrder,
    computedAt: new Date().toISOString(),
    dataFreshnessLabel: getDataFreshnessLabel(reports),
    isAdvisory: true
  };
}
