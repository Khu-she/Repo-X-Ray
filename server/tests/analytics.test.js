import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { CoChange, Commit, FileStat, PullRequest, Repository } from '../src/models/index.js';
import {
  calculatePrRisk,
  computeCoChanges,
  computeHotspotsAndBusFactor,
  computeRepoAnalytics,
  evaluateAndSavePrRisk,
  minMaxNormalize,
} from '../src/services/analyticsService.js';

function makeSmallRepoCommits(referenceDate) {
  const daysAgo = (d) => new Date(referenceDate.getTime() - d * 24 * 60 * 60 * 1000);

  // Bulk refactor touching 35 files — should be ignored by co-change coupling
  const bulkFiles = Array.from({ length: 35 }, (_, i) => ({
    path: `src/bulk/file_${i}.js`,
    additions: 1,
    deletions: 1,
  }));

  return [
    {
      sha: 'c1',
      author: 'alice',
      message: 'fix: handle expired OAuth state',
      date: daysAgo(1),
      files: [
        { path: 'src/auth.js', additions: 40, deletions: 15 },
        { path: 'src/auth.test.js', additions: 30, deletions: 5 },
      ],
    },
    {
      sha: 'c2',
      author: 'alice',
      message: 'bug: prevent null cookie crash',
      date: daysAgo(3),
      files: [
        { path: 'src/auth.js', additions: 25, deletions: 10 },
        { path: 'src/auth.test.js', additions: 20, deletions: 2 },
      ],
    },
    {
      sha: 'c3',
      author: 'alice',
      message: 'hotfix: patch JWT verification error',
      date: daysAgo(5),
      files: [
        { path: 'src/auth.js', additions: 35, deletions: 20 },
        { path: 'src/auth.test.js', additions: 25, deletions: 5 },
      ],
    },
    {
      sha: 'c4',
      author: 'alice',
      message: 'feat: add session refresh',
      date: daysAgo(10),
      files: [
        { path: 'src/auth.js', additions: 50, deletions: 5 },
        { path: 'src/auth.test.js', additions: 40, deletions: 0 },
      ],
    },
    {
      sha: 'c5',
      author: 'alice',
      message: 'issue: tighten token expiry',
      date: daysAgo(12),
      files: [
        { path: 'src/auth.js', additions: 15, deletions: 10 },
        { path: 'src/auth.test.js', additions: 15, deletions: 5 },
      ],
    },
    {
      sha: 'c6',
      author: 'alice',
      message: 'refactor: split auth helpers',
      date: daysAgo(15),
      files: [{ path: 'src/auth.js', additions: 20, deletions: 20 }],
    },
    // Shared ownership file: 3 bob + 2 carol -> topAuthorShare = 0.6 (NOT single-owner)
    {
      sha: 'c7',
      author: 'bob',
      message: 'feat: add connection retry',
      date: daysAgo(20),
      files: [{ path: 'src/db.js', additions: 20, deletions: 5 }],
    },
    {
      sha: 'c8',
      author: 'bob',
      message: 'chore: tune pool timeout',
      date: daysAgo(25),
      files: [{ path: 'src/db.js', additions: 5, deletions: 5 }],
    },
    {
      sha: 'c9',
      author: 'bob',
      message: 'chore: update db comments',
      date: daysAgo(30),
      files: [{ path: 'src/db.js', additions: 4, deletions: 2 }],
    },
    {
      sha: 'c10',
      author: 'carol',
      message: 'feat: add db status helper',
      date: daysAgo(35),
      files: [{ path: 'src/db.js', additions: 12, deletions: 0 }],
    },
    {
      sha: 'c11',
      author: 'carol',
      message: 'docs: update README setup',
      date: daysAgo(60),
      files: [
        { path: 'src/db.js', additions: 2, deletions: 1 },
        { path: 'README.md', additions: 10, deletions: 2 },
      ],
    },
    {
      sha: 'c12',
      author: 'dave',
      message: 'chore: lint fix across bulk generated files',
      date: daysAgo(2),
      files: bulkFiles,
    },
  ];
}

describe('Step 4: Analytics Service (Hotspots, Bus Factor, Coupling, PR Risk)', () => {
  const origCommitFind = Commit.find;
  const origFileStatDeleteMany = FileStat.deleteMany;
  const origFileStatInsertMany = FileStat.insertMany;
  const origFileStatFind = FileStat.find;
  const origCoChangeDeleteMany = CoChange.deleteMany;
  const origCoChangeInsertMany = CoChange.insertMany;
  const origCoChangeFind = CoChange.find;
  const origRepoUpdate = Repository.findByIdAndUpdate;
  const origPrUpsert = PullRequest.findOneAndUpdate;

  afterEach(() => {
    Commit.find = origCommitFind;
    FileStat.deleteMany = origFileStatDeleteMany;
    FileStat.insertMany = origFileStatInsertMany;
    FileStat.find = origFileStatFind;
    CoChange.deleteMany = origCoChangeDeleteMany;
    CoChange.insertMany = origCoChangeInsertMany;
    CoChange.find = origCoChangeFind;
    Repository.findByIdAndUpdate = origRepoUpdate;
    PullRequest.findOneAndUpdate = origPrUpsert;
  });

  it('minMaxNormalize scales values to [0, 1] and handles uniform arrays', () => {
    assert.deepEqual(minMaxNormalize([10, 20, 30]), [0, 0.5, 1]);
    assert.deepEqual(minMaxNormalize([5, 5]), [1, 1]);
    assert.deepEqual(minMaxNormalize([0, 0]), [0, 0]);
  });

  it('weights recent commits more heavily via 90-day exponential decay', () => {
    const ref = new Date('2026-06-01T00:00:00Z');
    const oldDate = new Date(ref.getTime() - 180 * 24 * 60 * 60 * 1000); // 2 half-lives ago

    const { fileStats } = computeHotspotsAndBusFactor(
      [
        {
          author: 'alice',
          message: 'feat: recent change',
          date: ref,
          files: [{ path: 'recent.js', additions: 10, deletions: 5 }],
        },
        {
          author: 'alice',
          message: 'feat: old change',
          date: oldDate,
          files: [{ path: 'old.js', additions: 10, deletions: 5 }],
        },
      ],
      { referenceDate: ref }
    );

    const recent = fileStats.find((f) => f.path === 'recent.js');
    const old = fileStats.find((f) => f.path === 'old.js');

    assert.ok(recent.hotspotScore > old.hotspotScore);
    assert.equal(recent.hotspotScore, 70); // 0.5*1 + 0.3*0 + 0.2*1 = 0.7 -> 70
    assert.equal(old.hotspotScore, 20); // 0.5*0 + 0.3*0 + 0.2*1 = 0.2 -> 20
  });

  it('computes hotspots, single-owner flags, and repo-level bus factor on a small repo fixture', () => {
    const ref = new Date('2026-06-01T00:00:00Z');
    const commits = makeSmallRepoCommits(ref);
    const { fileStats, repoBusFactor, healthScore } = computeHotspotsAndBusFactor(commits, {
      referenceDate: ref,
    });

    const auth = fileStats.find((f) => f.path === 'src/auth.js');
    const db = fileStats.find((f) => f.path === 'src/db.js');
    const readme = fileStats.find((f) => f.path === 'README.md');

    assert.equal(auth.commitCount, 6);
    assert.equal(auth.bugfixCount, 4); // c1, c2, c3, c5
    assert.equal(auth.topAuthorShare, 1);
    assert.equal(auth.isSingleOwner, true);

    assert.equal(db.commitCount, 5);
    assert.equal(db.bugfixCount, 0);
    assert.equal(db.topAuthorShare, 0.6);
    assert.equal(db.isSingleOwner, false);

    assert.ok(auth.hotspotScore > db.hotspotScore);
    assert.ok(db.hotspotScore > readme.hotspotScore || db.commitCount > readme.commitCount);

    // dave owns 35 bulk files (> 50% of 38 total files), so repoBusFactor === 1
    assert.equal(repoBusFactor, 1);
    assert.ok(healthScore >= 0 && healthScore <= 100);
  });

  it('computes co-change coupling, skips >30 file commits, and filters coChanges >= 5 & coupling >= 0.5', () => {
    const ref = new Date('2026-06-01T00:00:00Z');
    const commits = makeSmallRepoCommits(ref);
    const { fileStats } = computeHotspotsAndBusFactor(commits, { referenceDate: ref });
    const counts = new Map(fileStats.map((f) => [f.path, f.commitCount]));

    const pairs = computeCoChanges(commits, counts);

    assert.equal(pairs.length, 1);
    assert.equal(pairs[0].fileA, 'src/auth.js');
    assert.equal(pairs[0].fileB, 'src/auth.test.js');
    assert.equal(pairs[0].coChangeCount, 5);
    assert.equal(pairs[0].coupling, 1); // 5 / min(6, 5)
  });

  it('scores PR risk across low, medium, and high tiers with specific reasons', () => {
    const ref = new Date('2026-06-01T00:00:00Z');
    const commits = makeSmallRepoCommits(ref);
    const { fileStats } = computeHotspotsAndBusFactor(commits, { referenceDate: ref });
    const counts = new Map(fileStats.map((f) => [f.path, f.commitCount]));
    const coChanges = computeCoChanges(commits, counts);

    // High-risk PR: touches top hotspot + single-owner src/auth.js WITHOUT src/auth.test.js + large diff
    const highRisk = calculatePrRisk({
      prFiles: [{ path: 'src/auth.js', additions: 400, deletions: 150 }],
      fileStats,
      coChanges,
    });
    assert.ok(highRisk.riskScore > 65);
    assert.equal(highRisk.riskLevel, 'high');
    assert.ok(highRisk.reasons.some((r) => r.includes('hotspot')));
    assert.ok(highRisk.reasons.some((r) => r.includes('single-owner')));
    assert.ok(highRisk.reasons.some((r) => r.includes('src/auth.test.js')));

    // Low-risk PR: touches shared low-hotspot file with small diff and no missing coupled files
    const lowRisk = calculatePrRisk({
      prFiles: [{ path: 'src/db.js', additions: 10, deletions: 2 }],
      fileStats,
      coChanges,
    });
    assert.ok(lowRisk.riskScore < 35);
    assert.equal(lowRisk.riskLevel, 'low');

    // Medium-risk PR: touches single-owner README.md with moderate diff (0 hotspot, 100% single-owner = 25 + diff)
    const medRisk = calculatePrRisk({
      prFiles: [{ path: 'README.md', additions: 350, deletions: 50 }],
      fileStats,
      coChanges,
    });
    assert.ok(medRisk.riskScore >= 35 && medRisk.riskScore <= 65);
    assert.equal(medRisk.riskLevel, 'medium');
  });

  it('persists FileStat, CoChange, Repository metrics, and PullRequest risk via MongoDB models', async () => {
    const ref = new Date('2026-06-01T00:00:00Z');
    const commits = makeSmallRepoCommits(ref);
    const repoId = new mongoose.Types.ObjectId();

    let savedStats = [];
    let savedCoChanges = [];
    let savedRepoMetrics = null;
    let savedPr = null;

    Commit.find = () => ({ lean: async () => commits });
    FileStat.deleteMany = async () => ({ deletedCount: 0 });
    FileStat.insertMany = async (docs) => {
      savedStats = docs;
      return docs;
    };
    CoChange.deleteMany = async () => ({ deletedCount: 0 });
    CoChange.insertMany = async (docs) => {
      savedCoChanges = docs;
      return docs;
    };
    Repository.findByIdAndUpdate = async (_id, update) => {
      savedRepoMetrics = update.$set;
      return savedRepoMetrics;
    };

    const summary = await computeRepoAnalytics(repoId, { referenceDate: ref });
    assert.equal(summary.fileCount, savedStats.length);
    assert.equal(summary.coChangeCount, 1);
    assert.equal(savedCoChanges.length, 1);
    assert.equal(savedRepoMetrics.busFactor, 1);

    FileStat.find = () => ({ lean: async () => savedStats });
    CoChange.find = () => ({ lean: async () => savedCoChanges });
    PullRequest.findOneAndUpdate = async (_filter, update) => {
      savedPr = update.$set;
      return savedPr;
    };

    const prResult = await evaluateAndSavePrRisk(repoId, {
      number: 17,
      title: 'Update OAuth validation',
      author: 'alice',
      files: [{ path: 'src/auth.js', additions: 420, deletions: 100 }],
    });

    assert.equal(savedPr.number, 17);
    assert.equal(prResult.riskLevel, 'high');
    assert.ok(savedPr.riskScore > 65);
    assert.ok(savedPr.reasons.length >= 3);
  });
});
