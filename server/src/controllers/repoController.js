import mongoose from 'mongoose';
import { z } from 'zod';
import { ApiError } from '../middleware/errorHandler.js';
import { Repository, User } from '../models/index.js';
import { decryptToken } from '../utils/crypto.js';
import {
  createOctokitClient,
  getRepoDetails,
  listUserRepos,
} from '../services/githubService.js';
import { startBackgroundSync } from '../services/syncService.js';

const listReposQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(50),
});

const connectRepoBodySchema = z.object({
  owner: z.string().trim().min(1, 'Repository owner is required'),
  name: z.string().trim().min(1, 'Repository name is required'),
});

const syncBodySchema = z.object({
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});

/**
 * Validates that a route `:id` parameter is a valid MongoDB ObjectId.
 */
function parseRepoId(id) {
  if (!mongoose.isValidObjectId(id)) {
    throw new ApiError(400, 'Invalid repository ID', 'INVALID_ID');
  }
  return id;
}

/**
 * Loads the authenticated user's decrypted GitHub access token.
 */
async function getUserOctokit(userId) {
  const user = await User.findById(userId).select('+encryptedAccessToken');
  if (!user || !user.encryptedAccessToken) {
    throw new ApiError(401, 'GitHub token unavailable. Please log in again.', 'MISSING_GITHUB_TOKEN');
  }
  const token = decryptToken(user.encryptedAccessToken);
  return createOctokitClient(token);
}

/**
 * GET /api/repos
 * Lists the authenticated user's GitHub repositories.
 */
export async function getGitHubRepos(req, res, next) {
  try {
    const { page, perPage } = listReposQuerySchema.parse(req.query);
    const octokit = await getUserOctokit(req.user._id);
    const repos = await listUserRepos(octokit, { page, perPage });

    res.json({
      success: true,
      page,
      perPage,
      repos,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/repos/connect
 * Validates access to a GitHub repo and registers it in MongoDB for analysis.
 */
export async function connectRepo(req, res, next) {
  try {
    const { owner, name } = connectRepoBodySchema.parse(req.body);
    const octokit = await getUserOctokit(req.user._id);
    const details = await getRepoDetails(octokit, owner, name);

    const existing = await Repository.findOne({
      userId: req.user._id,
      owner: details.owner,
      name: details.name,
    });

    if (existing) {
      return res.status(200).json({
        success: true,
        alreadyConnected: true,
        repo: existing,
      });
    }

    const repo = await Repository.create({
      owner: details.owner,
      name: details.name,
      fullName: details.fullName,
      userId: req.user._id,
      defaultBranch: details.defaultBranch,
    });

    res.status(201).json({
      success: true,
      alreadyConnected: false,
      repo,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/repos/connected
 * Returns all repositories connected by the logged-in user.
 */
export async function getConnectedRepos(req, res, next) {
  try {
    const repos = await Repository.find({ userId: req.user._id })
      .sort({ updatedAt: -1 })
      .lean();

    res.json({
      success: true,
      repos,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/repos/:id/sync
 * Starts an asynchronous background sync of up to N (default 500) commits.
 */
export async function triggerSync(req, res, next) {
  try {
    const repoId = parseRepoId(req.params.id);
    const { limit } = syncBodySchema.parse(req.body || {});
    const status = await startBackgroundSync(repoId, req.user._id, { limit });

    res.status(status.alreadyRunning ? 409 : 202).json({
      success: true,
      ...status,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/repos/:id/sync-status
 * Polls the current background sync progress for a connected repository.
 */
export async function getSyncStatus(req, res, next) {
  try {
    const repoId = parseRepoId(req.params.id);
    const repo = await Repository.findOne({
      _id: repoId,
      userId: req.user._id,
    }).lean();

    if (!repo) {
      throw new ApiError(404, 'Connected repository not found', 'REPO_NOT_FOUND');
    }

    res.json({
      success: true,
      syncStatus: repo.syncStatus,
      syncProgress: repo.syncProgress,
      syncMessage: repo.syncMessage,
      lastSyncedAt: repo.lastSyncedAt,
    });
  } catch (err) {
    next(err);
  }
}
