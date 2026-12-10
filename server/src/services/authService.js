import { assertEnvVars, env } from '../config/env.js';
import { ApiError } from '../middleware/errorHandler.js';
import { User } from '../models/index.js';
import { encryptToken } from '../utils/crypto.js';

const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_USER_URL = 'https://api.github.com/user';

// Scopes needed to read user profile, access repositories/commits/PRs, and manage webhooks
const OAUTH_SCOPES = 'read:user repo write:repo_hook';

/**
 * Constructs the GitHub OAuth 2.0 authorization URL with CSRF state parameter.
 * @param {string} state
 * @returns {string}
 */
export function buildGitHubAuthUrl(state) {
  assertEnvVars(['githubClientId', 'githubCallbackUrl']);

  const params = new URLSearchParams({
    client_id: env.githubClientId,
    redirect_uri: env.githubCallbackUrl,
    scope: OAUTH_SCOPES,
    state,
  });

  return `${GITHUB_AUTHORIZE_URL}?${params.toString()}`;
}

/**
 * Exchanges a temporary GitHub OAuth authorization code for an access token.
 * @param {string} code
 * @returns {Promise<string>}
 */
export async function exchangeCodeForToken(code) {
  assertEnvVars(['githubClientId', 'githubClientSecret', 'githubCallbackUrl']);

  const response = await fetch(GITHUB_TOKEN_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      client_id: env.githubClientId,
      client_secret: env.githubClientSecret,
      code,
      redirect_uri: env.githubCallbackUrl,
    }),
  });

  if (!response.ok) {
    throw new ApiError(502, 'Failed to exchange GitHub OAuth code', 'GITHUB_OAUTH_ERROR');
  }

  const data = await response.json();
  if (data.error || !data.access_token) {
    throw new ApiError(
      401,
      data.error_description || data.error || 'GitHub did not return an access token',
      'GITHUB_OAUTH_REJECTED'
    );
  }

  return data.access_token;
}

/**
 * Fetches the authenticated GitHub user's profile.
 * @param {string} accessToken
 * @returns {Promise<{ githubId: string, username: string, avatarUrl: string }>}
 */
export async function fetchGitHubUser(accessToken) {
  const response = await fetch(GITHUB_USER_URL, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Repo-X-Ray',
    },
  });

  if (!response.ok) {
    throw new ApiError(502, 'Failed to fetch GitHub user profile', 'GITHUB_API_ERROR');
  }

  const profile = await response.json();
  return {
    githubId: String(profile.id),
    username: profile.login,
    avatarUrl: profile.avatar_url || '',
  };
}

/**
 * Creates or updates a User record with an AES-256-GCM encrypted GitHub token.
 * @param {{ githubId: string, username: string, avatarUrl: string, accessToken: string }} input
 */
export async function upsertOAuthUser({ githubId, username, avatarUrl, accessToken }) {
  const encryptedAccessToken = encryptToken(accessToken);

  return User.findOneAndUpdate(
    { githubId },
    {
      $set: {
        username,
        avatarUrl,
        encryptedAccessToken,
      },
      $setOnInsert: {
        githubId,
        createdAt: new Date(),
      },
    },
    { new: true, upsert: true, runValidators: true }
  );
}
