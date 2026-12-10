import mongoose from 'mongoose';

/**
 * Temporal co-change coupling between two files (fileA < fileB lexicographically).
 */
const coChangeSchema = new mongoose.Schema(
  {
    repoId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Repository',
      required: true,
    },
    fileA: {
      type: String,
      required: true,
      trim: true,
    },
    fileB: {
      type: String,
      required: true,
      trim: true,
    },
    coChangeCount: {
      type: Number,
      required: true,
      min: 1,
    },
    coupling: {
      type: Number,
      required: true,
      min: 0,
      max: 1,
    },
  },
  {
    versionKey: false,
  }
);

// Unique canonical pair per repo + fast lookup sorted by coupling strength
coChangeSchema.index({ repoId: 1, fileA: 1, fileB: 1 }, { unique: true });
coChangeSchema.index({ repoId: 1, coupling: -1 });

export const CoChange = mongoose.model('CoChange', coChangeSchema);
