import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { app } from '../src/app.js';
import { env } from '../src/config/env.js';
import {
  CoChange,
  FileStat,
  PullRequest,
  Repository,
  User,
} from '../src/models/index.js';
import { encryptToken } from '../src/utils/crypto.js';
import { verifyGitHubSignature } from '../src/controllers/webhookController.js';

function signPayload(bodyString, secret) {
  const hex = crypto.createHmac('sha256', secret).update(bodyString).digest('hex');
  return `sha256=${hex}`;
}

describe('Step 7: GitHub Webhook Verification & Incremental Sync', () => {
  let server;
  let baseUrl;
  let savedEnv;

  const origFetch = globalThis.fetch;
  const origRepoFind = Repository.find;
  const origRepoFindOne = Repository.findOne;
  const origRepoUpdate = Repository.findByIdAndUpdate;
  const origUserFindById = User.findById;
  const origFileStatFind = FileStat.find;
  const origCoChangeFind = CoChange.find;
  const origPrUpsert = PullRequest.findOneAndUpdate;

  before(async () => {
    savedEnv = { ...env };
    env.webhookSecret = 'super-secret-webhook-key';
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
    globalThis.fetch = origFetch;
    Repository.find = origRepoFind;
    Repository.findOne = origRepoFindOne;
    Repository.findByIdAndUpdate = origRepoUpdate;
    User.findById = origUserFindById;
    FileStat.find = origFileStatFind;
    CoChange.find = origCoChangeFind;
    PullRequest.findOneAndUpdate = origPrUpsert;
  });

  after(async () => {
    Object.assign(env, savedEnv);
    await new Promise((resolve) => server.close(resolve));
  });

  it('verifies valid HMAC-SHA256 signatures and rejects invalid ones', () => {
    const raw = Buffer.from('{"hello":"world"}', 'utf8');
    const sig = signPayload(raw, env.webhookSecret);

    assert.equal(verifyGitHubSignature(raw, sig, env.webhookSecret), true);
    assert.equal(verifyGitHubSignature(raw, 'sha256=badsignature', env.webhookSecret), false);
    assert.equal(verifyGitHubSignature(raw, undefined, env.webhookSecret), false);
  });

  it('rejects webhook requests with invalid X-Hub-Signature-256 (401)', async () => {
    const body = JSON.stringify({ zen: 'Keep it logically awesome.' });
    const res = await fetch(`${baseUrl}/api/webhooks/github`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'ping',
        'X-Hub-Signature-256': 'sha256=0000',
      },
      body,
    });
    assert.equal(res.status, 401);
  });

  it('responds 200 to valid ping webhook events', async () => {
    const body = JSON.stringify({ zen: 'Responsive is better than fast.' });
    const res = await fetch(`${baseUrl}/api/webhooks/github`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'ping',
        'X-Hub-Signature-256': signPayload(body, env.webhookSecret),
      },
      body,
    });
    const json = await res.json();
    assert.equal(res.status, 200);
    assert.equal(json.message, 'Pong');
  });

  it('triggers incremental background sync on push to default branch and ignores feature branch pushes', async () => {
    const repoId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();

    const repoDoc = {
      _id: repoId,
      userId,
      owner: 'octo',
      name: 'xray',
      fullName: 'octo/xray',
      defaultBranch: 'main',
      lastSyncedAt: new Date('2026-12-01T00:00:00Z'),
      syncStatus: 'running', // simulate already-running so startBackgroundSync returns cleanly without async DB calls
      syncProgress: 10,
      syncMessage: 'Syncing...',
    };

    Repository.find = () => ({ lean: async () => [repoDoc] });
    Repository.findOne = async () => repoDoc;

    // Non-default branch push should be ignored
    const featureBody = JSON.stringify({
      ref: 'refs/heads/feature/ui',
      repository: { name: 'xray', full_name: 'octo/xray' },
    });
    const ignoredRes = await fetch(`${baseUrl}/api/webhooks/github`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'push',
        'X-Hub-Signature-256': signPayload(featureBody, env.webhookSecret),
      },
      body: featureBody,
    });
    const ignoredJson = await ignoredRes.json();
    assert.equal(ignoredRes.status, 200);
    assert.equal(ignoredJson.ignored, true);

    // Default branch push triggers incremental sync
    const mainBody = JSON.stringify({
      ref: 'refs/heads/main',
      repository: { name: 'xray', full_name: 'octo/xray' },
    });
    const pushRes = await fetch(`${baseUrl}/api/webhooks/github`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'push',
        'X-Hub-Signature-256': signPayload(mainBody, env.webhookSecret),
      },
      body: mainBody,
    });
    const pushJson = await pushRes.json();
    assert.equal(pushRes.status, 202);
    assert.equal(pushJson.event, 'push');
    assert.equal(pushJson.triggered.length, 1);
  });

  it('evaluates and persists PR risk when a pull_request synchronize webhook arrives', async () => {
    const repoId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();
    const encrypted = encryptToken('gho_webhook_token');

    Repository.find = () => ({
      lean: async () => [
        {
          _id: repoId,
          userId,
          owner: 'octo',
          name: 'xray',
          fullName: 'octo/xray',
          defaultBranch: 'main',
        },
      ],
    });

    User.findById = () => ({
      select: async () => ({ _id: userId, encryptedAccessToken: encrypted }),
    });

    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith(baseUrl)) {
        return origFetch(url, init);
      }
      if (String(url).endsWith('/repos/octo/xray/pulls/22')) {
        return new Response(
          JSON.stringify({ number: 22, title: 'Fix auth bug', user: { login: 'alice' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (String(url).includes('/repos/octo/xray/pulls/22/files')) {
        return new Response(
          JSON.stringify([{ filename: 'src/auth.js', additions: 50, deletions: 10, status: 'modified' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    FileStat.find = () => ({
      lean: async () => [
        {
          path: 'src/auth.js',
          hotspotScore: 80,
          isSingleOwner: true,
          topAuthorShare: 0.9,
          authors: [{ name: 'alice', commits: 9 }],
        },
      ],
    });
    CoChange.find = () => ({ lean: async () => [] });

    let savedPr = null;
    PullRequest.findOneAndUpdate = async (_filter, update) => {
      savedPr = update.$set;
      return savedPr;
    };

    const body = JSON.stringify({
      action: 'synchronize',
      repository: { name: 'xray', full_name: 'octo/xray' },
      pull_request: { number: 22, title: 'Fix auth bug', user: { login: 'alice' } },
    });

    const res = await fetch(`${baseUrl}/api/webhooks/github`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'pull_request',
        'X-Hub-Signature-256': signPayload(body, env.webhookSecret),
      },
      body,
    });
    const json = await res.json();

    assert.equal(res.status, 200);
    assert.equal(json.event, 'pull_request');
    assert.equal(json.evaluated.length, 1);
    assert.equal(json.evaluated[0].prNumber, 22);
    assert.equal(savedPr.number, 22);
    assert.ok(savedPr.riskScore > 0);
  });
});
