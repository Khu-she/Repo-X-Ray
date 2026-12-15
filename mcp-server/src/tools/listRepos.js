import { Repository } from '../models.js';
import { jsonResult } from '../utils/resolveRepo.js';

export const listReposTool = {
  name: 'list_repos',
  description: 'List all GitHub repositories connected in Repo X-Ray with their health scores, bus factor, and sync status.',
  inputSchema: {},
  async handler() {
    const repos = await Repository.find({})
      .sort({ lastSyncedAt: -1, updatedAt: -1 })
      .lean();

    const formatted = repos.map((r) => ({
      id: String(r._id),
      fullName: r.fullName || `${r.owner}/${r.name}`,
      defaultBranch: r.defaultBranch,
      healthScore: r.healthScore ?? null,
      busFactor: r.busFactor ?? null,
      syncStatus: r.syncStatus,
      lastSyncedAt: r.lastSyncedAt ?? null,
    }));

    return jsonResult({ count: formatted.length, repositories: formatted });
  },
};
