import fs from 'fs';
import path from 'path';
import pg from 'pg';
import { resolvePostgresConnectionConfig } from '../postgres.ts';

function sqlLiteral(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) {
    return `'${value.toISOString().replace(/'/g, "''")}'::timestamptz`;
  }
  if (Buffer.isBuffer(value)) {
    return `decode('${value.toString('hex')}', 'hex')`;
  }
  const str = String(value).replace(/'/g, "''");
  return `'${str}'`;
}

function sqlJsonb(value: unknown): string {
  const json = JSON.stringify(value ?? {});
  return `'${json.replace(/'/g, "''")}'::jsonb`;
}

const SCHEMA_HEADER_SQL = `-- ============================================================================
-- Full PostgreSQL Schema + Data Migration Script
-- Application: Akhil Sainathnagar Vikas Mitra Mandal (ASVMM)
-- Target Engine: PostgreSQL 14+ (Neon, Supabase, RDS, Cloud SQL, self-hosted)
--
-- Usage on new PostgreSQL server:
--   psql "postgresql://USER:PASSWORD@NEW_HOST:5432/NEW_DB?sslmode=require" -v ON_ERROR_STOP=1 -f migrations/full_database_migration.sql
--
-- Notes:
--   - Safe / idempotent: uses CREATE TABLE IF NOT EXISTS, CREATE INDEX IF NOT EXISTS,
--     and INSERT ... ON CONFLICT DO UPDATE inside a single transaction.
--   - Ephemeral admin_sessions tokens are intentionally not copied; admins will
--     sign in cleanly with their existing password on the new server.
--   - Inserting into app_documents automatically syncs all 11 domain tables via
--     the app_documents_domain_sync trigger (plus an explicit backfill safety pass).
-- ============================================================================

SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Core Application Tables
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS app_documents (
  collection TEXT NOT NULL,
  id TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (collection, id)
);

CREATE INDEX IF NOT EXISTS app_documents_collection_updated_idx
  ON app_documents (collection, updated_at DESC);

CREATE TABLE IF NOT EXISTS private_proofs (
  proof_id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('upi_screenshot', 'expense_bill')),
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

-- ----------------------------------------------------------------------------
-- 2. Dedicated Domain Tables & Indexes
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS mandal_config (
  document_id TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS donation_submissions (
  document_id TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS donation_tracking (
  document_id TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_proofs (
  document_id TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public_donations (
  document_id TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS verified_utrs (
  document_id TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS receipt_counters (
  document_id TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS expenses (
  document_id TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  document_id TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS feedback (
  document_id TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS queue_metrics (
  document_id TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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

-- ----------------------------------------------------------------------------
-- 3. Trigger Function & Trigger for Domain Table Sync
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION sync_app_document_domain_table() RETURNS TRIGGER AS $$
DECLARE
  source_collection TEXT := COALESCE(NEW.collection, OLD.collection);
  target_table TEXT;
BEGIN
  target_table := CASE source_collection
    WHEN 'mandalConfig' THEN 'mandal_config'
    WHEN 'donationSubmissions' THEN 'donation_submissions'
    WHEN 'donationTracking' THEN 'donation_tracking'
    WHEN 'paymentProofs' THEN 'payment_proofs'
    WHEN 'publicDonations' THEN 'public_donations'
    WHEN 'verifiedUtrs' THEN 'verified_utrs'
    WHEN 'receiptCounters' THEN 'receipt_counters'
    WHEN 'expenses' THEN 'expenses'
    WHEN 'auditLogs' THEN 'audit_logs'
    WHEN 'feedback' THEN 'feedback'
    WHEN 'queueMetrics' THEN 'queue_metrics'
    ELSE NULL
  END;

  IF target_table IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'DELETE' THEN
    EXECUTE format('DELETE FROM %I WHERE document_id = $1', target_table) USING OLD.id;
    RETURN OLD;
  END IF;

  EXECUTE format(
    'INSERT INTO %I(document_id,data,created_at,updated_at) VALUES($1,$2,$3,$4) '
    || 'ON CONFLICT(document_id) DO UPDATE SET data=EXCLUDED.data, updated_at=EXCLUDED.updated_at',
    target_table
  ) USING NEW.id, NEW.data, NEW.created_at, NEW.updated_at;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS app_documents_domain_sync ON app_documents;
CREATE TRIGGER app_documents_domain_sync
AFTER INSERT OR UPDATE OR DELETE ON app_documents
FOR EACH ROW EXECUTE FUNCTION sync_app_document_domain_table();
`;

const BACKFILL_FOOTER_SQL = `
-- ----------------------------------------------------------------------------
-- 7. Explicit Domain Table Backfill (Idempotent Safety Pass)
-- ----------------------------------------------------------------------------
INSERT INTO mandal_config SELECT id, data, created_at, updated_at FROM app_documents WHERE collection = 'mandalConfig' ON CONFLICT (document_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at;
INSERT INTO donation_submissions SELECT id, data, created_at, updated_at FROM app_documents WHERE collection = 'donationSubmissions' ON CONFLICT (document_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at;
INSERT INTO donation_tracking SELECT id, data, created_at, updated_at FROM app_documents WHERE collection = 'donationTracking' ON CONFLICT (document_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at;
INSERT INTO payment_proofs SELECT id, data, created_at, updated_at FROM app_documents WHERE collection = 'paymentProofs' ON CONFLICT (document_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at;
INSERT INTO public_donations SELECT id, data, created_at, updated_at FROM app_documents WHERE collection = 'publicDonations' ON CONFLICT (document_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at;
INSERT INTO verified_utrs SELECT id, data, created_at, updated_at FROM app_documents WHERE collection = 'verifiedUtrs' ON CONFLICT (document_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at;
INSERT INTO receipt_counters SELECT id, data, created_at, updated_at FROM app_documents WHERE collection = 'receiptCounters' ON CONFLICT (document_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at;
INSERT INTO expenses SELECT id, data, created_at, updated_at FROM app_documents WHERE collection = 'expenses' ON CONFLICT (document_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at;
INSERT INTO audit_logs SELECT id, data, created_at, updated_at FROM app_documents WHERE collection = 'auditLogs' ON CONFLICT (document_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at;
INSERT INTO feedback SELECT id, data, created_at, updated_at FROM app_documents WHERE collection = 'feedback' ON CONFLICT (document_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at;
INSERT INTO queue_metrics SELECT id, data, created_at, updated_at FROM app_documents WHERE collection = 'queueMetrics' ON CONFLICT (document_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at;

COMMIT;
`;

async function main() {
  const outPath = path.resolve(
    process.cwd(),
    process.argv[2] || 'migrations/full_database_migration.sql'
  );
  const cfg = resolvePostgresConnectionConfig();
  const pool = new pg.Pool({
    connectionString: cfg.connectionString,
    ssl: cfg.ssl,
    connectionTimeoutMillis: 15_000,
  });

  try {
    const [adminUsersRes, appDocsRes, privateProofsRes] = await Promise.all([
      pool.query(
        'SELECT id, username, email, password_salt, password_hash, created_at, updated_at FROM admin_users ORDER BY created_at ASC, id ASC'
      ),
      pool.query(
        'SELECT collection, id, data, created_at, updated_at FROM app_documents ORDER BY collection ASC, created_at ASC, id ASC'
      ),
      pool.query(
        'SELECT proof_id, purpose, storage_path, file_name, mime_type, sha256_hash, data, created_at FROM private_proofs ORDER BY created_at ASC, proof_id ASC'
      ),
    ]);

    const lines: string[] = [];
    lines.push(`-- Generated At: ${new Date().toISOString()}`);
    lines.push(SCHEMA_HEADER_SQL);

    // 4. admin_users
    lines.push('-- ----------------------------------------------------------------------------');
    lines.push(`-- 4. Data: admin_users (${adminUsersRes.rows.length} rows)`);
    lines.push('-- ----------------------------------------------------------------------------');
    for (const row of adminUsersRes.rows) {
      lines.push(
        `INSERT INTO admin_users (id, username, email, password_salt, password_hash, created_at, updated_at) VALUES (${sqlLiteral(
          row.id
        )}, ${sqlLiteral(row.username)}, ${sqlLiteral(row.email)}, ${sqlLiteral(
          row.password_salt
        )}, ${sqlLiteral(row.password_hash)}, ${sqlLiteral(row.created_at)}, ${sqlLiteral(
          row.updated_at
        )}) ON CONFLICT (id) DO UPDATE SET username = EXCLUDED.username, email = EXCLUDED.email, password_salt = EXCLUDED.password_salt, password_hash = EXCLUDED.password_hash, updated_at = EXCLUDED.updated_at;`
      );
    }
    lines.push('');

    // 5. app_documents (grouped by collection for readability)
    lines.push('-- ----------------------------------------------------------------------------');
    lines.push(`-- 5. Data: app_documents (${appDocsRes.rows.length} rows across all collections)`);
    lines.push('-- ----------------------------------------------------------------------------');
    let currentCol = '';
    const collectionCounts: Record<string, number> = {};
    for (const row of appDocsRes.rows) {
      const col = String(row.collection);
      collectionCounts[col] = (collectionCounts[col] || 0) + 1;
      if (col !== currentCol) {
        currentCol = col;
        lines.push(`\n-- Collection: ${col}`);
      }
      lines.push(
        `INSERT INTO app_documents (collection, id, data, created_at, updated_at) VALUES (${sqlLiteral(
          row.collection
        )}, ${sqlLiteral(row.id)}, ${sqlJsonb(row.data)}, ${sqlLiteral(
          row.created_at
        )}, ${sqlLiteral(
          row.updated_at
        )}) ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at;`
      );
    }
    lines.push('');

    // 6. private_proofs
    lines.push('-- ----------------------------------------------------------------------------');
    lines.push(`-- 6. Data: private_proofs (${privateProofsRes.rows.length} rows)`);
    lines.push('-- ----------------------------------------------------------------------------');
    for (const row of privateProofsRes.rows) {
      lines.push(
        `INSERT INTO private_proofs (proof_id, purpose, storage_path, file_name, mime_type, sha256_hash, data, created_at) VALUES (${sqlLiteral(
          row.proof_id
        )}, ${sqlLiteral(row.purpose)}, ${sqlLiteral(row.storage_path)}, ${sqlLiteral(
          row.file_name
        )}, ${sqlLiteral(row.mime_type)}, ${sqlLiteral(row.sha256_hash)}, ${sqlLiteral(
          row.data
        )}, ${sqlLiteral(
          row.created_at
        )}) ON CONFLICT (proof_id) DO NOTHING;`
      );
    }

    lines.push(BACKFILL_FOOTER_SQL);

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, lines.join('\n'), 'utf8');

    const stat = fs.statSync(outPath);
    console.log(
      JSON.stringify(
        {
          outputFile: path.relative(process.cwd(), outPath),
          sizeBytes: stat.size,
          adminUsers: adminUsersRes.rows.length,
          appDocuments: appDocsRes.rows.length,
          privateProofs: privateProofsRes.rows.length,
          collectionCounts,
        },
        null,
        2
      )
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Failed to export migration SQL:', err);
  process.exit(1);
});
