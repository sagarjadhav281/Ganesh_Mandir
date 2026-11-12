# High-Level Design (HLD) & Low-Level Design (LLD)
## Akhil Sainathnager Vikas Mitra Mandal (ASVMM) — Ganeshotsav Vargani, Digital Pavti & Public Transparency Ledger

---

## Part 1: High-Level Design (HLD)

### 1.1 System Overview & Business Purpose
The **ASVMM Ganeshotsav Vargani & Digital Pavti System** is a bilingual (Marathi `mr` / English `en`) financial governance, donation collection, receipt issuance, expense auditing, and public transparency platform built for **Akhil Sainathnager Vikas Mitra Mandal**.

Core capabilities:
1. **Manual-Verification UPI & Counter Donation Workflow**:
   - Generates canonical NPCI UPI QR codes (`upi://pay?...`) with exact paise validation.
   - Collects devotee Seva allocations (`Pooja`, `Mahaprasad`, `Cultural`, `Mandap`, `Miravnuk`), optional in-kind items, and payment screenshots.
   - Enforces **independent treasurer bank statement reconciliation** before issuing an official `#ASVMM-YYYY-XXXX` Digital Pavti.
2. **Privacy-Preserving Public Transparency Ledger**:
   - Masks donor personal details (`र*** (सद्भक्त देणगीदार • Privacy Protected)`) by default unless explicit opt-in consent (`publicDisplayConsent = true`) is provided; flat/house numbers and phone numbers are never exposed publicly.
3. **Immutable Receipt Sequencing & Duplicate UTR Locking**:
   - Uses `SERIALIZABLE` PostgreSQL transactions and write-once `verified_utrs` locks to guarantee strictly monotonic `#ASVMM-2026-XXXX` receipt numbers and prevent duplicate UTR approvals across concurrent server instances.
4. **Kharch (Expense) Voucher & Audit Trail Management**:
   - Tracks festival expenses (`KH-2026-XXX`) with binary-verified vendor bill uploads and maintains an append-only administrative audit log.

---

### 1.2 System Architecture Diagram

```
+---------------------------------------------------------------------------------------------------+
|                                   CLIENT TIER (Browser / PWA)                                     |
|  React 19 + TypeScript + Tailwind CSS 4                                                           |
|                                                                                                   |
|  +--------------------+  +--------------------+  +--------------------+  +---------------------+  |
|  | DesktopOverviewView|  |  DonateFlowView &  |  |  DigitalPavtiView  |  |   AdminConsoleView  |  |
|  | & PublicLedgerView |  |ReceiptSubmittedView|  | & BlankCounterView |  | & PendingQueueView  |  |
|  +---------+----------+  +---------+----------+  +---------+----------+  +----------+----------+  |
|            |                       |                       |                        |             |
|            +-----------------------+-----------+-----------+------------------------+             |
|                                                |                                                  |
|                     Client SDK Layer (`src/postgresClient.ts`, `src/utils/pdfGenerator.ts`)       |
|                     - Polling Reactive Subscriptions (`onSnapshot` -> `/api/documents/*`)         |
|                     - Client-Side ISO/IEC 18004 QR & Native A4 PDF 1.4 Generator                  |
+------------------------------------------------|--------------------------------------------------+
                                                 | HTTPS JSON / REST (`Bearer <sessionToken>`)
                                                 v
+---------------------------------------------------------------------------------------------------+
|                         APPLICATION TIER (Node.js + Express / Vercel Serverless)                  |
|  Entry Points: `server.ts` (Standalone/Dev) | `api/index.ts` (Vercel Serverless Function)         |
|                                                                                                   |
|  +---------------------------+  +----------------------------+  +------------------------------+  |
|  | Auth & Session Controller |  | Financial Transaction API  |  | Write-Once Proof Storage API |  |
|  | `/api/auth/login|me|...`  |  | `/api/admin/approve-...`   |  | `/api/storage/upload`        |  |
|  | Scrypt + SHA-256 Sessions |  | `/api/admin/counter-pavti` |  | `/api/storage/proofs/:id`    |  |
|  | Pinned Admin UID Policy   |  | `/api/upi-uri`             |  | Magic-Byte & SHA-256 Check   |  |
|  +-------------+-------------+  +-------------+--------------+  +--------------+---------------+  |
|                |                              |                                |                  |
|                +------------------------------+--------------------------------+                  |
|                                               | `pg.Pool` (TLS/SSL Connection Pool)               |
+-----------------------------------------------|---------------------------------------------------+
                                                v
+---------------------------------------------------------------------------------------------------+
|                           DATA TIER (Neon Serverless PostgreSQL - `neondb`)                       |
|                                                                                                   |
|  1. Core Operational Tables (`migrations/001_postgres.sql`):                                      |
|     - `app_documents (collection, id, data JSONB, created_at, updated_at)`                        |
|     - `private_proofs (proof_id, purpose, storage_path, mime_type, sha256_hash, data BYTEA)`      |
|     - `admin_users (id, username, email, password_salt, password_hash)`                           |
|     - `admin_sessions (token_hash, user_id, expires_at)`                                          |
|                                                                                                   |
|  2. Trigger-Synchronized Domain Tables (`migrations/002_domain_tables.sql`):                      |
|     AFTER INSERT/UPDATE/DELETE ON `app_documents` -> `sync_app_document_domain_table()`           |
|     - `mandal_config`, `donation_submissions`, `donation_tracking`, `payment_proofs`,             |
|       `public_donations`, `verified_utrs`, `receipt_counters`, `expenses`, `audit_logs`,          |
|       `feedback`, `queue_metrics`                                                                 |
+---------------------------------------------------------------------------------------------------+
```

---

### 1.3 Key Architectural Principles & Security Model
1. **Zero Unverified Public Ledger Entries**:
   - Public devotees can only create unverified records in `donationSubmissions`, `donationTracking`, `paymentProofs`, and `feedback`.
   - Public updates (`merge = true`) and overwrites on existing document IDs are rejected with HTTP `403`/`409`.
   - Only `/api/admin/approve-donation` and `/api/admin/counter-pavti` can write to `publicDonations`, `verifiedUtrs`, `receiptCounters`, and `auditLogs` inside a `SERIALIZABLE` PostgreSQL transaction.
2. **Binary Proof Isolation (`private_proofs`)**:
   - Uploaded UPI screenshots and vendor bills are validated for binary magic bytes (`JPEG`, `PNG`, `WebP`), size limits (`900 KB`), and `SHA-256` integrity before being stored in `private_proofs` (`BYTEA`) with write-once semantics (`UNIQUE` constraint on `proof_id` and `storage_path`).
   - Proof binaries are never exposed publicly and require a verified administrator Bearer session (`GET /api/storage/proofs/:proofId`).
3. **Pinned Administrator Identity**:
   - Administrator access is restricted to `mandaladmin` (`jadhavsagar281@gmail.com`, UID `ynXkw20n8wdlXG8QjttHw8Mw05q2`), authenticated via salted `scrypt` password hashes and 1-hour `SHA-256` hashed session tokens in `admin_sessions`.

---

## Part 2: Low-Level Design (LLD)

### 2.1 Module & File Breakdown

| File Path | Responsibility |
| :--- | :--- |
| `/server.ts` | Express application factory (`createApp`), UPI URI builder (`/api/upi-uri`), UTR & proof validator (`/api/validate-utr`), proof storage routes (`/api/storage/*`), and atomic approval/counter endpoints (`/api/admin/approve-donation`, `/api/admin/counter-pavti`). |
| `/postgres.ts` | Neon PostgreSQL connection pool (`resolvePostgresConnectionConfig`), idempotent DDL & trigger initialization (`initPostgres`), initial Mandal seed data, admin authentication routes (`/api/auth/*`), document CRUD/batch routes (`/api/documents/*`), `postgresStorageBackend`, and `createPostgresTransactionalAdapter()`. |
| `/api/index.ts` | Vercel Serverless Function adapter (`createVercelHandler`) wrapping `createApp()` and normalizing `/api/*` paths. |
| `/src/postgresClient.ts` | Frontend reactive client providing `onSnapshot`, `getDoc`, `setDoc`, `updateDoc`, `writeBatch`, and session auth (`signInWithEmailAndPassword`, `onIdTokenChanged`, `updatePassword`, `signOut`). |
| `/src/App.tsx` | Top-level state orchestrator managing public subscriptions, admin-only subscriptions, 8-metric financial reconciliation, Pavti prefix normalization (`normalizePavtiPrefix`), and modal/tab routing. |
| `/src/utils/money.ts` | Exact integer-paise arithmetic (`toPaise`, `validAllocations`) preventing IEEE-754 floating-point drift and rejecting sub-paise or out-of-range (`> ₹1,00,00,000`) inputs. |
| `/src/utils/helpers.ts` | Receipt & voucher generators (`generateUniquePavtiNumber` -> `ASVMM-YYYY-XXXX`, `generateUniqueVoucherNumber` -> `KH-YYYY-XXX`), `normalizePavtiPrefix`, privacy masking (`sanitizeDonorForPublicLedger`), `computeTrackingTokenHash`, and ISO/IEC 18004 QR matrix encoder (`generateQrMatrix`). |
| `/src/utils/pdfGenerator.ts` | Client-side high-DPI HTML5 Canvas renderer and native PDF 1.4 binary builder (`buildPdfBytesFromJpeg`) for official A4 Digital Pavtis, Blank Pavti forms, and Financial Audit Reports. |
| `/src/components/*` | Modular views: `PublicLedgerView.tsx` (Overview & Public Ledger), `DonateFlowView.tsx` (Seva selection, UPI QR, proof upload, donor status tracking), `PavtiViews.tsx` (Digital Pavti & Counter Pavti), `PendingAndAdminView.tsx` (UPI verification queue & Pledged Yene), `KharchManagementView.tsx` (Expense vouchers), `AdminConsoleView.tsx` (Login, password update, Mandal config), `FeedbackView.tsx`. |

---

### 2.2 Database Schema (DDL Specification)

#### A. Core Operational Tables (`migrations/001_postgres.sql`)
```sql
CREATE TABLE IF NOT EXISTS app_documents (
  collection TEXT NOT NULL,
  id TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (collection, id)
);
CREATE INDEX IF NOT EXISTS app_documents_collection_updated_idx
  ON app_documents(collection, updated_at DESC);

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
```

#### B. Trigger-Backed Domain Tables (`migrations/002_domain_tables.sql`)
Every write to `app_documents` fires `AFTER INSERT OR UPDATE OR DELETE` trigger `app_documents_domain_sync` (`sync_app_document_domain_table()`), which mirrors each document into its dedicated domain table with functional JSONB indexes:

| `app_documents.collection` | PostgreSQL Domain Table | Functional Indexes |
| :--- | :--- | :--- |
| `mandalConfig` | `mandal_config` | `PRIMARY KEY (document_id)` |
| `donationSubmissions` | `donation_submissions` | `(data->>'status')`, `(data->>'createdAt')` |
| `donationTracking` | `donation_tracking` | `(data->>'submissionId')` |
| `paymentProofs` | `payment_proofs` | `PRIMARY KEY (document_id)` |
| `publicDonations` | `public_donations` | `(data->>'pavtiNumber')`, `(data->>'createdAt')` |
| `verifiedUtrs` | `verified_utrs` | `(data->>'utrReference')` |
| `receiptCounters` | `receipt_counters` | `PRIMARY KEY (document_id)` |
| `expenses` | `expenses` | `(data->>'status')`, `(data->>'createdAt')` |
| `auditLogs` | `audit_logs` | `(data->>'submissionId')`, `(data->>'createdAt')` |
| `feedback` | `feedback` | `(data->>'status')` |
| `queueMetrics` | `queue_metrics` | `PRIMARY KEY (document_id)` |

---

### 2.3 REST API Specification

| Method & Path | Auth | Request Body / Params | Response & Behavior |
| :--- | :--- | :--- | :--- |
| `GET /api/health` | Public | None | `200 OK` `{ status: 'ok', database: 'postgresql', proofStorage: 'postgresql_bytea_write_once_private' }` |
| `POST /api/auth/login` | Public | `{ username, password }` | Verifies `scrypt` hash (or initializes `admin_users` on first login if empty); inserts 1-hr session in `admin_sessions`. Returns `{ token, user }`. |
| `GET /api/auth/me` | Bearer (Opt) | Header `Authorization` | Returns `{ user }` if session is active (`expires_at > NOW()`), else `{ user: null }`. |
| `POST /api/auth/logout` | Bearer | Header `Authorization` | Deletes `token_hash` from `admin_sessions`. |
| `PUT /api/auth/password` | Admin Bearer | `{ password }` (`>= 8` chars) | Rotates `password_salt` and `password_hash` in `admin_users`. |
| `GET /api/documents/:collection` | Public / Admin | Public allowed only for `mandalConfig`, `publicDonations`, `expenses`, `queueMetrics`, `donationTracking` | Returns `{ documents: Array<{ id, data }> }`. |
| `PUT /api/documents/:collection/:id` | Public / Admin | `{ data, merge }` | Public allowed only for create-once (`merge: false`) on `donationSubmissions`, `donationTracking`, `paymentProofs`, `feedback`. Admin can upsert/merge any collection. |
| `POST /api/documents/batch` | Public / Admin | `{ operations: [...] }` | Executes all document writes inside a single `BEGIN ... COMMIT` transaction. |
| `POST /api/upi-uri` | Public | `{ upiId, payeeName, amount, note }` | Validates UPI VPA regex and integer paise (`₹1`–`₹1,00,00,000`). Returns canonical `upi://pay?...` URI. |
| `POST /api/validate-utr` | Public | `{ utrReference, amount, mimeType, sizeBytes }` | Validates optional donor reference (`<= 80` chars), image MIME type, size (`<= 900 KB`), and checks `verified_utrs` for duplicate UTRs. |
| `POST /api/storage/upload` | Public (UPI) / Admin (Bill) | `{ proofId, purpose, mimeType, fileName, dataUrl, sha256Hash }` | Verifies binary magic bytes (`JPEG`/`PNG`/`WebP`) and `SHA-256` digest; inserts write-once into `private_proofs`. Returns `201 Created` or `409 Conflict`. |
| `GET /api/storage/proofs/:proofId` | Admin Bearer | `:proofId` | Reads binary from `private_proofs`, verifies `SHA-256` integrity, and returns `{ dataUrl, mimeType, fileName, sha256Hash }`. |
| `POST /api/admin/approve-donation` | Admin Bearer | `{ submissionId, bankVerification: { bankStatementConfirmed, verifiedAmount, bankReferenceUtr, verificationNote }, festivalYear }` | Runs `SERIALIZABLE` transaction with `RETRY (max 6)`: locks submission (`FOR UPDATE`), verifies 12-digit UTR & amount against authoritative DB record, inserts `verifiedUtrs/utr_<UTR>`, increments `receiptCounters/<year>`, issues `ASVMM-<year>-<seq>`, masks donor PII if `!publicDisplayConsent`, writes `publicDonations`, `donationTracking`, and `auditLogs`. |
| `POST /api/admin/counter-pavti` | Admin Bearer | `{ donation, festivalYear }` | Validates allocations via `validAllocations()`, increments `receiptCounters/<year>` in a `SERIALIZABLE` transaction, issues `ASVMM-<year>-<seq>`, and writes `donationSubmissions`, `publicDonations`, and `auditLogs`. |

---

### 2.4 Core Sequence Flows

#### Sequence 1: Devotee UPI Donation & Proof Submission
```
Devotee Browser                    Express / Vercel API                Neon PostgreSQL (`neondb`)
      |                                     |                                      |
      | 1. POST /api/upi-uri {amount,upiId} |                                      |
      |------------------------------------>| (validates paise & VPA)              |
      |<------------------------------------| 200 { upiUri: "upi://pay?..." }      |
      |                                     |                                      |
      | 2. Compress screenshot & compute    |                                      |
      |    SHA-256 + trackingTokenHash      |                                      |
      |                                     |                                      |
      | 3. POST /api/validate-utr           |                                      |
      |------------------------------------>| SELECT FROM app_documents            |
      |                                     | WHERE collection='verifiedUtrs'      |
      |<------------------------------------| 200 { valid: true }                  |
      |                                     |                                      |
      | 4. POST /api/storage/upload         |                                      |
      |------------------------------------>| Verify magic bytes & SHA-256         |
      |                                     | INSERT INTO private_proofs (BYTEA)   |
      |                                     |------------------------------------->|
      |<------------------------------------| 201 Created { storagePath, sha256 }  |
      |                                     |                                      |
      | 5. POST /api/documents/batch        |                                      |
      |    (paymentProofs,                  | BEGIN; INSERT app_documents          |
      |     donationSubmissions,            |   -> Trigger syncs domain tables;    |
      |     donationTracking)               | COMMIT;                              |
      |------------------------------------>|------------------------------------->|
      |<------------------------------------| 200 OK                               |
```

#### Sequence 2: Treasurer Bank Verification & Atomic Pavti Issuance (`#ASVMM-2026-XXXX`)
```
Admin Browser                      Express / Vercel API                Neon PostgreSQL (`neondb`)
      |                                     |                                      |
      | 1. GET /api/storage/proofs/:proofId |                                      |
      |------------------------------------>| Verify Admin Session + Read BYTEA    |
      |<------------------------------------| 200 { dataUrl, sha256Hash }          |
      |                                     |                                      |
      | 2. Confirm Bank Credit, Amount &    |                                      |
      |    12-digit Bank Statement UTR      |                                      |
      |    POST /api/admin/approve-donation |                                      |
      |------------------------------------>| Verify Admin Session                 |
      |                                     | Fetch authoritative submission       |
      |                                     | Check verifiedAmount == sub.amount   |
      |                                     | Check 12-digit UTR & verifiedUtrs    |
      |                                     | Read receiptCounters/2026 -> nextSeq |
      |                                     | Allocate `ASVMM-2026-<nextSeq>`      |
      |                                     |                                      |
      |                                     | BEGIN ISOLATION LEVEL SERIALIZABLE;  |
      |                                     | SELECT ... FOR UPDATE (submission);  |
      |                                     | INSERT verifiedUtrs (write-once);    |
      |                                     | UPDATE donationSubmissions;          |
      |                                     | UPSERT receiptCounters/2026;         |
      |                                     | INSERT publicDonations (PII masked); |
      |                                     | UPDATE donationTracking;             |
      |                                     | INSERT auditLogs;                    |
      |                                     | COMMIT;                              |
      |                                     |------------------------------------->|
      |<------------------------------------| 200 OK { pavtiNumber: "ASVMM-..." }  |
```

---

### 2.5 Financial Reconciliation Rules (8-Metric Invariants)
Calculated deterministically in `App.tsx` and `PublicLedgerView.tsx`:
1. **Verified Cash & Cheque (`totalCashCollected`)**: Sum of `publicDonations.amount` where `paymentMode IN ('cash', 'cheque')`.
2. **Verified UPI (`totalVerifiedUpi`)**: Sum of `publicDonations.amount` where `paymentMode = 'upi_qr'`.
3. **Total Verified Monetary Vargani (`totalVerifiedMonetary`)**: `totalCashCollected + totalVerifiedUpi` (strictly excludes `in_kind` estimated values and unverified screenshots).
4. **Paid Kharch (`totalPaidExpenses`)**: Sum of `expenses.amount` where `status = 'paid'`.
5. **Approved Unpaid Payables (`totalApprovedUnpaidExpenses`)**: Sum of `expenses.amount` where `status IN ('approved_unpaid', 'approved')`.
6. **Available Net Cash/Bank Balance (`availableMonetaryBalance`)**: `totalVerifiedMonetary - totalPaidExpenses`.
7. **Pending UPI Verification Queue (`pendingUpiAmount` / `pendingUpiCount`)**: Tracked in `queueMetrics/main` from `donationSubmissions` where `status IN ('pending_verification', 'clarification_requested')`.
8. **Outstanding Pledges / Yene (`outstandingPledgesAmount` / `outstandingPledgesCount`)**: Tracked in `queueMetrics/main` from `donationSubmissions` where `status IN ('pledged_pending', 'pledged_overdue')`.
