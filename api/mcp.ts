import { executeMcpTool, MCP_TOOLS } from '../src/lib/mcpTools';
import { SEED_INVENTORY, SEED_REPORTS } from '../src/data/seedData';
import type { FloodReport, ResourceInventoryItem } from '../src/types';

/**
 * Vercel Serverless Function: GET/POST /api/mcp
 * Exposes ResQ reports, routing, and resource inventory as MCP-compatible tools over HTTP JSON-RPC.
 * - GET /api/mcp -> returns tool definitions
 * - POST /api/mcp -> { tool: "rank_sos_reports", arguments: { district: "Dibrugarh" } }
 */
export default async function handler(
  req: { method?: string; body?: Record<string, unknown> },
  res: { status: (code: number) => { json: (data: unknown) => void } }
) {
  if (req.method === 'GET') {
    return res.status(200).json({
      name: 'resq-assam-mcp',
      version: '1.0.0',
      tools: MCP_TOOLS
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Use GET to list tools or POST to execute a tool.' });
  }

  const body = req.body ?? {};
  const toolName = String(body.tool ?? body.name ?? '');
  const args = (body.arguments ?? body.args ?? {}) as Record<string, unknown>;

  let reports: FloodReport[] = SEED_REPORTS;
  const inventory: ResourceInventoryItem[] = SEED_INVENTORY;

  // Optionally hydrate live reports from Supabase if configured
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (supabaseUrl && serviceKey) {
    try {
      const r = await fetch(`${supabaseUrl}/rest/v1/flood_reports?status=eq.active&select=*`, {
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` }
      });
      if (r.ok) {
        const rows = (await r.json()) as Record<string, unknown>[];
        if (rows.length > 0) {
          reports = rows.map((row) => ({
            id: String(row.id),
            type: row.type as FloodReport['type'],
            waterSeverity: row.water_severity as FloodReport['waterSeverity'],
            roadBlockedLevel: row.road_blocked_level as FloodReport['roadBlockedLevel'],
            peopleCount: typeof row.people_count === 'number' ? row.people_count : undefined,
            note: String(row.note ?? ''),
            lat: Number(row.lat),
            lng: Number(row.lng),
            district: String(row.district ?? 'Dibrugarh'),
            locationLabel: row.location_label ? String(row.location_label) : undefined,
            createdAt: String(row.created_at),
            expiresAt: String(row.expires_at),
            confirmations: Number(row.confirmations ?? 1),
            disputes: Number(row.disputes ?? 0),
            duplicateCount: Number(row.duplicate_count ?? 0),
            source: (row.source as FloodReport['source']) ?? 'app',
            status: 'active',
            reporterRole: 'citizen'
          }));
        }
      }
    } catch {
      // Fallback to seeded demo reports
    }
  }

  const result = executeMcpTool(toolName, args, {
    reports,
    inventory,
    roadGraph: null
  });

  return res.status(200).json(result);
}
