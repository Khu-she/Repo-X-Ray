import { z } from 'zod';
import { FileStat } from '../models.js';
import { errorResult, jsonResult, resolveRepo } from '../utils/resolveRepo.js';

export const getBusFactorTool = {
  name: 'get_bus_factor',
  description: 'Get the repo-level bus factor and all single-owner files (>= 80% commits by one author).',
  inputSchema: {
    repo: z.string().min(1).describe('Repository name ("owner/name") or Repo X-Ray ID'),
  },
  async handler({ repo }) {
    try {
      const repoDoc = await resolveRepo(repo);
      const allFiles = await FileStat.find({ repoId: repoDoc._id })
        .sort({ topAuthorShare: -1, commitCount: -1 })
        .lean();

      const singleOwnerFiles = allFiles
        .filter((f) => f.isSingleOwner)
        .map((f) => ({
          path: f.path,
          topAuthor: f.authors?.[0]?.name || 'Unknown',
          topAuthorShare: f.topAuthorShare,
          commitCount: f.commitCount,
        }));

      return jsonResult({
        repository: repoDoc.fullName || `${repoDoc.owner}/${repoDoc.name}`,
        repoBusFactor: repoDoc.busFactor ?? null,
        totalAnalyzedFiles: allFiles.length,
        singleOwnerFileCount: singleOwnerFiles.length,
        singleOwnerFiles,
      });
    } catch (err) {
      return errorResult(err.message);
    }
  },
};
