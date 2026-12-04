import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Force-load isolated test environment variables before anything else
dotenv.config({ path: path.resolve(__dirname, '../../.env.test'), override: true });
process.env.NODE_ENV = 'test';
process.env.MAILER_MODE = 'mock';
process.env.SMTP_HOST = '';
process.env.SMTP_USER = '';

/**
 * Safety guard: abort immediately if MONGODB_URI points to anything
 * other than an explicit `_test` database or mongodb-memory-server instance.
 */
export function assertTestDatabase(uri) {
  if (!uri || typeof uri !== 'string') {
    throw new Error('[TEST DB GUARD] MONGODB_URI is missing. Aborting test run.');
  }
  const cleanUri = uri.split('?')[0];
  const dbName = cleanUri.substring(cleanUri.lastIndexOf('/') + 1);
  const isMemoryUri = uri.includes('127.0.0.1') || uri.includes('localhost');
  if (!dbName.endsWith('_test')) {
    throw new Error(
      `[TEST DB GUARD] Refusing to run against non-test database "${dbName}" (${cleanUri}). Database name MUST end in "_test".`
    );
  }
  if (!isMemoryUri) {
    throw new Error(
      `[TEST DB GUARD] Refusing to connect to remote database host (${cleanUri}). Tests must use local mongodb-memory-server.`
    );
  }
}

assertTestDatabase(process.env.MONGODB_URI);

let mongoServer;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create({
    instance: {
      dbName: 'projecthub_test',
    },
  });
  const memUri = mongoServer.getUri('projecthub_test');
  assertTestDatabase(memUri);
  process.env.MONGODB_URI = memUri;

  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(memUri);
  }
});

afterAll(async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  }
  if (mongoServer) {
    await mongoServer.stop();
  }
});

export async function resetDb() {
  if (mongoose.connection.readyState === 0) return;
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
}
