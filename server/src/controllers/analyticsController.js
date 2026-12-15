import { z } from 'zod';
import { CoChange, Commit, FileStat, PullRequest } from '../models/index.js';
import { evaluateAndSavePrRisk } from '../services/analyticsService.js';
import { getPullRequestDetail, listPullRequests } from '../services/githubService.js';
import { getOwnedRepo, getUserOctokit } from '../utils/repoAccess.js';

const hotspotsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(50),
});

const busFactorQuerySchema = z.object({
  onlySingleOwner: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

const couplingQuerySchema = z.object({
  minScore: z.coerce.number().min(0).max(1).default(0.5),
});

const prsQuerySchema = z.object({
  state: z.enum(['open', 'closed', 'all']).default('open'),
  perPage: z.coerce.number().int().min(1).max(100).default(30),
});

const prRiskParamsSchema = z.object({
  number: z.coerce.number().int().positive('PR number must be a positive integer'),
});

/**
 * GET /api/repos/:id
 * Returns repository metadata and headline analytics counts for summary cards.
 */
export async function getRepoSummary(req, res, next) {
  try {
    const repo = await getOwnedRepo(req.params.id, req.user._id);

    const [totalCommits, totalFiles, singleOwnerFiles, coupledPairs] = await Promise.all([
      Commit.countDocuments({ repoId: repo._id }),
      FileStat.countDocuments({ repoId: repo._id }),
      FileStat.countDocuments({ repoId: repo._id, isSingleOwner: true }),
      CoChange.countDocuments({ repoId: repo._id }),
    ]);

    res.json({
      success: true,
      repo,
      summary: {
        totalCommits,
        totalFiles,
        singleOwnerFiles,
        coupledPairs,
        busFactor: repo.busFactor,
        healthScore: repo.healthScore,
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/repos/:id/hotspots?limit=
 * Returns files ranked by hotspotScore descending.
 */
export async function getHotspots(req, res, next) {
  try {
    const repo = await getOwnedRepo(req.params.id, req.user._id);
    const { limit } = hotspotsQuerySchema.parse(req.query);

    const hotspots = await FileStat.find({ repoId: repo._id })
      .sort({ hotspotScore: -1, commitCount: -1 })
      .limit(limit)
      .lean();

    res.json({
      success: true,
      repoId: repo._id,
      limit,
      hotspots,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/repos/:id/bus-factor
 * Returns per-file ownership stats, author breakdown, and repo-level bus factor.
 */
export async function getBusFactor(req, res, next) {
  try {
    const repo = await getOwnedRepo(req.params.id, req.user._id);
    const { onlySingleOwner } = busFactorQuerySchema.parse(req.query);

    const allFiles = await FileStat.find({ repoId: repo._id })
      .sort({ topAuthorShare: -1, commitCount: -1 })
      .lean();

    // Aggregate top-owner file counts per author for repo-level bus-factor context
    const authorMap = new Map();
    let singleOwnerCount = 0;

    for (const file of allFiles) {
      if (file.isSingleOwner) singleOwnerCount += 1;
      const topAuthor = file.authors?.[0]?.name;
      if (topAuthor) {
        const entry = authorMap.get(topAuthor) || { name: topAuthor, ownedFiles: 0, totalCommits: 0 };
        entry.ownedFiles += 1;
        authorMap.set(topAuthor, entry);
      }
      for (const a of file.authors || []) {
        const entry = authorMap.get(a.name) || { name: a.name, ownedFiles: 0, totalCommits: 0 };
        entry.totalCommits += a.commits || 0;
        authorMap.set(a.name, entry);
      }
    }

    const authors = Array.from(authorMap.values()).sort(
      (a, b) => b.ownedFiles - a.ownedFiles || b.totalCommits - a.totalCommits
    );

    const files = onlySingleOwner ? allFiles.filter((f) => f.isSingleOwner) : allFiles;

    res.json({
      success: true,
      repoId: repo._id,
      busFactor: repo.busFactor,
      totalFiles: allFiles.length,
      singleOwnerCount,
      authors,
      files,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/repos/:id/coupling?minScore=
 * Returns co-change file pairs filtered by minimum coupling score.
 */
export async function getCoupling(req, res, next) {
  try {
    const repo = await getOwnedRepo(req.params.id, req.user._id);
    const { minScore } = couplingQuerySchema.parse(req.query);

    const pairs = await CoChange.find({
      repoId: repo._id,
      coupling: { $gte: minScore },
    })
      .sort({ coupling: -1, coChangeCount: -1 })
      .lean();

    res.json({
      success: true,
      repoId: repo._id,
      minScore,
      pairs,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/repos/:id/prs
 * Lists GitHub pull requests merged with cached MongoDB risk assessments.
 * Unanalyzed PRs return null for riskScore and riskLevel.
 */
export async function getPullRequests(req, res, next) {
  try {
    const repo = await getOwnedRepo(req.params.id, req.user._id);
    const { state, perPage } = prsQuerySchema.parse(req.query);
    const octokit = await getUserOctokit(req.user._id);

    const ghPrs = await listPullRequests(octokit, {
      owner: repo.owner,
      name: repo.name,
      state,
      perPage,
    });

    const prNumbers = ghPrs.map((pr) => pr.number);
    const cachedPrs = prNumbers.length
      ? await PullRequest.find({
          repoId: repo._id,
          number: { $in: prNumbers },
        }).lean()
      : [];

    const cachedByNumber = new Map(cachedPrs.map((pr) => [pr.number, pr]));

    const prs = ghPrs.map((pr) => {
      const cached = cachedByNumber.get(pr.number);
      return {
        number: pr.number,
        title: pr.title,
        author: pr.author,
        state: pr.state,
        updatedAt: pr.updatedAt,
        filesChanged: cached?.filesChanged ?? [],
        riskScore: cached?.riskScore ?? null,
        riskLevel: cached?.riskLevel ?? null,
        reasons: cached?.reasons ?? [],
      };
    });

    res.json({
      success: true,
      repoId: repo._id,
      prs,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/repos/:id/pr/:number/risk
 * Fetches PR changed files from GitHub, computes PR risk score/level/reasons, and persists result.
 */
export async function getPullRequestRisk(req, res, next) {
  try {
    const repo = await getOwnedRepo(req.params.id, req.user._id);
    const { number } = prRiskParamsSchema.parse({ number: req.params.number });
    const octokit = await getUserOctokit(req.user._id);

    const prDetail = await getPullRequestDetail(octokit, {
      owner: repo.owner,
      name: repo.name,
      pullNumber: number,
    });

    const result = await evaluateAndSavePrRisk(repo._id, prDetail);

    res.json({
      success: true,
      repoId: repo._id,
      pr: {
        number: prDetail.number,
        title: prDetail.title,
        author: prDetail.author,
        filesChanged: prDetail.files.map((f) => f.path),
      },
      riskScore: result.riskScore,
      riskLevel: result.riskLevel,
      reasons: result.reasons,
      missingCoupledFiles: result.missingCoupledFiles,
      breakdown: result.breakdown,
    });
  } catch (err) {
    next(err);
  }
}
