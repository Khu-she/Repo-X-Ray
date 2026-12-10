import crypto from 'node:crypto';
import { z } from 'zod';
import { env } from '../config/env.js';
import { ApiError } from '../middleware/errorHandler.js';
import {
  buildGitHubAuthUrl,
  exchangeCodeForToken,
  fetchGitHubUser,
  upsertOAuthUser,
} from '../services/authService.js';
import { AUTH_COOKIE_NAME, getAuthCookieOptions, signAuthToken } from '../utils/jwt.js';

const OAUTH_STATE_COOKIE = 'repo_xray_oauth_state';

const callbackQuerySchema = z.object({
  code: z.string().min(1, 'Missing authorization code').optional(),
  state: z.string().min(1, 'Missing OAuth state').optional(),
  error: z.string().optional(),
  error_description: z.string().optional(),
});

/**
 * GET /api/auth/github
 * Generates a CSRF state cookie and redirects the browser to GitHub's OAuth consent screen.
 */
export function redirectToGitHub(_req, res, next) {
  try {
    const state = crypto.randomBytes(16).toString('hex');
    const url = buildGitHubAuthUrl(state);

    res.cookie(OAUTH_STATE_COOKIE, state, {
      httpOnly: true,
      secure: env.nodeEnv === 'production',
      sameSite: 'lax',
      maxAge: 10 * 60 * 1000, // 10 minutes
      path: '/',
    });

    res.redirect(url);
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/auth/github/callback
 * Validates OAuth state, exchanges code for token, stores encrypted token, and sets JWT cookie.
 */
export async function handleGitHubCallback(req, res, next) {
  try {
    const query = callbackQuerySchema.parse(req.query);

    if (query.error) {
      const reason = encodeURIComponent(query.error_description || query.error);
      return res.redirect(`${env.clientUrl}/login?error=${reason}`);
    }

    if (!query.code || !query.state) {
      throw new ApiError(400, 'Missing code or state parameter', 'INVALID_OAUTH_CALLBACK');
    }

    const expectedState = req.cookies?.[OAUTH_STATE_COOKIE];
    res.clearCookie(OAUTH_STATE_COOKIE, { path: '/' });

    if (!expectedState || expectedState !== query.state) {
      throw new ApiError(400, 'Invalid OAuth state parameter', 'INVALID_OAUTH_STATE');
    }

    const accessToken = await exchangeCodeForToken(query.code);
    const ghUser = await fetchGitHubUser(accessToken);
    const user = await upsertOAuthUser({ ...ghUser, accessToken });

    const jwtToken = signAuthToken({
      userId: user._id,
      githubId: user.githubId,
      username: user.username,
    });

    res.cookie(AUTH_COOKIE_NAME, jwtToken, getAuthCookieOptions());
    res.redirect(`${env.clientUrl}/dashboard`);
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/auth/logout
 * Clears the httpOnly session cookie.
 */
export function logout(_req, res) {
  const { maxAge: _maxAge, ...clearOptions } = getAuthCookieOptions();
  res.clearCookie(AUTH_COOKIE_NAME, clearOptions);

  res.json({
    success: true,
    message: 'Logged out successfully',
  });
}

/**
 * GET /api/auth/me
 * Returns the currently authenticated user profile.
 */
export function getMe(req, res) {
  res.json({
    success: true,
    user: {
      id: req.user._id,
      githubId: req.user.githubId,
      username: req.user.username,
      avatarUrl: req.user.avatarUrl,
      createdAt: req.user.createdAt,
    },
  });
}
