import { z } from 'zod';
import { FileStat } from '../models.js';
import { errorResult, jsonResult, resolveRepo } from '../utils/resolveRepo.js';

export const getHotspotsTool = {
  name: 'get_hotspots',
  description: 'Get the top risky hotspot files in a repository ranked by hotspotScore (0-100).',
  inputSchema: {
    repo: z.string().min(1).describe('Repository name ("owner/name") or Repo X-Ray ID'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .default(10)
      .describe('Maximum number of hotspot files to return (default 10)'),
  },
  async handler({ repo, limit = 10 }) {
    try {
      const repoDoc = await resolveRepo(repo);
      const hotspots = await FileStat.find({ repoId: repoDoc._id })
        .sort({ hotspotScore: -1, commitCount: -1 })
        .limit(limit)
        .lean();

      return jsonResult({
        repository: repoDoc.fullName || `${repoDoc.owner}/${repoDoc.name}`,
        count: hotspots.length,
        hotspots: hotspots.map((f) => ({
          path: f.path,
          hotspotScore: f.hotspotScore,
          commitCount: f.commitCount,
          bugfixCount: f.bugfixCount,
          churn: f.churn,
          topAuthor: f.authors?.[0]?.name || 'Unknown',
          topAuthorShare: f.topAuthorShare,
          isSingleOwner: f.isSingleOwner,
        })),
      });
    } catch (err) {
      return errorResult(err.message);
    }
  },
};
