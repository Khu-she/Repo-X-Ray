import jwt from 'jsonwebtoken';
import { assertEnvVars, env } from '../config/env.js';
import { ApiError } from '../middleware/errorHandler.js';

export const AUTH_COOKIE_NAME = 'repo_xray_token';
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/**
 * Signs a session JWT containing minimal user identity claims.
 * @param {{ userId: string, githubId: string, username: string }} payload
 * @returns {string}
 */
export function signAuthToken(payload) {
  assertEnvVars(['jwtSecret']);
  return jwt.sign(
    {
      userId: String(payload.userId),
      githubId: String(payload.githubId),
      username: payload.username,
    },
    env.jwtSecret,
    { expiresIn: '7d' }
  );
}

/**
 * Verifies a session JWT and returns its decoded claims.
 * @param {string} token
 * @returns {{ userId: string, githubId: string, username: string }}
 */
export function verifyAuthToken(token) {
  assertEnvVars(['jwtSecret']);
  try {
    return jwt.verify(token, env.jwtSecret);
  } catch (err) {
    throw new ApiError(401, 'Invalid or expired session token', 'INVALID_TOKEN');
  }
}

/**
 * Cookie attributes for storing the JWT safely in an httpOnly cookie.
 */
export function getAuthCookieOptions() {
  const isProd = env.nodeEnv === 'production';
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    maxAge: TOKEN_TTL_MS,
    path: '/',
  };
}
