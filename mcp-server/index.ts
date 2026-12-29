import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { executeMcpTool, MCP_TOOLS } from '../src/lib/mcpTools.ts';
import { SEED_INVENTORY, SEED_REPORTS } from '../src/data/seedData.ts';
import type { RoadGraph } from '../src/types.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const graphPath = path.resolve(__dirname, '../public/data/dibrugarh-roads.json');
let roadGraph: RoadGraph | null = null;
try {
  roadGraph = JSON.parse(fs.readFileSync(graphPath, 'utf8')) as RoadGraph;
} catch {
  roadGraph = null;
}

const server = new Server(
  { name: 'resq-assam', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: MCP_TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema
  }))
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args } = req.params;
  const result = executeMcpTool(name, (args ?? {}) as Record<string, unknown>, {
    reports: SEED_REPORTS,
    inventory: SEED_INVENTORY,
    roadGraph
  });
  return {
    content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
  };
});

const transport = new StdioServerTransport();
await server.connect(transport);
