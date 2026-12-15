import { z } from 'zod';
import { CoChange } from '../models.js';
import { errorResult, jsonResult, resolveRepo } from '../utils/resolveRepo.js';

export const getCoupledFilesTool = {
  name: 'get_coupled_files',
  description: 'Find files that frequently change together (co-change coupling) with a given file.',
  inputSchema: {
    repo: z.string().min(1).describe('Repository name ("owner/name") or Repo X-Ray ID'),
    file: z.string().min(1).describe('File path to check for temporal coupling (e.g., "src/auth.js")'),
  },
  async handler({ repo, file }) {
    try {
      const repoDoc = await resolveRepo(repo);
      const target = file.trim();

      const pairs = await CoChange.find({
        repoId: repoDoc._id,
        $or: [{ fileA: target }, { fileB: target }],
      })
        .sort({ coupling: -1, coChangeCount: -1 })
        .lean();

      const coupledFiles = pairs.map((p) => ({
        partnerFile: p.fileA === target ? p.fileB : p.fileA,
        coupling: p.coupling,
        coChangeCount: p.coChangeCount,
      }));

      return jsonResult({
        repository: repoDoc.fullName || `${repoDoc.owner}/${repoDoc.name}`,
        file: target,
        count: coupledFiles.length,
        coupledFiles,
      });
    } catch (err) {
      return errorResult(err.message);
    }
  },
};
