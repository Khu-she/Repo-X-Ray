import mongoose from 'mongoose';
import { Repository } from '../models.js';

/**
 * Escapes special RegExp characters in user-provided repository names.
 */
function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Resolves a repository identifier given as either "owner/name" (case-insensitive)
 * or a MongoDB ObjectId string.
 *
 * @param {string} repoInput
 */
export async function resolveRepo(repoInput) {
  const trimmed = repoInput.trim();

  if (mongoose.isValidObjectId(trimmed)) {
    const byId = await Repository.findById(trimmed).lean();
    if (byId) return byId;
  }

  const parts = trimmed.split('/');
  if (parts.length === 2 && parts[0] && parts[1]) {
    const [owner, name] = parts;
    const byParts = await Repository.findOne({
      owner: new RegExp(`^${escapeRegex(owner)}$`, 'i'),
      name: new RegExp(`^${escapeRegex(name)}$`, 'i'),
    })
      .sort({ lastSyncedAt: -1 })
      .lean();
    if (byParts) return byParts;
  }

  const byName = await Repository.findOne({
    $or: [
      { fullName: new RegExp(`^${escapeRegex(trimmed)}$`, 'i') },
      { name: new RegExp(`^${escapeRegex(trimmed)}$`, 'i') },
    ],
  })
    .sort({ lastSyncedAt: -1 })
    .lean();

  if (!byName) {
    throw new Error(
      `Repository "${repoInput}" not found. Call list_repos to see connected repositories.`
    );
  }

  return byName;
}

/**
 * Formats a tool payload as a standard MCP text content response.
 */
export function jsonResult(payload) {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

/**
 * Formats an error response cleanly for MCP clients.
 */
export function errorResult(message) {
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: message,
      },
    ],
  };
}
