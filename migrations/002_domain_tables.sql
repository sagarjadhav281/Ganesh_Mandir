-- Dedicated PostgreSQL tables for every application data domain.
-- app_documents remains the API compatibility layer; this trigger-backed schema
-- gives each business domain its own durable, indexable PostgreSQL table.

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

-- Backfill any records created before this migration.
INSERT INTO mandal_config SELECT id,data,created_at,updated_at FROM app_documents WHERE collection='mandalConfig' ON CONFLICT(document_id) DO UPDATE SET data=EXCLUDED.data,updated_at=EXCLUDED.updated_at;
INSERT INTO donation_submissions SELECT id,data,created_at,updated_at FROM app_documents WHERE collection='donationSubmissions' ON CONFLICT(document_id) DO UPDATE SET data=EXCLUDED.data,updated_at=EXCLUDED.updated_at;
INSERT INTO donation_tracking SELECT id,data,created_at,updated_at FROM app_documents WHERE collection='donationTracking' ON CONFLICT(document_id) DO UPDATE SET data=EXCLUDED.data,updated_at=EXCLUDED.updated_at;
INSERT INTO payment_proofs SELECT id,data,created_at,updated_at FROM app_documents WHERE collection='paymentProofs' ON CONFLICT(document_id) DO UPDATE SET data=EXCLUDED.data,updated_at=EXCLUDED.updated_at;
INSERT INTO public_donations SELECT id,data,created_at,updated_at FROM app_documents WHERE collection='publicDonations' ON CONFLICT(document_id) DO UPDATE SET data=EXCLUDED.data,updated_at=EXCLUDED.updated_at;
INSERT INTO verified_utrs SELECT id,data,created_at,updated_at FROM app_documents WHERE collection='verifiedUtrs' ON CONFLICT(document_id) DO UPDATE SET data=EXCLUDED.data,updated_at=EXCLUDED.updated_at;
INSERT INTO receipt_counters SELECT id,data,created_at,updated_at FROM app_documents WHERE collection='receiptCounters' ON CONFLICT(document_id) DO UPDATE SET data=EXCLUDED.data,updated_at=EXCLUDED.updated_at;
INSERT INTO expenses SELECT id,data,created_at,updated_at FROM app_documents WHERE collection='expenses' ON CONFLICT(document_id) DO UPDATE SET data=EXCLUDED.data,updated_at=EXCLUDED.updated_at;
INSERT INTO audit_logs SELECT id,data,created_at,updated_at FROM app_documents WHERE collection='auditLogs' ON CONFLICT(document_id) DO UPDATE SET data=EXCLUDED.data,updated_at=EXCLUDED.updated_at;
INSERT INTO feedback SELECT id,data,created_at,updated_at FROM app_documents WHERE collection='feedback' ON CONFLICT(document_id) DO UPDATE SET data=EXCLUDED.data,updated_at=EXCLUDED.updated_at;
INSERT INTO queue_metrics SELECT id,data,created_at,updated_at FROM app_documents WHERE collection='queueMetrics' ON CONFLICT(document_id) DO UPDATE SET data=EXCLUDED.data,updated_at=EXCLUDED.updated_at;
