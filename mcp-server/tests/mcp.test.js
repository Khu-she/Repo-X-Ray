import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../src/index.js';
import { CoChange, Commit, FileStat, PullRequest, Repository } from '../src/models.js';

describe('Step 8: Repo X-Ray MCP Server & Tools', () => {
  let client;
  let mcpServer;
  const repoId = new mongoose.Types.ObjectId();

  const origRepoFind = Repository.find;
  const origRepoFindById = Repository.findById;
  const origRepoFindOne = Repository.findOne;
  const origCommitCount = Commit.countDocuments;
  const origFileStatCount = FileStat.countDocuments;
  const origFileStatFind = FileStat.find;
  const origCoChangeCount = CoChange.countDocuments;
  const origCoChangeFind = CoChange.find;
  const origPrFindOne = PullRequest.findOne;

  before(async () => {
    mcpServer = createMcpServer();
    client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([mcpServer.connect(serverTransport), client.connect(clientTransport)]);
  });

  afterEach(() => {
    Repository.find = origRepoFind;
    Repository.findById = origRepoFindById;
    Repository.findOne = origRepoFindOne;
    Commit.countDocuments = origCommitCount;
    FileStat.countDocuments = origFileStatCount;
    FileStat.find = origFileStatFind;
    CoChange.countDocuments = origCoChangeCount;
    CoChange.find = origCoChangeFind;
    PullRequest.findOne = origPrFindOne;
  });

  after(async () => {
    await Promise.all([client.close(), mcpServer.close()]);
  });

  function stubRepoLookup() {
    const repoDoc = {
      _id: repoId,
      owner: 'octo',
      name: 'xray',
      fullName: 'octo/xray',
      defaultBranch: 'main',
      healthScore: 76,
      busFactor: 1,
      syncStatus: 'idle',
      lastSyncedAt: new Date('2026-12-10T00:00:00Z'),
    };
    Repository.findOne = () => ({
      sort: () => ({
        lean: async () => repoDoc,
      }),
    });
    Repository.findById = () => ({ lean: async () => repoDoc });
    return repoDoc;
  }

  it('registers all 6 expected MCP tools with schemas', async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      'get_bus_factor',
      'get_coupled_files',
      'get_hotspots',
      'list_repos',
      'repo_summary',
      'risk_check_for_pr',
    ]);
  });

  it('list_repos returns connected repositories', async () => {
    Repository.find = () => ({
      sort: () => ({
        lean: async () => [
          {
            _id: repoId,
            owner: 'octo',
            name: 'xray',
            fullName: 'octo/xray',
            defaultBranch: 'main',
            healthScore: 82,
            busFactor: 2,
            syncStatus: 'idle',
            lastSyncedAt: null,
          },
        ],
      }),
    });

    const result = await client.callTool({ name: 'list_repos', arguments: {} });
    const data = JSON.parse(result.content[0].text);
    assert.equal(data.count, 1);
    assert.equal(data.repositories[0].fullName, 'octo/xray');
  });

  it('get_hotspots returns top risky files and rejects invalid limit via Zod', async () => {
    stubRepoLookup();
    FileStat.find = () => ({
      sort: () => ({
        limit: () => ({
          lean: async () => [
            {
              path: 'src/auth.js',
              hotspotScore: 91.5,
              commitCount: 25,
              bugfixCount: 10,
              churn: 640,
              authors: [{ name: 'alice', commits: 22 }],
              topAuthorShare: 0.88,
              isSingleOwner: true,
            },
          ],
        }),
      }),
    });

    const ok = await client.callTool({
      name: 'get_hotspots',
      arguments: { repo: 'octo/xray', limit: 5 },
    });
    const parsed = JSON.parse(ok.content[0].text);
    assert.equal(parsed.hotspots[0].path, 'src/auth.js');
    assert.equal(parsed.hotspots[0].hotspotScore, 91.5);

    const invalid = await client.callTool({
      name: 'get_hotspots',
      arguments: { repo: 'octo/xray', limit: -5 },
    });
    assert.equal(invalid.isError, true);
  });

  it('get_bus_factor returns repo bus factor and single-owner files', async () => {
    stubRepoLookup();
    FileStat.find = () => ({
      sort: () => ({
        lean: async () => [
          {
            path: 'src/auth.js',
            isSingleOwner: true,
            topAuthorShare: 0.9,
            commitCount: 10,
            authors: [{ name: 'alice', commits: 9 }],
          },
          {
            path: 'src/db.js',
            isSingleOwner: false,
            topAuthorShare: 0.5,
            commitCount: 10,
            authors: [{ name: 'bob', commits: 5 }],
          },
        ],
      }),
    });

    const res = await client.callTool({
      name: 'get_bus_factor',
      arguments: { repo: 'octo/xray' },
    });
    const data = JSON.parse(res.content[0].text);
    assert.equal(data.repoBusFactor, 1);
    assert.equal(data.totalAnalyzedFiles, 2);
    assert.equal(data.singleOwnerFileCount, 1);
    assert.equal(data.singleOwnerFiles[0].path, 'src/auth.js');
  });

  it('get_coupled_files returns partner files regardless of fileA/fileB order', async () => {
    stubRepoLookup();
    CoChange.find = () => ({
      sort: () => ({
        lean: async () => [
          { fileA: 'src/auth.js', fileB: 'src/auth.test.js', coupling: 0.9, coChangeCount: 9 },
          { fileA: 'src/api.js', fileB: 'src/auth.js', coupling: 0.65, coChangeCount: 6 },
        ],
      }),
    });

    const res = await client.callTool({
      name: 'get_coupled_files',
      arguments: { repo: 'octo/xray', file: 'src/auth.js' },
    });
    const data = JSON.parse(res.content[0].text);
    assert.equal(data.count, 2);
    assert.equal(data.coupledFiles[0].partnerFile, 'src/auth.test.js');
    assert.equal(data.coupledFiles[1].partnerFile, 'src/api.js');
  });

  it('risk_check_for_pr returns risk score & reasons when analyzed and clear message when unanalyzed', async () => {
    stubRepoLookup();

    PullRequest.findOne = () => ({
      lean: async () => ({
        number: 12,
        title: 'Refactor JWT cookie',
        author: 'alice',
        riskScore: 79,
        riskLevel: 'high',
        reasons: ['Touches high-hotspot file src/auth.js'],
        filesChanged: ['src/auth.js'],
      }),
    });

    const analyzedRes = await client.callTool({
      name: 'risk_check_for_pr',
      arguments: { repo: 'octo/xray', prNumber: 12 },
    });
    const analyzed = JSON.parse(analyzedRes.content[0].text);
    assert.equal(analyzed.analyzed, true);
    assert.equal(analyzed.riskScore, 79);
    assert.equal(analyzed.riskLevel, 'high');

    PullRequest.findOne = () => ({ lean: async () => null });
    const missingRes = await client.callTool({
      name: 'risk_check_for_pr',
      arguments: { repo: 'octo/xray', prNumber: 99 },
    });
    const missing = JSON.parse(missingRes.content[0].text);
    assert.equal(missing.analyzed, false);
  });

  it('repo_summary returns headline metrics and reports error for unknown repos', async () => {
    stubRepoLookup();
    Commit.countDocuments = async () => 250;
    FileStat.countDocuments = async (q) => (q.isSingleOwner ? 4 : 30);
    CoChange.countDocuments = async () => 6;
    FileStat.find = () => ({
      sort: () => ({
        limit: () => ({
          lean: async () => [{ path: 'src/auth.js', hotspotScore: 92 }],
        }),
      }),
    });

    const res = await client.callTool({
      name: 'repo_summary',
      arguments: { repo: 'octo/xray' },
    });
    const data = JSON.parse(res.content[0].text);
    assert.equal(data.totalCommits, 250);
    assert.equal(data.totalFiles, 30);
    assert.equal(data.singleOwnerFiles, 4);
    assert.equal(data.coupledPairs, 6);

    Repository.findOne = () => ({ sort: () => ({ lean: async () => null }) });
    const notFound = await client.callTool({
      name: 'repo_summary',
      arguments: { repo: 'unknown/repo' },
    });
    assert.equal(notFound.isError, true);
  });
});
