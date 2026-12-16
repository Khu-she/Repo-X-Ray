import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { app } from '../src/app.js';
import { env } from '../src/config/env.js';
import { Repository, User } from '../src/models/index.js';
import { AUTH_COOKIE_NAME, signAuthToken } from '../src/utils/jwt.js';
import {
  createMcpToolBridge,
  mcpBridge,
  parseMcpToolContent,
} from '../src/services/mcpClientService.js';
import { mcpToolToGeminiDeclaration, runMcpChat } from '../src/services/chatService.js';

describe('MCP Chat Assistant (Backend Bridge, Gemini Loop & Routes)', () => {
  let server;
  let baseUrl;
  let savedEnv;
  let cookieHeader;
  let userId;
  let repoId;

  const origFetch = globalThis.fetch;
  const origUserFindById = User.findById;
  const origRepoFindOne = Repository.findOne;
  const origBridgeListTools = mcpBridge.listTools;
  const origBridgeCallTool = mcpBridge.callTool;

  before(async () => {
    savedEnv = { ...env };
    env.jwtSecret = 'test-jwt-secret-chat';
    env.tokenEncryptionKey = crypto.randomBytes(32).toString('hex');

    userId = new mongoose.Types.ObjectId();
    repoId = new mongoose.Types.ObjectId();
    const token = signAuthToken({
      userId: userId.toString(),
      githubId: '900',
      username: 'khushi',
    });
    cookieHeader = { Cookie: `${AUTH_COOKIE_NAME}=${token}` };

    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(() => {
    Object.assign(env, savedEnv);
    env.jwtSecret = 'test-jwt-secret-chat';
    globalThis.fetch = origFetch;
    User.findById = origUserFindById;
    Repository.findOne = origRepoFindOne;
    mcpBridge.listTools = origBridgeListTools;
    mcpBridge.callTool = origBridgeCallTool;
  });

  after(async () => {
    Object.assign(env, savedEnv);
    await new Promise((resolve) => server.close(resolve));
  });

  function stubAuth() {
    User.findById = async (id) => {
      if (String(id) !== String(userId)) return null;
      return {
        _id: userId,
        githubId: '900',
        username: 'khushi',
        avatarUrl: '',
      };
    };
  }

  it('parses MCP tool JSON/text content and converts schemas for Gemini', () => {
    assert.deepEqual(
      parseMcpToolContent([{ type: 'text', text: '{"count":2}' }]),
      { count: 2 }
    );
    assert.equal(parseMcpToolContent([{ type: 'text', text: 'plain error' }]), 'plain error');

    const decl = mcpToolToGeminiDeclaration({
      name: 'get_hotspots',
      description: 'Top risky files',
      inputSchema: {
        $schema: 'http://json-schema.org/draft-07/schema#',
        type: 'object',
        additionalProperties: false,
        properties: {
          repo: { type: 'string' },
          limit: { type: 'number', default: 10 },
        },
        required: ['repo'],
      },
    });

    assert.equal(decl.name, 'get_hotspots');
    assert.equal(decl.parametersJsonSchema.$schema, undefined);
    assert.equal(decl.parametersJsonSchema.additionalProperties, undefined);
    assert.equal(decl.parametersJsonSchema.properties.limit.default, undefined);
    assert.deepEqual(decl.parametersJsonSchema.required, ['repo']);
  });

  it('connects to an MCP server via Client transport and executes tools', async () => {
    const mcpServer = new McpServer({ name: 'test-mcp', version: '1.0.0' });
    mcpServer.registerTool(
      'get_hotspots',
      {
        description: 'Return sample hotspots',
        inputSchema: { repo: z.string() },
      },
      async ({ repo }) => ({
        content: [
          {
            type: 'text',
            text: JSON.stringify({ repository: repo, hotspots: [{ path: 'src/auth.js', hotspotScore: 92 }] }),
          },
        ],
      })
    );

    const client = new Client({ name: 'test-bridge', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([mcpServer.connect(serverTransport), client.connect(clientTransport)]);

    const bridge = createMcpToolBridge(async () => client);
    const tools = await bridge.listTools();
    assert.equal(tools.length, 1);
    assert.equal(tools[0].name, 'get_hotspots');

    const exec = await bridge.callTool('get_hotspots', { repo: 'octo/xray' });
    assert.equal(exec.isError, false);
    assert.equal(exec.result.hotspots[0].path, 'src/auth.js');

    await Promise.all([client.close(), mcpServer.close()]);
  });

  it('runMcpChat executes multi-turn Gemini tool calls via MCP and records tool results', async () => {
    const bridge = {
      listTools: async () => [
        {
          name: 'get_hotspots',
          description: 'Get top hotspots',
          inputSchema: {
            type: 'object',
            properties: { repo: { type: 'string' } },
            required: ['repo'],
          },
        },
      ],
      callTool: async (name, args) => ({
        name,
        args,
        isError: false,
        durationMs: 12,
        result: {
          repository: args.repo,
          hotspots: [{ path: 'src/auth.js', hotspotScore: 88.5 }],
        },
      }),
    };

    let callCount = 0;
    const mockGenerate = async (params) => {
      callCount += 1;
      if (callCount === 1) {
        assert.equal(params.config.tools[0].functionDeclarations[0].name, 'get_hotspots');
        return {
          functionCalls: [{ id: 'fc1', name: 'get_hotspots', args: { repo: 'octo/xray' } }],
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ functionCall: { id: 'fc1', name: 'get_hotspots', args: { repo: 'octo/xray' } } }],
              },
            },
          ],
        };
      }

      // Second turn must include the functionResponse from MCP tool execution
      const lastTurn = params.contents[params.contents.length - 1];
      assert.equal(lastTurn.parts[0].functionResponse.name, 'get_hotspots');
      assert.equal(
        lastTurn.parts[0].functionResponse.response.output.hotspots[0].path,
        'src/auth.js'
      );

      return {
        text: 'The top hotspot in octo/xray is `src/auth.js` with a score of 88.5/100.',
      };
    };

    const result = await runMcpChat({
      message: 'What is the top hotspot here?',
      repoContext: { id: repoId.toString(), fullName: 'octo/xray' },
      user: { username: 'khushi' },
      toolBridge: bridge,
      generateContent: mockGenerate,
      model: 'gemini-2.5-flash',
    });

    assert.equal(callCount, 2);
    assert.ok(result.reply.includes('src/auth.js'));
    assert.equal(result.toolCalls.length, 1);
    assert.equal(result.toolCalls[0].name, 'get_hotspots');
    assert.equal(result.toolCalls[0].isError, false);
    assert.equal(result.toolCalls[0].result.hotspots[0].hotspotScore, 88.5);
  });

  it('runMcpChat throws 503 when GEMINI_API_KEY is not configured', async () => {
    env.geminiApiKey = '';
    await assert.rejects(
      () => runMcpChat({ message: 'Hello' }),
      (err) => err.statusCode === 503 && err.code === 'LLM_NOT_CONFIGURED'
    );
  });

  it('GET /api/chat/status requires auth and hides API keys and stdio details', async () => {
    const unauth = await fetch(`${baseUrl}/api/chat/status`);
    assert.equal(unauth.status, 401);

    stubAuth();
    env.geminiApiKey = 'super-secret-gemini-key';
    mcpBridge.listTools = async () => [
      { name: 'list_repos', description: 'List connected repos' },
      { name: 'get_hotspots', description: 'Get hotspots' },
    ];

    const res = await fetch(`${baseUrl}/api/chat/status`, { headers: cookieHeader });
    const rawText = await res.text();
    const body = JSON.parse(rawText);

    assert.equal(res.status, 200);
    assert.equal(body.configured, true);
    assert.equal(body.mcpConnected, true);
    assert.equal(body.tools.length, 2);
    assert.equal(rawText.includes('super-secret-gemini-key'), false);
    assert.equal(rawText.includes('mcp-server/src/index.js'), false);
  });

  it('POST /api/chat validates input, resolves repoContext, executes MCP tool via Gemini, and returns toolCalls', async () => {
    stubAuth();

    // Validation error on empty message
    const badRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { ...cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '   ' }),
    });
    assert.equal(badRes.status, 400);

    // 503 when GEMINI_API_KEY missing
    env.geminiApiKey = '';
    const unconfiguredRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { ...cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'List my repos' }),
    });
    assert.equal(unconfiguredRes.status, 503);

    // Full HTTP flow with mocked MCP bridge and Gemini REST response
    env.geminiApiKey = 'test-gemini-key';
    Repository.findOne = () => ({
      lean: async () => ({
        _id: repoId,
        owner: 'octo',
        name: 'xray',
        fullName: 'octo/xray',
      }),
    });

    mcpBridge.listTools = async () => [
      {
        name: 'repo_summary',
        description: 'Get repo summary',
        inputSchema: { type: 'object', properties: { repo: { type: 'string' } }, required: ['repo'] },
      },
    ];
    mcpBridge.callTool = async (name, args) => ({
      name,
      args,
      isError: false,
      durationMs: 8,
      result: { repository: 'octo/xray', healthScore: 84, busFactor: 2 },
    });

    let geminiCalls = 0;
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith(baseUrl)) {
        return origFetch(url, init);
      }
      if (String(url).includes('generativelanguage.googleapis.com')) {
        geminiCalls += 1;
        const body =
          geminiCalls === 1
            ? {
                candidates: [
                  {
                    content: {
                      role: 'model',
                      parts: [{ functionCall: { name: 'repo_summary', args: { repo: 'octo/xray' } } }],
                    },
                  },
                ],
              }
            : {
                candidates: [
                  {
                    content: {
                      role: 'model',
                      parts: [{ text: 'octo/xray has a health score of 84/100 and bus factor 2.' }],
                    },
                  },
                ],
              };

        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const okRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { ...cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Summarize this repo', repoId: repoId.toString() }),
    });
    const okRaw = await okRes.text();
    const okBody = JSON.parse(okRaw);

    assert.equal(okRes.status, 200);
    assert.equal(okBody.success, true);
    assert.equal(okBody.repoContext.fullName, 'octo/xray');
    assert.ok(okBody.reply.includes('84/100'));
    assert.equal(okBody.toolCalls.length, 1);
    assert.equal(okBody.toolCalls[0].name, 'repo_summary');
    assert.equal(okBody.toolCalls[0].result.healthScore, 84);
    assert.equal(okRaw.includes('test-gemini-key'), false);
  });
});
