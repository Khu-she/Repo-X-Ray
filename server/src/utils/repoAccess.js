import mongoose from 'mongoose';
import { ApiError } from '../middleware/errorHandler.js';
import { Repository, User } from '../models/index.js';
import { createOctokitClient } from '../services/githubService.js';
import { decryptToken } from './crypto.js';

/**
 * Validates that a route `:id` parameter is a valid MongoDB ObjectId.
 * @param {string} id
 * @returns {string}
 */
export function parseRepoId(id) {
  if (!mongoose.isValidObjectId(id)) {
    throw new ApiError(400, 'Invalid repository ID', 'INVALID_ID');
  }
  return id;
}

/**
 * Loads a connected repository and verifies ownership by the authenticated user.
 * @param {string} id
 * @param {string | import('mongoose').Types.ObjectId} userId
 */
export async function getOwnedRepo(id, userId) {
  const repoId = parseRepoId(id);
  const repo = await Repository.findOne({ _id: repoId, userId }).lean();
  if (!repo) {
    throw new ApiError(404, 'Connected repository not found', 'REPO_NOT_FOUND');
  }
  return repo;
}

/**
 * Loads the authenticated user's decrypted GitHub token and returns an Octokit client.
 * @param {string | import('mongoose').Types.ObjectId} userId
 */
export async function getUserOctokit(userId) {
  const user = await User.findById(userId).select('+encryptedAccessToken');
  if (!user || !user.encryptedAccessToken) {
    throw new ApiError(401, 'GitHub token unavailable. Please log in again.', 'MISSING_GITHUB_TOKEN');
  }
  const token = decryptToken(user.encryptedAccessToken);
  return createOctokitClient(token);
}
