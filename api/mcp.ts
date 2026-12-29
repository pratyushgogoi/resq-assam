import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { executeMcpTool, MCP_TOOLS } from '../src/lib/mcpTools';
import type { FloodReport, ResourceInventoryItem, RoadGraph } from '../src/types';

function timingSafeMatch(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

let cachedGraph: RoadGraph | null = null;
function loadRoadGraph(): RoadGraph | null {
  if (cachedGraph) return cachedGraph;
  try {
    const filePath = path.join(process.cwd(), 'public', 'data', 'dibrugarh-roads.json');
    cachedGraph = JSON.parse(fs.readFileSync(filePath, 'utf8')) as RoadGraph;
    return cachedGraph;
  } catch {
    return null;
  }
}

/**
 * Vercel Serverless Function: GET/POST /api/mcp
 * PROTECTED endpoint: requires server-side `MCP_API_KEY` via
 * `Authorization: Bearer <MCP_API_KEY>` or `x-mcp-api-key: <MCP_API_KEY>`.
 * Reads live data strictly from the new Supabase tables:
 *   - `public.reports`
 *   - `public.sos_requests`
 *   - `public.resources`
 * NEVER falls back to demo/seed data in live server mode.
 */
export default async function handler(
  req: {
    method?: string;
    headers?: Record<string, string | string[] | undefined>;
    body?: Record<string, unknown>;
  },
  res: { status: (code: number) => { json: (data: unknown) => void } }
) {
  const expectedKey = (process.env.MCP_API_KEY ?? '').trim();
  if (!expectedKey) {
    return res.status(503).json({
      ok: false,
      error: 'MCP endpoint disabled: MCP_API_KEY is not configured on the server.'
    });
  }

  const authHeader = req.headers?.authorization ?? req.headers?.Authorization;
  const apiKeyHeader = req.headers?.['x-mcp-api-key'];
  const provided =
    typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : typeof apiKeyHeader === 'string'
        ? apiKeyHeader.trim()
        : '';

  if (!provided || !timingSafeMatch(provided, expectedKey)) {
    return res.status(401).json({ ok: false, error: 'Unauthorized: invalid or missing MCP API key.' });
  }

  if (req.method === 'GET') {
    return res.status(200).json({
      name: 'resq-assam-mcp',
      version: '2.0.0',
      tools: MCP_TOOLS
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Use GET to list tools or POST to execute a tool.' });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    return res.status(503).json({
      ok: false,
      error: 'Server missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.'
    });
  }

  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`
  };

  try {
    const [repRes, sosRes, invRes] = await Promise.all([
      fetch(`${supabaseUrl}/rest/v1/reports?status=eq.active&select=*`, { headers }),
      fetch(`${supabaseUrl}/rest/v1/sos_requests?status=in.(open,assigned)&select=*`, { headers }),
      fetch(`${supabaseUrl}/rest/v1/resources?select=*`, { headers })
    ]);

    if (!repRes.ok || !sosRes.ok || !invRes.ok) {
      return res.status(502).json({
        ok: false,
        error: 'Failed to load live data from Supabase tables (reports / sos_requests / resources).'
      });
    }

    const repRows = (await repRes.json()) as Record<string, unknown>[];
    const sosRows = (await sosRes.json()) as Record<string, unknown>[];
    const invRows = (await invRes.json()) as Record<string, unknown>[];

    const reports: FloodReport[] = [
      ...repRows.map((row) => ({
        id: String(row.id),
        type: row.type as FloodReport['type'],
        waterSeverity: (row.water_severity as FloodReport['waterSeverity']) ?? undefined,
        roadBlockedLevel: (row.road_blocked_level as FloodReport['roadBlockedLevel']) ?? undefined,
        peopleCount: typeof row.capacity === 'number' ? row.capacity : undefined,
        note: String(row.note ?? ''),
        lat: Number(row.lat),
        lng: Number(row.lng),
        district: String(row.district ?? 'Unknown'),
        locationLabel: row.location_label ? String(row.location_label) : undefined,
        createdAt: String(row.created_at),
        expiresAt: String(row.expires_at),
        confirmations: Number(row.confirmations ?? 0),
        disputes: Number(row.disputes ?? 0),
        duplicateCount: Number(row.duplicate_count ?? 0),
        source: (row.source as FloodReport['source']) ?? 'app',
        status: 'active' as const,
        reporterRole: (row.reporter_role as FloodReport['reporterRole']) ?? 'citizen'
      })),
      ...sosRows.map((row) => ({
        id: String(row.id),
        type: 'sos' as const,
        peopleCount: Number(row.people_count ?? 1),
        note: String(row.note ?? ''),
        lat: Number(row.lat),
        lng: Number(row.lng),
        district: String(row.district ?? 'Unknown'),
        locationLabel: row.location_label ? String(row.location_label) : undefined,
        createdAt: String(row.created_at),
        expiresAt: String(row.expires_at),
        confirmations: Number(row.confirmations ?? 0),
        disputes: Number(row.disputes ?? 0),
        duplicateCount: Number(row.duplicate_count ?? 0),
        source: (row.source as FloodReport['source']) ?? 'app',
        status: 'active' as const,
        reporterRole: (row.reporter_role as FloodReport['reporterRole']) ?? 'citizen'
      }))
    ];

    const inventory: ResourceInventoryItem[] = invRows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      nameAs: String(row.name_as ?? row.name),
      category: row.category as ResourceInventoryItem['category'],
      total: Number(row.total),
      available: Number(row.available),
      depotName: String(row.depot_name),
      lat: Number(row.lat),
      lng: Number(row.lng)
    }));

    const body = req.body ?? {};
    const toolName = String(body.tool ?? body.name ?? '');
    const args = (body.arguments ?? body.args ?? {}) as Record<string, unknown>;

    const result = executeMcpTool(toolName, args, {
      reports,
      inventory,
      roadGraph: loadRoadGraph()
    });
    return res.status(200).json(result);
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Unexpected server error.'
    });
  }
}
