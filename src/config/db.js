import mongoose from 'mongoose';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mongoMemoryServer = null;

export const connectDB = async () => {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/projecthub';
  
  try {
    // Attempt standard connection with 10s timeout for Atlas (or 2s for local)
    const timeoutMs = uri.includes('mongodb+srv') ? 10000 : 2000;
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: timeoutMs,
    });
    console.log(`[Database] Connected successfully to MongoDB at ${mongoose.connection.host}`);
    await autoSeedIfNeeded();
    return;
  } catch (err) {
    console.warn(`[Database] Direct connection to ${uri} failed (${err.message}). Starting embedded MongoMemoryServer...`);
    
    try {
      const downloadDir = path.resolve(__dirname, '../../.mongo-bin');
      process.env.MONGOMS_DOWNLOAD_DIR = downloadDir;
      process.env.MONGOMS_DISABLE_POSTINSTALL = '1';

      if (!mongoMemoryServer) {
        const { MongoMemoryServer } = await import('mongodb-memory-server');
        mongoMemoryServer = await MongoMemoryServer.create({
          instance: {
            dbName: 'projecthub',
          },
          binary: {
            downloadDir: downloadDir,
            version: '7.0.14',
          }
        });
      }

      const memoryUri = mongoMemoryServer.getUri();
      await mongoose.connect(memoryUri);
      console.log(`[Database] Connected to embedded MongoDB successfully at ${memoryUri}`);

      await autoSeedIfNeeded();
    } catch (memErr) {
      console.error('[Database] Fatal: Unable to initialize embedded MongoDB:', memErr.message);
      throw memErr;
    }
  }
};

const autoSeedIfNeeded = async () => {
  try {
    const { User } = await import('../models/User.js');
    const userCount = await User.countDocuments();
    if (userCount === 0) {
      console.log('[Database] Database is empty. Auto-seeding 50 demo employees, projects, and departments...');
      const { seedDatabase } = await import('../database/seed.js');
      await seedDatabase({ disconnectOnFinish: false });
      console.log('[Database] Auto-seeding completed successfully.');
    }
  } catch (seedErr) {
    console.warn('[Database] Auto-seed check notice:', seedErr.message);
  }
};

export const disconnectDB = async () => {
  await mongoose.disconnect();
  if (mongoMemoryServer) {
    await mongoMemoryServer.stop();
    mongoMemoryServer = null;
  }
};
