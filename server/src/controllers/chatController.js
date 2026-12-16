import { z } from 'zod';
import { env } from '../config/env.js';
import { runMcpChat } from '../services/chatService.js';
import { mcpBridge } from '../services/mcpClientService.js';
import { getOwnedRepo } from '../utils/repoAccess.js';

const chatBodySchema = z.object({
  message: z.string().trim().min(1, 'Message cannot be empty').max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(8000),
      })
    )
    .max(20)
    .optional()
    .default([]),
  repoId: z.string().trim().optional(),
});

/**
 * GET /api/chat/status
 * Reports whether server-side Gemini is configured and lists available MCP tools
 * without exposing API keys, local paths, or stdio transport details.
 */
export async function getChatStatus(_req, res) {
  let tools = [];
  let mcpConnected = true;
  let mcpError = null;

  try {
    const rawTools = await mcpBridge.listTools();
    tools = rawTools.map((t) => ({
      name: t.name,
      description: t.description || '',
    }));
  } catch (err) {
    mcpConnected = false;
    mcpError = err?.message || 'Unable to reach MCP server';
  }

  res.json({
    success: true,
    configured: Boolean(env.geminiApiKey),
    provider: 'gemini',
    model: env.geminiModel,
    mcpConnected,
    ...(mcpError ? { mcpError } : {}),
    tools,
  });
}

/**
 * POST /api/chat
 * Accepts a user chat prompt, lets Gemini invoke MCP tools via the backend stdio bridge,
 * and returns the assistant reply along with tool names, args, and results.
 */
export async function postChatMessage(req, res, next) {
  try {
    const { message, history, repoId } = chatBodySchema.parse(req.body || {});

    let repoContext = null;
    if (repoId) {
      const repo = await getOwnedRepo(repoId, req.user._id);
      repoContext = {
        id: String(repo._id),
        fullName: repo.fullName || `${repo.owner}/${repo.name}`,
      };
    }

    const result = await runMcpChat({
      message,
      history,
      repoContext,
      user: { username: req.user.username },
    });

    res.json({
      success: true,
      reply: result.reply,
      toolCalls: result.toolCalls,
      model: result.model,
      ...(repoContext ? { repoContext } : {}),
    });
  } catch (err) {
    next(err);
  }
}
