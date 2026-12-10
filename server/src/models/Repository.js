import mongoose from 'mongoose';

/**
 * Connected GitHub repository being tracked and analyzed by Repo X-Ray.
 */
const repositorySchema = new mongoose.Schema(
  {
    owner: {
      type: String,
      required: true,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    // Convenience "owner/name" identifier used by REST & MCP lookups
    fullName: {
      type: String,
      trim: true,
      default() {
        return this.owner && this.name ? `${this.owner}/${this.name}` : undefined;
      },
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    defaultBranch: {
      type: String,
      default: 'main',
      trim: true,
    },
    webhookId: {
      type: Number,
      default: null,
    },
    lastSyncedAt: {
      type: Date,
      default: null,
    },
    syncStatus: {
      type: String,
      enum: ['idle', 'running', 'failed'],
      default: 'idle',
    },
    syncProgress: {
      type: Number,
      min: 0,
      max: 100,
      default: 0,
    },
    syncMessage: {
      type: String,
      default: '',
    },
    busFactor: {
      type: Number,
      min: 0,
      default: null,
    },
    healthScore: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// Keep fullName synchronized with owner and name
repositorySchema.pre('validate', function syncFullName(next) {
  if (this.owner && this.name) {
    this.fullName = `${this.owner}/${this.name}`;
  }
  next();
});

// Prevent a user from connecting the same repository twice
repositorySchema.index({ userId: 1, owner: 1, name: 1 }, { unique: true });
repositorySchema.index({ fullName: 1 });

export const Repository = mongoose.model('Repository', repositorySchema);
