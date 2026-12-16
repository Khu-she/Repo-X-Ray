import { GoogleGenAI, createPartFromFunctionResponse } from '@google/genai';
import { env } from '../config/env.js';
import { ApiError } from '../middleware/errorHandler.js';
import { mcpBridge } from './mcpClientService.js';

const MAX_TOOL_ROUNDS = 6;
const MAX_HISTORY_TURNS = 16;

/**
 * Recursively strips JSON Schema metadata keys that Gemini rejects in FunctionDeclaration schemas.
 */
function sanitizeSchemaForGemini(node) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(sanitizeSchemaForGemini);

  const cleaned = {};
  for (const [key, val] of Object.entries(node)) {
    if (key === '$schema' || key === 'additionalProperties' || key === '$defs' || key === 'default') {
      continue;
    }
    cleaned[key] = sanitizeSchemaForGemini(val);
  }
  return cleaned;
}

/**
 * Converts an MCP tool descriptor into a Gemini FunctionDeclaration.
 * @param {{ name: string, description?: string, inputSchema?: Record<string, any> }} tool
 */
export function mcpToolToGeminiDeclaration(tool) {
  const schema = sanitizeSchemaForGemini(tool.inputSchema || { type: 'object', properties: {} });
  if (!schema.type) schema.type = 'object';
  if (!schema.properties) schema.properties = {};

  return {
    name: tool.name,
    description: tool.description || `Execute MCP tool ${tool.name}`,
    parametersJsonSchema: schema,
  };
}

/**
 * Builds system instructions guiding Gemini to rely on live MCP tools for factual repo analytics.
 */
function buildSystemInstruction(user, repoContext) {
  const lines = [
    'You are the Repo X-Ray Assistant, an AI helper embedded in the Repo X-Ray dashboard.',
    'You answer questions about GitHub repository risks (hotspots, bus factor, co-change coupling, and PR risk) using ONLY real data retrieved from the Repo X-Ray MCP tools.',
    'Always call the relevant MCP tool(s) before answering repository-specific questions. Never invent file paths, hotspot scores, PR numbers, or author percentages.',
    'If a PR has not been analyzed yet (`analyzed: false`), clearly tell the user they can analyze it on the PR Risk page.',
    'Keep responses concise, structured, and easy to read with bullet points.',
  ];

  if (user?.username) {
    lines.push(`Signed-in GitHub user: @${user.username}.`);
  }
  if (repoContext?.fullName) {
    lines.push(
      `The user is currently viewing repository "${repoContext.fullName}". When they say "this repo" or omit a repository name, use "${repoContext.fullName}".`
    );
  }

  return lines.join('\n');
}

/**
 * Extracts function calls from a Gemini GenerateContentResponse across SDK versions.
 */
function extractFunctionCalls(response) {
  if (Array.isArray(response?.functionCalls) && response.functionCalls.length > 0) {
    return response.functionCalls;
  }

  const parts = response?.candidates?.[0]?.content?.parts || [];
  return parts.filter((part) => Boolean(part?.functionCall)).map((part) => part.functionCall);
}

/**
 * Extracts plain text answer from a Gemini GenerateContentResponse.
 */
function extractTextReply(response) {
  if (typeof response?.text === 'string' && response.text.trim()) {
    return response.text.trim();
  }

  const parts = response?.candidates?.[0]?.content?.parts || [];
  return parts
    .filter((part) => typeof part?.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

/**
 * Creates the default Gemini content generator bound to env.geminiApiKey.
 */
function createGeminiGenerator() {
  if (!env.geminiApiKey) {
    throw new ApiError(
      503,
      'Gemini API key is not configured on the server. Add GEMINI_API_KEY to server/.env to use the chat assistant.',
      'LLM_NOT_CONFIGURED'
    );
  }

  const ai = new GoogleGenAI({ apiKey: env.geminiApiKey });
  return (params) => ai.models.generateContent(params);
}

/**
 * Runs a multi-turn Gemini + MCP tool-calling conversation on the server.
 *
 * @param {{
 *   message: string,
 *   history?: Array<{ role: 'user' | 'assistant', content: string }>,
 *   repoContext?: { id?: string, fullName?: string } | null,
 *   user?: { username?: string },
 *   toolBridge?: { listTools: () => Promise<any[]>, callTool: (name: string, args: any) => Promise<any> },
 *   generateContent?: (params: any) => Promise<any>,
 *   model?: string
 * }} params
 */
export async function runMcpChat({
  message,
  history = [],
  repoContext = null,
  user = null,
  toolBridge = mcpBridge,
  generateContent = null,
  model = env.geminiModel,
}) {
  const generator = generateContent || createGeminiGenerator();

  // 1. Discover available tools live from the MCP server
  const mcpTools = await toolBridge.listTools();
  const functionDeclarations = mcpTools.map(mcpToolToGeminiDeclaration);

  // 2. Build Gemini conversation contents from bounded history + new user prompt
  const contents = history.slice(-MAX_HISTORY_TURNS).map((turn) => ({
    role: turn.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: turn.content }],
  }));
  contents.push({
    role: 'user',
    parts: [{ text: message }],
  });

  const executedToolCalls = [];
  const systemInstruction = buildSystemInstruction(user, repoContext);

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    let response;
    try {
      response = await generator({
        model,
        contents,
        config: {
          systemInstruction,
          ...(functionDeclarations.length > 0
            ? { tools: [{ functionDeclarations }] }
            : {}),
        },
      });
    } catch (err) {
      if (err instanceof ApiError) throw err;
      const status = err?.status || err?.statusCode;
      if (status === 401 || status === 403 || /api key/i.test(err?.message || '')) {
        throw new ApiError(502, 'Gemini rejected the server API key. Please check GEMINI_API_KEY.', 'LLM_AUTH_ERROR');
      }
      if (status === 429) {
        throw new ApiError(429, 'Gemini rate limit reached. Please wait a moment and try again.', 'LLM_RATE_LIMITED');
      }
      throw new ApiError(
        502,
        `LLM request failed: ${err?.message || 'Unknown Gemini error'}`,
        'LLM_ERROR'
      );
    }

    const calls = extractFunctionCalls(response);
    if (calls.length === 0) {
      const reply =
        extractTextReply(response) ||
        'I completed checking the repository data, but received an empty response.';
      return {
        reply,
        toolCalls: executedToolCalls,
        model,
      };
    }

    // Preserve the model's functionCall turn in conversation history
    const modelContent = response?.candidates?.[0]?.content || {
      role: 'model',
      parts: calls.map((fc) => ({ functionCall: fc })),
    };
    contents.push(modelContent);

    // Execute every requested MCP tool call on the server and feed results back to Gemini
    const responseParts = [];
    for (let idx = 0; idx < calls.length; idx += 1) {
      const fc = calls[idx];
      const callId = fc.id || `call_${round}_${idx}`;
      const args = fc.args || {};

      let execution;
      try {
        execution = await toolBridge.callTool(fc.name, args);
      } catch (toolErr) {
        execution = {
          name: fc.name,
          args,
          isError: true,
          result: toolErr?.message || 'MCP tool execution failed',
          durationMs: 0,
        };
      }

      executedToolCalls.push({
        id: callId,
        name: execution.name,
        args: execution.args,
        isError: execution.isError,
        result: execution.result,
        durationMs: execution.durationMs,
      });

      const payload = execution.isError
        ? { error: execution.result }
        : { output: execution.result };

      responseParts.push(createPartFromFunctionResponse(callId, fc.name, payload));
    }

    contents.push({
      role: 'user',
      parts: responseParts,
    });
  }

  return {
    reply:
      'I reached the maximum number of tool calls for a single turn. Please ask a more specific follow-up question.',
    toolCalls: executedToolCalls,
    model,
  };
}
