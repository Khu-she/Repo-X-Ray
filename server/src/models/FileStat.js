import mongoose from 'mongoose';

const fileAuthorSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
    },
    commits: {
      type: Number,
      min: 0,
      required: true,
    },
  },
  { _id: false }
);

/**
 * Aggregated per-file analytics: hotspot score, churn, bugfix count, and bus-factor ownership.
 */
const fileStatSchema = new mongoose.Schema(
  {
    repoId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Repository',
      required: true,
    },
    path: {
      type: String,
      required: true,
      trim: true,
    },
    commitCount: {
      type: Number,
      min: 0,
      default: 0,
    },
    bugfixCount: {
      type: Number,
      min: 0,
      default: 0,
    },
    churn: {
      type: Number,
      min: 0,
      default: 0,
    },
    authors: {
      type: [fileAuthorSchema],
      default: [],
    },
    topAuthorShare: {
      type: Number,
      min: 0,
      max: 1,
      default: 0,
    },
    hotspotScore: {
      type: Number,
      min: 0,
      max: 100,
      default: 0,
    },
    isSingleOwner: {
      type: Boolean,
      default: false,
    },
  },
  {
    versionKey: false,
  }
);

// Fast per-file lookup and hotspot ranking within a repository
fileStatSchema.index({ repoId: 1, path: 1 }, { unique: true });
fileStatSchema.index({ repoId: 1, hotspotScore: -1 });

export const FileStat = mongoose.model('FileStat', fileStatSchema);
