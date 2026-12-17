import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import {
  maskMongoUri,
  sanitizeDbErrorMessage,
  validateMongoUri,
} from '../config/db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

/**
 * Classify MongoDB connection/query errors into diagnostic categories.
 */
export function classifyDbError(err) {
  const code = err?.code;
  const codeName = String(err?.codeName || '');
  const msg = String(err?.message || err || '');
  const combined = `${codeName} ${msg}`;

  if (
    /mongodb_uri is missing or invalid|invalid connection string|invalid scheme|placeholder/i.test(
      combined
    )
  ) {
    return 'bad URI format';
  }
  if (/tls|ssl|certificate|err_tls|tlsv1|self[- ]signed|unable to verify/i.test(combined)) {
    return 'TLS error';
  }
  if (
    code === 18 ||
    /AuthenticationFailed|authentication failed|bad auth|auth failed/i.test(combined)
  ) {
    return 'authentication failed (wrong user/password/authSource)';
  }
  if (
    code === 13 ||
    /Unauthorized|not authorized|requires authentication/i.test(combined)
  ) {
    return 'authorization failed (no read/readWrite on the database)';
  }
  if (/ENOTFOUND|EAI_AGAIN|querySrv ENOTFOUND|getaddrinfo/i.test(combined)) {
    return 'host unreachable (DNS)';
  }
  if (
    /ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|timed out|server selection timed out/i.test(
      combined
    )
  ) {
    return 'connection refused/timeout (firewall, IP allow-list, VPN)';
  }
  return 'connection failed';
}

export async function runDbCheck(rawUri = process.env.MONGODB_URI) {
  const trimmed = typeof rawUri === 'string' ? rawUri.trim() : '';

  if (!trimmed || /<[^>]+>/.test(trimmed) || !validateMongoUri(trimmed)) {
    const err = new Error('MONGODB_URI is missing, contains placeholders, or has an invalid URI format.');
    err.category = 'bad URI format';
    throw err;
  }

  const masked = maskMongoUri(trimmed);
  let conn = null;

  try {
    conn = await mongoose
      .createConnection(trimmed, {
        serverSelectionTimeoutMS: Number(process.env.DB_CONNECT_TIMEOUT_MS) || 10000,
        bufferCommands: false,
        autoIndex: false,
        autoCreate: false,
      })
      .asPromise();

    await conn.db.admin().ping();
    const databaseName = conn.db.databaseName;
    const collections = await conn.db.listCollections({}, { nameOnly: true }).toArray();
    const sortedNames = collections.map((c) => c.name).sort((a, b) => a.localeCompare(b));

    const counts = [];
    for (const name of sortedNames) {
      const count = await conn.db.collection(name).countDocuments({});
      counts.push({ name, count });
    }

    return {
      maskedUri: masked,
      databaseName,
      collectionCount: counts.length,
      collections: counts,
    };
  } catch (err) {
    err.category = classifyDbError(err);
    err.maskedUri = masked;
    throw err;
  } finally {
    if (conn) {
      await conn.close().catch(() => {});
    }
  }
}

const isDirectRun =
  process.argv[1] &&
  import.meta.url === `file:///${path.resolve(process.argv[1]).replace(/\\/g, '/')}`;

if (isDirectRun) {
  runDbCheck()
    .then((result) => {
      console.log(`[db:check] Connected (read-only) to ${result.maskedUri}`);
      console.log(`[db:check] Ping: OK | Database: ${result.databaseName}`);
      console.log(`[db:check] Collections (${result.collectionCount}):`);
      if (result.collections.length === 0) {
        console.log('  (none)');
      } else {
        for (const col of result.collections) {
          console.log(`  - ${col.name}: ${col.count} document(s)`);
        }
      }
      process.exit(0);
    })
    .catch((err) => {
      const category = err.category || classifyDbError(err);
      const masked = err.maskedUri || maskMongoUri(process.env.MONGODB_URI);
      console.error(`[db:check] FAILED (${category})${masked ? ` for ${masked}` : ''}`);
      console.error(`[db:check] Reason: ${sanitizeDbErrorMessage(err?.message || String(err))}`);
      process.exit(1);
    });
}
