import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

// Resolve server/.env reliably regardless of whether node is invoked from repo root or server/
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_URL: z.string().url().default('http://localhost:5173'),
  MONGO_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/repo-xray'),
  GITHUB_CLIENT_ID: z.string().optional().default(''),
  GITHUB_CLIENT_SECRET: z.string().optional().default(''),
  GITHUB_CALLBACK_URL: z
    .string()
    .url()
    .default('http://localhost:5000/api/auth/github/callback'),
  JWT_SECRET: z.string().optional().default(''),
  TOKEN_ENCRYPTION_KEY: z.string().optional().default(''),
  WEBHOOK_SECRET: z.string().optional().default(''),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().min(1).default('gemini-2.5-flash'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

/**
 * Centralized, validated application configuration.
 */
export const env = {
  nodeEnv: parsed.data.NODE_ENV,
  port: parsed.data.PORT,
  clientUrl: parsed.data.CLIENT_URL,
  mongoUri: parsed.data.MONGO_URI,
  githubClientId: parsed.data.GITHUB_CLIENT_ID,
  githubClientSecret: parsed.data.GITHUB_CLIENT_SECRET,
  githubCallbackUrl: parsed.data.GITHUB_CALLBACK_URL,
  jwtSecret: parsed.data.JWT_SECRET,
  tokenEncryptionKey: parsed.data.TOKEN_ENCRYPTION_KEY,
  webhookSecret: parsed.data.WEBHOOK_SECRET,
  geminiApiKey: parsed.data.GEMINI_API_KEY,
  geminiModel: parsed.data.GEMINI_MODEL,
};

/**
 * Ensures required environment variables are present before starting services that depend on them.
 * @param {string[]} keys - Keys from `env` that must be non-empty.
 */
export function assertEnvVars(keys) {
  const missing = keys.filter((key) => !env[key]);
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(', ')}. Check server/.env.`
    );
  }
}
