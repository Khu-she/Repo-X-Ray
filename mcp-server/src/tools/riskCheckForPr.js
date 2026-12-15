import { z } from 'zod';
import { PullRequest } from '../models.js';
import { errorResult, jsonResult, resolveRepo } from '../utils/resolveRepo.js';

export const riskCheckForPrTool = {
  name: 'risk_check_for_pr',
  description: 'Return the risk score (0-100), risk level (low/medium/high), and risk reasons for a Pull Request.',
  inputSchema: {
    repo: z.string().min(1).describe('Repository name ("owner/name") or Repo X-Ray ID'),
    prNumber: z.number().int().positive().describe('Pull request number'),
  },
  async handler({ repo, prNumber }) {
    try {
      const repoDoc = await resolveRepo(repo);
      const pr = await PullRequest.findOne({
        repoId: repoDoc._id,
        number: prNumber,
      }).lean();

      if (!pr || pr.riskScore === null || pr.riskLevel === null) {
        return jsonResult({
          repository: repoDoc.fullName || `${repoDoc.owner}/${repoDoc.name}`,
          prNumber,
          analyzed: false,
          message: `PR #${prNumber} has not been analyzed yet. Open it in the Repo X-Ray PR Risk page or trigger GET /api/repos/${repoDoc._id}/pr/${prNumber}/risk first.`,
        });
      }

      return jsonResult({
        repository: repoDoc.fullName || `${repoDoc.owner}/${repoDoc.name}`,
        analyzed: true,
        prNumber: pr.number,
        title: pr.title,
        author: pr.author,
        riskScore: pr.riskScore,
        riskLevel: pr.riskLevel,
        reasons: pr.reasons || [],
        filesChanged: pr.filesChanged || [],
      });
    } catch (err) {
      return errorResult(err.message);
    }
  },
};
