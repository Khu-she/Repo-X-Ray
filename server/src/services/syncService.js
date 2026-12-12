import { ApiError } from '../middleware/errorHandler.js';
import { Commit, Repository, User } from '../models/index.js';
import { decryptToken } from '../utils/crypto.js';
import {
  createOctokitClient,
  getCommitDetail,
  listCommitsPage,
} from './githubService.js';

export const BUGFIX_REGEX = /fix|bug|hotfix|patch|issue|error/i;
const DEFAULT_COMMIT_LIMIT = 500;
const DETAIL_BATCH_SIZE = 5;

// Tracks active in-process background sync promises keyed by repoId string
const activeSyncs = new Map();

/**
 * Determines whether a commit message indicates a bugfix/hotfix.
 * @param {string} message
 * @returns {boolean}
 */
export function isBugfixCommit(message = '') {
  return BUGFIX_REGEX.test(message);
}

/**
 * Updates repository sync status & progress fields cleanly.
 */
async function updateSyncState(repoId, fields) {
  return Repository.findByIdAndUpdate(
    repoId,
    { $set: fields },
    { new: true }
  );
}

/**
 * Runs the full or incremental commit mining job for a repository.
 * Designed to execute asynchronously in the background while updating syncProgress in MongoDB.
 *
 * @param {{
 *   repo: any,
 *   accessToken: string,
 *   limit?: number,
 *   since?: string,
 *   octokitFactory?: (token: string) => any,
 *   sleepFn?: (ms: number) => Promise<void>,
 *   onCommitsSynced?: (repoId: any) => Promise<void>
 * }} params
 */
export async function runSyncJob({
  repo,
  accessToken,
  limit = DEFAULT_COMMIT_LIMIT,
  since,
  octokitFactory = createOctokitClient,
  sleepFn,
  onCommitsSynced,
}) {
  const repoId = repo._id;

  try {
    const octokit = octokitFactory(accessToken);

    await updateSyncState(repoId, {
      syncStatus: 'running',
      syncProgress: 5,
      syncMessage: `Fetching up to ${limit} commit headers...`,
    });

    // 1. Collect commit SHAs across pages (100 per page)
    const collectedRefs = [];
    let page = 1;
    while (collectedRefs.length < limit) {
      const perPage = Math.min(100, limit - collectedRefs.length);
      const commits = await listCommitsPage(octokit, {
        owner: repo.owner,
        name: repo.name,
        sha: repo.defaultBranch,
        page,
        perPage,
        since,
        sleepFn,
      });

      if (!commits || commits.length === 0) {
        break;
      }

      for (const c of commits) {
        collectedRefs.push(c.sha);
      }

      if (commits.length < perPage) {
        break;
      }
      page += 1;
    }

    if (collectedRefs.length === 0) {
      await updateSyncState(repoId, {
        syncStatus: 'idle',
        syncProgress: 100,
        lastSyncedAt: new Date(),
        syncMessage: 'Repository is up to date (0 new commits).',
      });
      return { syncedCount: 0, totalSeen: 0 };
    }

    await updateSyncState(repoId, {
      syncProgress: 15,
      syncMessage: `Found ${collectedRefs.length} commits. Checking existing history...`,
    });

    // 2. Skip SHAs already stored in MongoDB to save GitHub API quota
    const existingDocs = await Commit.find(
      { repoId, sha: { $in: collectedRefs } },
      { sha: 1 }
    ).lean();
    const existingSet = new Set(existingDocs.map((d) => d.sha));
    const missingShas = collectedRefs.filter((sha) => !existingSet.has(sha));

    // 3. Fetch full file-level details in small batches and bulk-upsert into MongoDB
    let processed = 0;
    for (let i = 0; i < missingShas.length; i += DETAIL_BATCH_SIZE) {
      const batch = missingShas.slice(i, i + DETAIL_BATCH_SIZE);
      const details = await Promise.all(
        batch.map((sha) =>
          getCommitDetail(octokit, {
            owner: repo.owner,
            name: repo.name,
            ref: sha,
            sleepFn,
          })
        )
      );

      const ops = details.map((commit) => ({
        updateOne: {
          filter: { repoId, sha: commit.sha },
          update: {
            $set: {
              repoId,
              sha: commit.sha,
              author: commit.author,
              authorEmail: commit.authorEmail,
              message: commit.message,
              date: commit.date,
              files: commit.files,
              isBugfix: isBugfixCommit(commit.message),
            },
          },
          upsert: true,
        },
      }));

      if (ops.length > 0) {
        await Commit.bulkWrite(ops, { ordered: false });
      }

      processed += batch.length;
      const pct = 15 + Math.round((processed / missingShas.length) * 75);
      await updateSyncState(repoId, {
        syncProgress: Math.min(pct, 90),
        syncMessage: `Fetched ${processed}/${missingShas.length} new commits...`,
      });
    }

    // Hook for Step 4 analytics recomputation
    if (onCommitsSynced) {
      await updateSyncState(repoId, {
        syncProgress: 92,
        syncMessage: 'Computing repository risk analytics...',
      });
      await onCommitsSynced(repoId);
    }

    const summary =
      missingShas.length > 0
        ? `Synced ${missingShas.length} new commits (${collectedRefs.length} scanned).`
        : `Up to date (${collectedRefs.length} commits already cached).`;

    await updateSyncState(repoId, {
      syncStatus: 'idle',
      syncProgress: 100,
      lastSyncedAt: new Date(),
      syncMessage: summary,
    });

    return { syncedCount: missingShas.length, totalSeen: collectedRefs.length };
  } catch (err) {
    console.error(`[Sync Failed] ${repo.fullName || repo._id}:`, err);
    await updateSyncState(repoId, {
      syncStatus: 'failed',
      syncMessage: err?.message || 'Sync failed unexpectedly',
    });
    throw err;
  }
}

/**
 * Validates ownership, decrypts the user's GitHub token, and launches a background sync job.
 * Returns immediately with current sync status so the frontend can poll progress.
 */
export async function startBackgroundSync(repoId, userId, options = {}) {
  const repo = await Repository.findOne({ _id: repoId, userId });
  if (!repo) {
    throw new ApiError(404, 'Connected repository not found', 'REPO_NOT_FOUND');
  }

  const key = String(repo._id);
  if (activeSyncs.has(key) || repo.syncStatus === 'running') {
    return {
      started: false,
      alreadyRunning: true,
      syncStatus: repo.syncStatus,
      syncProgress: repo.syncProgress,
      syncMessage: repo.syncMessage || 'Sync already in progress',
    };
  }

  const user = await User.findById(userId).select('+encryptedAccessToken');
  if (!user || !user.encryptedAccessToken) {
    throw new ApiError(401, 'GitHub token unavailable. Please log in again.', 'MISSING_GITHUB_TOKEN');
  }

  const accessToken = decryptToken(user.encryptedAccessToken);

  await updateSyncState(repo._id, {
    syncStatus: 'running',
    syncProgress: 5,
    syncMessage: 'Queued background sync...',
  });

  const jobPromise = runSyncJob({
    repo,
    accessToken,
    limit: options.limit ?? DEFAULT_COMMIT_LIMIT,
    since: options.since,
    octokitFactory: options.octokitFactory,
    sleepFn: options.sleepFn,
    onCommitsSynced: options.onCommitsSynced,
  })
    .catch(() => {
      // Failure state is persisted onto Repository by runSyncJob
    })
    .finally(() => {
      activeSyncs.delete(key);
    });

  activeSyncs.set(key, jobPromise);

  return {
    started: true,
    alreadyRunning: false,
    syncStatus: 'running',
    syncProgress: 5,
    syncMessage: 'Queued background sync...',
  };
}
