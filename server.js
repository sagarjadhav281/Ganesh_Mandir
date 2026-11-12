// admin-identity.json
var admin_identity_default = {
  uid: "ynXkw20n8wdlXG8QjttHw8Mw05q2",
  username: "mandaladmin",
  email: "jadhavsagar281@gmail.com",
  sessionMaxAgeSeconds: 3600
};

// src/utils/adminPolicy.ts
var ADMIN_IDENTITY = admin_identity_default;

// server.ts
import express from "express";
import path from "path";
import crypto3 from "crypto";
import { fileURLToPath } from "url";

// postgres.ts
import "dotenv/config";
import crypto2 from "crypto";
import pg from "pg";

// src/utils/helpers.ts
import QRCode from "qrcode";
function getFestivalYearAscii(festivalYear) {
  const raw = String(festivalYear || "\u0968\u0966\u0968\u096C").trim();
  const devanagariMap = {
    "\u0966": "0",
    "\u0967": "1",
    "\u0968": "2",
    "\u0969": "3",
    "\u096A": "4",
    "\u096B": "5",
    "\u096C": "6",
    "\u096D": "7",
    "\u096E": "8",
    "\u096F": "9"
  };
  const asciiConverted = raw.replace(/[०-९]/g, (ch) => devanagariMap[ch] ?? ch);
  const match = asciiConverted.match(/\b(20\d{2})\b/);
  return match ? match[1] : "2026";
}
function normalizePavtiPrefix(pavtiNumber) {
  if (!pavtiNumber) return "";
  return String(pavtiNumber).replace(/^SSGM-/i, "ASVMM-");
}
function maskAddressForPublicLedger(rawAddress) {
  const clean = (rawAddress || "").trim();
  if (!clean) return "\u0917\u094B\u092A\u0928\u0940\u092F \u092A\u0930\u093F\u0938\u0930 (Private Locality)";
  return clean.replace(/\b([A-Za-z])-?\d{2,4}\b/g, "$1-***").replace(/(क्र\.?\s*)[०-९0-9]+/g, "$1**").replace(/\b\d{2,4}\b/g, "***");
}
function maskDonorNameForPublicLedger(rawName) {
  const clean = (rawName || "").trim();
  if (!clean) return "\u0938\u0926\u094D\u092D\u0915\u094D\u0924 \u0926\u0947\u0923\u0917\u0940\u0926\u093E\u0930 (Privacy Protected)";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "\u0938\u0926\u094D\u092D\u0915\u094D\u0924 \u0926\u0947\u0923\u0917\u0940\u0926\u093E\u0930 (Privacy Protected)";
  const firstToken = parts[0];
  const initial = Array.from(firstToken)[0] || "\u092D";
  return `${initial}*** (\u0938\u0926\u094D\u092D\u0915\u094D\u0924 \u0926\u0947\u0923\u0917\u0940\u0926\u093E\u0930 \u2022 Privacy Protected)`;
}
function sanitizeDonorForPublicLedger(input) {
  const consented = input.publicDisplayConsent === true;
  if (!consented) {
    return {
      donorName: maskDonorNameForPublicLedger(input.donorName),
      address: "\u0917\u094B\u092A\u0928\u0940\u092F \u092A\u0924\u094D\u0924\u093E (Private \u2014 Consent Not Provided)",
      gotra: "",
      publicDisplayConsent: false
    };
  }
  return {
    donorName: (input.donorName || "").trim().slice(0, 140),
    address: maskAddressForPublicLedger(input.address).slice(0, 220),
    gotra: (input.gotra || "").trim().slice(0, 80),
    publicDisplayConsent: true
  };
}

// postgres.ts
var { Pool } = pg;
var DEFAULT_NEON_POOLED_URL = "postgresql://neondb_owner:npg_f2ToRGQEtK9b@ep-wild-band-a1c1wj1m-pooler.ap-southeast-1.aws.neon.tech/neondb?channel_binding=require&sslmode=require";
var DEFAULT_NEON_DIRECT_URL = "postgresql://neondb_owner:npg_f2ToRGQEtK9b@ep-wild-band-a1c1wj1m.ap-southeast-1.aws.neon.tech/neondb?sslmode=require";
function resolvePostgresConnectionConfig() {
  const rawUrl = (process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.DATABASE_URL_UNPOOLED || process.env.POSTGRES_URL_NON_POOLING || DEFAULT_NEON_POOLED_URL).trim();
  const useSsl = rawUrl.includes("sslmode=require") || rawUrl.includes(".neon.tech") || process.env.NODE_ENV === "production";
  let cleanConnectionString = rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (useSsl) {
      parsed.searchParams.delete("sslmode");
      parsed.searchParams.delete("channel_binding");
    }
    cleanConnectionString = parsed.toString();
  } catch {
    cleanConnectionString = rawUrl;
  }
  return {
    connectionString: cleanConnectionString,
    directConnectionString: (process.env.DATABASE_URL_UNPOOLED || process.env.POSTGRES_URL_NON_POOLING || DEFAULT_NEON_DIRECT_URL).trim(),
    ssl: useSsl ? { rejectUnauthorized: false } : void 0
  };
}
var pgConfig = resolvePostgresConnectionConfig();
var pool = new Pool({
  connectionString: pgConfig.connectionString,
  ssl: pgConfig.ssl,
  max: 10,
  connectionTimeoutMillis: 15e3
});
pool.on("error", (err) => {
  console.error("Unexpected error on idle PostgreSQL pool client:", err);
});
var initialized = null;
var DOMAIN_SCHEMA_SQL = `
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
var INITIAL_SEED_DOCUMENTS = [
  {
    collection: "mandalConfig",
    id: "main",
    data: {
      mandalNameMr: "\u0905\u0916\u093F\u0932 \u0938\u093E\u0908\u0928\u093E\u0925\u0928\u0917\u0930 \u0935\u093F\u0915\u093E\u0938 \u092E\u093F\u0924\u094D\u0930 \u092E\u0902\u0921\u0933",
      mandalNameEn: "Akhil Sainathnager Vikas Mitra Mandal",
      regNumber: "PUNE/ASVMM/2026/01",
      addressMr: "\u0938\u093E\u0908\u0928\u093E\u0925\u0928\u0917\u0930, \u0935\u0921\u0917\u093E\u0935 \u0936\u0947\u0930\u0940, \u092A\u0941\u0923\u0947 - \u096A\u0967\u0967\u0966\u0967\u096A",
      addressEn: "Sainathnagar, Wadgaon Sheri, Pune - 411014",
      festivalYear: "\u0968\u0966\u0968\u096C",
      upiId: "asvmm.pune@sbi",
      treasurerName: "\u0936\u094D\u0930\u0940. \u0938\u093E\u0917\u0930 \u091C\u093E\u0927\u0935 (\u0905\u0927\u093F\u0915\u0943\u0924 \u0916\u091C\u093F\u0928\u0926\u093E\u0930)",
      helplinePhone: "9822012345",
      cashCollectors: "\u0938\u093E\u0917\u0930 \u091C\u093E\u0927\u0935, \u0930\u093E\u0939\u0941\u0932 \u0915\u0941\u0932\u0915\u0930\u094D\u0923\u0940, \u0905\u092E\u093F\u0924 \u092A\u093E\u091F\u0940\u0932",
      updatedAt: "2026-09-01T08:00:00.000Z"
    }
  },
  {
    collection: "queueMetrics",
    id: "main",
    data: {
      pendingUpiAmount: 0,
      pendingUpiCount: 0,
      outstandingPledgesAmount: 0,
      outstandingPledgesCount: 0,
      updatedAt: "2026-09-01T08:00:00.000Z"
    }
  },
  {
    collection: "receiptCounters",
    id: "2026",
    data: {
      year: "2026",
      lastSeq: 1005,
      updatedBy: "ynXkw20n8wdlXG8QjttHw8Mw05q2",
      updatedAt: "2026-09-01T08:05:00.000Z"
    }
  },
  {
    collection: "publicDonations",
    id: "pub_seed_1001",
    data: {
      pavtiNumber: "ASVMM-2026-1001",
      donorName: "\u0936\u094D\u0930\u0940. \u0930\u093E\u091C\u0947\u0902\u0926\u094D\u0930 \u0905\u0928\u0902\u0924 \u0915\u0941\u0932\u0915\u0930\u094D\u0923\u0940",
      address: "\u0938\u093E\u0908\u0928\u093E\u0925\u0928\u0917\u0930, \u092A\u0941\u0923\u0947",
      gotra: "\u0915\u093E\u0936\u094D\u092F\u092A",
      publicDisplayConsent: true,
      donationType: "monetary",
      paymentMode: "upi_qr",
      amount: 5001,
      allocPooja: 1501,
      allocPrasad: 1500,
      allocCultural: 500,
      allocMandap: 1e3,
      allocMiravnuk: 500,
      miravnukSubType: "dhol_tasha",
      inKindItemName: "",
      inKindQuantity: "",
      inKindEstimatedValue: 0,
      inKindCategory: "none",
      verifiedBy: "\u0936\u094D\u0930\u0940. \u0938\u093E\u0917\u0930 \u091C\u093E\u0927\u0935 (\u0905\u0927\u093F\u0915\u0943\u0924 \u0916\u091C\u093F\u0928\u0926\u093E\u0930)",
      createdAt: "2026-09-01T08:01:00.000Z"
    }
  },
  {
    collection: "publicDonations",
    id: "pub_seed_1002",
    data: {
      pavtiNumber: "ASVMM-2026-1002",
      donorName: "\u0938\u094C. \u092A\u094D\u0930\u0923\u093E\u0932\u0940 \u0935 \u0936\u094D\u0930\u0940. \u0938\u0902\u0926\u0940\u092A \u0926\u0947\u0936\u092E\u0941\u0916",
      address: "\u0938\u093E\u0908\u0928\u093E\u0925\u0928\u0917\u0930, \u092A\u0941\u0923\u0947",
      gotra: "\u092D\u093E\u0930\u0926\u094D\u0935\u093E\u091C",
      publicDisplayConsent: true,
      donationType: "monetary",
      paymentMode: "upi_qr",
      amount: 2101,
      allocPooja: 501,
      allocPrasad: 600,
      allocCultural: 300,
      allocMandap: 400,
      allocMiravnuk: 300,
      miravnukSubType: "",
      inKindItemName: "",
      inKindQuantity: "",
      inKindEstimatedValue: 0,
      inKindCategory: "none",
      verifiedBy: "\u0936\u094D\u0930\u0940. \u0938\u093E\u0917\u0930 \u091C\u093E\u0927\u0935 (\u0905\u0927\u093F\u0915\u0943\u0924 \u0916\u091C\u093F\u0928\u0926\u093E\u0930)",
      createdAt: "2026-09-01T08:02:00.000Z"
    }
  },
  {
    collection: "publicDonations",
    id: "pub_seed_1003",
    data: {
      pavtiNumber: "ASVMM-2026-1003",
      donorName: "\u0936\u094D\u0930\u0940. \u092E\u0939\u0947\u0936 \u091A\u0902\u0926\u094D\u0930\u0915\u093E\u0902\u0924 \u0936\u093F\u0902\u0926\u0947",
      address: "\u0935\u0921\u0917\u093E\u0935 \u0936\u0947\u0930\u0940, \u092A\u0941\u0923\u0947",
      gotra: "\u0905\u0924\u094D\u0930\u0940",
      publicDisplayConsent: true,
      donationType: "monetary",
      paymentMode: "cash",
      amount: 1101,
      allocPooja: 301,
      allocPrasad: 400,
      allocCultural: 100,
      allocMandap: 200,
      allocMiravnuk: 100,
      miravnukSubType: "",
      inKindItemName: "",
      inKindQuantity: "",
      inKindEstimatedValue: 0,
      inKindCategory: "none",
      verifiedBy: "\u0936\u094D\u0930\u0940. \u0938\u093E\u0917\u0930 \u091C\u093E\u0927\u0935 (\u0905\u0927\u093F\u0915\u0943\u0924 \u0916\u091C\u093F\u0928\u0926\u093E\u0930)",
      createdAt: "2026-09-01T08:03:00.000Z"
    }
  },
  {
    collection: "publicDonations",
    id: "pub_seed_1004",
    data: {
      pavtiNumber: "ASVMM-2026-1004",
      donorName: "\u0938*** (\u0938\u0926\u094D\u092D\u0915\u094D\u0924 \u0926\u0947\u0923\u0917\u0940\u0926\u093E\u0930 \u2022 Privacy Protected)",
      address: "\u092A\u0941\u0923\u0947 \u092A\u0930\u093F\u0938\u0930 (\u0928\u093F\u0935\u093E\u0938 \u0924\u092A\u0936\u0940\u0932 \u0917\u094B\u092A\u0928\u0940\u092F)",
      gotra: "",
      publicDisplayConsent: false,
      donationType: "monetary",
      paymentMode: "upi_qr",
      amount: 501,
      allocPooja: 201,
      allocPrasad: 150,
      allocCultural: 50,
      allocMandap: 50,
      allocMiravnuk: 50,
      miravnukSubType: "",
      inKindItemName: "",
      inKindQuantity: "",
      inKindEstimatedValue: 0,
      inKindCategory: "none",
      verifiedBy: "\u0936\u094D\u0930\u0940. \u0938\u093E\u0917\u0930 \u091C\u093E\u0927\u0935 (\u0905\u0927\u093F\u0915\u0943\u0924 \u0916\u091C\u093F\u0928\u0926\u093E\u0930)",
      createdAt: "2026-09-01T08:04:00.000Z"
    }
  },
  {
    collection: "publicDonations",
    id: "pub_seed_1005",
    data: {
      pavtiNumber: "ASVMM-2026-1005",
      donorName: "\u0936\u094D\u0930\u0940. \u0905\u092E\u094B\u0932 \u092A\u094D\u0930\u0915\u093E\u0936 \u091C\u094B\u0936\u0940",
      address: "\u0938\u093E\u0908\u0928\u093E\u0925\u0928\u0917\u0930, \u092A\u0941\u0923\u0947",
      gotra: "\u0935\u0924\u094D\u0938",
      publicDisplayConsent: true,
      donationType: "monetary",
      paymentMode: "cash",
      amount: 1501,
      allocPooja: 501,
      allocPrasad: 500,
      allocCultural: 100,
      allocMandap: 200,
      allocMiravnuk: 200,
      miravnukSubType: "",
      inKindItemName: "",
      inKindQuantity: "",
      inKindEstimatedValue: 0,
      inKindCategory: "none",
      verifiedBy: "\u0936\u094D\u0930\u0940. \u0938\u093E\u0917\u0930 \u091C\u093E\u0927\u0935 (\u0905\u0927\u093F\u0915\u0943\u0924 \u0916\u091C\u093F\u0928\u0926\u093E\u0930)",
      createdAt: "2026-09-01T08:05:00.000Z"
    }
  },
  {
    collection: "donationSubmissions",
    id: "seed_1001",
    data: {
      pavtiNumber: "ASVMM-2026-1001",
      donorName: "\u0936\u094D\u0930\u0940. \u0930\u093E\u091C\u0947\u0902\u0926\u094D\u0930 \u0905\u0928\u0902\u0924 \u0915\u0941\u0932\u0915\u0930\u094D\u0923\u0940",
      address: "\u0938\u093E\u0908\u0928\u093E\u0925\u0928\u0917\u0930, \u092A\u0941\u0923\u0947",
      phone: "9822011001",
      gotra: "\u0915\u093E\u0936\u094D\u092F\u092A",
      publicDisplayConsent: true,
      donationType: "monetary",
      paymentMode: "upi_qr",
      amount: 5001,
      allocPooja: 1501,
      allocPrasad: 1500,
      allocCultural: 500,
      allocMandap: 1e3,
      allocMiravnuk: 500,
      miravnukSubType: "dhol_tasha",
      inKindItemName: "",
      inKindQuantity: "",
      inKindEstimatedValue: 0,
      inKindCategory: "none",
      utrReference: "624410012026",
      proofId: "",
      trackingTokenHash: "",
      status: "verified",
      dueDate: "",
      adminNote: "[BANK_VERIFIED:UTR=utr_624410012026:AMT=5001] \u0938\u094D\u091F\u0947\u091F \u092C\u0901\u0915 \u0916\u093E\u0924\u094D\u092F\u093E\u0924 \u091C\u092E\u093E \u0905\u0938\u0932\u094D\u092F\u093E\u091A\u0940 \u0916\u093E\u0924\u094D\u0930\u0940 \u0915\u0947\u0932\u0940",
      verifiedBy: "\u0936\u094D\u0930\u0940. \u0938\u093E\u0917\u0930 \u091C\u093E\u0927\u0935 (\u0905\u0927\u093F\u0915\u0943\u0924 \u0916\u091C\u093F\u0928\u0926\u093E\u0930)",
      createdAt: "2026-09-01T08:01:00.000Z",
      updatedAt: "2026-09-01T08:01:00.000Z"
    }
  },
  {
    collection: "donationSubmissions",
    id: "seed_1002",
    data: {
      pavtiNumber: "ASVMM-2026-1002",
      donorName: "\u0938\u094C. \u092A\u094D\u0930\u0923\u093E\u0932\u0940 \u0935 \u0936\u094D\u0930\u0940. \u0938\u0902\u0926\u0940\u092A \u0926\u0947\u0936\u092E\u0941\u0916",
      address: "\u0938\u093E\u0908\u0928\u093E\u0925\u0928\u0917\u0930, \u092A\u0941\u0923\u0947",
      phone: "9822011002",
      gotra: "\u092D\u093E\u0930\u0926\u094D\u0935\u093E\u091C",
      publicDisplayConsent: true,
      donationType: "monetary",
      paymentMode: "upi_qr",
      amount: 2101,
      allocPooja: 501,
      allocPrasad: 600,
      allocCultural: 300,
      allocMandap: 400,
      allocMiravnuk: 300,
      miravnukSubType: "",
      inKindItemName: "",
      inKindQuantity: "",
      inKindEstimatedValue: 0,
      inKindCategory: "none",
      utrReference: "624410022026",
      proofId: "",
      trackingTokenHash: "",
      status: "verified",
      dueDate: "",
      adminNote: "[BANK_VERIFIED:UTR=utr_624410022026:AMT=2101] \u092C\u0901\u0915 \u0938\u094D\u091F\u0947\u091F\u092E\u0947\u0902\u091F\u092E\u0927\u094D\u092F\u0947 \u091C\u092E\u093E \u0928\u094B\u0902\u0926 \u0924\u092A\u093E\u0938\u0942\u0928 \u092E\u0902\u091C\u0942\u0930",
      verifiedBy: "\u0936\u094D\u0930\u0940. \u0938\u093E\u0917\u0930 \u091C\u093E\u0927\u0935 (\u0905\u0927\u093F\u0915\u0943\u0924 \u0916\u091C\u093F\u0928\u0926\u093E\u0930)",
      createdAt: "2026-09-01T08:02:00.000Z",
      updatedAt: "2026-09-01T08:02:00.000Z"
    }
  },
  {
    collection: "donationSubmissions",
    id: "seed_1003",
    data: {
      pavtiNumber: "ASVMM-2026-1003",
      donorName: "\u0936\u094D\u0930\u0940. \u092E\u0939\u0947\u0936 \u091A\u0902\u0926\u094D\u0930\u0915\u093E\u0902\u0924 \u0936\u093F\u0902\u0926\u0947",
      address: "\u0935\u0921\u0917\u093E\u0935 \u0936\u0947\u0930\u0940, \u092A\u0941\u0923\u0947",
      phone: "9822011003",
      gotra: "\u0905\u0924\u094D\u0930\u0940",
      publicDisplayConsent: true,
      donationType: "monetary",
      paymentMode: "cash",
      amount: 1101,
      allocPooja: 301,
      allocPrasad: 400,
      allocCultural: 100,
      allocMandap: 200,
      allocMiravnuk: 100,
      miravnukSubType: "",
      inKindItemName: "",
      inKindQuantity: "",
      inKindEstimatedValue: 0,
      inKindCategory: "none",
      utrReference: "COUNTER-VERIFIED",
      proofId: "",
      trackingTokenHash: "",
      status: "verified",
      dueDate: "",
      adminNote: "[TREASURER_VERIFIED:MODE=cash:AMT=1101] \u092A\u094D\u0930\u0924\u094D\u092F\u0915\u094D\u0937 \u092E\u0902\u0921\u0933 \u0915\u093E\u0909\u0902\u091F\u0930\u0935\u0930 \u0930\u094B\u0916 \u0926\u0947\u0923\u0917\u0940 \u0938\u094D\u0935\u0940\u0915\u093E\u0930\u0932\u0940",
      verifiedBy: "\u0936\u094D\u0930\u0940. \u0938\u093E\u0917\u0930 \u091C\u093E\u0927\u0935 (\u0905\u0927\u093F\u0915\u0943\u0924 \u0916\u091C\u093F\u0928\u0926\u093E\u0930)",
      createdAt: "2026-09-01T08:03:00.000Z",
      updatedAt: "2026-09-01T08:03:00.000Z"
    }
  },
  {
    collection: "donationSubmissions",
    id: "seed_1004",
    data: {
      pavtiNumber: "ASVMM-2026-1004",
      donorName: "\u0936\u094D\u0930\u0940. \u0938\u0902\u0924\u094B\u0937 \u0935\u093E\u092E\u0928\u0930\u093E\u0935 \u092E\u094B\u0930\u0947",
      address: "\u0938\u093E\u0908\u0928\u093E\u0925\u0928\u0917\u0930, \u092A\u0941\u0923\u0947",
      phone: "9822011004",
      gotra: "\u0915\u094C\u0936\u093F\u0915",
      publicDisplayConsent: false,
      donationType: "monetary",
      paymentMode: "upi_qr",
      amount: 501,
      allocPooja: 201,
      allocPrasad: 150,
      allocCultural: 50,
      allocMandap: 50,
      allocMiravnuk: 50,
      miravnukSubType: "",
      inKindItemName: "",
      inKindQuantity: "",
      inKindEstimatedValue: 0,
      inKindCategory: "none",
      utrReference: "624410042026",
      proofId: "",
      trackingTokenHash: "",
      status: "verified",
      dueDate: "",
      adminNote: "[BANK_VERIFIED:UTR=utr_624410042026:AMT=501] \u092C\u0901\u0915 \u0916\u093E\u0924\u094D\u092F\u093E\u0924 \u091C\u092E\u093E \u0930\u0915\u094D\u0915\u092E \u0924\u092A\u093E\u0938\u0942\u0928 \u092E\u0902\u091C\u0942\u0930",
      verifiedBy: "\u0936\u094D\u0930\u0940. \u0938\u093E\u0917\u0930 \u091C\u093E\u0927\u0935 (\u0905\u0927\u093F\u0915\u0943\u0924 \u0916\u091C\u093F\u0928\u0926\u093E\u0930)",
      createdAt: "2026-09-01T08:04:00.000Z",
      updatedAt: "2026-09-01T08:04:00.000Z"
    }
  },
  {
    collection: "donationSubmissions",
    id: "seed_1005",
    data: {
      pavtiNumber: "ASVMM-2026-1005",
      donorName: "\u0936\u094D\u0930\u0940. \u0905\u092E\u094B\u0932 \u092A\u094D\u0930\u0915\u093E\u0936 \u091C\u094B\u0936\u0940",
      address: "\u0938\u093E\u0908\u0928\u093E\u0925\u0928\u0917\u0930, \u092A\u0941\u0923\u0947",
      phone: "9822011005",
      gotra: "\u0935\u0924\u094D\u0938",
      publicDisplayConsent: true,
      donationType: "monetary",
      paymentMode: "cash",
      amount: 1501,
      allocPooja: 501,
      allocPrasad: 500,
      allocCultural: 100,
      allocMandap: 200,
      allocMiravnuk: 200,
      miravnukSubType: "",
      inKindItemName: "",
      inKindQuantity: "",
      inKindEstimatedValue: 0,
      inKindCategory: "none",
      utrReference: "COUNTER-VERIFIED",
      proofId: "",
      trackingTokenHash: "",
      status: "verified",
      dueDate: "",
      adminNote: "[TREASURER_VERIFIED:MODE=cash:AMT=1501] \u092A\u094D\u0930\u0924\u094D\u092F\u0915\u094D\u0937 \u092E\u0902\u0921\u0933 \u0915\u093E\u0909\u0902\u091F\u0930\u0935\u0930 \u0930\u094B\u0916 \u0926\u0947\u0923\u0917\u0940 \u0938\u094D\u0935\u0940\u0915\u093E\u0930\u0932\u0940",
      verifiedBy: "\u0936\u094D\u0930\u0940. \u0938\u093E\u0917\u0930 \u091C\u093E\u0927\u0935 (\u0905\u0927\u093F\u0915\u0943\u0924 \u0916\u091C\u093F\u0928\u0926\u093E\u0930)",
      createdAt: "2026-09-01T08:05:00.000Z",
      updatedAt: "2026-09-01T08:05:00.000Z"
    }
  }
];
function requireDatabaseUrl() {
  if (!pgConfig.connectionString) {
    throw new Error("DATABASE_URL is required for PostgreSQL persistence.");
  }
}
function initPostgres() {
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
        const salt = crypto2.randomBytes(16).toString("hex");
        const hash = crypto2.scryptSync(password, salt, 64).toString("hex");
        await pool.query(
          `INSERT INTO admin_users(id,username,email,password_salt,password_hash)
           VALUES($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`,
          [
            process.env.ADMIN_ID || "ynXkw20n8wdlXG8QjttHw8Mw05q2",
            "mandaladmin",
            process.env.ADMIN_EMAIL || "jadhavsagar281@gmail.com",
            salt,
            hash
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
function tokenFrom(req) {
  return String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
}
async function verifyPostgresSession(req) {
  await initPostgres();
  const token = tokenFrom(req);
  if (!token) return null;
  const hash = crypto2.createHash("sha256").update(token).digest("hex");
  const result = await pool.query(
    `SELECT u.id,u.username,u.email,s.created_at FROM admin_sessions s JOIN admin_users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>NOW()`,
    [hash]
  );
  return result.rows[0] || null;
}
async function verifyPostgresBearer(authorization) {
  await initPostgres();
  const token = String(authorization || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return { authorized: false, error: "Missing administrator session." };
  const hash = crypto2.createHash("sha256").update(token).digest("hex");
  const result = await pool.query(
    `SELECT u.id,u.email,s.created_at FROM admin_sessions s JOIN admin_users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>NOW()`,
    [hash]
  );
  const user = result.rows[0];
  return user ? {
    authorized: true,
    uid: user.id,
    email: user.email,
    provider: "password",
    authTime: Math.floor(new Date(user.created_at).getTime() / 1e3)
  } : { authorized: false, error: "Administrator session expired or invalid." };
}
var publicRead = /* @__PURE__ */ new Set(["mandalConfig", "publicDonations", "expenses", "queueMetrics", "donationTracking"]);
var publicWrite = /* @__PURE__ */ new Set(["donationSubmissions", "donationTracking", "paymentProofs", "feedback"]);
function registerPostgresRoutes(app) {
  app.post("/api/auth/login", async (req, res, next) => {
    try {
      await initPostgres();
      const username = String(req.body?.username || "").trim().toLowerCase();
      const password = String(req.body?.password || "");
      const configuredEmail = String(process.env.ADMIN_EMAIL || "jadhavsagar281@gmail.com").trim().toLowerCase();
      const configuredAdminId = String(process.env.ADMIN_ID || "ynXkw20n8wdlXG8QjttHw8Mw05q2").trim();
      let found = await pool.query(
        "SELECT * FROM admin_users WHERE lower(username)=$1 OR lower(email)=$1",
        [username]
      );
      let user = found.rows[0];
      if (!user && (username === "mandaladmin" || username === configuredEmail)) {
        const existingAny = await pool.query("SELECT COUNT(*)::int AS cnt FROM admin_users");
        if ((existingAny.rows[0]?.cnt ?? 0) === 0) {
          if (password.length < 8) {
            return void res.status(400).json({
              code: "auth/weak-password",
              error: "Initial administrator password must be at least 8 characters long."
            });
          }
          const salt = crypto2.randomBytes(16).toString("hex");
          const hash = crypto2.scryptSync(password, salt, 64).toString("hex");
          await pool.query(
            `INSERT INTO admin_users(id,username,email,password_salt,password_hash)
             VALUES($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`,
            [configuredAdminId, "mandaladmin", configuredEmail, salt, hash]
          );
          found = await pool.query(
            "SELECT * FROM admin_users WHERE lower(username)=$1 OR lower(email)=$1",
            [username]
          );
          user = found.rows[0];
        }
      }
      if (!user) {
        return void res.status(401).json({
          code: "auth/invalid-credential",
          error: "Invalid administrator credentials."
        });
      }
      const actual = crypto2.scryptSync(password, user.password_salt, 64);
      const expected = Buffer.from(user.password_hash, "hex");
      if (actual.length !== expected.length || !crypto2.timingSafeEqual(actual, expected)) {
        return void res.status(401).json({
          code: "auth/invalid-credential",
          error: "Invalid administrator credentials."
        });
      }
      const token = crypto2.randomBytes(32).toString("base64url");
      const tokenHash = crypto2.createHash("sha256").update(token).digest("hex");
      await pool.query(
        `INSERT INTO admin_sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 hour')`,
        [tokenHash, user.id]
      );
      const authTime = Math.floor(Date.now() / 1e3);
      res.json({
        token,
        user: {
          uid: user.id,
          email: user.email,
          displayName: "Mandal Administrator",
          authTime
        }
      });
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/auth/me", async (req, res, next) => {
    try {
      const user = await verifyPostgresSession(req);
      res.json({
        user: user ? {
          uid: user.id,
          email: user.email,
          displayName: "Mandal Administrator",
          authTime: Math.floor(new Date(user.created_at).getTime() / 1e3)
        } : null
      });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/auth/logout", async (req, res, next) => {
    try {
      const token = tokenFrom(req);
      if (token) {
        await initPostgres();
        await pool.query("DELETE FROM admin_sessions WHERE token_hash=$1", [
          crypto2.createHash("sha256").update(token).digest("hex")
        ]);
      }
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });
  app.put("/api/auth/password", async (req, res, next) => {
    try {
      const user = await verifyPostgresSession(req);
      if (!user) return void res.status(403).json({ error: "Administrator session required." });
      const password = String(req.body?.password || "");
      if (password.length < 8) {
        return void res.status(400).json({ error: "Password must be at least 8 characters." });
      }
      const salt = crypto2.randomBytes(16).toString("hex");
      const hash = crypto2.scryptSync(password, salt, 64).toString("hex");
      await pool.query(
        "UPDATE admin_users SET password_salt=$1,password_hash=$2,updated_at=NOW() WHERE id=$3",
        [salt, hash, user.id]
      );
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/documents/:collection", async (req, res, next) => {
    try {
      await initPostgres();
      const admin = await verifyPostgresSession(req);
      if (!admin && !publicRead.has(req.params.collection)) {
        return void res.status(403).json({ error: "Forbidden" });
      }
      const result = await pool.query(
        "SELECT id,data FROM app_documents WHERE collection=$1 ORDER BY updated_at DESC",
        [req.params.collection]
      );
      res.json({ documents: result.rows });
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/documents/:collection/:id", async (req, res, next) => {
    try {
      await initPostgres();
      const admin = await verifyPostgresSession(req);
      if (!admin && !publicRead.has(req.params.collection)) {
        return void res.status(403).json({ error: "Forbidden" });
      }
      const result = await pool.query(
        "SELECT data FROM app_documents WHERE collection=$1 AND id=$2",
        [req.params.collection, req.params.id]
      );
      res.json({ document: result.rows[0]?.data || null });
    } catch (error) {
      next(error);
    }
  });
  app.put("/api/documents/:collection/:id", async (req, res, next) => {
    try {
      await initPostgres();
      const admin = await verifyPostgresSession(req);
      if (!admin && !publicWrite.has(req.params.collection)) {
        return void res.status(403).json({ error: "Forbidden" });
      }
      const data = req.body?.data || {};
      const merge = Boolean(req.body?.merge);
      if (!admin) {
        if (merge) return void res.status(403).json({ error: "Public updates are forbidden" });
        const inserted = await pool.query(
          "INSERT INTO app_documents(collection,id,data) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING RETURNING id",
          [req.params.collection, req.params.id, JSON.stringify(data)]
        );
        if (!inserted.rowCount) {
          return void res.status(409).json({ error: "Document already exists" });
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
  app.post("/api/documents/batch", async (req, res, next) => {
    let client;
    try {
      await initPostgres();
      client = await pool.connect();
      const admin = await verifyPostgresSession(req);
      const operations = Array.isArray(req.body?.operations) ? req.body.operations : [];
      if (operations.some(
        (op) => !admin && (!publicWrite.has(String(op.collection)) || Boolean(op.merge))
      )) {
        return void res.status(403).json({ error: "Forbidden" });
      }
      await client.query("BEGIN");
      for (const op of operations) {
        if (!admin) {
          const inserted = await client.query(
            "INSERT INTO app_documents(collection,id,data) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING RETURNING id",
            [op.collection, op.id, JSON.stringify(op.data || {})]
          );
          if (!inserted.rowCount) {
            throw Object.assign(new Error("Document already exists"), { status: 409 });
          }
        } else {
          await client.query(
            `INSERT INTO app_documents(collection,id,data) VALUES($1,$2,$3::jsonb) ON CONFLICT(collection,id) DO UPDATE SET data=CASE WHEN $4 THEN app_documents.data||EXCLUDED.data ELSE EXCLUDED.data END,updated_at=NOW()`,
            [op.collection, op.id, JSON.stringify(op.data || {}), Boolean(op.merge)]
          );
        }
      }
      await client.query("COMMIT");
      res.json({ ok: true });
    } catch (error) {
      if (client) await client.query("ROLLBACK").catch(() => void 0);
      next(error);
    } finally {
      client?.release();
    }
  });
}
var postgresStorageBackend = {
  async uploadWriteOnce(input) {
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
          input.buffer
        ]
      );
      return {
        status: "stored",
        generation,
        md5Hash: crypto2.createHash("md5").update(input.buffer).digest("base64"),
        sizeBytes: input.buffer.length
      };
    } catch (error) {
      if (error?.code === "23505") {
        return { status: "conflict", error: "Write-once proof already exists." };
      }
      return { status: "failed", error: error instanceof Error ? error.message : String(error) };
    }
  },
  async downloadProof(input) {
    await initPostgres();
    const result = await pool.query("SELECT * FROM private_proofs WHERE proof_id=$1", [
      input.proofId
    ]);
    const row = result.rows[0];
    if (!row) return { found: false };
    return {
      found: true,
      buffer: row.data,
      mimeType: row.mime_type,
      fileName: row.file_name,
      storagePath: row.storage_path,
      sha256Hash: row.sha256_hash
    };
  }
};
function createPostgresTransactionalAdapter() {
  const get = async (collection, id) => {
    await initPostgres();
    const r = await pool.query(
      "SELECT data,updated_at FROM app_documents WHERE collection=$1 AND id=$2",
      [collection, id]
    );
    return r.rows[0] || null;
  };
  return {
    async getVerifiedUtrLock(key) {
      const row = await get("verifiedUtrs", key);
      if (!row) return null;
      return {
        utrKey: key,
        ...row.data,
        pavtiNumber: normalizePavtiPrefix(String(row.data?.pavtiNumber || ""))
      };
    },
    async getAuthoritativeSubmission(id) {
      const row = await get("donationSubmissions", id);
      if (!row) return null;
      return {
        id,
        ...row.data,
        pavtiNumber: normalizePavtiPrefix(String(row.data?.pavtiNumber || "")),
        updateTime: new Date(row.updated_at).toISOString()
      };
    },
    async getReceiptCounter(year) {
      const row = await get("receiptCounters", year);
      return row ? { lastSeq: Number(row.data.lastSeq || 1e3), updateTime: new Date(row.updated_at).toISOString() } : null;
    },
    async commitApprovalTransaction(params) {
      await initPostgres();
      const client = await pool.connect();
      try {
        await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
        const current = await client.query(
          `SELECT data,updated_at FROM app_documents WHERE collection='donationSubmissions' AND id=$1 FOR UPDATE`,
          [params.submission.id]
        );
        if (!current.rows[0]) {
          await client.query("ROLLBACK");
          return { committed: false, conflictReason: "SUBMISSION_NOT_FOUND" };
        }
        if (params.utrKey && params.utrLock) {
          await client.query(
            `INSERT INTO app_documents(collection,id,data) VALUES('verifiedUtrs',$1,$2::jsonb)`,
            [params.utrKey, JSON.stringify(params.utrLock)]
          );
        }
        const now = (/* @__PURE__ */ new Date()).toISOString();
        await client.query(
          `UPDATE app_documents SET data=data||$2::jsonb,updated_at=NOW() WHERE collection='donationSubmissions' AND id=$1`,
          [
            params.submission.id,
            JSON.stringify({
              status: "verified",
              pavtiNumber: params.pavtiNumber,
              paymentMode: params.submission.paymentMode === "pledge" ? "cash" : params.submission.paymentMode,
              utrReference: params.utrLock?.utrReference || params.submission.utrReference,
              adminNote: params.approvalNote,
              verifiedBy: params.publicDonation.verifiedBy,
              updatedAt: now
            })
          ]
        );
        const writes = [
          [
            "receiptCounters",
            params.yearAscii,
            {
              year: params.yearAscii,
              lastSeq: params.nextSeq,
              updatedBy: params.actorUid,
              updatedAt: now
            }
          ],
          [
            "publicDonations",
            String(params.publicDonation.id || `pub_${params.submission.id}`),
            { ...params.publicDonation, createdAt: now }
          ],
          ["auditLogs", String(params.auditLog.id), { ...params.auditLog, createdAt: now }]
        ];
        if (params.submission.trackingTokenHash?.length === 64) {
          writes.push([
            "donationTracking",
            params.submission.trackingTokenHash,
            {
              pavtiNumber: params.pavtiNumber,
              status: "verified",
              adminNote: params.approvalNote,
              verifiedBy: params.publicDonation.verifiedBy,
              publicDonationId: String(params.publicDonation.id || `pub_${params.submission.id}`),
              updatedAt: now
            }
          ]);
        }
        for (const [collection, id, data] of writes) {
          await client.query(
            `INSERT INTO app_documents(collection,id,data) VALUES($1,$2,$3::jsonb) ON CONFLICT(collection,id) DO UPDATE SET data=app_documents.data||EXCLUDED.data,updated_at=NOW()`,
            [collection, id, JSON.stringify(data)]
          );
        }
        await client.query("COMMIT");
        return { committed: true };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => void 0);
        return {
          committed: false,
          conflictReason: error?.code === "23505" ? "CONFLICT" : String(error?.message || error)
        };
      } finally {
        client.release();
      }
    },
    async commitCounterPavtiTransaction(params) {
      await initPostgres();
      const client = await pool.connect();
      try {
        await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const counterRow = [
          "receiptCounters",
          params.yearAscii,
          {
            year: params.yearAscii,
            lastSeq: params.nextSeq,
            updatedBy: params.actorUid,
            updatedAt: now
          }
        ];
        await client.query(
          `INSERT INTO app_documents(collection,id,data) VALUES($1,$2,$3::jsonb) ON CONFLICT(collection,id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()`,
          [counterRow[0], counterRow[1], JSON.stringify(counterRow[2])]
        );
        for (const [collection, id, data] of [
          [
            "donationSubmissions",
            params.subId,
            { ...params.submissionRecord, createdAt: now, updatedAt: now }
          ],
          ["publicDonations", params.pubId, { ...params.publicDonation, createdAt: now }],
          ["auditLogs", String(params.auditLog.id), { ...params.auditLog, createdAt: now }]
        ]) {
          await client.query(
            `INSERT INTO app_documents(collection,id,data) VALUES($1,$2,$3::jsonb)`,
            [collection, id, JSON.stringify(data)]
          );
        }
        await client.query("COMMIT");
        return { committed: true };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => void 0);
        return { committed: false, conflictReason: String(error?.message || error) };
      } finally {
        client.release();
      }
    }
  };
}

// src/utils/money.ts
function toPaise(value, minimumRupees = 1) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  if (!/^[0-9]+(?:\.[0-9]{1,2})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(paise) && paise >= minimumRupees * 100 && paise <= 1e9 ? paise : null;
}
function validAllocations(amount, allocations) {
  const expected = toPaise(amount);
  const parts = allocations.map((value) => toPaise(value, 0));
  return expected !== null && parts.every((part) => part !== null) && parts.reduce((sum, part) => sum + (part ?? 0), 0) === expected;
}

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var asyncRoute = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};
function hasValidImageMagicBytes(buf, mimeType) {
  if (buf.length < 12) return false;
  if (mimeType === "image/jpeg") {
    return buf[0] === 255 && buf[1] === 216 && buf[2] === 255;
  }
  if (mimeType === "image/png") {
    return buf.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
  }
  if (mimeType === "image/webp") {
    return buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP";
  }
  return false;
}
function normalizeServerUtrKey(rawUtr) {
  const cleaned = String(rawUtr || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  return cleaned ? `utr_${cleaned.slice(0, 80)}` : "";
}
function hasValidDonationAmounts(donation) {
  const allocations = ["allocPooja", "allocPrasad", "allocCultural", "allocMandap", "allocMiravnuk"].map((key) => donation[key] ?? 0);
  if (toPaise(donation.inKindEstimatedValue ?? 0, 0) === null) return false;
  if (donation.donationType === "in_kind" || donation.paymentMode === "in_kind") {
    return toPaise(donation.amount, 0) === 0 && allocations.every((value) => toPaise(value, 0) === 0);
  }
  return validAllocations(donation.amount, allocations);
}
function createApp(options = {}) {
  const app = express();
  const verifyToken = options.tokenVerifier || (async (header) => verifyPostgresBearer(header));
  const storageBackend = options.storageBackend || postgresStorageBackend;
  const transactionAdapter = options.transactionAdapter || createPostgresTransactionalAdapter();
  app.use(express.json({ limit: "3mb" }));
  registerPostgresRoutes(app);
  app.get("/api/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "shree-sarvajanik-ganeshotsav-mandal-backend",
      paymentGateway: "manual_upi_verification_only",
      database: "postgresql",
      proofStorage: "postgresql_bytea_write_once_private",
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  });
  app.post("/api/upi-uri", (req, res) => {
    const { upiId, payeeName, amount, note } = req.body || {};
    const cleanUpi = String(upiId || "").trim();
    const amountPaise = toPaise(amount);
    const numericAmount = amountPaise === null ? 0 : amountPaise / 100;
    if (!cleanUpi || !/^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/.test(cleanUpi)) {
      res.status(400).json({
        valid: false,
        error: "Invalid UPI VPA format (expected handle@bank)."
      });
      return;
    }
    if (amountPaise === null) {
      res.status(400).json({
        valid: false,
        error: "Amount must be between \u20B91 and \u20B91,00,00,000."
      });
      return;
    }
    const safeName = String(payeeName || "Ganesh Utsav Mandal").slice(0, 80);
    const safeNote = String(note || "Ganesh Utsav Vargani").slice(0, 60);
    const upiUri = `upi://pay?pa=${encodeURIComponent(cleanUpi)}&pn=${encodeURIComponent(
      safeName
    )}&am=${numericAmount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(safeNote)}`;
    res.json({
      valid: true,
      upiUri,
      amount: numericAmount,
      upiId: cleanUpi
    });
  });
  app.post("/api/validate-utr", asyncRoute(async (req, res) => {
    const { utrReference, amount, mimeType, sizeBytes } = req.body || {};
    const cleanUtr = String(utrReference || "").trim();
    const amountPaise = toPaise(amount);
    if (cleanUtr.length > 80) {
      res.status(400).json({
        valid: false,
        error: "Payment reference must be 80 characters or fewer."
      });
      return;
    }
    if (amountPaise === null) {
      res.status(400).json({
        valid: false,
        error: "Donation amount must be greater than \u20B90."
      });
      return;
    }
    const allowedMimes = ["image/jpeg", "image/png", "image/webp"];
    if (!allowedMimes.includes(String(mimeType))) {
      res.status(400).json({
        valid: false,
        error: "Screenshot must be a valid JPG, PNG, or WebP image."
      });
      return;
    }
    if (typeof sizeBytes !== "number" || !Number.isSafeInteger(sizeBytes) || sizeBytes < 10 || sizeBytes > 2097152) {
      res.status(400).json({
        valid: false,
        error: "Compressed screenshot size exceeds 2MB storage limit."
      });
      return;
    }
    res.json({
      valid: true,
      normalizedUtr: cleanUtr
    });
  }));
  app.post("/api/storage/upload", asyncRoute(async (req, res) => {
    const { proofId, purpose, fileName, mimeType, base64Data, dataUrl, sha256Hash } = req.body || {};
    const cleanProofId = String(proofId || "").trim();
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(cleanProofId)) {
      res.status(400).json({ error: "Invalid proofId format." });
      return;
    }
    if (purpose !== "upi_screenshot" && purpose !== "expense_bill") {
      res.status(400).json({ error: "Invalid proof purpose." });
      return;
    }
    if (purpose === "expense_bill") {
      const adminCheck = await verifyToken(req.headers.authorization);
      if (!adminCheck.authorized) {
        res.status(403).json({
          error: adminCheck.error || "Only authorized administrators can upload expense bills."
        });
        return;
      }
    }
    const allowedMimes = ["image/jpeg", "image/png", "image/webp"];
    if (!allowedMimes.includes(String(mimeType))) {
      res.status(400).json({ error: "Unsupported image MIME type." });
      return;
    }
    const payloadString = typeof base64Data === "string" && base64Data.length >= 16 ? base64Data : typeof dataUrl === "string" ? dataUrl : "";
    if (typeof payloadString !== "string" || payloadString.length < 16) {
      res.status(400).json({ error: "Missing image binary payload." });
      return;
    }
    const rawBase64 = payloadString.includes(",") ? payloadString.split(",")[1] : payloadString;
    const buffer = Buffer.from(rawBase64, "base64");
    if (buffer.length < 10 || buffer.length > 2 * 1024 * 1024) {
      res.status(400).json({ error: "Image size must be between 10 bytes and 2MB." });
      return;
    }
    if (!hasValidImageMagicBytes(buffer, String(mimeType))) {
      res.status(400).json({ error: "Binary file header does not match valid JPG/PNG/WebP image." });
      return;
    }
    const computedHash = crypto3.createHash("sha256").update(buffer).digest("hex");
    if (sha256Hash && String(sha256Hash).toLowerCase() !== computedHash) {
      res.status(400).json({ error: "SHA-256 integrity hash mismatch." });
      return;
    }
    const ext = mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : "jpg";
    const storagePath = `proofs/${purpose}/${cleanProofId}.${ext}`;
    const safeFileName = String(fileName || `${cleanProofId}.${ext}`).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 140);
    const uploadOutcome = await storageBackend.uploadWriteOnce({
      bucket: "postgresql",
      proofId: cleanProofId,
      storagePath,
      fileName: safeFileName,
      mimeType: String(mimeType),
      buffer,
      sha256Hash: computedHash,
      purpose,
      authHeader: req.headers.authorization
    });
    if (uploadOutcome.status === "conflict") {
      res.status(409).json({
        ok: false,
        error: uploadOutcome.error || "Write-once policy: Proof object already exists. Overwriting payment proofs is strictly forbidden."
      });
      return;
    }
    if (uploadOutcome.status !== "stored" || !uploadOutcome.generation) {
      res.status(502).json({
        ok: false,
        error: uploadOutcome.error || "Failed to durably store the private proof object."
      });
      return;
    }
    res.status(201).json({
      ok: true,
      proofId: cleanProofId,
      storagePath,
      storageProvider: "postgresql_bytea",
      fileName: safeFileName,
      mimeType: String(mimeType),
      sizeBytes: buffer.length,
      sha256Hash: computedHash,
      generation: uploadOutcome.generation,
      uploadedToBucket: true
    });
  }));
  app.get("/api/storage/proofs/:proofId", asyncRoute(async (req, res) => {
    const cleanProofId = String(req.params.proofId || "").trim();
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(cleanProofId)) {
      res.status(400).json({ error: "Invalid proofId." });
      return;
    }
    const adminCheck = await verifyToken(req.headers.authorization);
    if (!adminCheck.authorized) {
      res.status(403).json({
        error: adminCheck.error || "Forbidden: Only verified Mandal administrators can access private payment screenshots."
      });
      return;
    }
    const downloaded = await storageBackend.downloadProof({
      bucket: "postgresql",
      proofId: cleanProofId,
      authHeader: req.headers.authorization
    });
    if (!downloaded.found || !downloaded.buffer || !downloaded.mimeType) {
      res.status(404).json({ error: "Private proof object not found." });
      return;
    }
    const hash = downloaded.sha256Hash || crypto3.createHash("sha256").update(downloaded.buffer).digest("hex");
    res.setHeader("Cache-Control", "private, no-store, no-cache, must-revalidate");
    res.json({
      ok: true,
      proofId: cleanProofId,
      fileName: downloaded.fileName || `${cleanProofId}.jpg`,
      mimeType: downloaded.mimeType,
      sizeBytes: downloaded.buffer.length,
      sha256Hash: hash,
      storagePath: downloaded.storagePath || `proofs/upi_screenshot/${cleanProofId}.jpg`,
      storageProvider: "postgresql_bytea",
      dataUrl: `data:${downloaded.mimeType};base64,${downloaded.buffer.toString("base64")}`
    });
  }));
  app.post("/api/admin/approve-donation", asyncRoute(async (req, res) => {
    const adminCheck = await verifyToken(req.headers.authorization);
    if (!adminCheck.authorized) {
      res.status(403).json({
        error: adminCheck.error || "Forbidden: Only verified Mandal administrators can approve donations."
      });
      return;
    }
    const {
      submissionId: rawSubmissionId,
      submission: clientSubmission,
      bankVerification,
      reason,
      festivalYear,
      actorName,
      treasurerName
    } = req.body || {};
    const subId = String(rawSubmissionId || clientSubmission?.id || "").trim();
    if (!subId) {
      res.status(400).json({ error: "Missing valid submissionId." });
      return;
    }
    const MAX_TX_ATTEMPTS = 6;
    for (let attempt = 1; attempt <= MAX_TX_ATTEMPTS; attempt++) {
      const authoritativeSub = await transactionAdapter.getAuthoritativeSubmission(
        subId,
        req.headers.authorization
      );
      if (!authoritativeSub) {
        res.status(404).json({
          error: `Authoritative donation submission ${subId} not found in PostgreSQL. Approval rejected.`,
          code: "SUBMISSION_NOT_FOUND"
        });
        return;
      }
      if (!hasValidDonationAmounts(authoritativeSub)) {
        res.status(400).json({ code: "INVALID_DONATION_AMOUNTS", error: "Amounts must be within INR 1.00\u201310,000,000.00 with at most two decimal places; nonnegative allocations must total the donation." });
        return;
      }
      if (clientSubmission && typeof clientSubmission === "object") {
        if (clientSubmission.amount !== void 0 && Number(clientSubmission.amount) !== Number(authoritativeSub.amount)) {
          res.status(400).json({
            error: `Security violation: Browser-supplied amount (\u20B9${clientSubmission.amount}) does not match authoritative PostgreSQL record (\u20B9${authoritativeSub.amount}).`,
            code: "TAMPERED_SUBMISSION_AMOUNT"
          });
          return;
        }
        if (clientSubmission.utrReference !== void 0 && normalizeServerUtrKey(clientSubmission.utrReference) !== normalizeServerUtrKey(authoritativeSub.utrReference)) {
          res.status(400).json({
            error: "Security violation: Browser-supplied UTR reference does not match authoritative PostgreSQL record.",
            code: "TAMPERED_SUBMISSION_UTR"
          });
          return;
        }
        if (clientSubmission.paymentMode !== void 0 && clientSubmission.paymentMode !== authoritativeSub.paymentMode) {
          res.status(400).json({
            error: "Security violation: Browser-supplied paymentMode does not match authoritative PostgreSQL record.",
            code: "TAMPERED_PAYMENT_MODE"
          });
          return;
        }
      }
      if (authoritativeSub.status === "verified") {
        res.status(409).json({
          error: `Submission ${subId} is already verified under Pavti #${authoritativeSub.pavtiNumber}. Duplicate approval blocked.`,
          code: "ALREADY_VERIFIED",
          existingPavtiNumber: authoritativeSub.pavtiNumber
        });
        return;
      }
      const supportedApproval = authoritativeSub.paymentMode === "upi_qr" && ["pending_verification", "clarification_requested"].includes(authoritativeSub.status) || authoritativeSub.paymentMode === "cash" && authoritativeSub.status === "pending_verification" || authoritativeSub.paymentMode === "pledge" && ["pledged_pending", "pledged_overdue"].includes(authoritativeSub.status);
      if (!supportedApproval) {
        res.status(400).json({
          code: "UNSUPPORTED_APPROVAL_FLOW",
          error: "This submission is not in an approvable pending state."
        });
        return;
      }
      const isUpiPayment = authoritativeSub.paymentMode === "upi_qr";
      const utrReference = String(authoritativeSub.utrReference || "").trim();
      const bankReferenceUtr = String(bankVerification?.bankReferenceUtr || "").trim();
      const utrKey = isUpiPayment ? normalizeServerUtrKey(bankReferenceUtr) : "";
      if (isUpiPayment) {
        const bv = bankVerification;
        if (!bv || bv.bankStatementConfirmed !== true) {
          res.status(400).json({
            error: "Mandatory bank credit verification required: Administrator must independently confirm actual credit in the Mandal bank statement (bankStatementConfirmed: true).",
            code: "BANK_VERIFICATION_REQUIRED"
          });
          return;
        }
        if (Number(bv.verifiedAmount) !== Number(authoritativeSub.amount)) {
          res.status(400).json({
            error: `Bank credit amount mismatch: Verified bank credit (\u20B9${bv.verifiedAmount}) does not match stored submission amount (\u20B9${authoritativeSub.amount}).`,
            code: "BANK_AMOUNT_MISMATCH"
          });
          return;
        }
        if (!/^[0-9]{12}$/.test(bankReferenceUtr) || /^[0-9]{12}$/.test(utrReference) && utrReference !== bankReferenceUtr) {
          res.status(400).json({
            error: "Bank statement UTR must be 12 digits and must match any 12-digit reference supplied by the donor.",
            code: "BANK_UTR_MISMATCH"
          });
          return;
        }
      }
      if (isUpiPayment && utrKey) {
        const existingLock = await transactionAdapter.getVerifiedUtrLock(
          utrKey,
          req.headers.authorization
        );
        if (existingLock) {
          res.status(409).json({
            error: `Duplicate UTR blocked: UTR ${utrReference} is already locked under Pavti #${existingLock.pavtiNumber}.`,
            code: "DUPLICATE_UTR_LOCKED",
            existingPavtiNumber: existingLock.pavtiNumber
          });
          return;
        }
      }
      const yearAscii = getFestivalYearAscii(festivalYear);
      const counterDoc = await transactionAdapter.getReceiptCounter(
        yearAscii,
        req.headers.authorization
      );
      const nextSeq = (counterDoc ? counterDoc.lastSeq : 1e3) + 1;
      const pavtiNumber = `ASVMM-${yearAscii}-${String(nextSeq).padStart(4, "0")}`;
      const publicDocId = `pub_${subId}`;
      const safeActorName = String(
        actorName || treasurerName || adminCheck.email || "Treasurer"
      ).slice(0, 120);
      const safeActorEmail = String(adminCheck.email || "Administrator").toLowerCase();
      const safeActorUid = String(adminCheck.uid || ADMIN_IDENTITY.uid);
      const normalizedUtr = bankReferenceUtr.toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 80);
      const numericAmount = Number(authoritativeSub.amount);
      const rawNote = String(
        bankVerification?.verificationNote || reason || `Verified bank credit of \u20B9${numericAmount} (UTR: ${normalizedUtr}) in Mandal bank statement`
      ).trim();
      const resolvedPaymentMode = authoritativeSub.paymentMode === "pledge" ? "cash" : authoritativeSub.paymentMode;
      const verificationPrefix = isUpiPayment ? `[BANK_VERIFIED:UTR=${utrKey}:AMT=${numericAmount}]` : `[TREASURER_VERIFIED:MODE=${resolvedPaymentMode}:AMT=${numericAmount}]`;
      const approvalNote = (rawNote.startsWith("[BANK_VERIFIED:") || rawNote.startsWith("[TREASURER_VERIFIED:") ? rawNote : `${verificationPrefix} ${rawNote}`).slice(0, 240);
      const sanitizedDonor = sanitizeDonorForPublicLedger({
        donorName: authoritativeSub.donorName,
        address: authoritativeSub.address,
        gotra: authoritativeSub.gotra,
        publicDisplayConsent: Boolean(authoritativeSub.publicDisplayConsent)
      });
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const utrLockRecord = isUpiPayment && utrKey ? {
        utrKey,
        utrReference: bankReferenceUtr,
        submissionId: subId,
        publicDonationId: publicDocId,
        pavtiNumber,
        donorName: authoritativeSub.donorName.slice(0, 140),
        amount: Number(authoritativeSub.amount) || 0,
        verifiedBy: safeActorName,
        verifiedByUid: safeActorUid,
        createdAt: nowIso
      } : null;
      const publicDonation = {
        id: publicDocId,
        pavtiNumber,
        donorName: sanitizedDonor.donorName,
        address: sanitizedDonor.address,
        gotra: sanitizedDonor.gotra,
        publicDisplayConsent: sanitizedDonor.publicDisplayConsent,
        donationType: authoritativeSub.donationType || "monetary",
        paymentMode: resolvedPaymentMode,
        amount: Number(authoritativeSub.amount) || 0,
        allocPooja: Number(authoritativeSub.allocPooja) || 0,
        allocPrasad: Number(authoritativeSub.allocPrasad) || 0,
        allocCultural: Number(authoritativeSub.allocCultural) || 0,
        allocMandap: Number(authoritativeSub.allocMandap) || 0,
        allocMiravnuk: Number(authoritativeSub.allocMiravnuk) || 0,
        miravnukSubType: String(authoritativeSub.miravnukSubType || ""),
        inKindItemName: String(authoritativeSub.inKindItemName || ""),
        inKindQuantity: String(authoritativeSub.inKindQuantity || ""),
        inKindEstimatedValue: Number(authoritativeSub.inKindEstimatedValue) || 0,
        inKindCategory: authoritativeSub.inKindCategory || "none",
        verifiedBy: safeActorName
      };
      const auditLog = {
        id: `srv_${pavtiNumber}`,
        submissionId: subId,
        pavtiNumber,
        donorName: authoritativeSub.donorName.slice(0, 140),
        amount: Number(authoritativeSub.amount) || 0,
        utrReference: isUpiPayment ? bankReferenceUtr : utrReference || "CASH-VERIFIED",
        action: "APPROVE_PAYMENT",
        previousStatus: authoritativeSub.status,
        newStatus: "verified",
        reason: approvalNote,
        actorUid: safeActorUid,
        actorEmail: safeActorEmail,
        actorName: safeActorName
      };
      const commitResult = await transactionAdapter.commitApprovalTransaction({
        submission: authoritativeSub,
        submissionUpdateTime: authoritativeSub.updateTime || "",
        utrKey,
        utrLock: utrLockRecord,
        yearAscii,
        nextSeq,
        previousCounterUpdateTime: counterDoc ? counterDoc.updateTime : null,
        pavtiNumber,
        approvalNote,
        actorUid: safeActorUid,
        actorEmail: safeActorEmail,
        actorName: safeActorName,
        publicDonation,
        auditLog,
        authHeader: req.headers.authorization
      });
      if (commitResult.committed) {
        res.status(200).json({
          ok: true,
          pavtiNumber,
          yearAscii,
          sequenceNumber: nextSeq,
          utrKey,
          approvalNote,
          publicDonation,
          auditLog
        });
        return;
      }
      if (attempt === MAX_TX_ATTEMPTS) {
        res.status(409).json({
          error: commitResult.conflictReason || "Concurrent transaction conflict during payment approval.",
          code: "TRANSACTION_CONFLICT"
        });
        return;
      }
    }
  }));
  app.post("/api/admin/counter-pavti", asyncRoute(async (req, res) => {
    const adminCheck = await verifyToken(req.headers.authorization);
    if (!adminCheck.authorized) {
      res.status(403).json({
        error: adminCheck.error || "Forbidden: Only verified Mandal administrators can issue counter Pavtis."
      });
      return;
    }
    const { donation, festivalYear } = req.body || {};
    if (!donation || typeof donation.donorName !== "string" || donation.donorName.trim().length < 2) {
      res.status(400).json({ error: "Missing valid counter donation payload." });
      return;
    }
    if (donation.paymentMode === "cheque") {
      res.status(400).json({ code: "CHEQUE_CLEARANCE_REQUIRED", error: "Cheque receipts require a clearance workflow and are unavailable in this release." });
      return;
    }
    if (donation.donationType === "in_kind" && donation.paymentMode !== "in_kind" || donation.donationType !== "in_kind" && donation.paymentMode !== "cash") {
      res.status(400).json({ code: "UNSUPPORTED_COUNTER_MODE", error: "Counter receipts are limited to received cash or in-kind items in this release." });
      return;
    }
    if (!hasValidDonationAmounts(donation)) {
      res.status(400).json({ code: "INVALID_DONATION_AMOUNTS", error: "Enter valid two-decimal amounts and nonnegative allocations equal to the donation total." });
      return;
    }
    const MAX_TX_ATTEMPTS = 6;
    for (let attempt = 1; attempt <= MAX_TX_ATTEMPTS; attempt++) {
      const yearAscii = getFestivalYearAscii(festivalYear);
      const counterDoc = await transactionAdapter.getReceiptCounter(
        yearAscii,
        req.headers.authorization
      );
      const nextSeq = (counterDoc ? counterDoc.lastSeq : 1e3) + 1;
      const pavtiNumber = `ASVMM-${yearAscii}-${String(nextSeq).padStart(4, "0")}`;
      const sanitizedDonor = sanitizeDonorForPublicLedger({
        donorName: donation.donorName,
        address: donation.address || "Pune",
        gotra: donation.gotra || "",
        publicDisplayConsent: Boolean(donation.publicDisplayConsent)
      });
      const isInKind = donation.donationType === "in_kind" || donation.paymentMode === "in_kind";
      const safeAmount = isInKind ? 0 : Math.max(0, Number(donation.amount) || 0);
      const safeActorName = String(
        donation.verifiedBy || adminCheck.email || "Administrator"
      ).slice(0, 120);
      const safeActorEmail = String(adminCheck.email || "Administrator").toLowerCase();
      const safeActorUid = String(adminCheck.uid || ADMIN_IDENTITY.uid);
      const subId = `counter_${Date.now()}_${nextSeq}`;
      const pubId = `pub_${subId}`;
      const resolvedCounterMode = isInKind ? "in_kind" : donation.paymentMode === "cheque" ? "cheque" : "cash";
      const rawCounterNote = String(
        donation.adminNote || "\u092A\u094D\u0930\u0924\u094D\u092F\u0915\u094D\u0937 \u092E\u0902\u0921\u0933 \u0915\u093E\u0909\u0902\u091F\u0930\u0935\u0930 \u0930\u094B\u0916 / \u0935\u0938\u094D\u0924\u0942 \u0926\u0947\u0923\u0917\u0940 \u0938\u094D\u0935\u0940\u0915\u093E\u0930\u0932\u0940"
      ).trim();
      const structuredCounterNote = (rawCounterNote.startsWith("[TREASURER_VERIFIED:") ? rawCounterNote : `[TREASURER_VERIFIED:MODE=${resolvedCounterMode}:AMT=${safeAmount}] ${rawCounterNote}`).slice(0, 240);
      const submissionRecord = {
        pavtiNumber,
        donorName: donation.donorName.trim().slice(0, 140),
        address: String(donation.address || "Pune").trim().slice(0, 220),
        phone: String(donation.phone || "N/A-COUNTER").trim().slice(0, 25),
        gotra: String(donation.gotra || "").trim().slice(0, 80),
        publicDisplayConsent: Boolean(donation.publicDisplayConsent),
        donationType: isInKind ? "in_kind" : donation.donationType || "monetary",
        paymentMode: resolvedCounterMode,
        amount: safeAmount,
        allocPooja: isInKind ? 0 : Number(donation.allocPooja) || 0,
        allocPrasad: isInKind ? 0 : Number(donation.allocPrasad) || 0,
        allocCultural: isInKind ? 0 : Number(donation.allocCultural) || 0,
        allocMandap: isInKind ? 0 : Number(donation.allocMandap) || 0,
        allocMiravnuk: isInKind ? 0 : Number(donation.allocMiravnuk) || 0,
        miravnukSubType: String(donation.miravnukSubType || ""),
        inKindItemName: String(donation.inKindItemName || ""),
        inKindQuantity: String(donation.inKindQuantity || ""),
        inKindEstimatedValue: Number(donation.inKindEstimatedValue) || 0,
        inKindCategory: donation.inKindCategory || "none",
        utrReference: String(donation.utrReference || "COUNTER-VERIFIED").slice(0, 80),
        adminNote: structuredCounterNote,
        verifiedBy: safeActorName
      };
      const publicDonation = {
        id: pubId,
        pavtiNumber,
        donorName: sanitizedDonor.donorName,
        address: sanitizedDonor.address,
        gotra: sanitizedDonor.gotra,
        publicDisplayConsent: sanitizedDonor.publicDisplayConsent,
        donationType: isInKind ? "in_kind" : donation.donationType || "monetary",
        paymentMode: isInKind ? "in_kind" : donation.paymentMode || "cash",
        amount: safeAmount,
        allocPooja: isInKind ? 0 : Number(donation.allocPooja) || 0,
        allocPrasad: isInKind ? 0 : Number(donation.allocPrasad) || 0,
        allocCultural: isInKind ? 0 : Number(donation.allocCultural) || 0,
        allocMandap: isInKind ? 0 : Number(donation.allocMandap) || 0,
        allocMiravnuk: isInKind ? 0 : Number(donation.allocMiravnuk) || 0,
        miravnukSubType: String(donation.miravnukSubType || ""),
        inKindItemName: String(donation.inKindItemName || ""),
        inKindQuantity: String(donation.inKindQuantity || ""),
        inKindEstimatedValue: Number(donation.inKindEstimatedValue) || 0,
        inKindCategory: donation.inKindCategory || "none",
        verifiedBy: safeActorName
      };
      const auditLog = {
        id: `srv_${pavtiNumber}`,
        submissionId: subId,
        pavtiNumber,
        donorName: submissionRecord.donorName,
        amount: safeAmount,
        utrReference: submissionRecord.utrReference,
        action: "RECORD_COUNTER_PAVTI",
        previousStatus: "counter_new",
        newStatus: "verified",
        reason: submissionRecord.adminNote,
        actorUid: safeActorUid,
        actorEmail: safeActorEmail,
        actorName: safeActorName
      };
      const commitOutcome = await transactionAdapter.commitCounterPavtiTransaction({
        subId,
        pubId,
        yearAscii,
        nextSeq,
        previousCounterUpdateTime: counterDoc ? counterDoc.updateTime : null,
        pavtiNumber,
        actorUid: safeActorUid,
        actorEmail: safeActorEmail,
        actorName: safeActorName,
        submissionRecord,
        publicDonation,
        auditLog,
        authHeader: req.headers.authorization
      });
      if (commitOutcome.committed) {
        res.status(201).json({
          ok: true,
          pavtiNumber,
          yearAscii,
          sequenceNumber: nextSeq,
          sanitizedDonor,
          publicDonation,
          auditLog
        });
        return;
      }
      if (attempt === MAX_TX_ATTEMPTS) {
        res.status(409).json({
          error: commitOutcome.conflictReason || "Failed to commit counter Pavti transaction to PostgreSQL."
        });
        return;
      }
    }
  }));
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found.", code: "NOT_FOUND" });
  });
  const handleApiError = (error, _req, res, _next) => {
    const status = error?.type === "entity.too.large" ? 413 : error instanceof SyntaxError ? 400 : 503;
    res.status(status).json({
      error: status === 400 ? "Invalid JSON request." : status === 413 ? "Request is too large." : "Service unavailable. Please retry later.",
      code: status === 400 ? "INVALID_JSON" : status === 413 ? "PAYLOAD_TOO_LARGE" : "SERVICE_UNAVAILABLE"
    });
  };
  app.use(handleApiError);
  return app;
}
async function startServer() {
  const app = createApp();
  const PORT = Number(process.env.PORT) || 3e3;
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Ganesh Utsav Mandal Server running on http://0.0.0.0:${PORT}`);
  });
}
var isMainModule = process.env.VITEST !== "true" && !process.env.VERCEL && !process.env.AWS_LAMBDA_FUNCTION_NAME && process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMainModule) {
  startServer();
}
export {
  createApp,
  hasValidImageMagicBytes,
  normalizeServerUtrKey
};
