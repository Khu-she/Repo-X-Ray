import { CoChange, Commit, FileStat, PullRequest, Repository } from '../models/index.js';
import { isBugfixCommit } from '../utils/bugfix.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const HALF_LIFE_DAYS = 90;
const SINGLE_OWNER_THRESHOLD = 0.8;
const MAX_COMMIT_FILES_FOR_COUPLING = 30;
const MIN_CO_CHANGES = 5;
const MIN_COUPLING = 0.5;
const DIFF_SIZE_SATURATION_LINES = 500;

/**
 * Clamps a numeric value to [min, max].
 */
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Rounds a number to 2 decimal places.
 */
function round2(value) {
  return Math.round(value * 100) / 100;
}

/**
 * Min-max normalizes an array of non-negative numbers to [0, 1].
 * If all values are identical: returns 0 when all are 0, or 1 when all are positive.
 * @param {number[]} values
 * @returns {number[]}
 */
export function minMaxNormalize(values) {
  if (values.length === 0) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);

  if (max === min) {
    return values.map((v) => (v > 0 ? 1 : 0));
  }

  const span = max - min;
  return values.map((v) => (v - min) / span);
}

/**
 * Computes per-file FileStat metrics (hotspotScore, churn, bugfixCount, topAuthorShare, isSingleOwner),
 * repo-level bus factor, and overall repo healthScore from a list of commits.
 *
 * Formulas:
 * - decayWeight = 2 ^ (-ageDays / 90)
 * - hotspotScore = 100 * (0.5 * freqNorm + 0.3 * bugfixNorm + 0.2 * churnNorm)
 * - isSingleOwner = topAuthorShare >= 0.8
 * - repoBusFactor = minimum authors (by top-owned file count) covering >= 50% of files
 *
 * @param {Array<{ author: string, message?: string, date: Date | string, isBugfix?: boolean, files: Array<{ path: string, additions?: number, deletions?: number }> }>} commits
 * @param {{ referenceDate?: Date }} [options]
 */
export function computeHotspotsAndBusFactor(commits, { referenceDate = new Date() } = {}) {
  const refMs = referenceDate.getTime();
  const fileMap = new Map();

  for (const commit of commits) {
    const commitDateMs = new Date(commit.date).getTime();
    const ageDays = Number.isFinite(commitDateMs)
      ? Math.max(0, (refMs - commitDateMs) / MS_PER_DAY)
      : 0;
    const decayWeight = 2 ** (-ageDays / HALF_LIFE_DAYS);
    const bugfix =
      typeof commit.isBugfix === 'boolean'
        ? commit.isBugfix
        : isBugfixCommit(commit.message || '');
    const authorName = commit.author || 'Unknown';

    // Deduplicate paths within a single commit so a file isn't counted twice in the same commit
    const seenInCommit = new Set();
    for (const file of commit.files || []) {
      if (!file?.path) continue;
      const filePath = file.path;

      let entry = fileMap.get(filePath);
      if (!entry) {
        entry = {
          path: filePath,
          commitCount: 0,
          weightedFreq: 0,
          bugfixCount: 0,
          churn: 0,
          authorCounts: new Map(),
        };
        fileMap.set(filePath, entry);
      }

      entry.churn += (file.additions || 0) + (file.deletions || 0);

      if (!seenInCommit.has(filePath)) {
        seenInCommit.add(filePath);
        entry.commitCount += 1;
        entry.weightedFreq += decayWeight;
        if (bugfix) {
          entry.bugfixCount += 1;
        }
        entry.authorCounts.set(authorName, (entry.authorCounts.get(authorName) || 0) + 1);
      }
    }
  }

  const entries = Array.from(fileMap.values());
  if (entries.length === 0) {
    return {
      fileStats: [],
      repoBusFactor: 0,
      healthScore: 100,
    };
  }

  const freqNorms = minMaxNormalize(entries.map((e) => e.weightedFreq));
  const bugfixRates = entries.map((e) =>
    e.commitCount > 0 ? e.bugfixCount / e.commitCount : 0
  );
  const bugfixNorms = minMaxNormalize(bugfixRates);
  const churnNorms = minMaxNormalize(entries.map((e) => e.churn));

  const authorOwnedFileCounts = new Map();
  let totalHotspot = 0;
  let singleOwnerCount = 0;

  const fileStats = entries.map((entry, idx) => {
    const hotspotScore = round2(
      clamp(
        100 * (0.5 * freqNorms[idx] + 0.3 * bugfixNorms[idx] + 0.2 * churnNorms[idx]),
        0,
        100
      )
    );

    const authors = Array.from(entry.authorCounts.entries())
      .map(([name, commitsCount]) => ({ name, commits: commitsCount }))
      .sort((a, b) => b.commits - a.commits || a.name.localeCompare(b.name));

    const topAuthor = authors[0];
    const topAuthorShare =
      entry.commitCount > 0 && topAuthor
        ? round2(topAuthor.commits / entry.commitCount)
        : 0;
    const isSingleOwner = topAuthorShare >= SINGLE_OWNER_THRESHOLD;

    if (topAuthor) {
      authorOwnedFileCounts.set(
        topAuthor.name,
        (authorOwnedFileCounts.get(topAuthor.name) || 0) + 1
      );
    }

    totalHotspot += hotspotScore;
    if (isSingleOwner) {
      singleOwnerCount += 1;
    }

    return {
      path: entry.path,
      commitCount: entry.commitCount,
      bugfixCount: entry.bugfixCount,
      churn: entry.churn,
      authors,
      topAuthorShare,
      hotspotScore,
      isSingleOwner,
    };
  });

  // Sort hotspots descending for convenience
  fileStats.sort((a, b) => b.hotspotScore - a.hotspotScore);

  // Repo-level bus factor: minimum authors whose owned files cover >= 50% of all files
  const targetFiles = Math.ceil(fileStats.length * 0.5);
  const sortedOwnerCounts = Array.from(authorOwnedFileCounts.values()).sort((a, b) => b - a);
  let covered = 0;
  let repoBusFactor = 0;
  for (const count of sortedOwnerCounts) {
    covered += count;
    repoBusFactor += 1;
    if (covered >= targetFiles) break;
  }

  const avgHotspot = totalHotspot / fileStats.length;
  const singleOwnerPct = (singleOwnerCount / fileStats.length) * 100;
  const healthScore = Math.round(clamp(100 - (0.5 * avgHotspot + 0.5 * singleOwnerPct), 0, 100));

  return {
    fileStats,
    repoBusFactor,
    healthScore,
  };
}

/**
 * Computes temporal co-change coupling across commits.
 * Skips bulk commits (> 30 files) and keeps pairs with coChanges >= 5 and coupling >= 0.5.
 *
 * Formula: coupling(A, B) = coChanges(A, B) / min(changes(A), changes(B))
 *
 * @param {Array<{ files: Array<{ path: string }> }>} commits
 * @param {Map<string, number>} fileCommitCounts
 * @param {{ maxFilesPerCommit?: number, minCoChanges?: number, minCoupling?: number }} [options]
 */
export function computeCoChanges(
  commits,
  fileCommitCounts,
  {
    maxFilesPerCommit = MAX_COMMIT_FILES_FOR_COUPLING,
    minCoChanges = MIN_CO_CHANGES,
    minCoupling = MIN_COUPLING,
  } = {}
) {
  const pairCounts = new Map();

  for (const commit of commits) {
    const uniquePaths = Array.from(
      new Set((commit.files || []).map((f) => f?.path).filter(Boolean))
    );

    if (uniquePaths.length < 2 || uniquePaths.length > maxFilesPerCommit) {
      continue;
    }

    uniquePaths.sort();

    for (let i = 0; i < uniquePaths.length; i += 1) {
      for (let j = i + 1; j < uniquePaths.length; j += 1) {
        const key = `${uniquePaths[i]}\0${uniquePaths[j]}`;
        pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
      }
    }
  }

  const results = [];
  for (const [key, coChangeCount] of pairCounts.entries()) {
    if (coChangeCount < minCoChanges) continue;

    const [fileA, fileB] = key.split('\0');
    const changesA = fileCommitCounts.get(fileA) || 0;
    const changesB = fileCommitCounts.get(fileB) || 0;
    const minChanges = Math.min(changesA, changesB);
    if (minChanges <= 0) continue;

    const coupling = round2(Math.min(1, coChangeCount / minChanges));
    if (coupling >= minCoupling) {
      results.push({
        fileA,
        fileB,
        coChangeCount,
        coupling,
      });
    }
  }

  results.sort((a, b) => b.coupling - a.coupling || b.coChangeCount - a.coChangeCount);
  return results;
}

/**
 * Calculates PR Risk Score (0-100), riskLevel (low/medium/high), and human-readable reasons.
 *
 * Formula:
 *   risk = 0.4 * avgHotspotOfTouchedFiles
 *        + 0.25 * singleOwnerFilesShare (0-100)
 *        + 0.2 * missingCoupledFilesShare (0-100)
 *        + 0.15 * diffSizeNorm (0-100)
 *
 * @param {{
 *   prFiles: Array<string | { path: string, additions?: number, deletions?: number }>,
 *   fileStats: Array<{ path: string, hotspotScore: number, isSingleOwner: boolean, topAuthorShare?: number, authors?: Array<{ name: string, commits: number }> }>,
 *   coChanges: Array<{ fileA: string, fileB: string, coChangeCount: number, coupling: number }>
 * }} params
 */
export function calculatePrRisk({ prFiles, fileStats, coChanges }) {
  const normalizedFiles = (prFiles || [])
    .map((f) =>
      typeof f === 'string'
        ? { path: f, additions: 0, deletions: 0, hasDiffStats: false }
        : {
            path: f.path,
            additions: f.additions || 0,
            deletions: f.deletions || 0,
            hasDiffStats: typeof f.additions === 'number' || typeof f.deletions === 'number',
          }
    )
    .filter((f) => Boolean(f.path));

  if (normalizedFiles.length === 0) {
    return {
      riskScore: 0,
      riskLevel: 'low',
      reasons: ['No changed files found in this pull request.'],
      missingCoupledFiles: [],
      breakdown: {
        avgHotspot: 0,
        singleOwnerShare: 0,
        missingCoupledShare: 0,
        diffSizeNorm: 0,
      },
    };
  }

  const statByPath = new Map(fileStats.map((s) => [s.path, s]));
  const touchedPathSet = new Set(normalizedFiles.map((f) => f.path));

  let hotspotSum = 0;
  let singleOwnerCount = 0;
  const touchedHotspots = [];
  const touchedSingleOwners = [];

  for (const file of normalizedFiles) {
    const stat = statByPath.get(file.path);
    if (stat) {
      hotspotSum += stat.hotspotScore;
      if (stat.hotspotScore >= 50) {
        touchedHotspots.push({ path: file.path, hotspotScore: stat.hotspotScore });
      }
      if (stat.isSingleOwner) {
        singleOwnerCount += 1;
        touchedSingleOwners.push({
          path: file.path,
          owner: stat.authors?.[0]?.name || 'Unknown',
          sharePct: Math.round((stat.topAuthorShare || 0) * 100),
        });
      }
    }
  }

  const avgHotspot = hotspotSum / normalizedFiles.length;
  const singleOwnerShare = (singleOwnerCount / normalizedFiles.length) * 100;

  // Find all coupled partner files expected to change alongside the PR's touched files
  const allPartnerFiles = new Set();
  const missingCoupledMap = new Map();

  for (const edge of coChanges) {
    const touchesA = touchedPathSet.has(edge.fileA);
    const touchesB = touchedPathSet.has(edge.fileB);

    if (touchesA && !touchesB) {
      allPartnerFiles.add(edge.fileB);
      if (!missingCoupledMap.has(edge.fileB)) {
        missingCoupledMap.set(edge.fileB, {
          missingFile: edge.fileB,
          coupledWith: edge.fileA,
          coupling: edge.coupling,
        });
      }
    } else if (touchesB && !touchesA) {
      allPartnerFiles.add(edge.fileA);
      if (!missingCoupledMap.has(edge.fileA)) {
        missingCoupledMap.set(edge.fileA, {
          missingFile: edge.fileA,
          coupledWith: edge.fileB,
          coupling: edge.coupling,
        });
      }
    } else if (touchesA && touchesB) {
      allPartnerFiles.add(edge.fileA);
      allPartnerFiles.add(edge.fileB);
    }
  }

  const missingCoupledFiles = Array.from(missingCoupledMap.values());
  const missingCoupledShare =
    allPartnerFiles.size > 0
      ? (missingCoupledFiles.length / allPartnerFiles.size) * 100
      : 0;

  // Diff size normalization (0-100): prefer line additions+deletions, fallback to file count
  const totalLines = normalizedFiles.reduce((acc, f) => acc + f.additions + f.deletions, 0);
  const hasLineCounts = normalizedFiles.some((f) => f.hasDiffStats);
  const diffSizeNorm = hasLineCounts
    ? Math.min(1, totalLines / DIFF_SIZE_SATURATION_LINES) * 100
    : Math.min(1, normalizedFiles.length / 20) * 100;

  const riskScore = round2(
    clamp(
      0.4 * avgHotspot +
        0.25 * singleOwnerShare +
        0.2 * missingCoupledShare +
        0.15 * diffSizeNorm,
      0,
      100
    )
  );

  const riskLevel = riskScore < 35 ? 'low' : riskScore <= 65 ? 'medium' : 'high';

  const reasons = [];
  if (touchedHotspots.length > 0) {
    touchedHotspots.sort((a, b) => b.hotspotScore - a.hotspotScore);
    const top = touchedHotspots[0];
    reasons.push(
      `Touches ${touchedHotspots.length} high-hotspot file(s), led by ${top.path} (score ${top.hotspotScore}/100).`
    );
  }
  if (touchedSingleOwners.length > 0) {
    const sample = touchedSingleOwners[0];
    reasons.push(
      `${touchedSingleOwners.length}/${normalizedFiles.length} touched file(s) have single-owner bus-factor risk (e.g. ${sample.path}: ${sample.owner} owns ${sample.sharePct}%).`
    );
  }
  if (missingCoupledFiles.length > 0) {
    const sample = missingCoupledFiles[0];
    reasons.push(
      `Missing ${missingCoupledFiles.length} coupled file(s) that usually change together (e.g. ${sample.coupledWith} ↔ ${sample.missingFile} at ${Math.round(sample.coupling * 100)}% coupling).`
    );
  }
  if (diffSizeNorm >= 60) {
    reasons.push(
      hasLineCounts
        ? `Large diff size (${totalLines} lines changed across ${normalizedFiles.length} files).`
        : `Large PR scope (${normalizedFiles.length} files changed).`
    );
  }
  if (reasons.length === 0) {
    reasons.push('Touched files have low historical hotspot scores, shared ownership, and no missing coupled files.');
  }

  return {
    riskScore,
    riskLevel,
    reasons,
    missingCoupledFiles,
    breakdown: {
      avgHotspot: round2(avgHotspot),
      singleOwnerShare: round2(singleOwnerShare),
      missingCoupledShare: round2(missingCoupledShare),
      diffSizeNorm: round2(diffSizeNorm),
    },
  };
}

/**
 * Recomputes FileStat, CoChange, busFactor, and healthScore for a synced repository
 * and persists the updated analytics in MongoDB.
 *
 * @param {string | import('mongoose').Types.ObjectId} repoId
 * @param {{ referenceDate?: Date }} [options]
 */
export async function computeRepoAnalytics(repoId, options = {}) {
  const commits = await Commit.find({ repoId }).lean();
  const { fileStats, repoBusFactor, healthScore } = computeHotspotsAndBusFactor(
    commits,
    options
  );

  const fileCommitCounts = new Map(fileStats.map((f) => [f.path, f.commitCount]));
  const coChanges = computeCoChanges(commits, fileCommitCounts);

  // Replace FileStat & CoChange snapshots atomically per collection for this repo
  await FileStat.deleteMany({ repoId });
  if (fileStats.length > 0) {
    await FileStat.insertMany(fileStats.map((stat) => ({ repoId, ...stat })));
  }

  await CoChange.deleteMany({ repoId });
  if (coChanges.length > 0) {
    await CoChange.insertMany(coChanges.map((pair) => ({ repoId, ...pair })));
  }

  await Repository.findByIdAndUpdate(repoId, {
    $set: {
      busFactor: repoBusFactor,
      healthScore,
    },
  });

  return {
    fileCount: fileStats.length,
    coChangeCount: coChanges.length,
    busFactor: repoBusFactor,
    healthScore,
  };
}

/**
 * Evaluates risk for a Pull Request using stored FileStat and CoChange analytics
 * and persists the assessment in the PullRequest collection.
 *
 * @param {string | import('mongoose').Types.ObjectId} repoId
 * @param {{ number: number, title: string, author: string, files: Array<{ path: string, additions?: number, deletions?: number }> }} prDetail
 */
export async function evaluateAndSavePrRisk(repoId, prDetail) {
  const [fileStats, coChanges] = await Promise.all([
    FileStat.find({ repoId }).lean(),
    CoChange.find({ repoId }).lean(),
  ]);

  const assessment = calculatePrRisk({
    prFiles: prDetail.files,
    fileStats,
    coChanges,
  });

  const filesChanged = (prDetail.files || []).map((f) =>
    typeof f === 'string' ? f : f.path
  );

  const saved = await PullRequest.findOneAndUpdate(
    { repoId, number: prDetail.number },
    {
      $set: {
        repoId,
        number: prDetail.number,
        title: prDetail.title,
        author: prDetail.author,
        filesChanged,
        riskScore: assessment.riskScore,
        riskLevel: assessment.riskLevel,
        reasons: assessment.reasons,
      },
    },
    { new: true, upsert: true, runValidators: true }
  );

  return {
    pullRequest: saved,
    ...assessment,
  };
}
