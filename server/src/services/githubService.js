import { Octokit } from '@octokit/rest';
import { ApiError } from '../middleware/errorHandler.js';

const DEFAULT_MIN_REMAINING = 5;
const MAX_RATE_LIMIT_WAIT_MS = 60_000; // Cap per-retry sleep to avoid indefinite hangs in HTTP/jobs

/**
 * Default async sleep helper (can be overridden in tests).
 * @param {number} ms
 * @returns {Promise<void>}
 */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Creates an authenticated Octokit REST client for a user's decrypted GitHub token.
 * @param {string} accessToken
 * @returns {Octokit}
 */
export function createOctokitClient(accessToken) {
  if (!accessToken) {
    throw new ApiError(401, 'GitHub access token is missing', 'MISSING_GITHUB_TOKEN');
  }
  return new Octokit({
    auth: accessToken,
    userAgent: 'Repo-X-Ray/1.0',
  });
}

/**
 * Computes wait milliseconds from GitHub rate-limit headers (`retry-after` or `x-ratelimit-reset`).
 * @param {Record<string, string | number | undefined>} headers
 * @param {number} attempt
 * @returns {number}
 */
export function computeRateLimitWaitMs(headers = {}, attempt = 1) {
  const retryAfter = Number(headers['retry-after']);
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(retryAfter * 1000, MAX_RATE_LIMIT_WAIT_MS);
  }

  const resetEpochSec = Number(headers['x-ratelimit-reset']);
  if (Number.isFinite(resetEpochSec) && resetEpochSec > 0) {
    const deltaMs = resetEpochSec * 1000 - Date.now() + 1000;
    if (deltaMs > 0) {
      return Math.min(deltaMs, MAX_RATE_LIMIT_WAIT_MS);
    }
  }

  // Fallback exponential backoff (2s, 4s, 8s...)
  return Math.min(2000 * 2 ** (attempt - 1), MAX_RATE_LIMIT_WAIT_MS);
}

/**
 * Executes an Octokit API call with GitHub primary & secondary rate-limit awareness:
 * - Backs off on HTTP 403/429 rate-limit responses and retries up to `maxRetries`
 * - Pauses proactively when `x-ratelimit-remaining` drops at or below `minRemaining`
 *
 * @template T
 * @param {() => Promise<{ headers?: Record<string, any>, data: T }>} requestFn
 * @param {{ minRemaining?: number, maxRetries?: number, sleepFn?: (ms: number) => Promise<void> }} [options]
 * @returns {Promise<{ headers?: Record<string, any>, data: T }>}
 */
export async function withRateLimitHandling(requestFn, options = {}) {
  const {
    minRemaining = DEFAULT_MIN_REMAINING,
    maxRetries = 3,
    sleepFn = sleep,
  } = options;

  let attempt = 0;

  while (true) {
    try {
      const response = await requestFn();
      const headers = response?.headers || {};
      const remainingRaw = headers['x-ratelimit-remaining'];

      if (remainingRaw !== undefined) {
        const remaining = Number(remainingRaw);
        if (Number.isFinite(remaining) && remaining <= minRemaining) {
          const waitMs = computeRateLimitWaitMs(headers, 1);
          console.warn(
            `[GitHub Rate Limit] Remaining=${remaining}. Backing off ${waitMs}ms before next request.`
          );
          await sleepFn(waitMs);
        }
      }

      return response;
    } catch (err) {
      const status = err?.status || err?.response?.status;
      const headers = err?.response?.headers || {};
      const isRateLimit =
        status === 429 ||
        (status === 403 &&
          (headers['x-ratelimit-remaining'] === '0' ||
            /rate limit|secondary rate/i.test(err?.message || '')));

      if (isRateLimit && attempt < maxRetries) {
        attempt += 1;
        const waitMs = computeRateLimitWaitMs(headers, attempt);
        console.warn(
          `[GitHub Rate Limit] HTTP ${status} on attempt ${attempt}. Waiting ${waitMs}ms...`
        );
        await sleepFn(waitMs);
        continue;
      }

      if (status === 401) {
        throw new ApiError(401, 'GitHub token expired or revoked. Please log in again.', 'GITHUB_UNAUTHORIZED');
      }
      if (status === 404) {
        throw new ApiError(404, 'GitHub repository or resource not found', 'GITHUB_NOT_FOUND');
      }
      if (isRateLimit) {
        throw new ApiError(429, 'GitHub API rate limit exceeded. Try again shortly.', 'GITHUB_RATE_LIMITED');
      }
      throw err;
    }
  }
}

/**
 * Lists GitHub repositories accessible to the authenticated user.
 * @param {Octokit} octokit
 * @param {{ page?: number, perPage?: number, sleepFn?: (ms: number) => Promise<void> }} [options]
 */
export async function listUserRepos(octokit, { page = 1, perPage = 50, sleepFn } = {}) {
  const { data } = await withRateLimitHandling(
    () =>
      octokit.rest.repos.listForAuthenticatedUser({
        sort: 'updated',
        direction: 'desc',
        affiliation: 'owner,collaborator,organization_member',
        per_page: perPage,
        page,
      }),
    { sleepFn }
  );

  return data.map((repo) => ({
    githubId: String(repo.id),
    owner: repo.owner.login,
    name: repo.name,
    fullName: repo.full_name,
    defaultBranch: repo.default_branch || 'main',
    private: Boolean(repo.private),
    description: repo.description || '',
    language: repo.language || '',
    stars: repo.stargazers_count || 0,
    updatedAt: repo.updated_at,
  }));
}

/**
 * Fetches metadata for a specific GitHub repository (validates access and defaultBranch).
 * @param {Octokit} octokit
 * @param {string} owner
 * @param {string} name
 */
export async function getRepoDetails(octokit, owner, name, { sleepFn } = {}) {
  const { data } = await withRateLimitHandling(
    () => octokit.rest.repos.get({ owner, repo: name }),
    { sleepFn }
  );

  return {
    owner: data.owner.login,
    name: data.name,
    fullName: data.full_name,
    defaultBranch: data.default_branch || 'main',
    private: Boolean(data.private),
  };
}

/**
 * Fetches one page of commit summaries on a branch.
 * @param {Octokit} octokit
 * @param {{ owner: string, name: string, sha?: string, page?: number, perPage?: number, since?: string, sleepFn?: (ms: number) => Promise<void> }} params
 */
export async function listCommitsPage(
  octokit,
  { owner, name, sha, page = 1, perPage = 100, since, sleepFn }
) {
  const { data } = await withRateLimitHandling(
    () =>
      octokit.rest.repos.listCommits({
        owner,
        repo: name,
        ...(sha ? { sha } : {}),
        ...(since ? { since } : {}),
        per_page: perPage,
        page,
      }),
    { sleepFn }
  );

  return data;
}

/**
 * Fetches full commit details including changed files and line additions/deletions.
 * @param {Octokit} octokit
 * @param {{ owner: string, name: string, ref: string, sleepFn?: (ms: number) => Promise<void> }} params
 */
export async function getCommitDetail(octokit, { owner, name, ref, sleepFn }) {
  const { data } = await withRateLimitHandling(
    () => octokit.rest.repos.getCommit({ owner, repo: name, ref }),
    { sleepFn }
  );

  const authorName =
    data.commit?.author?.name || data.author?.login || 'Unknown';
  const authorEmail = data.commit?.author?.email || '';
  const commitDate = data.commit?.author?.date
    ? new Date(data.commit.author.date)
    : new Date();

  const files = (data.files || []).map((f) => ({
    path: f.filename,
    additions: f.additions || 0,
    deletions: f.deletions || 0,
    status: f.status || 'modified',
  }));

  return {
    sha: data.sha,
    author: authorName,
    authorEmail,
    message: data.commit?.message || '',
    date: commitDate,
    files,
  };
}

/**
 * Lists recent pull requests for a repository (used by PR risk endpoints in Step 5).
 */
export async function listPullRequests(
  octokit,
  { owner, name, state = 'open', perPage = 30, sleepFn }
) {
  const { data } = await withRateLimitHandling(
    () =>
      octokit.rest.pulls.list({
        owner,
        repo: name,
        state,
        sort: 'updated',
        direction: 'desc',
        per_page: perPage,
      }),
    { sleepFn }
  );

  return data.map((pr) => ({
    number: pr.number,
    title: pr.title,
    author: pr.user?.login || 'unknown',
    state: pr.state,
    updatedAt: pr.updated_at,
  }));
}

/**
 * Fetches changed files and PR metadata for a single pull request.
 */
export async function getPullRequestDetail(octokit, { owner, name, pullNumber, sleepFn }) {
  const [{ data: pr }, { data: files }] = await Promise.all([
    withRateLimitHandling(
      () => octokit.rest.pulls.get({ owner, repo: name, pull_number: pullNumber }),
      { sleepFn }
    ),
    withRateLimitHandling(
      () =>
        octokit.rest.pulls.listFiles({
          owner,
          repo: name,
          pull_number: pullNumber,
          per_page: 100,
        }),
      { sleepFn }
    ),
  ]);

  return {
    number: pr.number,
    title: pr.title,
    author: pr.user?.login || 'unknown',
    files: files.map((f) => ({
      path: f.filename,
      additions: f.additions || 0,
      deletions: f.deletions || 0,
      status: f.status || 'modified',
    })),
  };
}
