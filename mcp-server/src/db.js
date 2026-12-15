import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load mcp-server/.env if present, otherwise fall back to server/.env
const localEnvPath = path.resolve(__dirname, '../.env');
const serverEnvPath = path.resolve(__dirname, '../../server/.env');
if (fs.existsSync(localEnvPath)) {
  dotenv.config({ path: localEnvPath });
} else if (fs.existsSync(serverEnvPath)) {
  dotenv.config({ path: serverEnvPath });
}

const DEFAULT_MONGO_URI = 'mongodb://127.0.0.1:27017/repo-xray';

/**
 * Connects the MCP server to the shared MongoDB database.
 * Logs strictly to stderr so stdout remains clean for JSON-RPC stdio transport.
 */
export async function connectMcpDB() {
  const uri = process.env.MONGO_URI || DEFAULT_MONGO_URI;
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  console.error(`[repo-xray-mcp] Connected to MongoDB (${mongoose.connection.name})`);
}

export async function disconnectMcpDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
