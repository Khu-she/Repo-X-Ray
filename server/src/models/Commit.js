import mongoose from 'mongoose';

const commitFileSchema = new mongoose.Schema(
  {
    path: {
      type: String,
      required: true,
    },
    additions: {
      type: Number,
      min: 0,
      default: 0,
    },
    deletions: {
      type: Number,
      min: 0,
      default: 0,
    },
    status: {
      type: String,
      enum: ['added', 'modified', 'removed', 'renamed', 'changed', 'copied'],
      default: 'modified',
    },
  },
  { _id: false }
);

/**
 * Git commit mined from a repository's history.
 */
const commitSchema = new mongoose.Schema(
  {
    repoId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Repository',
      required: true,
    },
    sha: {
      type: String,
      required: true,
      trim: true,
    },
    author: {
      type: String,
      required: true,
      trim: true,
    },
    authorEmail: {
      type: String,
      default: '',
      trim: true,
    },
    message: {
      type: String,
      required: true,
    },
    date: {
      type: Date,
      required: true,
    },
    files: {
      type: [commitFileSchema],
      default: [],
    },
    isBugfix: {
      type: Boolean,
      default: false,
    },
  },
  {
    versionKey: false,
  }
);

// Unique commit SHA per repository + fast chronological queries
commitSchema.index({ repoId: 1, sha: 1 }, { unique: true });
commitSchema.index({ repoId: 1, date: -1 });

export const Commit = mongoose.model('Commit', commitSchema);
