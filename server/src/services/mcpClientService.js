import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { env } from '../config/env.js';
import { ApiError } from '../middleware/errorHandler.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP_SERVER_ENTRY = path.resolve(__dirname, '../../../mcp-server/src/index.js');

let sharedClient = null;
let sharedTransport = null;
let connectPromise = null;

/**
 * Parses MCP tool response content blocks into structured JSON or plain text.
 * @param {Array<{ type: string, text?: string }>} content
 * @returns {unknown}
 */
export function parseMcpToolContent(content = []) {
  const text = content
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();

  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Spawns and connects an MCP Client to the local mcp-server/src/index.js process over stdio.
 * Keeps stdio transport strictly server-side so browsers never interact with it directly.
 */
async function connectStdioClient() {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MCP_SERVER_ENTRY],
    env: {
      ...process.env,
      MONGO_URI: env.mongoUri,
    },
    stderr: 'pipe',
  });

  if (transport.stderr) {
    transport.stderr.on('data', (chunk) => {
      const msg = chunk.toString().trim();
      if (msg && env.nodeEnv !== 'test') {
        console.error(`[MCP Child] ${msg}`);
      }
    });
  }

  const client = new Client({
    name: 'repo-xray-backend',
    version: '1.0.0',
  });

  transport.onclose = () => {
    if (sharedClient === client) {
      sharedClient = null;
      sharedTransport = null;
    }
  };

  transport.onerror = (err) => {
    console.error('[MCP Client Error]', err?.message || err);
    if (sharedClient === client) {
      sharedClient = null;
      sharedTransport = null;
    }
  };

  try {
    await client.connect(transport);
    sharedClient = client;
    sharedTransport = transport;
    return client;
  } catch (err) {
    await transport.close().catch(() => {});
    throw new ApiError(
      502,
      `Failed to connect to MCP server: ${err?.message || 'unknown error'}`,
      'MCP_CONNECTION_ERROR'
    );
  }
}

/**
 * Returns the shared connected MCP Client, establishing the stdio connection lazily.
 * Deduplicates concurrent connection attempts.
 */
export async function getMcpClient() {
  if (sharedClient) return sharedClient;
  if (!connectPromise) {
    connectPromise = connectStdioClient().finally(() => {
      connectPromise = null;
    });
  }
  return connectPromise;
}

/**
 * Gracefully closes the shared MCP client and child stdio process.
 */
export async function closeMcpClient() {
  const client = sharedClient;
  const transport = sharedTransport;
  sharedClient = null;
  sharedTransport = null;

  if (client) {
    await client.close().catch(() => {});
  }
  if (transport) {
    await transport.close().catch(() => {});
  }
}

/**
 * Creates a lightweight wrapper around an MCP Client (real stdio or test InMemoryTransport).
 * @param {() => Promise<Client>} [clientProvider]
 */
export function createMcpToolBridge(clientProvider = getMcpClient) {
  return {
    async listTools() {
      const client = await clientProvider();
      const { tools } = await client.listTools();
      return tools || [];
    },

    async callTool(name, args = {}) {
      const startedAt = Date.now();
      const client = await clientProvider();
      const rawResult = await client.callTool({ name, arguments: args });
      const parsed = parseMcpToolContent(rawResult?.content || []);

      return {
        name,
        args,
        isError: Boolean(rawResult?.isError),
        result: parsed,
        durationMs: Date.now() - startedAt,
      };
    },
  };
}

export const mcpBridge = createMcpToolBridge();
