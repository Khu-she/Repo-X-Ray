import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { connectMcpDB, disconnectMcpDB } from './db.js';
import { getBusFactorTool } from './tools/getBusFactor.js';
import { getCoupledFilesTool } from './tools/getCoupledFiles.js';
import { getHotspotsTool } from './tools/getHotspots.js';
import { listReposTool } from './tools/listRepos.js';
import { repoSummaryTool } from './tools/repoSummary.js';
import { riskCheckForPrTool } from './tools/riskCheckForPr.js';

export const ALL_TOOLS = [
  listReposTool,
  getHotspotsTool,
  getBusFactorTool,
  getCoupledFilesTool,
  riskCheckForPrTool,
  repoSummaryTool,
];

/**
 * Instantiates the Repo X-Ray MCP server and registers all 6 analytics tools.
 */
export function createMcpServer() {
  const server = new McpServer({
    name: 'repo-xray',
    version: '1.0.0',
  });

  for (const tool of ALL_TOOLS) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.inputSchema,
      },
      tool.handler
    );
  }

  return server;
}

async function main() {
  await connectMcpDB();
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[repo-xray-mcp] MCP server running on stdio');

  const shutdown = async () => {
    await server.close();
    await disconnectMcpDB();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// Start stdio loop only when executed directly (not when imported by tests)
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[repo-xray-mcp] Fatal error:', err);
    process.exit(1);
  });
}
