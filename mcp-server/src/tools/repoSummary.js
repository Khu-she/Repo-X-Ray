import { z } from 'zod';
import { CoChange, Commit, FileStat } from '../models.js';
import { errorResult, jsonResult, resolveRepo } from '../utils/resolveRepo.js';

export const repoSummaryTool = {
  name: 'repo_summary',
  description: 'Get headline risk metrics for a connected repository (health score, bus factor, commits, hotspots, coupling).',
  inputSchema: {
    repo: z.string().min(1).describe('Repository name ("owner/name") or Repo X-Ray ID'),
  },
  async handler({ repo }) {
    try {
      const repoDoc = await resolveRepo(repo);

      const [totalCommits, totalFiles, singleOwnerFiles, coupledPairs, topHotspots] =
        await Promise.all([
          Commit.countDocuments({ repoId: repoDoc._id }),
          FileStat.countDocuments({ repoId: repoDoc._id }),
          FileStat.countDocuments({ repoId: repoDoc._id, isSingleOwner: true }),
          CoChange.countDocuments({ repoId: repoDoc._id }),
          FileStat.find({ repoId: repoDoc._id })
            .sort({ hotspotScore: -1 })
            .limit(3)
            .lean(),
        ]);

      return jsonResult({
        id: String(repoDoc._id),
        repository: repoDoc.fullName || `${repoDoc.owner}/${repoDoc.name}`,
        defaultBranch: repoDoc.defaultBranch,
        healthScore: repoDoc.healthScore ?? null,
        busFactor: repoDoc.busFactor ?? null,
        totalCommits,
        totalFiles,
        singleOwnerFiles,
        coupledPairs,
        lastSyncedAt: repoDoc.lastSyncedAt ?? null,
        topHotspots: topHotspots.map((f) => ({
          path: f.path,
          hotspotScore: f.hotspotScore,
        })),
      });
    } catch (err) {
      return errorResult(err.message);
    }
  },
};
