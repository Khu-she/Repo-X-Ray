import { User } from '../models/index.js';
import { AUTH_COOKIE_NAME, verifyAuthToken } from '../utils/jwt.js';
import { ApiError } from './errorHandler.js';

/**
 * Express middleware that authenticates requests via the httpOnly JWT cookie
 * and attaches the current User document (without encryptedAccessToken) to req.user.
 */
export async function requireAuth(req, _res, next) {
  try {
    const token = req.cookies?.[AUTH_COOKIE_NAME];
    if (!token) {
      throw new ApiError(401, 'Authentication required', 'UNAUTHORIZED');
    }

    const decoded = verifyAuthToken(token);
    const user = await User.findById(decoded.userId);
    if (!user) {
      throw new ApiError(401, 'User account not found', 'UNAUTHORIZED');
    }

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}
