import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import net from 'node:net';
import pg from 'pg';
import { runner } from 'node-pg-migrate';
import bcrypt from 'bcryptjs';

/**
 * FIX-020 — Disposable smoke load test against a production Next.js server and
 * an isolated PostgreSQL 16 cluster. Never targets external hosts or real DBs.
 *
 * Usage:
 *   npm run build
 *   npm run load:test
 *
 * Optional env knobs:
 *   LOAD_CONCURRENCY (default 8)
 *   LOAD_REQUESTS    (default 160)
 */

if (!existsSync(resolve('.next/BUILD_ID'))) {
  console.error('Missing .next/BUILD_ID. Run "npm run build" before "npm run load:test".');
  process.exit(1);
}

const concurrency = Math.max(1, Number(process.env.LOAD_CONCURRENCY ?? 8));
const totalRequests = Math.max(concurrency, Number(process.env.LOAD_REQUESTS ?? 160));

const defaultPgBin = () => {
  if (process.platform === 'win32') return 'C:/Program Files/PostgreSQL/16/bin';
  if (process.platform === 'darwin') {
    for (const candidate of ['/opt/homebrew/opt/postgresql@16/bin', '/usr/local/opt/postgresql@16/bin']) {
      if (existsSync(candidate)) return candidate;
    }
  }
  return '/usr/lib/postgresql/16/bin';
};
const pgBin = process.env.HUB_TEST_PG_BIN ?? defaultPgBin();
const bin = name => join(pgBin, name + (process.platform === 'win32' ? '.exe' : ''));

function runPg(name, args) {
  const result = spawnSync(bin(name), args, {
    windowsHide: true,
    encoding: 'utf8',
    // Pin a valid locale: the macOS/Homebrew postmaster aborts startup
    // ("FATAL: postmaster became multithreaded") when the inherited locale
    // is empty/invalid, so initdb and pg_ctl must run under a valid C locale.
    env: { ...process.env, LC_ALL: 'C', LANG: 'C' },
    stdio: name === 'pg_ctl' ? 'ignore' : 'pipe',
    timeout: 60000,
  });
  if (result.status !== 0) {
    throw new Error(`${name} failed: ${result.stderr || result.error?.message || result.stdout}`);
  }
}

async function freePort() {
  return new Promise(resolvePort => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolvePort(port));
    });
  });
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function summarize(name, records, elapsedMs) {
  const sorted = records.map(r => r.ms).sort((a, b) => a - b);
  const statuses = {};
  let serverErrors = 0;
  let transportErrors = 0;
  for (const r of records) {
    const key = r.error ? 'ERR' : String(r.status);
    statuses[key] = (statuses[key] ?? 0) + 1;
    if (r.error) transportErrors += 1;
    else if (r.status >= 500) serverErrors += 1;
  }
  const rps = elapsedMs > 0 ? Number(((records.length / elapsedMs) * 1000).toFixed(2)) : 0;
  return {
    name,
    count: records.length,
    throughputRps: rps,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: sorted.length ? Number(sorted[sorted.length - 1].toFixed(2)) : 0,
    statuses,
    serverErrors,
    transportErrors,
  };
}

const root = resolve('.test-db');
await mkdir(root, { recursive: true });
const runId = randomUUID();
const runDir = join(root, `load-${runId}`);
await mkdir(runDir);
await writeFile(join(runDir, 'DISPOSABLE.json'), JSON.stringify({ runId, purpose: 'hub load test' }));

const pgPort = await freePort();
const dataDir = join(runDir, 'data');
runPg('initdb', ['-D', dataDir, '-U', 'hub_test', '--auth=trust', '--encoding=UTF8', '--no-locale']);

let pgStarted = false;
try {
  runPg('pg_ctl', ['-D', dataDir, '-l', join(runDir, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${pgPort}`, '-w', 'start']);
  pgStarted = true;

  const adminClient = new pg.Client({ connectionString: `postgresql://hub_test@127.0.0.1:${pgPort}/postgres` });
  await adminClient.connect();
  const identity = (await adminClient.query("SELECT current_user AS role, current_setting('data_directory') AS directory")).rows[0];
  if (identity.role !== 'hub_test' || await realpath(identity.directory) !== await realpath(dataDir)) {
    throw new Error('Disposable cluster identity mismatch');
  }
  const database = 'hub_load_' + runId.replaceAll('-', '');
  await adminClient.query(`CREATE DATABASE ${database}`);
  await adminClient.end();

  const databaseUrl = `postgresql://hub_test@127.0.0.1:${pgPort}/${database}`;
  await runner({ databaseUrl, dir: resolve('migrations'), direction: 'up', migrationsTable: 'pgmigrations', log: () => {} });

  // Seed minimal synthetic fixtures for realistic GET + authenticated POST load.
  const seedClient = new pg.Client({ connectionString: databaseUrl });
  await seedClient.connect();
  const passwordHash = await bcrypt.hash('load-test-fixture-only', 10);
  await seedClient.query(
    "INSERT INTO admins(email, password_hash, role) VALUES ('load@example.invalid', $1, 'super_admin')",
    [passwordHash],
  );
  await seedClient.query(
    `INSERT INTO categories(name, slug) VALUES ('Load Category', 'load-category')`,
  );
  await seedClient.query(
    `INSERT INTO wallpapers(name, content_type, is_sponsor, public_id, original_url, thumbnail_url, publication_state)
     VALUES ('Load Wallpaper', 'wallpaper', false, 'load/w1', 'https://example.invalid/w1.png', 'https://example.invalid/w1t.png', 'published')`,
  );
  await seedClient.query(
    `INSERT INTO books(title, is_story, is_active, publication_state, published_on, sort_order, story_body)
     VALUES ('Load Story', true, true, 'published', current_date, 1, 'Synthetic load-test story body.')`,
  );
  await seedClient.end();

  const httpPort = await freePort();
  const origin = `http://127.0.0.1:${httpPort}`;
  const serverEnv = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    JWT_SECRET: randomUUID() + randomUUID(),
    CLOUDINARY_API_KEY: '',
    CLOUDINARY_API_SECRET: '',
    CLOUDINARY_CLOUD_NAME: '',
    CDN_UPLOAD_URL: '',
    CDN_UPLOAD_SECRET: '',
    CDN_DELETE_URL: '',
    NODE_ENV: 'production',
  };

  const server = spawn(
    process.execPath,
    [resolve('node_modules/next/dist/bin/next'), 'start', '-p', String(httpPort), '-H', '127.0.0.1'],
    { windowsHide: true, stdio: 'ignore', env: serverEnv },
  );
  let serverExited = false;
  server.on('exit', () => { serverExited = true; });
  const serverClosed = new Promise(done => server.on('exit', done));

  try {
    let ready = false;
    for (let attempt = 0; attempt < 100 && !serverExited; attempt += 1) {
      try {
        const res = await fetch(`${origin}/api/health`);
        ready = res.ok;
      } catch {
        // Server still booting
      }
      if (ready) break;
      await new Promise(done => setTimeout(done, 100));
    }
    if (!ready || serverExited) throw new Error('Production Next.js server failed to become healthy');

    const loginRes = await fetch(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'load@example.invalid', password: 'load-test-fixture-only' }),
    });
    if (!loginRes.ok) throw new Error(`Load-test login failed with status ${loginRes.status}`);
    const { token } = await loginRes.json();

    const getPaths = [
      '/api/health',
      '/api/v1/wallpapers?cursor=&limit=20',
      '/api/v1/wallpaper-categories',
      '/api/v1/stories?cursor=&limit=10',
      '/api/v1/books',
    ];

    let nextIndex = 0;
    const getRecords = [];
    const postRecords = [];
    const suiteStarted = performance.now();

    async function worker(workerId) {
      const clientIp = `10.99.0.${(workerId % 200) + 1}`;
      while (true) {
        const idx = nextIndex;
        nextIndex += 1;
        if (idx >= totalRequests) break;

        // Every 8th request performs an authenticated admin POST; others exercise public GETs.
        const isPost = idx % 8 === 7;
        const started = performance.now();
        try {
          if (isPost) {
            const res = await fetch(`${origin}/api/admin/quotes`, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                kind: 'original_reflection',
                text: `Synthetic load-test quote #${idx} for concurrency benchmarking.`,
                locale: 'en',
                attribution: 'Load test fixture',
                theme: 'Trust',
              }),
            });
            await res.arrayBuffer();
            postRecords.push({ status: res.status, ms: performance.now() - started });
          } else {
            const path = getPaths[idx % getPaths.length];
            const res = await fetch(`${origin}${path}`, {
              headers: { 'x-forwarded-for': clientIp },
            });
            await res.arrayBuffer();
            getRecords.push({ status: res.status, ms: performance.now() - started });
          }
        } catch (err) {
          const target = isPost ? postRecords : getRecords;
          target.push({ error: String(err), ms: performance.now() - started });
        }
      }
    }

    await Promise.all(Array.from({ length: concurrency }, (_, i) => worker(i)));
    const elapsedMs = performance.now() - suiteStarted;

    const healthAfter = await (await fetch(`${origin}/api/health`)).json();
    const overall = summarize('all', [...getRecords, ...postRecords], elapsedMs);
    const report = {
      config: { concurrency, totalRequests, elapsedMs: Number(elapsedMs.toFixed(1)) },
      overall,
      get: summarize('GET', getRecords, elapsedMs),
      post: summarize('POST', postRecords, elapsedMs),
      healthAfter: {
        status: healthAfter.status,
        db: healthAfter.db,
        dbPool: healthAfter.dbPool,
        metrics: healthAfter.metrics,
      },
    };

    console.log('\n── FIX-020 Load Test Summary ──');
    console.log(JSON.stringify(report, null, 2));

    if (overall.serverErrors > 0 || overall.transportErrors > 0) {
      throw new Error(`Load test observed errors: serverErrors=${overall.serverErrors}, transportErrors=${overall.transportErrors}`);
    }
  } finally {
    if (!serverExited) server.kill();
    await serverClosed;
  }
} finally {
  const marker = JSON.parse(await readFile(join(runDir, 'DISPOSABLE.json'), 'utf8'));
  if (marker.runId !== runId) throw new Error('Refusing cleanup: marker mismatch');
  if (pgStarted) runPg('pg_ctl', ['-D', dataDir, '-m', 'fast', '-w', 'stop']);
  console.log(`Disposable load-test database stopped. Evidence: .test-db/load-${runId}`);
}
