import fs from 'fs';
import os from 'os';
import path from 'path';
import net from 'net';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import request from 'supertest';
import { resetDb } from './setup.js';
import { getTestApp, resetEmailCalls } from './testApp.js';
import { seedFiveRoleFixtures } from './factories.js';
import {
  maskMongoUri,
  sanitizeDbErrorMessage,
  validateMongoUri,
} from '../../src/config/db.js';
import { createOrUpdateAdmin } from '../../src/database/createAdmin.js';
import { classifyDbError } from '../../src/database/dbCheck.js';
import { User } from '../../src/models/User.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '../..');
const SERVER_SRC = path.join(SERVER_ROOT, 'src');

const app = await getTestApp();

function walkJsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkJsFiles(full));
    } else if (/\.(js|mjs|cjs)$/i.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function runNodeScript(scriptPath, { env = {}, args = [], cwd = os.tmpdir(), timeoutMs = 15000 } = {}) {
  return new Promise((resolve) => {
    const mergedEnv = { ...process.env, ...env };
    for (const [k, v] of Object.entries(mergedEnv)) {
      if (v === undefined) delete mergedEnv[k];
    }
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd,
      env: mergedEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({ code: -1, timedOut: true, stdout, stderr });
    }, timeoutMs);

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, timedOut: false, stdout, stderr });
    });
  });
}

function isPortListening(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const sock = net.createConnection({ port, host });
    sock.setTimeout(300);
    sock.on('connect', () => {
      sock.destroy();
      resolve(true);
    });
    sock.on('error', () => {
      sock.destroy();
      resolve(false);
    });
    sock.on('timeout', () => {
      sock.destroy();
      resolve(false);
    });
  });
}

describe('Real MongoDB Requirement & Runtime Guards (DB)', () => {
  let ctx;

  beforeAll(async () => {
    await resetDb();
    resetEmailCalls();
    ctx = await seedFiveRoleFixtures(app);
  });

  it('DB-GUARD-001 @smoke server/src must not import or contain mongodb-memory-server fallback', () => {
    const files = walkJsFiles(SERVER_SRC);
    expect(files.length).toBeGreaterThan(5);

    const offending = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (
        /mongodb-memory-server/i.test(content) ||
        /MongoMemoryServer/.test(content) ||
        /embedded\s+mongo/i.test(content)
      ) {
        offending.push(path.relative(SERVER_ROOT, file));
      }
    }

    expect(offending).toEqual([]);
  });

  it('DB-GUARD-002 masks credentials and validates MONGODB_URI formats strictly', () => {
    expect(
      maskMongoUri('mongodb+srv://alice:SuperSecret99@cluster0.example.mongodb.net/projecthub?retryWrites=true')
    ).toBe('mongodb+srv://***@cluster0.example.mongodb.net/projecthub');
    expect(maskMongoUri('mongodb://bob:Pass123!@10.0.0.5:27017/projecthub')).toBe(
      'mongodb://***@10.0.0.5:27017/projecthub'
    );
    expect(
      sanitizeDbErrorMessage('connect fail mongodb+srv://alice:SuperSecret99@cluster.mongodb.net/db')
    ).not.toContain('SuperSecret99');

    expect(validateMongoUri('mongodb+srv://user:pass@cluster0.mongodb.net/projecthub')).toBe(true);
    expect(validateMongoUri('mongodb://127.0.0.1:27017/projecthub')).toBe(true);
    expect(validateMongoUri('')).toBe(false);
    expect(validateMongoUri(undefined)).toBe(false);
    expect(validateMongoUri('http://localhost:27017/projecthub')).toBe(false);
    expect(validateMongoUri('mongodb://')).toBe(false);
    expect(validateMongoUri('mongodb:///projecthub')).toBe(false);
    expect(validateMongoUri('mongodb://user:pass@/projecthub')).toBe(false);
  });

  it('DB-GUARD-003 server startup fails fast (non-zero, port never opens, credentials masked) for missing/malformed/unreachable MONGODB_URI', async () => {
    const serverEntry = path.join(SERVER_ROOT, 'server.js');
    const testPort = 59876;

    // 1. Missing MONGODB_URI
    const missingRun = await runNodeScript(serverEntry, {
      env: { MONGODB_URI: undefined, PORT: String(testPort) },
    });
    expect(missingRun.timedOut).toBe(false);
    expect(missingRun.code).toBe(1);
    expect(`${missingRun.stdout}\n${missingRun.stderr}`).toContain('MONGODB_URI is missing or invalid');
    expect(await isPortListening(testPort)).toBe(false);

    // 2. Malformed MONGODB_URI
    const badRun = await runNodeScript(serverEntry, {
      env: { PORT: String(testPort), MONGODB_URI: 'http://not-mongo:27017/db' },
    });
    expect(badRun.timedOut).toBe(false);
    expect(badRun.code).toBe(1);
    expect(`${badRun.stdout}\n${badRun.stderr}`).toContain('MONGODB_URI is missing or invalid');
    expect(await isPortListening(testPort)).toBe(false);

    // 3. Unreachable MongoDB URI with credentials (must mask password/user)
    const unreachableRun = await runNodeScript(serverEntry, {
      env: {
        PORT: String(testPort),
        MONGODB_URI: 'mongodb://secretUser:MyTopSecretPass123@127.0.0.1:59877/projecthub_unreachable',
        DB_CONNECT_RETRIES: '2',
        DB_CONNECT_RETRY_DELAY_MS: '50',
        DB_CONNECT_TIMEOUT_MS: '200',
      },
    });
    expect(unreachableRun.timedOut).toBe(false);
    expect(unreachableRun.code).toBe(1);
    const logs = `${unreachableRun.stdout}\n${unreachableRun.stderr}`;
    expect(logs).toContain('mongodb://***@127.0.0.1:59877/projecthub_unreachable');
    expect(logs).not.toContain('MyTopSecretPass123');
    expect(logs).not.toContain('secretUser');
    expect(await isPortListening(testPort)).toBe(false);
  });

  it('DB-GUARD-004 @smoke disconnected runtime DB returns 503 for /api routes and db:"disconnected" on /api/v1/health, recovering after reconnect', async () => {
    const activeUri = process.env.MONGODB_URI;
    try {
      // Connected baseline
      const healthyBefore = await request(app).get('/api/v1/health');
      expect(healthyBefore.status).toBe(200);
      expect(healthyBefore.body.db).toBe('connected');

      // Disconnect Mongoose to simulate runtime outage
      await mongoose.disconnect();

      const healthDown = await request(app).get('/api/v1/health');
      expect(healthDown.status).toBe(200);
      expect(healthDown.body.db).toBe('disconnected');

      const projectsDown = await request(app)
        .get('/api/v1/projects')
        .set('Authorization', `Bearer ${ctx.tokens.admin}`);
      expect(projectsDown.status).toBe(503);
      expect(projectsDown.body).toEqual({
        success: false,
        message: 'Database unavailable. Please try again shortly.',
      });

      const loginDown = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'a@b.com', password: 'password123' });
      expect(loginDown.status).toBe(503);
    } finally {
      if (mongoose.connection.readyState !== 1) {
        await mongoose.connect(activeUri);
      }
    }

    // Recovered after reconnect
    const healthAfter = await request(app).get('/api/v1/health');
    expect(healthAfter.status).toBe(200);
    expect(healthAfter.body.db).toBe('connected');

    const projectsAfter = await request(app)
      .get('/api/v1/projects')
      .set('Authorization', `Bearer ${ctx.tokens.admin}`);
    expect(projectsAfter.status).toBe(200);
  });

  it('DB-GUARD-005 create-admin CLI creates/updates Super Admin without logging password; seed:demo enforces NODE_ENV and --confirm', async () => {
    const createAdminScript = path.join(SERVER_ROOT, 'src/database/createAdmin.js');
    const seedScript = path.join(SERVER_ROOT, 'src/database/seed.js');
    const adminPassword = 'UltraSecretAdminPassword!99';

    // 1. CLI create-admin succeeds against test MONGODB_URI and never prints password
    const cliRun = await runNodeScript(createAdminScript, {
      env: {
        MONGODB_URI: process.env.MONGODB_URI,
        ADMIN_EMAIL: 'cli.superadmin@test.local',
        ADMIN_NAME: 'CLI Super Admin',
        ADMIN_PASSWORD: adminPassword,
      },
    });
    expect(cliRun.code).toBe(0);
    const cliOut = `${cliRun.stdout}\n${cliRun.stderr}`;
    expect(cliOut).toContain('cli.superadmin@test.local');
    expect(cliOut).not.toContain(adminPassword);

    // 2. Idempotent second invocation updates without duplicating
    const second = await createOrUpdateAdmin({
      email: 'cli.superadmin@test.local',
      name: 'CLI Super Admin Updated',
      password: adminPassword,
    });
    expect(second.action).toBe('updated');
    const count = await User.countDocuments({ email: 'cli.superadmin@test.local' });
    expect(count).toBe(1);

    // 3. seed:demo refuses without --confirm
    const noConfirm = await runNodeScript(seedScript, {
      env: { NODE_ENV: 'development', MONGODB_URI: process.env.MONGODB_URI },
      args: [],
    });
    expect(noConfirm.code).toBe(1);
    expect(`${noConfirm.stdout}\n${noConfirm.stderr}`).toContain('--confirm');

    // 4. seed:demo refuses in NODE_ENV=production even with --confirm
    const prodRun = await runNodeScript(seedScript, {
      env: { NODE_ENV: 'production', MONGODB_URI: process.env.MONGODB_URI },
      args: ['--confirm'],
    });
    expect(prodRun.code).toBe(1);
    expect(`${prodRun.stdout}\n${prodRun.stderr}`).toContain('NODE_ENV=production');
  });

  it('DB-GUARD-006 db:check connects read-only to print db/collections, classifies errors, and rejects placeholder URIs', async () => {
    expect(classifyDbError(new Error('getaddrinfo ENOTFOUND db.internal'))).toBe(
      'host unreachable (DNS)'
    );
    expect(classifyDbError(new Error('connect ECONNREFUSED 10.0.0.5:27017'))).toBe(
      'connection refused/timeout (firewall, IP allow-list, VPN)'
    );
    expect(classifyDbError({ code: 18, message: 'Authentication failed.' })).toBe(
      'authentication failed (wrong user/password/authSource)'
    );
    expect(classifyDbError({ code: 13, message: 'not authorized on db to execute command' })).toBe(
      'authorization failed (no read/readWrite on the database)'
    );
    expect(classifyDbError(new Error('ERR_TLS_CERT_ALTNAME_INVALID'))).toBe('TLS error');

    const dbCheckScript = path.join(SERVER_ROOT, 'src/database/dbCheck.js');

    // Placeholder URI rejected before network attempt
    const placeholderRun = await runNodeScript(dbCheckScript, {
      env: {
        MONGODB_URI:
          'mongodb://<DB_USER>:<ENCODED_PASSWORD>@<DB_HOST>:<DB_PORT>/<DB_NAME>?authSource=<AUTH_DB>',
      },
    });
    expect(placeholderRun.code).toBe(1);
    expect(`${placeholderRun.stdout}\n${placeholderRun.stderr}`).toContain('bad URI format');

    // Read-only check against active test DB succeeds and writes nothing
    const beforeUsers = await User.countDocuments({});
    const okRun = await runNodeScript(dbCheckScript, {
      env: { MONGODB_URI: process.env.MONGODB_URI },
    });
    expect(okRun.code).toBe(0);
    expect(okRun.stdout).toContain('Ping: OK | Database: projecthub_test');
    expect(okRun.stdout).toContain('users:');
    expect(await User.countDocuments({})).toBe(beforeUsers);
  });
});
