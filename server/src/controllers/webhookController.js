import crypto from 'node:crypto';
import { z } from 'zod';
import { assertEnvVars, env } from '../config/env.js';
import { ApiError } from '../middleware/errorHandler.js';
import { Repository } from '../models/index.js';
import { evaluateAndSavePrRisk } from '../services/analyticsService.js';
import { getPullRequestDetail } from '../services/githubService.js';
import { startBackgroundSync } from '../services/syncService.js';
import { getUserOctokit } from '../utils/repoAccess.js';

const webhookPayloadSchema = z.object({
  ref: z.string().optional(),
  action: z.string().optional(),
  repository: z
    .object({
      name: z.string().min(1),
      full_name: z.string().min(1),
      owner: z
        .object({
          login: z.string().min(1).optional(),
          name: z.string().min(1).optional(),
        })
        .optional(),
    })
    .optional(),
  pull_request: z
    .object({
      number: z.number().int().positive(),
      title: z.string().optional(),
      user: z.object({ login: z.string() }).optional(),
    })
    .optional(),
});

/**
 * Verifies GitHub's X-Hub-Signature-256 HMAC-SHA256 header against the raw request body.
 * Uses crypto.timingSafeEqual to prevent timing side-channel attacks.
 *
 * @param {Buffer | string | undefined} rawBody
 * @param {string | undefined} signatureHeader
 * @param {string} secret
 * @returns {boolean}
 */
export function verifyGitHubSignature(rawBody, signatureHeader, secret) {
  if (!rawBody || !signatureHeader || !secret) return false;
  if (!signatureHeader.startsWith('sha256=')) return false;

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');

  const expectedBuf = Buffer.from(`sha256=${expectedHex}`, 'utf8');
  const receivedBuf = Buffer.from(signatureHeader, 'utf8');

  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * Finds connected repositories matching a GitHub webhook's full_name.
 */
async function findConnectedReposByFullName(fullName) {
  const [owner, name] = fullName.split('/');
  return Repository.find({
    $or: [{ fullName }, ...(owner && name ? [{ owner, name }] : [])],
  }).lean();
}

/**
 * POST /api/webhooks/github
 * Handles GitHub push and pull_request webhook events with HMAC signature verification.
 */
export async function handleGitHubWebhook(req, res, next) {
  try {
    assertEnvVars(['webhookSecret']);

    const signature = req.get('x-hub-signature-256');
    const event = req.get('x-github-event');

    if (!event) {
      throw new ApiError(400, 'Missing X-GitHub-Event header', 'MISSING_WEBHOOK_EVENT');
    }

    const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body || {}), 'utf8');
    if (!verifyGitHubSignature(rawBody, signature, env.webhookSecret)) {
      throw new ApiError(401, 'Invalid webhook signature', 'INVALID_WEBHOOK_SIGNATURE');
    }

    if (event === 'ping') {
      return res.json({ success: true, event: 'ping', message: 'Pong' });
    }

    const payload = webhookPayloadSchema.parse(req.body || {});
    const fullName = payload.repository?.full_name;
    if (!fullName) {
      return res.json({ success: true, ignored: true, reason: 'No repository in payload' });
    }

    const repos = await findConnectedReposByFullName(fullName);
    if (repos.length === 0) {
      return res.json({ success: true, ignored: true, reason: 'Repository is not connected' });
    }

    if (event === 'push') {
      const triggered = [];
      for (const repo of repos) {
        const expectedRef = `refs/heads/${repo.defaultBranch}`;
        if (payload.ref && payload.ref !== expectedRef) {
          continue;
        }

        const since = repo.lastSyncedAt ? new Date(repo.lastSyncedAt).toISOString() : undefined;
        const status = await startBackgroundSync(repo._id, repo.userId, {
          limit: 100,
          since,
        });
        triggered.push({ repoId: repo._id, ...status });
      }

      if (triggered.length === 0) {
        return res.json({
          success: true,
          ignored: true,
          reason: `Push ref ${payload.ref || 'unknown'} is not a tracked default branch`,
        });
      }

      return res.status(202).json({
        success: true,
        event: 'push',
        triggered,
      });
    }

    if (event === 'pull_request') {
      const action = payload.action;
      const prNumber = payload.pull_request?.number;
      const relevantActions = new Set(['opened', 'reopened', 'synchronize']);

      if (!prNumber || !relevantActions.has(action)) {
        return res.json({
          success: true,
          ignored: true,
          reason: `Ignoring pull_request action: ${action || 'unknown'}`,
        });
      }

      const evaluated = [];
      for (const repo of repos) {
        const octokit = await getUserOctokit(repo.userId);
        const prDetail = await getPullRequestDetail(octokit, {
          owner: repo.owner,
          name: repo.name,
          pullNumber: prNumber,
        });
        const result = await evaluateAndSavePrRisk(repo._id, prDetail);
        evaluated.push({
          repoId: repo._id,
          prNumber,
          riskScore: result.riskScore,
          riskLevel: result.riskLevel,
        });
      }

      return res.json({
        success: true,
        event: 'pull_request',
        action,
        evaluated,
      });
    }

    return res.json({
      success: true,
      ignored: true,
      reason: `Unhandled GitHub event: ${event}`,
    });
  } catch (err) {
    next(err);
  }
}
