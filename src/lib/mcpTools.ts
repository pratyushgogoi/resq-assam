import type { FloodReport, ResourceInventoryItem, RoadGraph } from '../types';
import { computeReliefRoute, computeSosUrgencyScore } from './astar';
import { haversineMeters } from './geoUtils';
import { areSameIncident } from './verification';

export interface McpToolDefinition {
  name: string;
  description: string;
  category: 'reports' | 'routing' | 'inventory';
  inputSchema: Record<string, unknown>;
}

export interface McpToolContext {
  reports: FloodReport[];
  inventory: ResourceInventoryItem[];
  roadGraph: RoadGraph | null;
}

/**
 * Shared MCP Tool Catalog — exposed inside the app's AI Agent runner,
 * via HTTP endpoint `/api/mcp`, and via standalone stdio `mcp-server/index.ts`.
 */
export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'list_reports',
    category: 'reports',
    description: 'List active flood, blocked-road, safe-zone, and SOS reports filtered by district or type.',
    inputSchema: {
      type: 'object',
      properties: {
        district: { type: 'string', description: 'Optional district filter, e.g. Dibrugarh' },
        reportType: { type: 'string', enum: ['water_level', 'blocked_road', 'safe_zone', 'sos'] }
      }
    }
  },
  {
    name: 'find_duplicate_reports',
    category: 'reports',
    description: 'Identify likely duplicate active reports of the same type within a radius (meters).',
    inputSchema: {
      type: 'object',
      properties: {
        radiusMeters: { type: 'number', default: 250 }
      }
    }
  },
  {
    name: 'rank_sos_reports',
    category: 'reports',
    description: 'Score and rank active SOS requests by people count, vulnerability indicators, confirmations, and nearby flood depth.',
    inputSchema: {
      type: 'object',
      properties: {
        district: { type: 'string' }
      }
    }
  },
  {
    name: 'compute_safe_route',
    category: 'routing',
    description: 'Run hazard-aware A* on the Dibrugarh OSM road network avoiding blocked/deeply flooded edges.',
    inputSchema: {
      type: 'object',
      properties: {
        originLat: { type: 'number' },
        originLng: { type: 'number' },
        stopIds: { type: 'array', items: { type: 'string' } },
        prioritiseStops: { type: 'boolean', default: true }
      }
    }
  },
  {
    name: 'get_inventory',
    category: 'inventory',
    description: 'Return current relief resource inventory (boats, food kits, medical kits, water, volunteer squads).',
    inputSchema: {
      type: 'object',
      properties: {
        category: { type: 'string' }
      }
    }
  },
  {
    name: 'estimate_dispatch_allocation',
    category: 'inventory',
    description: 'Calculate recommended boats, food kits, medical kits, and water jerrycans for active SOS people count.',
    inputSchema: {
      type: 'object',
      properties: {
        totalPeople: { type: 'number' }
      }
    }
  }
];

export function executeMcpTool(
  name: string,
  args: Record<string, unknown>,
  ctx: McpToolContext
): Record<string, unknown> {
  switch (name) {
    case 'list_reports': {
      const district = typeof args.district === 'string' ? args.district.toLowerCase() : null;
      const rType = typeof args.reportType === 'string' ? args.reportType : null;
      const filtered = ctx.reports.filter((r) => {
        if (r.status !== 'active') return false;
        if (district && r.district.toLowerCase() !== district) return false;
        if (rType && r.type !== rType) return false;
        return true;
      });
      return {
        tool: name,
        count: filtered.length,
        reports: filtered.map((r) => ({
          id: r.id,
          type: r.type,
          severity: r.waterSeverity ?? r.roadBlockedLevel ?? null,
          peopleCount: r.peopleCount ?? null,
          district: r.district,
          locationLabel: r.locationLabel,
          lat: r.lat,
          lng: r.lng,
          confirmations: r.confirmations,
          source: r.source
        }))
      };
    }

    case 'find_duplicate_reports': {
      const radius = typeof args.radiusMeters === 'number' ? args.radiusMeters : 250;
      const timeWindowHours = typeof args.timeWindowHours === 'number' ? args.timeWindowHours : 6;
      // Never auto-merge or flag SOS requests as duplicates — every SOS stays separate.
      const active = ctx.reports.filter((r) => r.status === 'active' && r.type !== 'sos');
      const clusters: { primaryId: string; duplicateId: string; type: string; distanceM: number; district: string }[] = [];
      for (let i = 0; i < active.length; i++) {
        for (let j = i + 1; j < active.length; j++) {
          const a = active[i];
          const b = active[j];
          if (!areSameIncident(a, b, radius, timeWindowHours)) continue;
          const dist = Math.round(haversineMeters(a.lat, a.lng, b.lat, b.lng));
          const primary = a.confirmations >= b.confirmations ? a : b;
          const dup = primary.id === a.id ? b : a;
          clusters.push({
            primaryId: primary.id,
            duplicateId: dup.id,
            type: a.type,
            distanceM: dist,
            district: a.district
          });
        }
      }
      return { tool: name, radiusMeters: radius, timeWindowHours, duplicatePairs: clusters };
    }

    case 'rank_sos_reports': {
      const district = typeof args.district === 'string' ? args.district.toLowerCase() : null;
      const sos = ctx.reports.filter(
        (r) => r.status === 'active' && r.type === 'sos' && (!district || r.district.toLowerCase() === district)
      );
      const ranked = sos
        .map((r) => {
          const { score, reason } = computeSosUrgencyScore(r, ctx.reports);
          return {
            id: r.id,
            district: r.district,
            locationLabel: r.locationLabel ?? `${r.lat.toFixed(4)}, ${r.lng.toFixed(4)}`,
            peopleCount: r.peopleCount ?? 1,
            urgencyScore: score,
            reason,
            lat: r.lat,
            lng: r.lng
          };
        })
        .sort((a, b) => b.urgencyScore - a.urgencyScore);
      return { tool: name, totalSos: ranked.length, ranked };
    }

    case 'compute_safe_route': {
      if (!ctx.roadGraph) {
        return { tool: name, ok: false, error: 'Dibrugarh road graph not yet loaded.' };
      }
      const originLat = typeof args.originLat === 'number' ? args.originLat : 27.4728;
      const originLng = typeof args.originLng === 'number' ? args.originLng : 94.9120;
      const stopIds = Array.isArray(args.stopIds) ? (args.stopIds as string[]) : [];
      const targets =
        stopIds.length > 0
          ? ctx.reports.filter((r) => stopIds.includes(r.id))
          : ctx.reports.filter((r) => r.status === 'active' && r.type === 'sos' && r.district === 'Dibrugarh');

      const result = computeReliefRoute({
        graph: ctx.roadGraph,
        origin: { lat: originLat, lng: originLng, label: 'Chowkidingee Relief Depot' },
        stops: targets.map((r) => {
          const { score } = computeSosUrgencyScore(r, ctx.reports);
          return {
            id: r.id,
            label: r.locationLabel ?? r.id,
            lat: r.lat,
            lng: r.lng,
            peopleCount: r.peopleCount ?? 1,
            urgencyScore: score
          };
        }),
        reports: ctx.reports,
        prioritiseStops: args.prioritiseStops !== false
      });

      return {
        tool: name,
        ok: result.ok,
        isAdvisory: true,
        distanceKm: result.distanceKm,
        estimatedMinutes: result.estimatedMinutes,
        hazardsAvoidedCount: result.hazardsAvoided.length,
        riskyCrossedCount: result.hazardsCrossedRisky.length,
        stopsOrder: result.stopsOrder,
        dataFreshness: result.dataFreshnessLabel,
        reason: result.reason
      };
    }

    case 'get_inventory': {
      const cat = typeof args.category === 'string' ? args.category : null;
      const items = cat ? ctx.inventory.filter((i) => i.category === cat) : ctx.inventory;
      return { tool: name, count: items.length, items };
    }

    case 'estimate_dispatch_allocation': {
      const totalPeople = Math.max(1, Number(args.totalPeople ?? 10));
      const boatsNeeded = Math.max(1, Math.ceil(totalPeople / 8));
      const foodNeeded = Math.max(1, Math.ceil(totalPeople / 4));
      const waterNeeded = Math.max(2, Math.ceil(totalPeople * 0.8));
      const medNeeded = Math.max(1, Math.ceil(totalPeople / 6));
      return {
        tool: name,
        totalPeople,
        recommended: {
          boats: boatsNeeded,
          foodKits: foodNeeded,
          waterJerrycans: waterNeeded,
          medicalKits: medNeeded,
          volunteerTeams: Math.max(1, Math.ceil(boatsNeeded / 2))
        }
      };
    }

    default:
      return { tool: name, ok: false, error: `Unknown MCP tool: ${name}` };
  }
}
