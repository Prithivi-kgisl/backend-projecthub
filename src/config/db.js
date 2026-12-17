import mongoose from 'mongoose';

let eventsRegistered = false;
let activeMaskedUri = '';

/**
 * Mask credentials in a MongoDB URI, leaving scheme, host(s) and db name visible.
 * Example: mongodb+srv://user:pass@cluster.mongodb.net/projecthub -> mongodb+srv://***@cluster.mongodb.net/projecthub
 */
export function maskMongoUri(rawUri) {
  if (!rawUri || typeof rawUri !== 'string') return '';
  const trimmed = rawUri.trim();
  const match = trimmed.match(/^(mongodb(?:\+srv)?:\/\/)([^/@\s]+@)?([^?\s]+)(\?.*)?$/i);
  if (!match) {
    return trimmed.replace(/(mongodb(?:\+srv)?:\/\/)[^@\s'"]+@/gi, '$1***@');
  }
  const [, scheme, auth, hostAndDb] = match;
  return `${scheme}${auth ? '***@' : ''}${hostAndDb}`;
}

/**
 * Scrub any inline MongoDB URI credentials from driver/Mongoose error messages.
 */
export function sanitizeDbErrorMessage(message = '') {
  if (typeof message !== 'string') return String(message);
  return message.replace(/(mongodb(?:\+srv)?:\/\/)[^@\s'"]+@/gi, '$1***@');
}

/**
 * Validate that MONGODB_URI is present and uses a valid mongodb:// or mongodb+srv:// host format.
 */
export function validateMongoUri(rawUri) {
  if (!rawUri || typeof rawUri !== 'string') return false;
  const trimmed = rawUri.trim();
  if (!/^mongodb(\+srv)?:\/\//i.test(trimmed)) return false;

  const withoutScheme = trimmed.replace(/^mongodb(\+srv)?:\/\//i, '');
  if (!withoutScheme || /\s/.test(withoutScheme)) return false;

  const atIdx = withoutScheme.lastIndexOf('@');
  const authorityAndPath = atIdx >= 0 ? withoutScheme.slice(atIdx + 1) : withoutScheme;
  const slashIdx = authorityAndPath.indexOf('/');
  const qIdx = authorityAndPath.indexOf('?');
  const endHostIdx =
    slashIdx >= 0 && qIdx >= 0
      ? Math.min(slashIdx, qIdx)
      : slashIdx >= 0
        ? slashIdx
        : qIdx >= 0
          ? qIdx
          : authorityAndPath.length;

  const hosts = authorityAndPath.slice(0, endHostIdx);
  if (!hosts || hosts.startsWith(',') || hosts.endsWith(',')) return false;

  return hosts.split(',').every((h) => /^[a-zA-Z0-9._-]+(:\d{1,5})?$/.test(h));
}

function registerConnectionEvents() {
  if (eventsRegistered) return;
  eventsRegistered = true;

  mongoose.connection.on('connected', () => {
    console.log(`[Database] Connected to MongoDB (${activeMaskedUri || 'masked'})`);
  });

  mongoose.connection.on('disconnected', () => {
    console.warn('[Database] MongoDB disconnected.');
  });

  mongoose.connection.on('reconnected', () => {
    console.log(`[Database] MongoDB reconnected (${activeMaskedUri || 'masked'}).`);
  });

  mongoose.connection.on('error', (err) => {
    console.error('[Database] MongoDB connection error:', sanitizeDbErrorMessage(err?.message || String(err)));
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const connectDB = async (options = {}) => {
  const rawUri = process.env.MONGODB_URI;

  if (!validateMongoUri(rawUri)) {
    const invalidErr = new Error('MONGODB_URI is missing or invalid. Set it in server/.env');
    console.error(`[Database] ${invalidErr.message}`);
    throw invalidErr;
  }

  const uri = rawUri.trim();
  activeMaskedUri = maskMongoUri(uri);
  registerConnectionEvents();

  const parsedRetries = Number(options.retries ?? process.env.DB_CONNECT_RETRIES ?? 3);
  const maxAttempts = Number.isFinite(parsedRetries) && parsedRetries >= 1 ? Math.floor(parsedRetries) : 3;

  const parsedDelay = Number(options.retryDelayMs ?? process.env.DB_CONNECT_RETRY_DELAY_MS ?? 1000);
  const baseDelayMs = Number.isFinite(parsedDelay) && parsedDelay >= 0 ? parsedDelay : 1000;

  const parsedTimeout = Number(options.serverSelectionTimeoutMS ?? process.env.DB_CONNECT_TIMEOUT_MS ?? 10000);
  const serverSelectionTimeoutMS = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : 10000;

  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await mongoose.connect(uri, {
        serverSelectionTimeoutMS,
        bufferCommands: false,
      });
      return mongoose.connection;
    } catch (err) {
      lastError = err;
      const safeReason = sanitizeDbErrorMessage(err?.message || String(err));
      console.warn(
        `[Database] Attempt ${attempt}/${maxAttempts} failed for ${activeMaskedUri}: ${safeReason}`
      );
      if (attempt < maxAttempts && baseDelayMs > 0) {
        await sleep(baseDelayMs * attempt);
      }
    }
  }

  const finalReason = sanitizeDbErrorMessage(lastError?.message || 'Unknown database connection error');
  console.error(
    `[Database] Fatal: Unable to connect to MongoDB (${activeMaskedUri}) after ${maxAttempts} attempt(s): ${finalReason}`
  );
  const fatalErr = new Error(`Database connection failed (${activeMaskedUri}): ${finalReason}`);
  throw fatalErr;
};

export const disconnectDB = async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
};
