import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { app } from '../src/app.js';
import { env } from '../src/config/env.js';
import { Commit, Repository, User } from '../src/models/index.js';
import { encryptToken } from '../src/utils/crypto.js';
import { AUTH_COOKIE_NAME, signAuthToken } from '../src/utils/jwt.js';
import { withRateLimitHandling } from '../src/services/githubService.js';
import { isBugfixCommit, runSyncJob } from '../src/services/syncService.js';

describe('Step 3: GitHub Rate Limits, Sync Service & Repo Routes', () => {
  let server;
  let baseUrl;
  let savedEnv;
  const origUserFindById = User.findById;
  const origRepoFind = Repository.find;
  const origRepoFindOne = Repository.findOne;
  const origRepoCreate = Repository.create;
  const origRepoFindByIdAndUpdate = Repository.findByIdAndUpdate;
  const origCommitFind = Commit.find;
  const origCommitBulkWrite = Commit.bulkWrite;

  before(async () => {
    savedEnv = { ...env };
    env.jwtSecret = 'test-jwt-secret-step3';
    env.tokenEncryptionKey = crypto.randomBytes(32).toString('hex');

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
    User.findById = origUserFindById;
    Repository.find = origRepoFind;
    Repository.findOne = origRepoFindOne;
    Repository.create = origRepoCreate;
    Repository.findByIdAndUpdate = origRepoFindByIdAndUpdate;
    Commit.find = origCommitFind;
    Commit.bulkWrite = origCommitBulkWrite;
  });

  after(async () => {
    Object.assign(env, savedEnv);
    await new Promise((resolve) => server.close(resolve));
  });

  it('backs off and retries when GitHub returns 429 or low remaining quota', async () => {
    const waits = [];
    const sleepFn = async (ms) => {
      waits.push(ms);
    };

    let calls = 0;
    const response = await withRateLimitHandling(
      async () => {
        calls += 1;
        if (calls === 1) {
          const err = new Error('Secondary rate limit');
          err.status = 429;
          err.response = { headers: { 'retry-after': '2' } };
          throw err;
        }
        return {
          headers: { 'x-ratelimit-remaining': '1', 'retry-after': '1' },
          data: { ok: true },
        };
      },
      { sleepFn }
    );

    assert.equal(calls, 2);
    assert.deepEqual(response.data, { ok: true });
    assert.deepEqual(waits, [2000, 1000]);
  });

  it('detects bugfix commit messages accurately', () => {
    assert.equal(isBugfixCommit('fix: null pointer in auth'), true);
    assert.equal(isBugfixCommit('Hotfix for login issue'), true);
    assert.equal(isBugfixCommit('feat: add dashboard layout'), false);
  });

  it('runSyncJob skips existing commits, stores new commits, and updates syncProgress to 100', async () => {
    const repoId = new mongoose.Types.ObjectId();
    const repo = { _id: repoId, owner: 'octo', name: 'xray', fullName: 'octo/xray', defaultBranch: 'main' };

    const progressUpdates = [];
    Repository.findByIdAndUpdate = async (_id, update) => {
      progressUpdates.push(update.$set);
      return { ...repo, ...update.$set };
    };

    // sha_old already exists in MongoDB
    Commit.find = () => ({
      lean: async () => [{ sha: 'sha_old' }],
    });

    const bulkOps = [];
    Commit.bulkWrite = async (ops) => {
      bulkOps.push(...ops);
      return { upsertedCount: ops.length };
    };

    const mockOctokit = {
      rest: {
        repos: {
          listCommits: async () => ({
            headers: { 'x-ratelimit-remaining': '4999' },
            data: [{ sha: 'sha_new' }, { sha: 'sha_old' }],
          }),
          getCommit: async ({ ref }) => ({
            headers: { 'x-ratelimit-remaining': '4998' },
            data: {
              sha: ref,
              commit: {
                message: 'fix: resolve race condition',
                author: { name: 'Ada', email: 'ada@example.com', date: '2026-01-10T10:00:00Z' },
              },
              files: [{ filename: 'src/app.js', additions: 5, deletions: 2, status: 'modified' }],
            },
          }),
        },
      },
    };

    const result = await runSyncJob({
      repo,
      accessToken: 'token',
      limit: 500,
      octokitFactory: () => mockOctokit,
      sleepFn: async () => {},
    });

    assert.equal(result.syncedCount, 1);
    assert.equal(result.totalSeen, 2);
    assert.equal(bulkOps.length, 1);
    assert.equal(bulkOps[0].updateOne.update.$set.sha, 'sha_new');
    assert.equal(bulkOps[0].updateOne.update.$set.isBugfix, true);

    const lastUpdate = progressUpdates[progressUpdates.length - 1];
    assert.equal(lastUpdate.syncStatus, 'idle');
    assert.equal(lastUpdate.syncProgress, 100);
  });

  it('runSyncJob marks repository syncStatus as failed when GitHub API errors', async () => {
    const repoId = new mongoose.Types.ObjectId();
    const repo = { _id: repoId, owner: 'octo', name: 'xray', fullName: 'octo/xray', defaultBranch: 'main' };

    const updates = [];
    Repository.findByIdAndUpdate = async (_id, update) => {
      updates.push(update.$set);
      return { ...repo, ...update.$set };
    };

    const failingOctokit = {
      rest: {
        repos: {
          listCommits: async () => {
            const err = new Error('Bad Gateway');
            err.status = 502;
            throw err;
          },
        },
      },
    };

    await assert.rejects(() =>
      runSyncJob({
        repo,
        accessToken: 'token',
        octokitFactory: () => failingOctokit,
        sleepFn: async () => {},
      })
    );

    const finalState = updates[updates.length - 1];
    assert.equal(finalState.syncStatus, 'failed');
    assert.equal(finalState.syncMessage, 'Bad Gateway');
  });

  it('protects /api/repos/* routes, validates inputs, and returns connected repos & sync status', async () => {
    const unauth = await fetch(`${baseUrl}/api/repos/connected`);
    assert.equal(unauth.status, 401);

    const userId = new mongoose.Types.ObjectId();
    const repoId = new mongoose.Types.ObjectId();
    const encrypted = encryptToken('gho_test_token');

    User.findById = () => ({
      _id: userId,
      githubId: '101',
      username: 'khushi',
      select: async () => ({
        _id: userId,
        encryptedAccessToken: encrypted,
      }),
    });

    const token = signAuthToken({
      userId: userId.toString(),
      githubId: '101',
      username: 'khushi',
    });
    const cookieHeader = { Cookie: `${AUTH_COOKIE_NAME}=${token}` };

    // Invalid ObjectId validation
    const badIdRes = await fetch(`${baseUrl}/api/repos/not-an-id/sync-status`, {
      headers: cookieHeader,
    });
    assert.equal(badIdRes.status, 400);

    // Invalid connect payload validation
    const badConnect = await fetch(`${baseUrl}/api/repos/connect`, {
      method: 'POST',
      headers: { ...cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ owner: '' }),
    });
    assert.equal(badConnect.status, 400);

    // Connected list
    Repository.find = () => ({
      sort: () => ({
        lean: async () => [
          { _id: repoId, owner: 'khushi', name: 'demo', fullName: 'khushi/demo', syncStatus: 'idle', syncProgress: 100 },
        ],
      }),
    });
    const listRes = await fetch(`${baseUrl}/api/repos/connected`, { headers: cookieHeader });
    const listBody = await listRes.json();
    assert.equal(listRes.status, 200);
    assert.equal(listBody.repos.length, 1);

    // Sync status polling
    Repository.findOne = () => ({
      lean: async () => ({
        _id: repoId,
        syncStatus: 'running',
        syncProgress: 45,
        syncMessage: 'Fetched 200/500 new commits...',
        lastSyncedAt: null,
      }),
    });
    const statusRes = await fetch(`${baseUrl}/api/repos/${repoId}/sync-status`, {
      headers: cookieHeader,
    });
    const statusBody = await statusRes.json();
    assert.equal(statusRes.status, 200);
    assert.equal(statusBody.syncStatus, 'running');
    assert.equal(statusBody.syncProgress, 45);
  });
});
