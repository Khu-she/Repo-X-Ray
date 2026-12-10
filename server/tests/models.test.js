import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  User,
  Repository,
  Commit,
  FileStat,
  CoChange,
  PullRequest,
} from '../src/models/index.js';

const fakeId = () => new mongoose.Types.ObjectId();

describe('Mongoose Models & Indexes', () => {
  it('validates User schema and hides encryptedAccessToken by default', () => {
    const user = new User({
      githubId: '12345',
      username: 'octocat',
      avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
      encryptedAccessToken: 'iv:tag:cipher',
    });

    assert.equal(user.validateSync(), undefined);
    assert.equal(User.schema.path('encryptedAccessToken').options.select, false);
  });

  it('populates Repository fullName and enforces syncStatus/syncProgress constraints', () => {
    const repo = new Repository({
      owner: 'facebook',
      name: 'react',
      userId: fakeId(),
    });

    assert.equal(repo.validateSync(), undefined);
    assert.equal(repo.fullName, 'facebook/react');
    assert.equal(repo.syncStatus, 'idle');
    assert.equal(repo.syncProgress, 0);

    const invalid = new Repository({
      owner: 'facebook',
      name: 'react',
      userId: fakeId(),
      syncStatus: 'unknown',
      syncProgress: 120,
    });
    const err = invalid.validateSync();
    assert.ok(err.errors.syncStatus);
    assert.ok(err.errors.syncProgress);
  });

  it('validates Commit schema and enforces repoId + sha unique index', () => {
    const commit = new Commit({
      repoId: fakeId(),
      sha: 'abc123def',
      author: 'Ada Lovelace',
      authorEmail: 'ada@example.com',
      message: 'fix: handle null edge case',
      date: new Date(),
      files: [{ path: 'src/index.js', additions: 10, deletions: 2, status: 'modified' }],
      isBugfix: true,
    });

    assert.equal(commit.validateSync(), undefined);

    const indexes = Commit.schema.indexes();
    assert.ok(
      indexes.some(([fields, opts]) => fields.repoId === 1 && fields.sha === 1 && opts.unique)
    );
  });

  it('validates FileStat schema and enforces repoId + path unique index', () => {
    const stat = new FileStat({
      repoId: fakeId(),
      path: 'src/app.js',
      commitCount: 12,
      bugfixCount: 3,
      churn: 240,
      authors: [{ name: 'Ada Lovelace', commits: 10 }],
      topAuthorShare: 0.83,
      hotspotScore: 76.5,
      isSingleOwner: true,
    });

    assert.equal(stat.validateSync(), undefined);

    const indexes = FileStat.schema.indexes();
    assert.ok(
      indexes.some(([fields, opts]) => fields.repoId === 1 && fields.path === 1 && opts.unique)
    );
  });

  it('validates CoChange schema and enforces repoId + coupling index', () => {
    const pair = new CoChange({
      repoId: fakeId(),
      fileA: 'src/a.js',
      fileB: 'src/b.js',
      coChangeCount: 6,
      coupling: 0.75,
    });

    assert.equal(pair.validateSync(), undefined);

    const indexes = CoChange.schema.indexes();
    assert.ok(indexes.some(([fields]) => fields.repoId === 1 && fields.coupling === -1));
  });

  it('defaults PullRequest riskScore and riskLevel to null until analyzed', () => {
    const pr = new PullRequest({
      repoId: fakeId(),
      number: 42,
      title: 'Refactor auth middleware',
      author: 'octocat',
      filesChanged: ['src/middleware/auth.js'],
    });

    assert.equal(pr.validateSync(), undefined);
    assert.equal(pr.riskScore, null);
    assert.equal(pr.riskLevel, null);

    const analyzed = new PullRequest({
      repoId: fakeId(),
      number: 43,
      title: 'High risk change',
      author: 'octocat',
      riskScore: 81,
      riskLevel: 'high',
      reasons: ['Touches top hotspot'],
    });
    assert.equal(analyzed.validateSync(), undefined);

    const badLevel = new PullRequest({
      repoId: fakeId(),
      number: 44,
      title: 'Bad level',
      author: 'octocat',
      riskLevel: 'critical',
    });
    assert.ok(badLevel.validateSync().errors.riskLevel);
  });
});
