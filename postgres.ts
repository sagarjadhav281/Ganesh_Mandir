import 'dotenv/config';
import crypto from 'crypto';
import type { Express, Request } from 'express';
import pg from 'pg';
import { normalizePavtiPrefix } from './src/utils/helpers.js';
import { localFallbackStore } from './localFallbackStore.js';

const { Pool } = pg;

const DEFAULT_NEON_POOLED_URL =
  'postgresql://neondb_owner:npg_f2ToRGQEtK9b@ep-wild-band-a1c1wj1m-pooler.ap-southeast-1.aws.neon.tech/neondb?channel_binding=require&sslmode=require';
const DEFAULT_NEON_DIRECT_URL =
  'postgresql://neondb_owner:npg_f2ToRGQEtK9b@ep-wild-band-a1c1wj1m.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';

export function resolvePostgresConnectionConfig() {
  const rawUrl = (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.POSTGRES_URL_NON_POOLING ||
    DEFAULT_NEON_POOLED_URL
  ).trim();

  const useSsl =
    rawUrl.includes('sslmode=require') ||
    rawUrl.includes('.neon.tech') ||
    process.env.NODE_ENV === 'production';

  let cleanConnectionString = rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (useSsl) {
      parsed.searchParams.delete('sslmode');
      parsed.searchParams.delete('channel_binding');
    }
    cleanConnectionString = parsed.toString();
  } catch {
    cleanConnectionString = rawUrl;
  }

  return {
    connectionString: cleanConnectionString,
    directConnectionString: (
      process.env.DATABASE_URL_UNPOOLED ||
      process.env.POSTGRES_URL_NON_POOLING ||
      DEFAULT_NEON_DIRECT_URL
    ).trim(),
    ssl: useSsl ? { rejectUnauthorized: false } : undefined,
  };
}

const pgConfig = resolvePostgresConnectionConfig();
const pool = new Pool({
  connectionString: pgConfig.connectionString,
  ssl: pgConfig.ssl,
  max: 10,
  idleTimeoutMillis: 20_000,
  connectionTimeoutMillis: 15_000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10_000,
});
pool.on('error', (err: unknown) => {
  console.error('Unexpected error on idle PostgreSQL pool client:', err);
});

let initialized: Promise<void> | null = null;

// Short-lived in-memory read & session caches to avoid keeping serverless PostgreSQL
// (e.g. Neon free tier) awake continuously and to cut redundant read queries by >95%.
// Any write/transaction immediately clears the document cache to preserve read-after-write consistency.
const DOC_CACHE_TTL_MS = 30_000;
const SESSION_CACHE_TTL_MS = 15_000;
const docReadCache = new Map<string, { value: unknown; expiresAt: number }>();
const lastLiveReadCache = new Map<string, unknown>();
const sessionCache = new Map<
  string,
  { user: { id: string; username: string; email: string; created_at: unknown } | null; expiresAt: number }
>();

function getCachedRead<T>(key: string): { hit: true; value: T } | { hit: false } {
  const entry = docReadCache.get(key);
  if (!entry) return { hit: false };
  if (Date.now() > entry.expiresAt) {
    docReadCache.delete(key);
    return { hit: false };
  }
  return { hit: true, value: entry.value as T };
}

function setCachedRead(key: string, value: unknown) {
  docReadCache.set(key, { value, expiresAt: Date.now() + DOC_CACHE_TTL_MS });
  lastLiveReadCache.set(key, value);
}

function getFallbackOrLastLive<T>(key: string, fallback: () => T): T {
  if (lastLiveReadCache.has(key)) {
    return lastLiveReadCache.get(key) as T;
  }
  return fallback();
}

export function invalidateDocumentCache() {
  docReadCache.clear();
}

function invalidateSessionCache(tokenHash?: string) {
  if (tokenHash) {
    sessionCache.delete(tokenHash);
  } else {
    sessionCache.clear();
  }
}

const PG_TRANSIENT_COOLDOWN_MS = 15_000;
const PG_QUOTA_COOLDOWN_MS = 60_000;
let pgUnavailableUntil = 0;

function isPgQuotaError(error: unknown): boolean {
  const err = error as { code?: string; message?: string } | null;
  return String(err?.code || '') === '53000' || /exceeded the quota/i.test(String(err?.message || ''));
}

function isPgConnectivityOrQuotaError(error: unknown): boolean {
  const err = error as { code?: string; message?: string } | null;
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return (
    code === '53000' ||
    code === '53300' ||
    code === '57P01' ||
    code === '57P03' ||
    code === '08001' ||
    code === '08003' ||
    code === '08004' ||
    code === '08006' ||
    code === '08P01' ||
    code === 'ECONNREFUSED' ||
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    code === 'ENOTFOUND' ||
    code === 'ETIMEDOUT' ||
    /exceeded the quota|connection terminated|client has encountered a connection error|socket hang up|timeout expired|connect ECONN|remaining connection slots|cannot connect now/i.test(
      msg
    )
  );
}

function isPgTransientRetryableError(error: unknown): boolean {
  return isPgConnectivityOrQuotaError(error) && !isPgQuotaError(error);
}

function markPostgresUnavailable(error: unknown) {
  const wasAvailable = Date.now() >= pgUnavailableUntil;
  const cooldown = isPgQuotaError(error) ? PG_QUOTA_COOLDOWN_MS : PG_TRANSIENT_COOLDOWN_MS;
  pgUnavailableUntil = Date.now() + cooldown;
  initialized = null;
  if (wasAvailable) {
    console.warn(
      'PostgreSQL unavailable; serving requests from fallback store:',
      (error as { message?: string })?.message || String(error)
    );
  }
}

async function pgQueryWithRetry(text: string, values?: unknown[]) {
  try {
    return await pool.query(text, values);
  } catch (error) {
    if (isPgTransientRetryableError(error)) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      return await pool.query(text, values);
    }
    throw error;
  }
}

async function ensurePostgresReady(): Promise<boolean> {
  if (Date.now() < pgUnavailableUntil) {
    return false;
  }
  try {
    await initPostgres();
    return true;
  } catch (error) {
    if (isPgTransientRetryableError(error)) {
      // Retry once after brief delay (e.g. Neon waking up from scale-to-zero)
      initialized = null;
      await new Promise((resolve) => setTimeout(resolve, 400));
      try {
        await initPostgres();
        return true;
      } catch (retryError) {
        if (isPgConnectivityOrQuotaError(retryError)) {
          markPostgresUnavailable(retryError);
          return false;
        }
        throw retryError;
      }
    }
    if (isPgConnectivityOrQuotaError(error)) {
      markPostgresUnavailable(error);
      return false;
    }
    throw error;
  }
}

const DOMAIN_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS mandal_config (document_id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS donation_submissions (document_id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS donation_tracking (document_id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS payment_proofs (document_id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS public_donations (document_id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS verified_utrs (document_id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS receipt_counters (document_id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS expenses (document_id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS audit_logs (document_id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS feedback (document_id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS queue_metrics (document_id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE INDEX IF NOT EXISTS donation_submissions_status_idx ON donation_submissions ((data->>'status'));
CREATE INDEX IF NOT EXISTS donation_submissions_created_idx ON donation_submissions ((data->>'createdAt'));
CREATE INDEX IF NOT EXISTS donation_tracking_submission_idx ON donation_tracking ((data->>'submissionId'));
CREATE INDEX IF NOT EXISTS public_donations_pavti_idx ON public_donations ((data->>'pavtiNumber'));
CREATE INDEX IF NOT EXISTS public_donations_created_idx ON public_donations ((data->>'createdAt'));
CREATE INDEX IF NOT EXISTS verified_utrs_reference_idx ON verified_utrs ((data->>'utrReference'));
CREATE INDEX IF NOT EXISTS expenses_status_idx ON expenses ((data->>'status'));
CREATE INDEX IF NOT EXISTS expenses_created_idx ON expenses ((data->>'createdAt'));
CREATE INDEX IF NOT EXISTS audit_logs_submission_idx ON audit_logs ((data->>'submissionId'));
CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs ((data->>'createdAt'));
CREATE INDEX IF NOT EXISTS feedback_status_idx ON feedback ((data->>'status'));
CREATE OR REPLACE FUNCTION sync_app_document_domain_table() RETURNS TRIGGER AS $$
DECLARE source_collection TEXT := COALESCE(NEW.collection,OLD.collection); target_table TEXT;
BEGIN
target_table := CASE source_collection WHEN 'mandalConfig' THEN 'mandal_config' WHEN 'donationSubmissions' THEN 'donation_submissions' WHEN 'donationTracking' THEN 'donation_tracking' WHEN 'paymentProofs' THEN 'payment_proofs' WHEN 'publicDonations' THEN 'public_donations' WHEN 'verifiedUtrs' THEN 'verified_utrs' WHEN 'receiptCounters' THEN 'receipt_counters' WHEN 'expenses' THEN 'expenses' WHEN 'auditLogs' THEN 'audit_logs' WHEN 'feedback' THEN 'feedback' WHEN 'queueMetrics' THEN 'queue_metrics' ELSE NULL END;
IF target_table IS NULL THEN RETURN COALESCE(NEW,OLD); END IF;
IF TG_OP='DELETE' THEN EXECUTE format('DELETE FROM %I WHERE document_id=$1',target_table) USING OLD.id; RETURN OLD; END IF;
EXECUTE format('INSERT INTO %I(document_id,data,created_at,updated_at) VALUES($1,$2,$3,$4) ON CONFLICT(document_id) DO UPDATE SET data=EXCLUDED.data,updated_at=EXCLUDED.updated_at',target_table) USING NEW.id,NEW.data,NEW.created_at,NEW.updated_at;
RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS app_documents_domain_sync ON app_documents;
CREATE TRIGGER app_documents_domain_sync AFTER INSERT OR UPDATE OR DELETE ON app_documents FOR EACH ROW EXECUTE FUNCTION sync_app_document_domain_table();
`;

const INITIAL_SEED_DOCUMENTS: Array<{ collection: string; id: string; data: Record<string, unknown> }> = [
  {
    collection: 'mandalConfig',
    id: 'main',
    data: {
      mandalNameMr: 'अखिल साईनाथनगर विकास मित्र मंडळ',
      mandalNameEn: 'Akhil Sainathnager Vikas Mitra Mandal',
      regNumber: 'PUNE/ASVMM/2026/01',
      addressMr: 'साईनाथनगर, वडगाव शेरी, पुणे - ४११०१४',
      addressEn: 'Sainathnagar, Wadgaon Sheri, Pune - 411014',
      festivalYear: '२०२६',
      upiId: 'asvmm.pune@sbi',
      treasurerName: 'श्री. सागर जाधव (अधिकृत खजिनदार)',
      helplinePhone: '9822012345',
      cashCollectors: 'सागर जाधव, राहुल कुलकर्णी, अमित पाटील',
      donationPurposes:
        'Ganesh Utsav, Granthraj Dnyaneshwari Parayan, Tulsi Vivah, Kakda Aarti',
      updatedAt: '2026-09-01T08:00:00.000Z',
    },
  },
  {
    collection: 'queueMetrics',
    id: 'main',
    data: {
      pendingUpiAmount: 0,
      pendingUpiCount: 0,
      outstandingPledgesAmount: 0,
      outstandingPledgesCount: 0,
      updatedAt: '2026-09-01T08:00:00.000Z',
    },
  },
  {
    collection: 'receiptCounters',
    id: '2026',
    data: {
      year: '2026',
      lastSeq: 1000,
      updatedBy: 'ynXkw20n8wdlXG8QjttHw8Mw05q2',
      updatedAt: '2026-09-01T08:00:00.000Z',
    },
  },
];

function requireDatabaseUrl() {
  if (!pgConfig.connectionString) {
    throw new Error('DATABASE_URL is required for PostgreSQL persistence.');
  }
}

export function initPostgres() {
  if (!initialized) {
    initialized = (async () => {
      requireDatabaseUrl();
      // Fast-path: if core tables already exist, skip DDL (especially DROP/CREATE TRIGGER)
      // to prevent ACCESS EXCLUSIVE lock contention and speed up serverless cold starts.
      const existingCheck = await pool.query(
        `SELECT to_regclass('public.app_documents') AS docs, to_regclass('public.admin_users') AS admins, to_regclass('public.private_proofs') AS proofs`
      );
      const existing = existingCheck.rows[0];
      if (existing?.docs && existing?.admins && existing?.proofs) {
        return;
      }

      await pool.query(`
        CREATE TABLE IF NOT EXISTS app_documents (
          collection TEXT NOT NULL,
          id TEXT NOT NULL,
          data JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (collection, id)
        );
        CREATE INDEX IF NOT EXISTS app_documents_collection_updated_idx ON app_documents(collection, updated_at DESC);
        CREATE TABLE IF NOT EXISTS private_proofs (
          proof_id TEXT PRIMARY KEY,
          purpose TEXT NOT NULL CHECK (purpose IN ('upi_screenshot','expense_bill')),
          storage_path TEXT NOT NULL UNIQUE,
          file_name TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          sha256_hash TEXT NOT NULL,
          data BYTEA NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS admin_users (
          id TEXT PRIMARY KEY,
          username TEXT NOT NULL UNIQUE,
          email TEXT NOT NULL UNIQUE,
          password_salt TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS admin_sessions (
          token_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await pool.query(DOMAIN_SCHEMA_SQL);

      for (const docItem of INITIAL_SEED_DOCUMENTS) {
        await pool.query(
          `INSERT INTO app_documents(collection, id, data) VALUES($1, $2, $3::jsonb) ON CONFLICT (collection, id) DO NOTHING`,
          [docItem.collection, docItem.id, JSON.stringify(docItem.data)]
        );
      }

      const password = process.env.ADMIN_INITIAL_PASSWORD;
      if (password && password.length >= 8) {
        const salt = crypto.randomBytes(16).toString('hex');
        const hash = crypto.scryptSync(password, salt, 64).toString('hex');
        await pool.query(
          `INSERT INTO admin_users(id,username,email,password_salt,password_hash)
           VALUES($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`,
          [
            process.env.ADMIN_ID || 'ynXkw20n8wdlXG8QjttHw8Mw05q2',
            'mandaladmin',
            process.env.ADMIN_EMAIL || 'jadhavsagar281@gmail.com',
            salt,
            hash,
          ]
        );
      }
    })().catch((err) => {
      initialized = null;
      throw err;
    });
  }
  return initialized;
}

function tokenFrom(req: Request) {
  return String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
}

export async function verifyPostgresSession(req: Request) {
  const token = tokenFrom(req);
  if (!token) return null;
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const cached = sessionCache.get(hash);
  if (cached && Date.now() <= cached.expiresAt) {
    return cached.user;
  }
  const pgReady = await ensurePostgresReady();
  if (!pgReady) {
    const fallbackUser = localFallbackStore.verifySessionToken(token);
    sessionCache.set(hash, { user: fallbackUser, expiresAt: Date.now() + SESSION_CACHE_TTL_MS });
    return fallbackUser;
  }
  try {
    const result = await pgQueryWithRetry(
      `SELECT u.id,u.username,u.email,s.created_at FROM admin_sessions s JOIN admin_users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>NOW()`,
      [hash]
    );
    const user = result.rows[0] || null;
    sessionCache.set(hash, { user, expiresAt: Date.now() + SESSION_CACHE_TTL_MS });
    return user;
  } catch (error) {
    if (isPgConnectivityOrQuotaError(error)) {
      markPostgresUnavailable(error);
      return localFallbackStore.verifySessionToken(token);
    }
    throw error;
  }
}

export async function verifyPostgresBearer(authorization?: string) {
  const token = String(authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return { authorized: false, error: 'Missing administrator session.' };
  const pgReady = await ensurePostgresReady();
  if (!pgReady) {
    const user = localFallbackStore.verifySessionToken(token);
    return user
      ? {
          authorized: true,
          uid: user.id,
          email: user.email,
          provider: 'password',
          authTime: Math.floor(new Date(user.created_at).getTime() / 1000),
        }
      : { authorized: false, error: 'Administrator session expired or invalid.' };
  }
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  try {
    const result = await pool.query(
      `SELECT u.id,u.email,s.created_at FROM admin_sessions s JOIN admin_users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>NOW()`,
      [hash]
    );
    const user = result.rows[0];
    return user
      ? {
          authorized: true,
          uid: user.id,
          email: user.email,
          provider: 'password',
          authTime: Math.floor(new Date(user.created_at).getTime() / 1000),
        }
      : { authorized: false, error: 'Administrator session expired or invalid.' };
  } catch (error) {
    if (isPgConnectivityOrQuotaError(error)) {
      markPostgresUnavailable(error);
      const user = localFallbackStore.verifySessionToken(token);
      return user
        ? {
            authorized: true,
            uid: user.id,
            email: user.email,
            provider: 'password',
            authTime: Math.floor(new Date(user.created_at).getTime() / 1000),
          }
        : { authorized: false, error: 'Administrator session expired or invalid.' };
    }
    throw error;
  }
}

const publicRead = new Set(['mandalConfig', 'publicDonations', 'expenses', 'queueMetrics', 'donationTracking']);
const publicWrite = new Set(['donationSubmissions', 'donationTracking', 'paymentProofs', 'feedback']);

export function registerPostgresRoutes(app: Express) {
  app.post('/api/auth/login', async (req, res, next) => {
    try {
      const username = String(req.body?.username || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      if (!(await ensurePostgresReady())) {
        const outcome = localFallbackStore.loginAdmin(username, password);
        return void res.status(outcome.status).json(outcome.body);
      }
      const configuredEmail = String(process.env.ADMIN_EMAIL || 'jadhavsagar281@gmail.com').trim().toLowerCase();
      const configuredAdminId = String(process.env.ADMIN_ID || 'ynXkw20n8wdlXG8QjttHw8Mw05q2').trim();

      let found = await pool.query(
        'SELECT * FROM admin_users WHERE lower(username)=$1 OR lower(email)=$1',
        [username]
      );
      let user = found.rows[0];

      // First-time administrator password setup on initial login if no admin_users row exists yet
      if (!user && (username === 'mandaladmin' || username === configuredEmail)) {
        const existingAny = await pool.query('SELECT COUNT(*)::int AS cnt FROM admin_users');
        if ((existingAny.rows[0]?.cnt ?? 0) === 0) {
          if (password.length < 8) {
            return void res.status(400).json({
              code: 'auth/weak-password',
              error: 'Initial administrator password must be at least 8 characters long.',
            });
          }
          const salt = crypto.randomBytes(16).toString('hex');
          const hash = crypto.scryptSync(password, salt, 64).toString('hex');
          await pool.query(
            `INSERT INTO admin_users(id,username,email,password_salt,password_hash)
             VALUES($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`,
            [configuredAdminId, 'mandaladmin', configuredEmail, salt, hash]
          );
          found = await pool.query(
            'SELECT * FROM admin_users WHERE lower(username)=$1 OR lower(email)=$1',
            [username]
          );
          user = found.rows[0];
        }
      }

      if (!user) {
        return void res.status(401).json({
          code: 'auth/invalid-credential',
          error: 'Invalid administrator credentials.',
        });
      }

      const actual = crypto.scryptSync(password, user.password_salt, 64);
      const expected = Buffer.from(user.password_hash, 'hex');
      if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
        return void res.status(401).json({
          code: 'auth/invalid-credential',
          error: 'Invalid administrator credentials.',
        });
      }

      const token = crypto.randomBytes(32).toString('base64url');
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      await pool.query(
        `INSERT INTO admin_sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 hour')`,
        [tokenHash, user.id]
      );
      const authTime = Math.floor(Date.now() / 1000);
      res.json({
        token,
        user: {
          uid: user.id,
          email: user.email,
          displayName: 'Mandal Administrator',
          authTime,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/auth/me', async (req, res, next) => {
    try {
      const user = await verifyPostgresSession(req);
      res.json({
        user: user
          ? {
              uid: user.id,
              email: user.email,
              displayName: 'Mandal Administrator',
              authTime: Math.floor(new Date(user.created_at).getTime() / 1000),
            }
          : null,
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/logout', async (req, res, next) => {
    try {
      const token = tokenFrom(req);
      if (token) {
        const hash = crypto.createHash('sha256').update(token).digest('hex');
        invalidateSessionCache(hash);
        if (!(await ensurePostgresReady())) {
          localFallbackStore.logoutSession(token);
        } else {
          await pool.query('DELETE FROM admin_sessions WHERE token_hash=$1', [hash]);
        }
      }
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.put('/api/auth/password', async (req, res, next) => {
    try {
      const user = await verifyPostgresSession(req);
      if (!user) return void res.status(403).json({ error: 'Administrator session required.' });
      const password = String(req.body?.password || '');
      if (password.length < 8) {
        return void res.status(400).json({ error: 'Password must be at least 8 characters.' });
      }
      if (!(await ensurePostgresReady())) {
        localFallbackStore.updateAdminPassword(user.id, password);
        invalidateSessionCache();
        return void res.json({ ok: true });
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = crypto.scryptSync(password, salt, 64).toString('hex');
      await pool.query(
        'UPDATE admin_users SET password_salt=$1,password_hash=$2,updated_at=NOW() WHERE id=$3',
        [salt, hash, user.id]
      );
      invalidateSessionCache();
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/documents/:collection', async (req, res, next) => {
    try {
      const colName = req.params.collection;
      if (!publicRead.has(colName)) {
        const admin = await verifyPostgresSession(req);
        if (!admin) {
          return void res.status(403).json({ error: 'Forbidden' });
        }
      }
      const cacheKey = `col:${colName}`;
      const cached = getCachedRead<Array<{ id: string; data: unknown }>>(cacheKey);
      if (cached.hit) {
        return void res.json({ documents: cached.value });
      }
      if (!(await ensurePostgresReady())) {
        const docs = getFallbackOrLastLive(cacheKey, () =>
          localFallbackStore
            .listDocuments(colName)
            .map((row) => ({ id: row.id, data: row.data }))
        );
        return void res.json({ documents: docs });
      }
      const result = await pgQueryWithRetry(
        'SELECT id,data FROM app_documents WHERE collection=$1 ORDER BY updated_at DESC',
        [colName]
      );
      setCachedRead(cacheKey, result.rows);
      res.json({ documents: result.rows });
    } catch (error) {
      if (isPgConnectivityOrQuotaError(error)) {
        markPostgresUnavailable(error);
        const cacheKey = `col:${req.params.collection}`;
        const docs = getFallbackOrLastLive(cacheKey, () =>
          localFallbackStore
            .listDocuments(req.params.collection)
            .map((row) => ({ id: row.id, data: row.data }))
        );
        return void res.json({ documents: docs });
      }
      next(error);
    }
  });

  app.get('/api/tracking/search', async (req, res, next) => {
    try {
      const toAsciiDigits = (str: string) =>
        str.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));

      const rawRefInput = toAsciiDigits(String(req.query.ref || ''))
        .trim()
        .replace(/^#+/, '')
        .trim()
        .toLowerCase();
      const rawPhoneDigits = toAsciiDigits(String(req.query.phone || '')).replace(/\D/g, '');
      const phone10 = rawPhoneDigits.length >= 10 ? rawPhoneDigits.slice(-10) : rawPhoneDigits;

      if (!rawRefInput && !rawPhoneDigits) {
        return void res.json({ tracking: null, matches: [] });
      }

      let subRows: any[];
      let pubRows: any[];
      let trackRows: any[];

      if (!(await ensurePostgresReady())) {
        subRows = localFallbackStore.listDocuments('donationSubmissions');
        pubRows = localFallbackStore.listDocuments('publicDonations');
        trackRows = localFallbackStore.listDocuments('donationTracking');
      } else {
        try {
          const [subResult, pubResult, trackResult] = await Promise.all([
            pgQueryWithRetry(
              `SELECT id, data, created_at, updated_at FROM app_documents WHERE collection = 'donationSubmissions' ORDER BY updated_at DESC`
            ),
            pgQueryWithRetry(
              `SELECT id, data, created_at, updated_at FROM app_documents WHERE collection = 'publicDonations' ORDER BY updated_at DESC`
            ),
            pgQueryWithRetry(
              `SELECT id, data, created_at, updated_at FROM app_documents WHERE collection = 'donationTracking' ORDER BY updated_at DESC`
            ),
          ]);
          subRows = subResult.rows;
          pubRows = pubResult.rows;
          trackRows = trackResult.rows;
        } catch (error) {
          if (isPgConnectivityOrQuotaError(error)) {
            markPostgresUnavailable(error);
            subRows = localFallbackStore.listDocuments('donationSubmissions');
            pubRows = localFallbackStore.listDocuments('publicDonations');
            trackRows = localFallbackStore.listDocuments('donationTracking');
          } else {
            throw error;
          }
        }
      }

      const subResult = { rows: subRows };
      const pubResult = { rows: pubRows };
      const trackResult = { rows: trackRows };

      // Map of pavtiNumber (lowercase) -> publicDonations row id
      const pubByPavti = new Map<string, { id: string; data: any }>();
      const pubById = new Map<string, { id: string; data: any }>();
      for (const row of pubResult.rows) {
        pubById.set(String(row.id), row);
        const pNo = String(row.data?.pavtiNumber || '').trim().toLowerCase();
        if (pNo && !pubByPavti.has(pNo)) {
          pubByPavti.set(pNo, row);
        }
      }

      const matchesRef = (data: any, id: string): number => {
        if (!rawRefInput) return 0;
        const utr = toAsciiDigits(String(data?.utrReference || '')).trim().toLowerCase();
        const pavti = toAsciiDigits(String(data?.pavtiNumber || ''))
          .trim()
          .replace(/^#+/, '')
          .toLowerCase();
        const docId = toAsciiDigits(String(id || '')).trim().toLowerCase();
        const donor = String(data?.donorName || '').trim().toLowerCase();

        if (pavti === rawRefInput || utr === rawRefInput || docId === rawRefInput) {
          return 100; // exact match
        }
        if (pavti.endsWith(`-${rawRefInput}`) || docId.endsWith(`_${rawRefInput}`)) {
          return 90; // exact sequence suffix match like "1015" -> "ASVMM-2026-1015"
        }
        if (
          rawRefInput.length >= 3 &&
          (pavti.includes(rawRefInput) ||
            utr.includes(rawRefInput) ||
            docId.includes(rawRefInput) ||
            donor.includes(rawRefInput))
        ) {
          return 70;
        }
        return 0;
      };

      const matchesPhone = (data: any): number => {
        if (!rawPhoneDigits) return 0;
        const digits = toAsciiDigits(String(data?.phone || '')).replace(/\D/g, '');
        if (!digits) return 0;
        if (digits === rawPhoneDigits) return 100;
        if (digits.length >= 10 && phone10.length === 10 && digits.slice(-10) === phone10) {
          return 100;
        }
        if (rawPhoneDigits.length >= 6 && digits.endsWith(rawPhoneDigits)) {
          return 80;
        }
        return 0;
      };

      const buildTrackingFromSub = (row: any) => {
        const sub = row.data || {};
        const pavtiStr = String(sub.pavtiNumber || '').trim();
        const linkedPub =
          pubById.get(`pub_${row.id}`) ||
          (pavtiStr ? pubByPavti.get(pavtiStr.toLowerCase()) : undefined);

        const rawStatus = String(sub.status || '').trim();
        const isCounterOrVerified =
          rawStatus === 'verified' ||
          Boolean(linkedPub) ||
          String(row.id || '').startsWith('counter_') ||
          String(sub.utrReference || '').toUpperCase() === 'COUNTER-VERIFIED' ||
          pavtiStr.toUpperCase().startsWith('ASVMM-');

        const normalizedStatus = isCounterOrVerified
          ? 'verified'
          : rawStatus === 'rejected' || rawStatus === 'clarification_requested'
          ? rawStatus
          : 'pending_verification';

        const utrStr = String(sub.utrReference || '').trim();
        const isNumericUtr = /^\d{8,}$/.test(utrStr);
        const utrMasked = isNumericUtr
          ? `${'*'.repeat(Math.max(0, utrStr.length - 4))}${utrStr.slice(-4)}`
          : utrStr || pavtiStr;

        return {
          trackingTokenHash: String(sub.trackingTokenHash || ''),
          submissionId: String(row.id),
          pavtiNumber: pavtiStr || String(linkedPub?.data?.pavtiNumber || ''),
          donorName: String(sub.donorName || linkedPub?.data?.donorName || ''),
          donationPurpose: String(sub.donationPurpose || linkedPub?.data?.donationPurpose || ''),
          donationDate: String(sub.donationDate || linkedPub?.data?.donationDate || ''),
          amount: Number(sub.amount ?? linkedPub?.data?.amount ?? 0),
          allocPooja: Number(sub.allocPooja ?? linkedPub?.data?.allocPooja ?? 0),
          allocPrasad: Number(sub.allocPrasad ?? linkedPub?.data?.allocPrasad ?? 0),
          allocCultural: Number(sub.allocCultural ?? linkedPub?.data?.allocCultural ?? 0),
          allocMandap: Number(sub.allocMandap ?? linkedPub?.data?.allocMandap ?? 0),
          allocMiravnuk: Number(sub.allocMiravnuk ?? linkedPub?.data?.allocMiravnuk ?? 0),
          miravnukSubType: String(sub.miravnukSubType || linkedPub?.data?.miravnukSubType || ''),
          utrMasked,
          status: normalizedStatus,
          adminNote: String(sub.adminNote || ''),
          verifiedBy: String(sub.verifiedBy || linkedPub?.data?.verifiedBy || ''),
          publicDonationId: linkedPub
            ? String(linkedPub.id)
            : normalizedStatus === 'verified'
            ? `pub_${row.id}`
            : '',
          createdAt: sub.createdAt || row.created_at,
          updatedAt: sub.updatedAt || row.updated_at,
        };
      };

      const scoredMatches: Array<{ score: number; record: any }> = [];
      const seenKeys = new Set<string>();

      for (const row of subResult.rows) {
        const refScore = matchesRef(row.data, row.id);
        const phoneScore = matchesPhone(row.data);

        let score = 0;
        if (rawRefInput && rawPhoneDigits) {
          if (refScore > 0 && phoneScore > 0) score = refScore + phoneScore + 50;
          else if (refScore > 0) score = refScore;
          else if (phoneScore > 0) score = phoneScore;
        } else if (rawRefInput) {
          score = refScore;
        } else if (rawPhoneDigits) {
          score = phoneScore;
        }

        if (score > 0) {
          const built = buildTrackingFromSub(row);
          const key = built.pavtiNumber || built.submissionId;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            scoredMatches.push({ score, record: built });
          }
        }
      }

      for (const row of pubResult.rows) {
        const refScore = matchesRef(row.data, row.id);
        const phoneScore = matchesPhone(row.data);

        let score = 0;
        if (rawRefInput && rawPhoneDigits) {
          if (refScore > 0 && phoneScore > 0) score = refScore + phoneScore + 50;
          else if (refScore > 0) score = refScore;
          else if (phoneScore > 0) score = phoneScore;
        } else if (rawRefInput) {
          score = refScore;
        } else if (rawPhoneDigits) {
          score = phoneScore;
        }

        if (score > 0) {
          const pub = row.data || {};
          const key = String(pub.pavtiNumber || row.id);
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            scoredMatches.push({
              score,
              record: {
                trackingTokenHash: '',
                submissionId: String(row.id).replace(/^pub_/, ''),
                pavtiNumber: String(pub.pavtiNumber || ''),
                donorName: String(pub.donorName || ''),
                donationPurpose: String(pub.donationPurpose || ''),
                donationDate: String(pub.donationDate || ''),
                amount: Number(pub.amount || 0),
                allocPooja: Number(pub.allocPooja || 0),
                allocPrasad: Number(pub.allocPrasad || 0),
                allocCultural: Number(pub.allocCultural || 0),
                allocMandap: Number(pub.allocMandap || 0),
                allocMiravnuk: Number(pub.allocMiravnuk || 0),
                miravnukSubType: String(pub.miravnukSubType || ''),
                utrMasked: String(pub.pavtiNumber || ''),
                status: 'verified',
                adminNote: '',
                verifiedBy: String(pub.verifiedBy || ''),
                publicDonationId: String(row.id),
                createdAt: pub.createdAt || row.created_at,
                updatedAt: row.updated_at,
              },
            });
          }
        }
      }

      if (rawRefInput && scoredMatches.length === 0) {
        for (const row of trackResult.rows) {
          const refScore = matchesRef(row.data, row.id);
          if (refScore > 0) {
            scoredMatches.push({
              score: refScore,
              record: {
                ...(row.data || {}),
                trackingTokenHash: row.id,
              },
            });
          }
        }
      }

      scoredMatches.sort((a, b) => b.score - a.score);
      const matches = scoredMatches.map((m) => m.record);

      res.json({
        tracking: matches[0] || null,
        matches,
      });
    } catch (error) {
      next(error);
    }
  });

  const normalizeServerPurposeKey = (raw?: unknown): string => {
    const clean = String(raw || '').trim();
    if (!clean) return 'ganesh utsav';
    const lower = clean.toLowerCase();
    if (lower === 'ganesh utsav' || clean === 'गणेश उत्सव') return 'ganesh utsav';
    if (
      lower === 'granthraj dnyaneshwari parayan' ||
      lower === 'granthraj dyaneshvari parayan' ||
      clean === 'ग्रंथराज ज्ञानेश्वरी पारायण'
    ) {
      return 'granthraj dnyaneshwari parayan';
    }
    if (lower === 'tulsi vivah' || lower === 'talsi vivah' || clean === 'तुळशी विवाह') {
      return 'tulsi vivah';
    }
    if (lower === 'kakda aarti' || lower === 'kakda arti' || clean === 'काकडा आरती') {
      return 'kakda aarti';
    }
    return lower;
  };

  const extractServerRecordYear = (d: Record<string, unknown>): string => {
    const candidates = [
      d.donationDate,
      d.expenseDate,
      d.verifiedAt,
      d.submittedAt,
      d.createdAt,
      d.pavtiNumber,
    ];
    for (const c of candidates) {
      if (c === null || c === undefined) continue;
      if (typeof c === 'object' && typeof (c as { seconds?: number }).seconds === 'number') {
        return String(new Date((c as { seconds: number }).seconds * 1000).getFullYear());
      }
      const str = String(c).trim();
      if (!str) continue;
      const m = str.match(/(19|20)\d{2}/);
      if (m) return m[0];
    }
    return String(new Date().getFullYear());
  };

  app.get('/api/documents/:collection/:id', async (req, res, next) => {
    try {
      const colName = req.params.collection;
      const docId = req.params.id;
      if (!publicRead.has(colName)) {
        const admin = await verifyPostgresSession(req);
        if (!admin) {
          return void res.status(403).json({ error: 'Forbidden' });
        }
      }

      const cacheKey = `doc:${colName}/${docId}`;
      const cached = getCachedRead<unknown>(cacheKey);
      if (cached.hit) {
        return void res.json({ document: cached.value });
      }

      const pgReady = await ensurePostgresReady();

      if (colName === 'queueMetrics' && docId === 'main') {
        const subRows = pgReady
          ? await pgQueryWithRetry(
              `SELECT id, data FROM app_documents WHERE collection = 'donationSubmissions'`
            )
          : {
              rows: localFallbackStore
                .listDocuments('donationSubmissions')
                .map((r) => ({ id: r.id, data: r.data })),
            };
        type MetricBucket = {
          pendingUpiAmount: number;
          pendingUpiCount: number;
          outstandingPledgesAmount: number;
          outstandingPledgesCount: number;
        };
        const emptyBucket = (): MetricBucket => ({
          pendingUpiAmount: 0,
          pendingUpiCount: 0,
          outstandingPledgesAmount: 0,
          outstandingPledgesCount: 0,
        });
        let pendingUpiAmount = 0;
        let pendingUpiCount = 0;
        let outstandingPledgesAmount = 0;
        let outstandingPledgesCount = 0;
        const byPurpose: Record<string, MetricBucket> = {};
        const byYear: Record<string, MetricBucket> = {};
        const byYearPurpose: Record<string, MetricBucket> = {};

        for (const row of subRows.rows) {
          if (String(row.id || '').startsWith('pledge_stitch_')) continue;
          const d = row.data || {};
          const status = String(d.status || '');
          const amt = Number(d.amount) || 0;
          const isPending =
            status === 'pending_verification' || status === 'clarification_requested';
          const isPledge = status === 'pledged_pending' || status === 'pledged_overdue';
          if (!isPending && !isPledge) continue;

          const pKey = normalizeServerPurposeKey(d.donationPurpose);
          const yKey = extractServerRecordYear(d);
          const ypKey = `${yKey}::${pKey}`;

          if (!byPurpose[pKey]) byPurpose[pKey] = emptyBucket();
          if (!byYear[yKey]) byYear[yKey] = emptyBucket();
          if (!byYearPurpose[ypKey]) byYearPurpose[ypKey] = emptyBucket();

          if (isPending) {
            pendingUpiAmount += amt;
            pendingUpiCount += 1;
            byPurpose[pKey].pendingUpiAmount += amt;
            byPurpose[pKey].pendingUpiCount += 1;
            byYear[yKey].pendingUpiAmount += amt;
            byYear[yKey].pendingUpiCount += 1;
            byYearPurpose[ypKey].pendingUpiAmount += amt;
            byYearPurpose[ypKey].pendingUpiCount += 1;
          } else if (isPledge) {
            outstandingPledgesAmount += amt;
            outstandingPledgesCount += 1;
            byPurpose[pKey].outstandingPledgesAmount += amt;
            byPurpose[pKey].outstandingPledgesCount += 1;
            byYear[yKey].outstandingPledgesAmount += amt;
            byYear[yKey].outstandingPledgesCount += 1;
            byYearPurpose[ypKey].outstandingPledgesAmount += amt;
            byYearPurpose[ypKey].outstandingPledgesCount += 1;
          }
        }

        const metricsDoc = {
          pendingUpiAmount,
          pendingUpiCount,
          outstandingPledgesAmount,
          outstandingPledgesCount,
          byPurpose,
          byYear,
          byYearPurpose,
          updatedAt: new Date().toISOString(),
        };
        if (pgReady) {
          setCachedRead(cacheKey, metricsDoc);
        }
        return void res.json({
          document: pgReady ? metricsDoc : getFallbackOrLastLive(cacheKey, () => metricsDoc),
        });
      }

      if (!pgReady) {
        const docVal = getFallbackOrLastLive(
          cacheKey,
          () => localFallbackStore.getDocumentRow(colName, docId)?.data || null
        );
        return void res.json({ document: docVal });
      }

      const result = await pgQueryWithRetry(
        'SELECT data FROM app_documents WHERE collection=$1 AND id=$2',
        [colName, docId]
      );
      const docVal = result.rows[0]?.data || null;
      setCachedRead(cacheKey, docVal);
      res.json({ document: docVal });
    } catch (error) {
      if (isPgConnectivityOrQuotaError(error)) {
        markPostgresUnavailable(error);
        const cacheKey = `doc:${req.params.collection}/${req.params.id}`;
        const docVal = getFallbackOrLastLive(
          cacheKey,
          () => localFallbackStore.getDocumentRow(req.params.collection, req.params.id)?.data || null
        );
        return void res.json({ document: docVal });
      }
      next(error);
    }
  });

  app.put('/api/documents/:collection/:id', async (req, res, next) => {
    try {
      const admin = await verifyPostgresSession(req);
      if (!admin && !publicWrite.has(req.params.collection)) {
        return void res.status(403).json({ error: 'Forbidden' });
      }
      const data = req.body?.data || {};
      const merge = Boolean(req.body?.merge);
      if (!(await ensurePostgresReady())) {
        const outcome = localFallbackStore.putDocument(
          req.params.collection,
          req.params.id,
          data,
          merge,
          Boolean(admin)
        );
        if (!outcome.ok) {
          return void res.status(outcome.status).json({ error: outcome.error });
        }
        invalidateDocumentCache();
        return void res.json({ ok: true });
      }
      if (!admin) {
        if (merge) return void res.status(403).json({ error: 'Public updates are forbidden' });
        const inserted = await pool.query(
          'INSERT INTO app_documents(collection,id,data) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING RETURNING id',
          [req.params.collection, req.params.id, JSON.stringify(data)]
        );
        if (!inserted.rowCount) {
          return void res.status(409).json({ error: 'Document already exists' });
        }
      } else {
        await pool.query(
          `INSERT INTO app_documents(collection,id,data) VALUES($1,$2,$3::jsonb) ON CONFLICT(collection,id) DO UPDATE SET data=CASE WHEN $4 THEN app_documents.data||EXCLUDED.data ELSE EXCLUDED.data END,updated_at=NOW()`,
          [req.params.collection, req.params.id, JSON.stringify(data), merge]
        );
      }
      invalidateDocumentCache();
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/documents/batch', async (req, res, next) => {
    let client: any;
    try {
      const admin = await verifyPostgresSession(req);
      const operations = Array.isArray(req.body?.operations) ? req.body.operations : [];
      if (
        operations.some(
          (op: any) =>
            !admin &&
            (op.type === 'delete' || !publicWrite.has(String(op.collection)) || Boolean(op.merge))
        )
      ) {
        return void res.status(403).json({ error: 'Forbidden' });
      }
      if (!(await ensurePostgresReady())) {
        const outcome = localFallbackStore.batchDocuments(operations, Boolean(admin));
        if (!outcome.ok) {
          return void res.status(outcome.status).json({ error: outcome.error });
        }
        invalidateDocumentCache();
        return void res.json({ ok: true });
      }
      client = await pool.connect();
      await client.query('BEGIN');
      for (const op of operations) {
        if (!admin) {
          const inserted = await client.query(
            'INSERT INTO app_documents(collection,id,data) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING RETURNING id',
            [op.collection, op.id, JSON.stringify(op.data || {})]
          );
          if (!inserted.rowCount) {
            throw Object.assign(new Error('Document already exists'), { status: 409 });
          }
        } else if (op.type === 'delete') {
          await client.query(
            'DELETE FROM app_documents WHERE collection=$1 AND id=$2',
            [op.collection, op.id]
          );
        } else {
          await client.query(
            `INSERT INTO app_documents(collection,id,data) VALUES($1,$2,$3::jsonb) ON CONFLICT(collection,id) DO UPDATE SET data=CASE WHEN $4 THEN app_documents.data||EXCLUDED.data ELSE EXCLUDED.data END,updated_at=NOW()`,
            [op.collection, op.id, JSON.stringify(op.data || {}), Boolean(op.merge)]
          );
        }
      }
      await client.query('COMMIT');
      invalidateDocumentCache();
      res.json({ ok: true });
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => undefined);
      next(error);
    } finally {
      client?.release();
    }
  });
}

export const postgresStorageBackend = {
  async uploadWriteOnce(input: any) {
    if (!(await ensurePostgresReady())) {
      return localFallbackStore.uploadWriteOnce(input);
    }
    try {
      const generation = String(Date.now());
      await pool.query(
        `INSERT INTO private_proofs(proof_id,purpose,storage_path,file_name,mime_type,sha256_hash,data) VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [
          input.proofId,
          input.purpose,
          input.storagePath,
          input.fileName,
          input.mimeType,
          input.sha256Hash,
          input.buffer,
        ]
      );
      return {
        status: 'stored',
        generation,
        md5Hash: crypto.createHash('md5').update(input.buffer).digest('base64'),
        sizeBytes: input.buffer.length,
      };
    } catch (error: any) {
      if (isPgConnectivityOrQuotaError(error)) {
        markPostgresUnavailable(error);
        return localFallbackStore.uploadWriteOnce(input);
      }
      if (error?.code === '23505') {
        return { status: 'conflict', error: 'Write-once proof already exists.' };
      }
      return { status: 'failed', error: error instanceof Error ? error.message : String(error) };
    }
  },
  async downloadProof(input: any) {
    if (!(await ensurePostgresReady())) {
      return localFallbackStore.downloadProof(input.proofId);
    }
    const result = await pool.query('SELECT * FROM private_proofs WHERE proof_id=$1', [
      input.proofId,
    ]);
    const row = result.rows[0];
    if (!row) return { found: false };
    return {
      found: true,
      buffer: row.data,
      mimeType: row.mime_type,
      fileName: row.file_name,
      storagePath: row.storage_path,
      sha256Hash: row.sha256_hash,
    };
  },
};

export function createPostgresTransactionalAdapter() {
  const get = async (collection: string, id: string) => {
    if (!(await ensurePostgresReady())) {
      const row = localFallbackStore.getDocumentRow(collection, id);
      return row ? { data: row.data, updated_at: row.updated_at } : null;
    }
    const r = await pool.query(
      'SELECT data,updated_at FROM app_documents WHERE collection=$1 AND id=$2',
      [collection, id]
    );
    return r.rows[0] || null;
  };
  return {
    async getVerifiedUtrLock(key: string) {
      const row = await get('verifiedUtrs', key);
      if (!row) return null;
      return {
        utrKey: key,
        ...row.data,
        pavtiNumber: normalizePavtiPrefix(String(row.data?.pavtiNumber || '')),
      };
    },
    async getAuthoritativeSubmission(id: string) {
      const row = await get('donationSubmissions', id);
      if (!row) return null;
      return {
        id,
        ...row.data,
        pavtiNumber: normalizePavtiPrefix(String(row.data?.pavtiNumber || '')),
        updateTime: new Date(row.updated_at).toISOString(),
      };
    },
    async getReceiptCounter(year: string) {
      const row = await get('receiptCounters', year);
      return row
        ? { lastSeq: Number(row.data.lastSeq || 1000), updateTime: new Date(row.updated_at).toISOString() }
        : null;
    },
    async commitApprovalTransaction(params: any) {
      if (!(await ensurePostgresReady())) {
        const res = localFallbackStore.commitApprovalTransaction(params);
        if (res.committed) invalidateDocumentCache();
        return res;
      }
      const client = await pool.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
        const current = await client.query(
          `SELECT data,updated_at FROM app_documents WHERE collection='donationSubmissions' AND id=$1 FOR UPDATE`,
          [params.submission.id]
        );
        if (!current.rows[0]) {
          await client.query('ROLLBACK');
          return { committed: false, conflictReason: 'SUBMISSION_NOT_FOUND' };
        }
        if (params.utrKey && params.utrLock) {
          await client.query(
            `INSERT INTO app_documents(collection,id,data) VALUES('verifiedUtrs',$1,$2::jsonb)`,
            [params.utrKey, JSON.stringify(params.utrLock)]
          );
        }
        const now = new Date().toISOString();
        await client.query(
          `UPDATE app_documents SET data=data||$2::jsonb,updated_at=NOW() WHERE collection='donationSubmissions' AND id=$1`,
          [
            params.submission.id,
            JSON.stringify({
              status: 'verified',
              pavtiNumber: params.pavtiNumber,
              paymentMode:
                params.submission.paymentMode === 'pledge' ? 'cash' : params.submission.paymentMode,
              utrReference: params.utrLock?.utrReference || params.submission.utrReference,
              adminNote: params.approvalNote,
              verifiedBy: params.publicDonation.verifiedBy,
              updatedAt: now,
            }),
          ]
        );
        const writes = [
          [
            'receiptCounters',
            params.yearAscii,
            {
              year: params.yearAscii,
              lastSeq: params.nextSeq,
              updatedBy: params.actorUid,
              updatedAt: now,
            },
          ],
          [
            'publicDonations',
            String(params.publicDonation.id || `pub_${params.submission.id}`),
            { ...params.publicDonation, createdAt: now },
          ],
          ['auditLogs', String(params.auditLog.id), { ...params.auditLog, createdAt: now }],
        ];
        if (params.submission.trackingTokenHash?.length === 64) {
          writes.push([
            'donationTracking',
            params.submission.trackingTokenHash,
            {
              pavtiNumber: params.pavtiNumber,
              status: 'verified',
              adminNote: params.approvalNote,
              verifiedBy: params.publicDonation.verifiedBy,
              publicDonationId: String(params.publicDonation.id || `pub_${params.submission.id}`),
              updatedAt: now,
            },
          ]);
        }
        for (const [collection, id, data] of writes as any) {
          await client.query(
            `INSERT INTO app_documents(collection,id,data) VALUES($1,$2,$3::jsonb) ON CONFLICT(collection,id) DO UPDATE SET data=app_documents.data||EXCLUDED.data,updated_at=NOW()`,
            [collection, id, JSON.stringify(data)]
          );
        }
        await client.query('COMMIT');
        invalidateDocumentCache();
        return { committed: true };
      } catch (error: any) {
        await client.query('ROLLBACK').catch(() => undefined);
        return {
          committed: false,
          conflictReason: error?.code === '23505' ? 'CONFLICT' : String(error?.message || error),
        };
      } finally {
        client.release();
      }
    },
    async commitCounterPavtiTransaction(params: any) {
      if (!(await ensurePostgresReady())) {
        const res = localFallbackStore.commitCounterPavtiTransaction(params);
        if (res.committed) invalidateDocumentCache();
        return res;
      }
      const client = await pool.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
        const now = new Date().toISOString();
        const counterRow = [
          'receiptCounters',
          params.yearAscii,
          {
            year: params.yearAscii,
            lastSeq: params.nextSeq,
            updatedBy: params.actorUid,
            updatedAt: now,
          },
        ] as const;
        await client.query(
          `INSERT INTO app_documents(collection,id,data) VALUES($1,$2,$3::jsonb) ON CONFLICT(collection,id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()`,
          [counterRow[0], counterRow[1], JSON.stringify(counterRow[2])]
        );
        for (const [collection, id, data] of [
          [
            'donationSubmissions',
            params.subId,
            { ...params.submissionRecord, createdAt: now, updatedAt: now },
          ],
          ['publicDonations', params.pubId, { ...params.publicDonation, createdAt: now }],
          ['auditLogs', String(params.auditLog.id), { ...params.auditLog, createdAt: now }],
        ] as any) {
          await client.query(
            `INSERT INTO app_documents(collection,id,data) VALUES($1,$2,$3::jsonb)`,
            [collection, id, JSON.stringify(data)]
          );
        }
        await client.query('COMMIT');
        invalidateDocumentCache();
        return { committed: true };
      } catch (error: any) {
        await client.query('ROLLBACK').catch(() => undefined);
        return { committed: false, conflictReason: String(error?.message || error) };
      } finally {
        client.release();
      }
    },
  };
}
