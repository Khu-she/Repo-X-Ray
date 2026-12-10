import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { assertEnvVars, env } from './env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let memoryServer = null;

/**
 * Checks whether a MongoDB URI points to the local machine.
 * @param {string} uri
 * @returns {boolean}
 */
function isLocalMongoUri(uri) {
  return /^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(uri);
}

/**
 * Extracts port and database name from a local mongodb:// URI.
 * @param {string} uri
 */
function parseLocalUri(uri) {
  const parsed = new URL(uri);
  const port = parsed.port ? Number(parsed.port) : 27017;
  const dbName = parsed.pathname.replace(/^\//, '') || 'repo-xray';
  return { port, dbName };
}

/**
 * Connects Mongoose to MongoDB.
 * In development with a local URI, falls back to an embedded persistent
 * mongodb-memory-server instance if no system mongod service is running.
 * @returns {Promise<typeof mongoose>} Active Mongoose instance
 */
export async function connectDB() {
  assertEnvVars(['mongoUri']);

  // Fail fast rather than silently buffering queries when disconnected
  mongoose.set('strictQuery', true);

  const localDev = env.nodeEnv === 'development' && isLocalMongoUri(env.mongoUri);

  try {
    const conn = await mongoose.connect(env.mongoUri, {
      serverSelectionTimeoutMS: localDev ? 2000 : 10000,
    });
    console.log(`MongoDB connected: ${conn.connection.host}/${conn.connection.name}`);
    return conn;
  } catch (err) {
    if (!localDev) {
      throw err;
    }

    console.warn(
      `No external mongod running at ${env.mongoUri} (${err.message}). Starting embedded local MongoDB...`
    );

    const { MongoMemoryServer } = await import('mongodb-memory-server');
    const { port, dbName } = parseLocalUri(env.mongoUri);
    const dbPath = path.resolve(__dirname, '../../../.data/mongodb');
    fs.mkdirSync(dbPath, { recursive: true });

    memoryServer = await MongoMemoryServer.create({
      instance: {
        port,
        dbName,
        dbPath,
        storageEngine: 'wiredTiger',
      },
    });

    const uri = memoryServer.getUri(dbName);
    const conn = await mongoose.connect(uri);
    console.log(`Embedded local MongoDB connected: ${uri} (data dir: ${dbPath})`);
    return conn;
  }
}

/**
 * Gracefully closes the MongoDB connection (and embedded server if running).
 */
export async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    console.log('MongoDB disconnected.');
  }
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
    console.log('Embedded local MongoDB stopped.');
  }
}

/**
 * Returns a human-readable DB connection state for health checks.
 * @returns {'disconnected' | 'connected' | 'connecting' | 'disconnecting'}
 */
export function getDBStatus() {
  const states = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };
  return states[mongoose.connection.readyState] ?? 'disconnected';
}
