import mongoose from 'mongoose';

/**
 * Cached Pull Request metadata and risk assessment.
 * Unanalyzed PRs retain null for riskScore and riskLevel until evaluated.
 */
const pullRequestSchema = new mongoose.Schema(
  {
    repoId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Repository',
      required: true,
    },
    number: {
      type: Number,
      required: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    author: {
      type: String,
      required: true,
      trim: true,
    },
    filesChanged: {
      type: [String],
      default: [],
    },
    riskScore: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },
    riskLevel: {
      type: String,
      enum: ['low', 'medium', 'high', null],
      default: null,
    },
    reasons: {
      type: [String],
      default: [],
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

pullRequestSchema.index({ repoId: 1, number: 1 }, { unique: true });

export const PullRequest = mongoose.model('PullRequest', pullRequestSchema);
