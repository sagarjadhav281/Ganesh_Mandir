import 'dotenv/config';
import crypto from 'crypto';
import type { Express, Request } from 'express';
import pg from 'pg';
import { normalizePavtiPrefix } from './src/utils/helpers.js';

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
  connectionTimeoutMillis: 15000,
});
pool.on('error', (err: unknown) => {
  console.error('Unexpected error on idle PostgreSQL pool client:', err);
});

let initialized: Promise<void> | null = null;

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
      lastSeq: 1005,
      updatedBy: 'ynXkw20n8wdlXG8QjttHw8Mw05q2',
      updatedAt: '2026-09-01T08:05:00.000Z',
    },
  },
  {
    collection: 'publicDonations',
    id: 'pub_seed_1001',
    data: {
      pavtiNumber: 'ASVMM-2026-1001',
      donorName: 'श्री. राजेंद्र अनंत कुलकर्णी',
      address: 'साईनाथनगर, पुणे',
      gotra: 'काश्यप',
      publicDisplayConsent: true,
      donationType: 'monetary',
      paymentMode: 'upi_qr',
      amount: 5001,
      allocPooja: 1501,
      allocPrasad: 1500,
      allocCultural: 500,
      allocMandap: 1000,
      allocMiravnuk: 500,
      miravnukSubType: 'dhol_tasha',
      inKindItemName: '',
      inKindQuantity: '',
      inKindEstimatedValue: 0,
      inKindCategory: 'none',
      verifiedBy: 'श्री. सागर जाधव (अधिकृत खजिनदार)',
      createdAt: '2026-09-01T08:01:00.000Z',
    },
  },
  {
    collection: 'publicDonations',
    id: 'pub_seed_1002',
    data: {
      pavtiNumber: 'ASVMM-2026-1002',
      donorName: 'सौ. प्रणाली व श्री. संदीप देशमुख',
      address: 'साईनाथनगर, पुणे',
      gotra: 'भारद्वाज',
      publicDisplayConsent: true,
      donationType: 'monetary',
      paymentMode: 'upi_qr',
      amount: 2101,
      allocPooja: 501,
      allocPrasad: 600,
      allocCultural: 300,
      allocMandap: 400,
      allocMiravnuk: 300,
      miravnukSubType: '',
      inKindItemName: '',
      inKindQuantity: '',
      inKindEstimatedValue: 0,
      inKindCategory: 'none',
      verifiedBy: 'श्री. सागर जाधव (अधिकृत खजिनदार)',
      createdAt: '2026-09-01T08:02:00.000Z',
    },
  },
  {
    collection: 'publicDonations',
    id: 'pub_seed_1003',
    data: {
      pavtiNumber: 'ASVMM-2026-1003',
      donorName: 'श्री. महेश चंद्रकांत शिंदे',
      address: 'वडगाव शेरी, पुणे',
      gotra: 'अत्री',
      publicDisplayConsent: true,
      donationType: 'monetary',
      paymentMode: 'cash',
      amount: 1101,
      allocPooja: 301,
      allocPrasad: 400,
      allocCultural: 100,
      allocMandap: 200,
      allocMiravnuk: 100,
      miravnukSubType: '',
      inKindItemName: '',
      inKindQuantity: '',
      inKindEstimatedValue: 0,
      inKindCategory: 'none',
      verifiedBy: 'श्री. सागर जाधव (अधिकृत खजिनदार)',
      createdAt: '2026-09-01T08:03:00.000Z',
    },
  },
  {
    collection: 'publicDonations',
    id: 'pub_seed_1004',
    data: {
      pavtiNumber: 'ASVMM-2026-1004',
      donorName: 'स*** (सद्भक्त देणगीदार • Privacy Protected)',
      address: 'पुणे परिसर (निवास तपशील गोपनीय)',
      gotra: '',
      publicDisplayConsent: false,
      donationType: 'monetary',
      paymentMode: 'upi_qr',
      amount: 501,
      allocPooja: 201,
      allocPrasad: 150,
      allocCultural: 50,
      allocMandap: 50,
      allocMiravnuk: 50,
      miravnukSubType: '',
      inKindItemName: '',
      inKindQuantity: '',
      inKindEstimatedValue: 0,
      inKindCategory: 'none',
      verifiedBy: 'श्री. सागर जाधव (अधिकृत खजिनदार)',
      createdAt: '2026-09-01T08:04:00.000Z',
    },
  },
  {
    collection: 'publicDonations',
    id: 'pub_seed_1005',
    data: {
      pavtiNumber: 'ASVMM-2026-1005',
      donorName: 'श्री. अमोल प्रकाश जोशी',
      address: 'साईनाथनगर, पुणे',
      gotra: 'वत्स',
      publicDisplayConsent: true,
      donationType: 'monetary',
      paymentMode: 'cash',
      amount: 1501,
      allocPooja: 501,
      allocPrasad: 500,
      allocCultural: 100,
      allocMandap: 200,
      allocMiravnuk: 200,
      miravnukSubType: '',
      inKindItemName: '',
      inKindQuantity: '',
      inKindEstimatedValue: 0,
      inKindCategory: 'none',
      verifiedBy: 'श्री. सागर जाधव (अधिकृत खजिनदार)',
      createdAt: '2026-09-01T08:05:00.000Z',
    },
  },
  {
    collection: 'donationSubmissions',
    id: 'seed_1001',
    data: {
      pavtiNumber: 'ASVMM-2026-1001',
      donorName: 'श्री. राजेंद्र अनंत कुलकर्णी',
      address: 'साईनाथनगर, पुणे',
      phone: '9822011001',
      gotra: 'काश्यप',
      publicDisplayConsent: true,
      donationType: 'monetary',
      paymentMode: 'upi_qr',
      amount: 5001,
      allocPooja: 1501,
      allocPrasad: 1500,
      allocCultural: 500,
      allocMandap: 1000,
      allocMiravnuk: 500,
      miravnukSubType: 'dhol_tasha',
      inKindItemName: '',
      inKindQuantity: '',
      inKindEstimatedValue: 0,
      inKindCategory: 'none',
      utrReference: '624410012026',
      proofId: '',
      trackingTokenHash: '',
      status: 'verified',
      dueDate: '',
      adminNote: '[BANK_VERIFIED:UTR=utr_624410012026:AMT=5001] स्टेट बँक खात्यात जमा असल्याची खात्री केली',
      verifiedBy: 'श्री. सागर जाधव (अधिकृत खजिनदार)',
      createdAt: '2026-09-01T08:01:00.000Z',
      updatedAt: '2026-09-01T08:01:00.000Z',
    },
  },
  {
    collection: 'donationSubmissions',
    id: 'seed_1002',
    data: {
      pavtiNumber: 'ASVMM-2026-1002',
      donorName: 'सौ. प्रणाली व श्री. संदीप देशमुख',
      address: 'साईनाथनगर, पुणे',
      phone: '9822011002',
      gotra: 'भारद्वाज',
      publicDisplayConsent: true,
      donationType: 'monetary',
      paymentMode: 'upi_qr',
      amount: 2101,
      allocPooja: 501,
      allocPrasad: 600,
      allocCultural: 300,
      allocMandap: 400,
      allocMiravnuk: 300,
      miravnukSubType: '',
      inKindItemName: '',
      inKindQuantity: '',
      inKindEstimatedValue: 0,
      inKindCategory: 'none',
      utrReference: '624410022026',
      proofId: '',
      trackingTokenHash: '',
      status: 'verified',
      dueDate: '',
      adminNote: '[BANK_VERIFIED:UTR=utr_624410022026:AMT=2101] बँक स्टेटमेंटमध्ये जमा नोंद तपासून मंजूर',
      verifiedBy: 'श्री. सागर जाधव (अधिकृत खजिनदार)',
      createdAt: '2026-09-01T08:02:00.000Z',
      updatedAt: '2026-09-01T08:02:00.000Z',
    },
  },
  {
    collection: 'donationSubmissions',
    id: 'seed_1003',
    data: {
      pavtiNumber: 'ASVMM-2026-1003',
      donorName: 'श्री. महेश चंद्रकांत शिंदे',
      address: 'वडगाव शेरी, पुणे',
      phone: '9822011003',
      gotra: 'अत्री',
      publicDisplayConsent: true,
      donationType: 'monetary',
      paymentMode: 'cash',
      amount: 1101,
      allocPooja: 301,
      allocPrasad: 400,
      allocCultural: 100,
      allocMandap: 200,
      allocMiravnuk: 100,
      miravnukSubType: '',
      inKindItemName: '',
      inKindQuantity: '',
      inKindEstimatedValue: 0,
      inKindCategory: 'none',
      utrReference: 'COUNTER-VERIFIED',
      proofId: '',
      trackingTokenHash: '',
      status: 'verified',
      dueDate: '',
      adminNote: '[TREASURER_VERIFIED:MODE=cash:AMT=1101] प्रत्यक्ष मंडळ काउंटरवर रोख देणगी स्वीकारली',
      verifiedBy: 'श्री. सागर जाधव (अधिकृत खजिनदार)',
      createdAt: '2026-09-01T08:03:00.000Z',
      updatedAt: '2026-09-01T08:03:00.000Z',
    },
  },
  {
    collection: 'donationSubmissions',
    id: 'seed_1004',
    data: {
      pavtiNumber: 'ASVMM-2026-1004',
      donorName: 'श्री. संतोष वामनराव मोरे',
      address: 'साईनाथनगर, पुणे',
      phone: '9822011004',
      gotra: 'कौशिक',
      publicDisplayConsent: false,
      donationType: 'monetary',
      paymentMode: 'upi_qr',
      amount: 501,
      allocPooja: 201,
      allocPrasad: 150,
      allocCultural: 50,
      allocMandap: 50,
      allocMiravnuk: 50,
      miravnukSubType: '',
      inKindItemName: '',
      inKindQuantity: '',
      inKindEstimatedValue: 0,
      inKindCategory: 'none',
      utrReference: '624410042026',
      proofId: '',
      trackingTokenHash: '',
      status: 'verified',
      dueDate: '',
      adminNote: '[BANK_VERIFIED:UTR=utr_624410042026:AMT=501] बँक खात्यात जमा रक्कम तपासून मंजूर',
      verifiedBy: 'श्री. सागर जाधव (अधिकृत खजिनदार)',
      createdAt: '2026-09-01T08:04:00.000Z',
      updatedAt: '2026-09-01T08:04:00.000Z',
    },
  },
  {
    collection: 'donationSubmissions',
    id: 'seed_1005',
    data: {
      pavtiNumber: 'ASVMM-2026-1005',
      donorName: 'श्री. अमोल प्रकाश जोशी',
      address: 'साईनाथनगर, पुणे',
      phone: '9822011005',
      gotra: 'वत्स',
      publicDisplayConsent: true,
      donationType: 'monetary',
      paymentMode: 'cash',
      amount: 1501,
      allocPooja: 501,
      allocPrasad: 500,
      allocCultural: 100,
      allocMandap: 200,
      allocMiravnuk: 200,
      miravnukSubType: '',
      inKindItemName: '',
      inKindQuantity: '',
      inKindEstimatedValue: 0,
      inKindCategory: 'none',
      utrReference: 'COUNTER-VERIFIED',
      proofId: '',
      trackingTokenHash: '',
      status: 'verified',
      dueDate: '',
      adminNote: '[TREASURER_VERIFIED:MODE=cash:AMT=1501] प्रत्यक्ष मंडळ काउंटरवर रोख देणगी स्वीकारली',
      verifiedBy: 'श्री. सागर जाधव (अधिकृत खजिनदार)',
      createdAt: '2026-09-01T08:05:00.000Z',
      updatedAt: '2026-09-01T08:05:00.000Z',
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
  await initPostgres();
  const token = tokenFrom(req);
  if (!token) return null;
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const result = await pool.query(
    `SELECT u.id,u.username,u.email,s.created_at FROM admin_sessions s JOIN admin_users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>NOW()`,
    [hash]
  );
  return result.rows[0] || null;
}

export async function verifyPostgresBearer(authorization?: string) {
  await initPostgres();
  const token = String(authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return { authorized: false, error: 'Missing administrator session.' };
  const hash = crypto.createHash('sha256').update(token).digest('hex');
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
}

const publicRead = new Set(['mandalConfig', 'publicDonations', 'expenses', 'queueMetrics', 'donationTracking']);
const publicWrite = new Set(['donationSubmissions', 'donationTracking', 'paymentProofs', 'feedback']);

export function registerPostgresRoutes(app: Express) {
  app.post('/api/auth/login', async (req, res, next) => {
    try {
      await initPostgres();
      const username = String(req.body?.username || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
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
        await initPostgres();
        await pool.query('DELETE FROM admin_sessions WHERE token_hash=$1', [
          crypto.createHash('sha256').update(token).digest('hex'),
        ]);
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
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = crypto.scryptSync(password, salt, 64).toString('hex');
      await pool.query(
        'UPDATE admin_users SET password_salt=$1,password_hash=$2,updated_at=NOW() WHERE id=$3',
        [salt, hash, user.id]
      );
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/documents/:collection', async (req, res, next) => {
    try {
      await initPostgres();
      const admin = await verifyPostgresSession(req);
      if (!admin && !publicRead.has(req.params.collection)) {
        return void res.status(403).json({ error: 'Forbidden' });
      }
      const result = await pool.query(
        'SELECT id,data FROM app_documents WHERE collection=$1 ORDER BY updated_at DESC',
        [req.params.collection]
      );
      res.json({ documents: result.rows });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/tracking/search', async (req, res, next) => {
    try {
      await initPostgres();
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

      const [subResult, pubResult, trackResult] = await Promise.all([
        pool.query(
          `SELECT id, data, created_at, updated_at FROM app_documents WHERE collection = 'donationSubmissions' ORDER BY updated_at DESC`
        ),
        pool.query(
          `SELECT id, data, created_at, updated_at FROM app_documents WHERE collection = 'publicDonations' ORDER BY updated_at DESC`
        ),
        pool.query(
          `SELECT id, data, created_at, updated_at FROM app_documents WHERE collection = 'donationTracking' ORDER BY updated_at DESC`
        ),
      ]);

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

  app.get('/api/documents/:collection/:id', async (req, res, next) => {
    try {
      await initPostgres();
      const admin = await verifyPostgresSession(req);
      if (!admin && !publicRead.has(req.params.collection)) {
        return void res.status(403).json({ error: 'Forbidden' });
      }
      const result = await pool.query(
        'SELECT data FROM app_documents WHERE collection=$1 AND id=$2',
        [req.params.collection, req.params.id]
      );
      res.json({ document: result.rows[0]?.data || null });
    } catch (error) {
      next(error);
    }
  });

  app.put('/api/documents/:collection/:id', async (req, res, next) => {
    try {
      await initPostgres();
      const admin = await verifyPostgresSession(req);
      if (!admin && !publicWrite.has(req.params.collection)) {
        return void res.status(403).json({ error: 'Forbidden' });
      }
      const data = req.body?.data || {};
      const merge = Boolean(req.body?.merge);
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
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/documents/batch', async (req, res, next) => {
    let client: any;
    try {
      await initPostgres();
      client = await pool.connect();
      const admin = await verifyPostgresSession(req);
      const operations = Array.isArray(req.body?.operations) ? req.body.operations : [];
      if (
        operations.some(
          (op: any) => !admin && (!publicWrite.has(String(op.collection)) || Boolean(op.merge))
        )
      ) {
        return void res.status(403).json({ error: 'Forbidden' });
      }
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
        } else {
          await client.query(
            `INSERT INTO app_documents(collection,id,data) VALUES($1,$2,$3::jsonb) ON CONFLICT(collection,id) DO UPDATE SET data=CASE WHEN $4 THEN app_documents.data||EXCLUDED.data ELSE EXCLUDED.data END,updated_at=NOW()`,
            [op.collection, op.id, JSON.stringify(op.data || {}), Boolean(op.merge)]
          );
        }
      }
      await client.query('COMMIT');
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
    await initPostgres();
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
      if (error?.code === '23505') {
        return { status: 'conflict', error: 'Write-once proof already exists.' };
      }
      return { status: 'failed', error: error instanceof Error ? error.message : String(error) };
    }
  },
  async downloadProof(input: any) {
    await initPostgres();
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
    await initPostgres();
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
      await initPostgres();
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
      await initPostgres();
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
