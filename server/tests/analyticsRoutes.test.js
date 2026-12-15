import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { app } from '../src/app.js';
import { env } from '../src/config/env.js';
import {
  CoChange,
  Commit,
  FileStat,
  PullRequest,
  Repository,
  User,
} from '../src/models/index.js';
import { encryptToken } from '../src/utils/crypto.js';
import { AUTH_COOKIE_NAME, signAuthToken } from '../src/utils/jwt.js';

describe('Step 5: Analytics REST Endpoints', () => {
  let server;
  let baseUrl;
  let savedEnv;
  let cookieHeader;
  let userId;
  let repoId;

  const origFetch = globalThis.fetch;
  const origUserFindById = User.findById;
  const origRepoFindOne = Repository.findOne;
  const origCommitCount = Commit.countDocuments;
  const origFileStatCount = FileStat.countDocuments;
  const origFileStatFind = FileStat.find;
  const origCoChangeCount = CoChange.countDocuments;
  const origCoChangeFind = CoChange.find;
  const origPrFind = PullRequest.find;
  const origPrUpsert = PullRequest.findOneAndUpdate;

  before(async () => {
    savedEnv = { ...env };
    env.jwtSecret = 'test-jwt-secret-step5';
    env.tokenEncryptionKey = crypto.randomBytes(32).toString('hex');

    userId = new mongoose.Types.ObjectId();
    repoId = new mongoose.Types.ObjectId();

    const token = signAuthToken({
      userId: userId.toString(),
      githubId: '505',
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
    globalThis.fetch = origFetch;
    User.findById = origUserFindById;
    Repository.findOne = origRepoFindOne;
    Commit.countDocuments = origCommitCount;
    FileStat.countDocuments = origFileStatCount;
    FileStat.find = origFileStatFind;
    CoChange.countDocuments = origCoChangeCount;
    CoChange.find = origCoChangeFind;
    PullRequest.find = origPrFind;
    PullRequest.findOneAndUpdate = origPrUpsert;
  });

  after(async () => {
    Object.assign(env, savedEnv);
    await new Promise((resolve) => server.close(resolve));
  });

  function stubAuthAndRepo() {
    const encrypted = encryptToken('gho_step5_token');
    User.findById = () => ({
      _id: userId,
      githubId: '505',
      username: 'khushi',
      select: async () => ({
        _id: userId,
        encryptedAccessToken: encrypted,
      }),
    });

    Repository.findOne = () => ({
      lean: async () => ({
        _id: repoId,
        owner: 'octo',
        name: 'xray',
        fullName: 'octo/xray',
        defaultBranch: 'main',
        busFactor: 2,
        healthScore: 78,
        syncStatus: 'idle',
        syncProgress: 100,
      }),
    });
  }

  it('rejects unauthenticated requests and invalid repo IDs', async () => {
    const unauth = await fetch(`${baseUrl}/api/repos/${repoId}/hotspots`);
    assert.equal(unauth.status, 401);

    stubAuthAndRepo();
    const badId = await fetch(`${baseUrl}/api/repos/bad-id/hotspots`, {
      headers: cookieHeader,
    });
    assert.equal(badId.status, 400);

    Repository.findOne = () => ({ lean: async () => null });
    const missing = await fetch(`${baseUrl}/api/repos/${repoId}/hotspots`, {
      headers: cookieHeader,
    });
    assert.equal(missing.status, 404);
  });

  it('GET /api/repos/:id returns repo metadata and summary counts', async () => {
    stubAuthAndRepo();
    Commit.countDocuments = async () => 120;
    FileStat.countDocuments = async (filter) => (filter.isSingleOwner ? 4 : 25);
    CoChange.countDocuments = async () => 7;

    const res = await fetch(`${baseUrl}/api/repos/${repoId}`, { headers: cookieHeader });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.repo.fullName, 'octo/xray');
    assert.deepEqual(body.summary, {
      totalCommits: 120,
      totalFiles: 25,
      singleOwnerFiles: 4,
      coupledPairs: 7,
      busFactor: 2,
      healthScore: 78,
    });
  });

  it('GET /api/repos/:id/hotspots respects ?limit= and rejects invalid limits', async () => {
    stubAuthAndRepo();

    let capturedLimit = null;
    FileStat.find = () => ({
      sort: () => ({
        limit: (n) => {
          capturedLimit = n;
          return {
            lean: async () => [
              { path: 'src/auth.js', hotspotScore: 91.2, commitCount: 30, churn: 800 },
              { path: 'src/api.js', hotspotScore: 74.5, commitCount: 20, churn: 400 },
            ],
          };
        },
      }),
    });

    const res = await fetch(`${baseUrl}/api/repos/${repoId}/hotspots?limit=2`, {
      headers: cookieHeader,
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(capturedLimit, 2);
    assert.equal(body.hotspots.length, 2);
    assert.equal(body.hotspots[0].path, 'src/auth.js');

    const badLimit = await fetch(`${baseUrl}/api/repos/${repoId}/hotspots?limit=0`, {
      headers: cookieHeader,
    });
    assert.equal(badLimit.status, 400);
  });

  it('GET /api/repos/:id/bus-factor aggregates authors and supports onlySingleOwner filter', async () => {
    stubAuthAndRepo();

    FileStat.find = () => ({
      sort: () => ({
        lean: async () => [
          {
            path: 'src/auth.js',
            commitCount: 10,
            topAuthorShare: 0.9,
            isSingleOwner: true,
            authors: [
              { name: 'alice', commits: 9 },
              { name: 'bob', commits: 1 },
            ],
          },
          {
            path: 'src/db.js',
            commitCount: 10,
            topAuthorShare: 0.5,
            isSingleOwner: false,
            authors: [
              { name: 'bob', commits: 5 },
              { name: 'carol', commits: 5 },
            ],
          },
        ],
      }),
    });

    const res = await fetch(`${baseUrl}/api/repos/${repoId}/bus-factor?onlySingleOwner=true`, {
      headers: cookieHeader,
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.busFactor, 2);
    assert.equal(body.totalFiles, 2);
    assert.equal(body.singleOwnerCount, 1);
    assert.equal(body.files.length, 1);
    assert.equal(body.files[0].path, 'src/auth.js');
    assert.equal(body.authors[0].name, 'alice');
  });

  it('GET /api/repos/:id/coupling filters by ?minScore= and validates bounds', async () => {
    stubAuthAndRepo();

    let capturedFilter = null;
    CoChange.find = (filter) => {
      capturedFilter = filter;
      return {
        sort: () => ({
          lean: async () => [
            { fileA: 'src/auth.js', fileB: 'src/auth.test.js', coChangeCount: 8, coupling: 0.85 },
          ],
        }),
      };
    };

    const res = await fetch(`${baseUrl}/api/repos/${repoId}/coupling?minScore=0.75`, {
      headers: cookieHeader,
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.deepEqual(capturedFilter.coupling, { $gte: 0.75 });
    assert.equal(body.pairs.length, 1);

    const invalid = await fetch(`${baseUrl}/api/repos/${repoId}/coupling?minScore=1.5`, {
      headers: cookieHeader,
    });
    assert.equal(invalid.status, 400);
  });

  it('GET /api/repos/:id/prs returns null riskScore/riskLevel for unanalyzed PRs', async () => {
    stubAuthAndRepo();

    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith(baseUrl)) {
        return origFetch(url, init);
      }
      if (String(url).includes('/repos/octo/xray/pulls')) {
        return new Response(
          JSON.stringify([
            {
              number: 10,
              title: 'Unanalyzed PR',
              state: 'open',
              updated_at: '2026-12-01T00:00:00Z',
              user: { login: 'alice' },
            },
            {
              number: 11,
              title: 'Evaluated PR',
              state: 'open',
              updated_at: '2026-12-02T00:00:00Z',
              user: { login: 'bob' },
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    PullRequest.find = () => ({
      lean: async () => [
        {
          number: 11,
          filesChanged: ['src/auth.js'],
          riskScore: 78.5,
          riskLevel: 'high',
          reasons: ['Touches high-hotspot file'],
        },
      ],
    });

    const res = await fetch(`${baseUrl}/api/repos/${repoId}/prs`, { headers: cookieHeader });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.prs.length, 2);
    assert.equal(body.prs[0].number, 10);
    assert.equal(body.prs[0].riskScore, null);
    assert.equal(body.prs[0].riskLevel, null);
    assert.equal(body.prs[1].number, 11);
    assert.equal(body.prs[1].riskScore, 78.5);
    assert.equal(body.prs[1].riskLevel, 'high');
  });

  it('GET /api/repos/:id/pr/:number/risk evaluates PR risk from GitHub files and saves PullRequest', async () => {
    stubAuthAndRepo();

    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith(baseUrl)) {
        return origFetch(url, init);
      }
      if (String(url).endsWith('/repos/octo/xray/pulls/15')) {
        return new Response(
          JSON.stringify({
            number: 15,
            title: 'Modify auth middleware',
            user: { login: 'alice' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (String(url).includes('/repos/octo/xray/pulls/15/files')) {
        return new Response(
          JSON.stringify([
            { filename: 'src/auth.js', additions: 300, deletions: 200, status: 'modified' },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    FileStat.find = () => ({
      lean: async () => [
        {
          path: 'src/auth.js',
          hotspotScore: 90,
          isSingleOwner: true,
          topAuthorShare: 0.95,
          authors: [{ name: 'alice', commits: 19 }],
        },
      ],
    });
    CoChange.find = () => ({
      lean: async () => [
        { fileA: 'src/auth.js', fileB: 'src/auth.test.js', coChangeCount: 8, coupling: 0.9 },
      ],
    });

    let persistedPr = null;
    PullRequest.findOneAndUpdate = async (_filter, update) => {
      persistedPr = update.$set;
      return persistedPr;
    };

    const res = await fetch(`${baseUrl}/api/repos/${repoId}/pr/15/risk`, {
      headers: cookieHeader,
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.riskLevel, 'high');
    assert.ok(body.riskScore > 65);
    assert.equal(persistedPr.number, 15);
    assert.equal(body.missingCoupledFiles.length, 1);
    assert.equal(body.missingCoupledFiles[0].missingFile, 'src/auth.test.js');

    const badNum = await fetch(`${baseUrl}/api/repos/${repoId}/pr/not-a-number/risk`, {
      headers: cookieHeader,
    });
    assert.equal(badNum.status, 400);
  });
});
