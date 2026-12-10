import mongoose from 'mongoose';

/**
 * User authenticated via GitHub OAuth 2.0.
 * Stores the user's GitHub access token encrypted with AES-256-GCM.
 */
const userSchema = new mongoose.Schema(
  {
    githubId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    username: {
      type: String,
      required: true,
      trim: true,
    },
    avatarUrl: {
      type: String,
      default: '',
    },
    // Excluded from default queries to prevent accidental leakage in API responses
    encryptedAccessToken: {
      type: String,
      required: true,
      select: false,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    versionKey: false,
  }
);

export const User = mongoose.model('User', userSchema);
