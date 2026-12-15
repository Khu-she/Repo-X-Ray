import mongoose from 'mongoose';

// Read-only Mongoose models pointing to the same collections populated by server/

const repositorySchema = new mongoose.Schema(
  {
    owner: String,
    name: String,
    fullName: String,
    userId: mongoose.Schema.Types.ObjectId,
    defaultBranch: String,
    lastSyncedAt: Date,
    syncStatus: String,
    syncProgress: Number,
    busFactor: Number,
    healthScore: Number,
  },
  { collection: 'repositories', versionKey: false }
);

const commitSchema = new mongoose.Schema(
  {
    repoId: mongoose.Schema.Types.ObjectId,
    sha: String,
    author: String,
    message: String,
    date: Date,
    isBugfix: Boolean,
  },
  { collection: 'commits', versionKey: false }
);

const fileStatSchema = new mongoose.Schema(
  {
    repoId: mongoose.Schema.Types.ObjectId,
    path: String,
    commitCount: Number,
    bugfixCount: Number,
    churn: Number,
    authors: [{ name: String, commits: Number, _id: false }],
    topAuthorShare: Number,
    hotspotScore: Number,
    isSingleOwner: Boolean,
  },
  { collection: 'filestats', versionKey: false }
);

const coChangeSchema = new mongoose.Schema(
  {
    repoId: mongoose.Schema.Types.ObjectId,
    fileA: String,
    fileB: String,
    coChangeCount: Number,
    coupling: Number,
  },
  { collection: 'cochanges', versionKey: false }
);

const pullRequestSchema = new mongoose.Schema(
  {
    repoId: mongoose.Schema.Types.ObjectId,
    number: Number,
    title: String,
    author: String,
    filesChanged: [String],
    riskScore: Number,
    riskLevel: String,
    reasons: [String],
  },
  { collection: 'pullrequests', versionKey: false }
);

export const Repository = mongoose.model('Repository', repositorySchema);
export const Commit = mongoose.model('Commit', commitSchema);
export const FileStat = mongoose.model('FileStat', fileStatSchema);
export const CoChange = mongoose.model('CoChange', coChangeSchema);
export const PullRequest = mongoose.model('PullRequest', pullRequestSchema);
