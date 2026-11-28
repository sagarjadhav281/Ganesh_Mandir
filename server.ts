import { ADMIN_IDENTITY } from './src/utils/adminPolicy.js';
import express, { Express, type RequestHandler, type ErrorRequestHandler } from 'express';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { createPostgresTransactionalAdapter, postgresStorageBackend, registerPostgresRoutes, verifyPostgresBearer } from './postgres.js';
import { toPaise, validAllocations } from './src/utils/money.js';
import {
  getFestivalYearAscii,
  sanitizeDonorForPublicLedger,
} from './src/utils/helpers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const asyncRoute = (handler: RequestHandler): RequestHandler => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

export type TokenVerifierFn = (authHeader: string | undefined) => Promise<{ authorized: boolean; uid?: string; email?: string; error?: string }>;

/**
 * Validates binary magic bytes for JPEG, PNG, and WebP images.
 */
export function hasValidImageMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (buf.length < 12) return false;
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return buf.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  }
  if (mimeType === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export function normalizeServerUtrKey(rawUtr: string): string {
  const cleaned = String(rawUtr || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  return cleaned ? `utr_${cleaned.slice(0, 80)}` : '';
}

// ============================================================================
// 1. Durable Cloud Storage Backend Interface & Production Implementation
//    (Fix #1: No in-memory fallback when Cloud Storage upload fails!)
// ============================================================================

export interface CloudStorageUploadOutcome {
  status: 'stored' | 'conflict' | 'failed';
  generation?: string;
  md5Hash?: string;
  sizeBytes?: number;
  error?: string;
}

export interface CloudStorageDownloadOutcome {
  found: boolean;
  buffer?: Buffer;
  mimeType?: string;
  fileName?: string;
  storagePath?: string;
  sha256Hash?: string;
  error?: string;
}

export interface CloudStorageBackend {
  uploadWriteOnce(params: {
    bucket: string;
    proofId: string;
    storagePath: string;
    fileName: string;
    mimeType: string;
    buffer: Buffer;
    sha256Hash: string;
    purpose: 'upi_screenshot' | 'expense_bill';
    authHeader?: string;
  }): Promise<CloudStorageUploadOutcome>;

  downloadProof(params: {
    bucket: string;
    proofId: string;
    authHeader?: string;
  }): Promise<CloudStorageDownloadOutcome>;
}

// ============================================================================
// 2. Persistent Atomic PostgreSQL Transaction Store Interface
//    (Fixes #2, #3, #4, #5: Atomic PostgreSQL locking, authoritative record
//    validation, and mandatory independent bank credit verification)
// ============================================================================

export interface AuthoritativeSubmissionRecord {
  id: string;
  pavtiNumber: string;
  donorName: string;
  address: string;
  phone: string;
  gotra: string;
  donationPurpose?: string;
  donationDate?: string;
  publicDisplayConsent: boolean;
  donationType: 'monetary' | 'in_kind' | 'combined';
  paymentMode: 'upi_qr' | 'cash' | 'cheque' | 'in_kind' | 'pledge';
  amount: number;
  allocPooja: number;
  allocPrasad: number;
  allocCultural: number;
  allocMandap: number;
  allocMiravnuk: number;
  miravnukSubType: string;
  inKindItemName: string;
  inKindQuantity: string;
  inKindEstimatedValue: number;
  inKindCategory: 'none' | 'grains' | 'flowers' | 'pooja_silver' | 'other';
  utrReference: string;
  proofId: string;
  trackingTokenHash: string;
  status:
    | 'pending_verification'
    | 'clarification_requested'
    | 'verified'
    | 'rejected'
    | 'pledged_pending'
    | 'pledged_overdue';
  dueDate: string;
  adminNote: string;
  verifiedBy: string;
  updateTime?: string;
}

export interface VerifiedUtrLockRecord {
  utrKey: string;
  utrReference: string;
  submissionId: string;
  publicDonationId: string;
  pavtiNumber: string;
  donorName: string;
  amount: number;
  verifiedBy: string;
  verifiedByUid: string;
  createdAt: string;
}

export interface BankCreditVerificationPayload {
  bankStatementConfirmed: boolean;
  verifiedAmount: number;
  bankReferenceUtr: string;
  verificationNote?: string;
}

export interface TransactionalAdapter {
  getVerifiedUtrLock(
    utrKey: string,
    authHeader?: string
  ): Promise<VerifiedUtrLockRecord | null>;

  getAuthoritativeSubmission(
    submissionId: string,
    authHeader?: string
  ): Promise<AuthoritativeSubmissionRecord | null>;

  getReceiptCounter(
    yearAscii: string,
    authHeader?: string
  ): Promise<{ lastSeq: number; updateTime: string } | null>;

  commitApprovalTransaction(params: {
    submission: AuthoritativeSubmissionRecord;
    submissionUpdateTime: string;
    utrKey: string;
    utrLock: VerifiedUtrLockRecord | null;
    yearAscii: string;
    nextSeq: number;
    previousCounterUpdateTime: string | null;
    pavtiNumber: string;
    approvalNote: string;
    actorUid: string;
    actorEmail: string;
    actorName: string;
    publicDonation: Record<string, unknown>;
    auditLog: Record<string, unknown>;
    authHeader?: string;
  }): Promise<{ committed: boolean; conflictReason?: string }>;

  commitCounterPavtiTransaction(params: {
    subId: string;
    pubId: string;
    yearAscii: string;
    nextSeq: number;
    previousCounterUpdateTime: string | null;
    pavtiNumber: string;
    actorUid: string;
    actorEmail: string;
    actorName: string;
    submissionRecord: Record<string, unknown>;
    publicDonation: Record<string, unknown>;
    auditLog: Record<string, unknown>;
    authHeader?: string;
  }): Promise<{ committed: boolean; conflictReason?: string }>;
}

export interface ServerStateOptions {
  tokenVerifier?: TokenVerifierFn;
  storageBackend?: CloudStorageBackend;
  transactionAdapter?: TransactionalAdapter;
}

function hasValidDonationAmounts(donation: Record<string, unknown>): boolean {
  const allocations = ['allocPooja','allocPrasad','allocCultural','allocMandap','allocMiravnuk'].map(key=>donation[key] ?? 0);
  if (toPaise(donation.inKindEstimatedValue ?? 0,0) === null) return false;
  if (donation.donationType === 'in_kind' || donation.paymentMode === 'in_kind') {
    return toPaise(donation.amount,0) === 0 && allocations.every(value=>toPaise(value,0) === 0);
  }
  return validAllocations(donation.amount,allocations);
}

export function createApp(options: ServerStateOptions = {}): Express {
  const app = express();
  const verifyToken: TokenVerifierFn = options.tokenVerifier || (async (header) => verifyPostgresBearer(header));
  const storageBackend: CloudStorageBackend =
    options.storageBackend || postgresStorageBackend as CloudStorageBackend;
  const transactionAdapter: TransactionalAdapter =
    options.transactionAdapter || createPostgresTransactionalAdapter() as TransactionalAdapter;

  app.use(express.json({ limit: '3mb' }));
  registerPostgresRoutes(app);

  // 1. Health & Mandal Backend Metadata Route
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'shree-sarvajanik-ganeshotsav-mandal-backend',
      paymentGateway: 'manual_upi_verification_only',
      database: 'postgresql',
      proofStorage: 'postgresql_bytea_write_once_private',
      timestamp: new Date().toISOString(),
    });
  });

  // 2. Canonical NPCI UPI URI Builder & Validator Route
  app.post('/api/upi-uri', (req, res) => {
    const { upiId, payeeName, amount, note } = req.body || {};
    const cleanUpi = String(upiId || '').trim();
    const amountPaise = toPaise(amount);
    const numericAmount = amountPaise === null ? 0 : amountPaise / 100;

    if (!cleanUpi || !/^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/.test(cleanUpi)) {
      res.status(400).json({
        valid: false,
        error: 'Invalid UPI VPA format (expected handle@bank).',
      });
      return;
    }

    if (amountPaise === null) {
      res.status(400).json({
        valid: false,
        error: 'Amount must be between ₹1 and ₹1,00,00,000.',
      });
      return;
    }

    const safeName = String(payeeName || 'Ganesh Utsav Mandal').slice(0, 80);
    const safeNote = String(note || 'Ganesh Utsav Vargani').slice(0, 60);
    const upiUri = `upi://pay?pa=${encodeURIComponent(cleanUpi)}&pn=${encodeURIComponent(
      safeName
    )}&am=${numericAmount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(safeNote)}`;

    res.json({
      valid: true,
      upiUri,
      amount: numericAmount,
      upiId: cleanUpi,
    });
  });

  // 3. Server-Side UTR & Screenshot Boundary Validator before Submission
  app.post('/api/validate-utr', asyncRoute(async (req, res) => {
    const { utrReference, amount, mimeType, sizeBytes } = req.body || {};
    const cleanUtr = String(utrReference || '').trim();
    const amountPaise = toPaise(amount);

    if (cleanUtr.length > 80) {
      res.status(400).json({
        valid: false,
        error: 'Payment reference must be 80 characters or fewer.',
      });
      return;
    }

    if (amountPaise === null) {
      res.status(400).json({
        valid: false,
        error: 'Donation amount must be greater than ₹0.',
      });
      return;
    }

    const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedMimes.includes(String(mimeType))) {
      res.status(400).json({
        valid: false,
        error: 'Screenshot must be a valid JPG, PNG, or WebP image.',
      });
      return;
    }

    if (typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes) || sizeBytes < 10 || sizeBytes > 2097152) {
      res.status(400).json({
        valid: false,
        error: 'Compressed screenshot size exceeds 2MB storage limit.',
      });
      return;
    }

    res.json({
      valid: true,
      normalizedUtr: cleanUtr,
    });
  }));

  // 4. Persistent private proof upload route backed by PostgreSQL BYTEA;
  //    tests may inject a compatible storage backend.
  app.post('/api/storage/upload', asyncRoute(async (req, res) => {
    const { proofId, purpose, fileName, mimeType, base64Data, dataUrl, sha256Hash } =
      req.body || {};

    const cleanProofId = String(proofId || '').trim();
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(cleanProofId)) {
      res.status(400).json({ error: 'Invalid proofId format.' });
      return;
    }

    if (purpose !== 'upi_screenshot' && purpose !== 'expense_bill') {
      res.status(400).json({ error: 'Invalid proof purpose.' });
      return;
    }

    // Expense bills can ONLY be uploaded by an authenticated, verified administrator
    if (purpose === 'expense_bill') {
      const adminCheck = await verifyToken(req.headers.authorization);
      if (!adminCheck.authorized) {
        res.status(403).json({
          error: adminCheck.error || 'Only authorized administrators can upload expense bills.',
        });
        return;
      }
    }

    const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedMimes.includes(String(mimeType))) {
      res.status(400).json({ error: 'Unsupported image MIME type.' });
      return;
    }

    const payloadString =
      typeof base64Data === 'string' && base64Data.length >= 16
        ? base64Data
        : typeof dataUrl === 'string'
        ? dataUrl
        : '';

    if (typeof payloadString !== 'string' || payloadString.length < 16) {
      res.status(400).json({ error: 'Missing image binary payload.' });
      return;
    }

    const rawBase64 = payloadString.includes(',') ? payloadString.split(',')[1] : payloadString;
    const buffer = Buffer.from(rawBase64, 'base64');

    if (buffer.length < 10 || buffer.length > 2 * 1024 * 1024) {
      res.status(400).json({ error: 'Image size must be between 10 bytes and 2MB.' });
      return;
    }

    if (!hasValidImageMagicBytes(buffer, String(mimeType))) {
      res.status(400).json({ error: 'Binary file header does not match valid JPG/PNG/WebP image.' });
      return;
    }

    const computedHash = crypto.createHash('sha256').update(buffer).digest('hex');
    if (sha256Hash && String(sha256Hash).toLowerCase() !== computedHash) {
      res.status(400).json({ error: 'SHA-256 integrity hash mismatch.' });
      return;
    }

    const ext =
      mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
    const storagePath = `proofs/${purpose}/${cleanProofId}.${ext}`;
    const safeFileName = String(fileName || `${cleanProofId}.${ext}`)
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 140);

    // Durable write-once upload to the configured private storage backend.
    const uploadOutcome = await storageBackend.uploadWriteOnce({
      bucket: 'postgresql',
      proofId: cleanProofId,
      storagePath,
      fileName: safeFileName,
      mimeType: String(mimeType),
      buffer,
      sha256Hash: computedHash,
      purpose,
      authHeader: req.headers.authorization,
    });

    if (uploadOutcome.status === 'conflict') {
      res.status(409).json({
        ok: false,
        error:
          uploadOutcome.error ||
          'Write-once policy: Proof object already exists. Overwriting payment proofs is strictly forbidden.',
      });
      return;
    }

    if (uploadOutcome.status !== 'stored' || !uploadOutcome.generation) {
      // Fix #1: Fail closed! Never store in memory or return success if Cloud Storage upload failed.
      res.status(502).json({
        ok: false,
        error:
          uploadOutcome.error ||
          'Failed to durably store the private proof object.',
      });
      return;
    }

    res.status(201).json({
      ok: true,
      proofId: cleanProofId,
      storagePath,
      storageProvider: 'postgresql_bytea',
      fileName: safeFileName,
      mimeType: String(mimeType),
      sizeBytes: buffer.length,
      sha256Hash: computedHash,
      generation: uploadOutcome.generation,
      uploadedToBucket: true,
    });
  }));

  // 5. Admin-only private proof retrieval route.
  app.get('/api/storage/proofs/:proofId', asyncRoute(async (req, res) => {
    const cleanProofId = String(req.params.proofId || '').trim();
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(cleanProofId)) {
      res.status(400).json({ error: 'Invalid proofId.' });
      return;
    }

    const adminCheck = await verifyToken(req.headers.authorization);
    if (!adminCheck.authorized) {
      res.status(403).json({
        error:
          adminCheck.error ||
          'Forbidden: Only verified Mandal administrators can access private payment screenshots.',
      });
      return;
    }

    const downloaded = await storageBackend.downloadProof({
      bucket: 'postgresql',
      proofId: cleanProofId,
      authHeader: req.headers.authorization,
    });

    if (!downloaded.found || !downloaded.buffer || !downloaded.mimeType) {
      res.status(404).json({ error: 'Private proof object not found.' });
      return;
    }

    const hash =
      downloaded.sha256Hash ||
      crypto.createHash('sha256').update(downloaded.buffer).digest('hex');

    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.json({
      ok: true,
      proofId: cleanProofId,
      fileName: downloaded.fileName || `${cleanProofId}.jpg`,
      mimeType: downloaded.mimeType,
      sizeBytes: downloaded.buffer.length,
      sha256Hash: hash,
      storagePath: downloaded.storagePath || `proofs/upi_screenshot/${cleanProofId}.jpg`,
      storageProvider: 'postgresql_bytea',
      dataUrl: `data:${downloaded.mimeType};base64,${downloaded.buffer.toString('base64')}`,
    });
  }));

  // 6. Trusted Server-Side Atomic PostgreSQL Transaction for Payment Approval,
  //    Authoritative Record Validation, Bank Credit Verification, Duplicate UTR Lock & Sequential Receipt
  app.post('/api/admin/approve-donation', asyncRoute(async (req, res) => {
    const adminCheck = await verifyToken(req.headers.authorization);
    if (!adminCheck.authorized) {
      res.status(403).json({
        error:
          adminCheck.error ||
          'Forbidden: Only verified Mandal administrators can approve donations.',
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
      treasurerName,
    } = req.body || {};

    const subId = String(rawSubmissionId || clientSubmission?.id || '').trim();
    if (!subId) {
      res.status(400).json({ error: 'Missing valid submissionId.' });
      return;
    }

    // Retry loop for optimistic concurrency on the receipt counter when two admins
    // concurrently approve two *distinct* valid donations across separate server instances.
    const MAX_TX_ATTEMPTS = 6;
    for (let attempt = 1; attempt <= MAX_TX_ATTEMPTS; attempt++) {
      // Fix #4: Fetch and validate the authoritative submission record from PostgreSQL on the backend.
      // Never trust amounts, status, or UTR references supplied by the browser!
      const authoritativeSub = await transactionAdapter.getAuthoritativeSubmission(
        subId,
        req.headers.authorization
      );

      if (!authoritativeSub) {
        res.status(404).json({
          error: `Authoritative donation submission ${subId} not found in PostgreSQL. Approval rejected.`,
          code: 'SUBMISSION_NOT_FOUND',
        });
        return;
      }

      if (!hasValidDonationAmounts(authoritativeSub as unknown as Record<string, unknown>)) {
        res.status(400).json({ code: 'INVALID_DONATION_AMOUNTS', error: 'Amounts must be within INR 1.00–10,000,000.00 with at most two decimal places; nonnegative allocations must total the donation.' });
        return;
      }

      // Fix #4: If the browser supplied submission fields that contradict the authoritative PostgreSQL record, reject!
      if (clientSubmission && typeof clientSubmission === 'object') {
        if (
          clientSubmission.amount !== undefined &&
          Number(clientSubmission.amount) !== Number(authoritativeSub.amount)
        ) {
          res.status(400).json({
            error: `Security violation: Browser-supplied amount (₹${clientSubmission.amount}) does not match authoritative PostgreSQL record (₹${authoritativeSub.amount}).`,
            code: 'TAMPERED_SUBMISSION_AMOUNT',
          });
          return;
        }
        if (
          clientSubmission.utrReference !== undefined &&
          normalizeServerUtrKey(clientSubmission.utrReference) !==
            normalizeServerUtrKey(authoritativeSub.utrReference)
        ) {
          res.status(400).json({
            error:
              'Security violation: Browser-supplied UTR reference does not match authoritative PostgreSQL record.',
            code: 'TAMPERED_SUBMISSION_UTR',
          });
          return;
        }
        if (
          clientSubmission.paymentMode !== undefined &&
          clientSubmission.paymentMode !== authoritativeSub.paymentMode
        ) {
          res.status(400).json({
            error:
              'Security violation: Browser-supplied paymentMode does not match authoritative PostgreSQL record.',
            code: 'TAMPERED_PAYMENT_MODE',
          });
          return;
        }
      }

      if (authoritativeSub.status === 'verified') {
        res.status(409).json({
          error: `Submission ${subId} is already verified under Pavti #${authoritativeSub.pavtiNumber}. Duplicate approval blocked.`,
          code: 'ALREADY_VERIFIED',
          existingPavtiNumber: authoritativeSub.pavtiNumber,
        });
        return;
      }

      const supportedApproval =
        (authoritativeSub.paymentMode === 'upi_qr' && ['pending_verification', 'clarification_requested'].includes(authoritativeSub.status)) ||
        (authoritativeSub.paymentMode === 'cash' && authoritativeSub.status === 'pending_verification') ||
        (authoritativeSub.paymentMode === 'pledge' && ['pledged_pending', 'pledged_overdue'].includes(authoritativeSub.status));
      if (!supportedApproval) {
        res.status(400).json({
          code: 'UNSUPPORTED_APPROVAL_FLOW',
          error: 'This submission is not in an approvable pending state.',
        });
        return;
      }

      const isUpiPayment = authoritativeSub.paymentMode === 'upi_qr';
      const utrReference = String(authoritativeSub.utrReference || '').trim();
      const bankReferenceUtr = String(bankVerification?.bankReferenceUtr || '').trim();
      const utrKey = isUpiPayment ? normalizeServerUtrKey(bankReferenceUtr) : '';

      // Fix #5: Require the administrator to independently record actual bank credit verification
      // before approving a UPI payment.
      if (isUpiPayment) {
        const bv = bankVerification as BankCreditVerificationPayload | undefined;
        if (!bv || bv.bankStatementConfirmed !== true) {
          res.status(400).json({
            error:
              'Mandatory bank credit verification required: Administrator must independently confirm actual credit in the Mandal bank statement (bankStatementConfirmed: true).',
            code: 'BANK_VERIFICATION_REQUIRED',
          });
          return;
        }
        if (Number(bv.verifiedAmount) !== Number(authoritativeSub.amount)) {
          res.status(400).json({
            error: `Bank credit amount mismatch: Verified bank credit (₹${bv.verifiedAmount}) does not match stored submission amount (₹${authoritativeSub.amount}).`,
            code: 'BANK_AMOUNT_MISMATCH',
          });
          return;
        }
        if (!/^[0-9]{12}$/.test(bankReferenceUtr) ||
            (/^[0-9]{12}$/.test(utrReference) && utrReference !== bankReferenceUtr)) {
          res.status(400).json({
            error: 'Bank statement UTR must be 12 digits and must match any 12-digit reference supplied by the donor.',
            code: 'BANK_UTR_MISMATCH',
          });
          return;
        }
      }

      // Check persistent PostgreSQL /verifiedUtrs/{utrKey} lock
      if (isUpiPayment && utrKey) {
        const existingLock = await transactionAdapter.getVerifiedUtrLock(
          utrKey,
          req.headers.authorization
        );
        if (existingLock) {
          res.status(409).json({
            error: `Duplicate UTR blocked: UTR ${utrReference} is already locked under Pavti #${existingLock.pavtiNumber}.`,
            code: 'DUPLICATE_UTR_LOCKED',
            existingPavtiNumber: existingLock.pavtiNumber,
          });
          return;
        }
      }

      // Read persistent PostgreSQL /receiptCounters/{yearAscii}
      const yearAscii = getFestivalYearAscii(festivalYear);
      const counterDoc = await transactionAdapter.getReceiptCounter(
        yearAscii,
        req.headers.authorization
      );
      const nextSeq = (counterDoc ? counterDoc.lastSeq : 1000) + 1;
      const pavtiNumber = `ASVMM-${yearAscii}-${String(nextSeq).padStart(4, '0')}`;

      const publicDocId = `pub_${subId}`;
      const safeActorName = String(
        actorName || treasurerName || adminCheck.email || 'Treasurer'
      ).slice(0, 120);
      const safeActorEmail = String(adminCheck.email || 'Administrator').toLowerCase();
      const safeActorUid = String(adminCheck.uid || ADMIN_IDENTITY.uid);
      const normalizedUtr = bankReferenceUtr
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 80);
      const numericAmount = Number(authoritativeSub.amount);
      const rawNote = String(
        bankVerification?.verificationNote ||
          reason ||
          `Verified bank credit of ₹${numericAmount} (UTR: ${normalizedUtr}) in Mandal bank statement`
      ).trim();
      const resolvedPaymentMode = authoritativeSub.paymentMode === 'pledge' ? 'cash' : authoritativeSub.paymentMode;
      const verificationPrefix = isUpiPayment
        ? `[BANK_VERIFIED:UTR=${utrKey}:AMT=${numericAmount}]`
        : `[TREASURER_VERIFIED:MODE=${resolvedPaymentMode}:AMT=${numericAmount}]`;
      const approvalNote = (
        rawNote.startsWith('[BANK_VERIFIED:') || rawNote.startsWith('[TREASURER_VERIFIED:')
          ? rawNote
          : `${verificationPrefix} ${rawNote}`
      ).slice(0, 240);

      // Enforce privacy-safe defaults unless explicit donor consent (`publicDisplayConsent === true`) was stored
      const sanitizedDonor = sanitizeDonorForPublicLedger({
        donorName: authoritativeSub.donorName,
        address: authoritativeSub.address,
        gotra: authoritativeSub.gotra,
        publicDisplayConsent: Boolean(authoritativeSub.publicDisplayConsent),
      });

      const nowIso = new Date().toISOString();
      const utrLockRecord: VerifiedUtrLockRecord | null =
        isUpiPayment && utrKey
          ? {
              utrKey,
              utrReference: bankReferenceUtr,
              submissionId: subId,
              publicDonationId: publicDocId,
              pavtiNumber,
              donorName: authoritativeSub.donorName.slice(0, 140),
              amount: Number(authoritativeSub.amount) || 0,
              verifiedBy: safeActorName,
              verifiedByUid: safeActorUid,
              createdAt: nowIso,
            }
          : null;

      const publicDonation = {
        id: publicDocId,
        pavtiNumber,
        donorName: sanitizedDonor.donorName,
        address: sanitizedDonor.address,
        phone: String(authoritativeSub.phone || '').trim().slice(0, 25),
        gotra: sanitizedDonor.gotra,
        donationPurpose: String(authoritativeSub.donationPurpose || '').trim().slice(0, 120),
        donationDate: String(authoritativeSub.donationDate || '').trim().slice(0, 20),
        publicDisplayConsent: sanitizedDonor.publicDisplayConsent,
        donationType: authoritativeSub.donationType || 'monetary',
        paymentMode: resolvedPaymentMode,
        amount: Number(authoritativeSub.amount) || 0,
        allocPooja: Number(authoritativeSub.allocPooja) || 0,
        allocPrasad: Number(authoritativeSub.allocPrasad) || 0,
        allocCultural: Number(authoritativeSub.allocCultural) || 0,
        allocMandap: Number(authoritativeSub.allocMandap) || 0,
        allocMiravnuk: Number(authoritativeSub.allocMiravnuk) || 0,
        miravnukSubType: String(authoritativeSub.miravnukSubType || ''),
        inKindItemName: String(authoritativeSub.inKindItemName || ''),
        inKindQuantity: String(authoritativeSub.inKindQuantity || ''),
        inKindEstimatedValue: Number(authoritativeSub.inKindEstimatedValue) || 0,
        inKindCategory: authoritativeSub.inKindCategory || 'none',
        verifiedBy: safeActorName,
      };

      const auditLog = {
        id: `srv_${pavtiNumber}`,
        submissionId: subId,
        pavtiNumber,
        donorName: authoritativeSub.donorName.slice(0, 140),
        amount: Number(authoritativeSub.amount) || 0,
        utrReference: isUpiPayment ? bankReferenceUtr : (utrReference || 'CASH-VERIFIED'),
        action: 'APPROVE_PAYMENT',
        previousStatus: authoritativeSub.status,
        newStatus: 'verified',
        reason: approvalNote,
        actorUid: safeActorUid,
        actorEmail: safeActorEmail,
        actorName: safeActorName,
      };

      const commitResult = await transactionAdapter.commitApprovalTransaction({
        submission: authoritativeSub,
        submissionUpdateTime: authoritativeSub.updateTime || '',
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
        authHeader: req.headers.authorization,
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
          auditLog,
        });
        return;
      }

      // If commit failed because another instance concurrently locked the UTR or approved this submission,
      // the next loop iteration will immediately detect the locked UTR or verified status and return 409!
      if (attempt === MAX_TX_ATTEMPTS) {
        res.status(409).json({
          error:
            commitResult.conflictReason ||
            'Concurrent transaction conflict during payment approval.',
          code: 'TRANSACTION_CONFLICT',
        });
        return;
      }
    }
  }));

  // 7. Trusted Server-Side Counter Cash / In-Kind Receipt Allocation & Atomic Commit Endpoint
  app.post('/api/admin/counter-pavti', asyncRoute(async (req, res) => {
    const adminCheck = await verifyToken(req.headers.authorization);
    if (!adminCheck.authorized) {
      res.status(403).json({
        error:
          adminCheck.error ||
          'Forbidden: Only verified Mandal administrators can issue counter Pavtis.',
      });
      return;
    }

    const { donation, festivalYear } = req.body || {};
    if (!donation || typeof donation.donorName !== 'string' || donation.donorName.trim().length < 2) {
      res.status(400).json({ error: 'Missing valid counter donation payload.' });
      return;
    }

    if (donation.paymentMode === 'cheque') {
      res.status(400).json({ code: 'CHEQUE_CLEARANCE_REQUIRED', error: 'Cheque receipts require a clearance workflow and are unavailable in this release.' });
      return;
    }

    if ((donation.donationType === 'in_kind' && donation.paymentMode !== 'in_kind') ||
        (donation.donationType !== 'in_kind' && donation.paymentMode !== 'cash')) {
      res.status(400).json({ code: 'UNSUPPORTED_COUNTER_MODE', error: 'Counter receipts are limited to received cash or in-kind items in this release.' });
      return;
    }

    if (!hasValidDonationAmounts(donation)) {
      res.status(400).json({ code: 'INVALID_DONATION_AMOUNTS', error: 'Enter valid two-decimal amounts and nonnegative allocations equal to the donation total.' });
      return;
    }

    const MAX_TX_ATTEMPTS = 6;
    for (let attempt = 1; attempt <= MAX_TX_ATTEMPTS; attempt++) {
      const yearAscii = getFestivalYearAscii(festivalYear);
      const counterDoc = await transactionAdapter.getReceiptCounter(
        yearAscii,
        req.headers.authorization
      );
      const nextSeq = (counterDoc ? counterDoc.lastSeq : 1000) + 1;
      const pavtiNumber = `ASVMM-${yearAscii}-${String(nextSeq).padStart(4, '0')}`;

      const sanitizedDonor = sanitizeDonorForPublicLedger({
        donorName: donation.donorName,
        address: donation.address || 'Pune',
        gotra: donation.gotra || '',
        publicDisplayConsent: Boolean(donation.publicDisplayConsent),
      });

      const isInKind = donation.donationType === 'in_kind' || donation.paymentMode === 'in_kind';
      const safeAmount = isInKind ? 0 : Math.max(0, Number(donation.amount) || 0);
      const safeActorName = String(
        donation.verifiedBy || adminCheck.email || 'Administrator'
      ).slice(0, 120);
      const safeActorEmail = String(adminCheck.email || 'Administrator').toLowerCase();
      const safeActorUid = String(adminCheck.uid || ADMIN_IDENTITY.uid);

      const subId = `counter_${Date.now()}_${nextSeq}`;
      const pubId = `pub_${subId}`;
      const resolvedCounterMode = isInKind
        ? 'in_kind'
        : donation.paymentMode === 'cheque'
        ? 'cheque'
        : 'cash';
      const rawCounterNote = String(
        donation.adminNote || 'प्रत्यक्ष मंडळ काउंटरवर रोख / वस्तू देणगी स्वीकारली'
      ).trim();
      const structuredCounterNote = (
        rawCounterNote.startsWith('[TREASURER_VERIFIED:')
          ? rawCounterNote
          : `[TREASURER_VERIFIED:MODE=${resolvedCounterMode}:AMT=${safeAmount}] ${rawCounterNote}`
      ).slice(0, 240);

      const submissionRecord = {
        pavtiNumber,
        donorName: donation.donorName.trim().slice(0, 140),
        address: String(donation.address || 'Pune').trim().slice(0, 220),
        phone: String(donation.phone || 'N/A-COUNTER').trim().slice(0, 25),
        gotra: String(donation.gotra || '').trim().slice(0, 80),
        donationPurpose: String(donation.donationPurpose || '').trim().slice(0, 120),
        donationDate: String(donation.donationDate || '').trim().slice(0, 20),
        publicDisplayConsent: Boolean(donation.publicDisplayConsent),
        donationType: isInKind ? 'in_kind' : donation.donationType || 'monetary',
        paymentMode: resolvedCounterMode,
        amount: safeAmount,
        allocPooja: isInKind ? 0 : Number(donation.allocPooja) || 0,
        allocPrasad: isInKind ? 0 : Number(donation.allocPrasad) || 0,
        allocCultural: isInKind ? 0 : Number(donation.allocCultural) || 0,
        allocMandap: isInKind ? 0 : Number(donation.allocMandap) || 0,
        allocMiravnuk: isInKind ? 0 : Number(donation.allocMiravnuk) || 0,
        miravnukSubType: String(donation.miravnukSubType || ''),
        inKindItemName: String(donation.inKindItemName || ''),
        inKindQuantity: String(donation.inKindQuantity || ''),
        inKindEstimatedValue: Number(donation.inKindEstimatedValue) || 0,
        inKindCategory: donation.inKindCategory || 'none',
        utrReference: String(donation.utrReference || 'COUNTER-VERIFIED').slice(0, 80),
        adminNote: structuredCounterNote,
        verifiedBy: safeActorName,
      };

      const publicDonation = {
        id: pubId,
        pavtiNumber,
        donorName: sanitizedDonor.donorName,
        address: sanitizedDonor.address,
        phone: String(donation.phone || '').trim().slice(0, 25),
        gotra: sanitizedDonor.gotra,
        donationPurpose: String(donation.donationPurpose || '').trim().slice(0, 120),
        donationDate: String(donation.donationDate || '').trim().slice(0, 20),
        publicDisplayConsent: sanitizedDonor.publicDisplayConsent,
        donationType: isInKind ? 'in_kind' : donation.donationType || 'monetary',
        paymentMode: isInKind ? 'in_kind' : donation.paymentMode || 'cash',
        amount: safeAmount,
        allocPooja: isInKind ? 0 : Number(donation.allocPooja) || 0,
        allocPrasad: isInKind ? 0 : Number(donation.allocPrasad) || 0,
        allocCultural: isInKind ? 0 : Number(donation.allocCultural) || 0,
        allocMandap: isInKind ? 0 : Number(donation.allocMandap) || 0,
        allocMiravnuk: isInKind ? 0 : Number(donation.allocMiravnuk) || 0,
        miravnukSubType: String(donation.miravnukSubType || ''),
        inKindItemName: String(donation.inKindItemName || ''),
        inKindQuantity: String(donation.inKindQuantity || ''),
        inKindEstimatedValue: Number(donation.inKindEstimatedValue) || 0,
        inKindCategory: donation.inKindCategory || 'none',
        verifiedBy: safeActorName,
      };

      const auditLog = {
        id: `srv_${pavtiNumber}`,
        submissionId: subId,
        pavtiNumber,
        donorName: submissionRecord.donorName,
        amount: safeAmount,
        utrReference: submissionRecord.utrReference,
        action: 'RECORD_COUNTER_PAVTI',
        previousStatus: 'counter_new',
        newStatus: 'verified',
        reason: submissionRecord.adminNote,
        actorUid: safeActorUid,
        actorEmail: safeActorEmail,
        actorName: safeActorName,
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
        authHeader: req.headers.authorization,
      });

      if (commitOutcome.committed) {
        res.status(201).json({
          ok: true,
          pavtiNumber,
          yearAscii,
          sequenceNumber: nextSeq,
          sanitizedDonor,
          publicDonation,
          auditLog,
        });
        return;
      }

      if (attempt === MAX_TX_ATTEMPTS) {
        res.status(409).json({
          error:
            commitOutcome.conflictReason ||
            'Failed to commit counter Pavti transaction to PostgreSQL.',
        });
        return;
      }
    }
  }));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.', code: 'NOT_FOUND' });
  });
  const handleApiError: ErrorRequestHandler = (error, _req, res, _next) => {
    const errMsg = String(error?.message || '');
    const isQuotaExceeded =
      error?.code === '53000' || /exceeded the quota/i.test(errMsg);
    const status =
      error?.type === 'entity.too.large'
        ? 413
        : error instanceof SyntaxError
        ? 400
        : 503;
    res.status(status).json({
      error: isQuotaExceeded
        ? 'Database quota exceeded on PostgreSQL host (Neon). Upgrade the database plan or wait for monthly quota reset.'
        : status === 400
        ? 'Invalid JSON request.'
        : status === 413
        ? 'Request is too large.'
        : 'Service unavailable. Please retry later.',
      code: isQuotaExceeded
        ? 'DB_QUOTA_EXCEEDED'
        : status === 400
        ? 'INVALID_JSON'
        : status === 413
        ? 'PAYLOAD_TOO_LARGE'
        : 'SERVICE_UNAVAILABLE',
    });
  };
  app.use(handleApiError);
  return app;
}

async function startServer() {
  const app = createApp();
  const PORT = Number(process.env.PORT) || 3000;

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Ganesh Utsav Mandal Server running on http://0.0.0.0:${PORT}`);
  });
}

// Only start the HTTP listener when executed as the main server entry point.
const isMainModule =
  process.env.VITEST !== 'true' &&
  !process.env.VERCEL &&
  !process.env.AWS_LAMBDA_FUNCTION_NAME &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMainModule) {
  startServer();
}
