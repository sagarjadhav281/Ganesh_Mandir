export type Language = 'mr' | 'en';

export type AppTab =
  | 'overview'       // desktop_responsive_view
  | 'donate'         // ganesh_utsav_vargani_pavti_flow + donate_vargani_miravnuk_seva_1 & 2
  | 'submitted'      // receipt_submitted (private donor tracking + verification status)
  | 'digital_pavti'  // digital_pavti (verified receipt view + PDF print/share)
  | 'blank_pavti'    // blank_pavti (printable blank form + admin counter cash/in-kind entry)
  | 'ledger'         // read_only_donation_ledger (public transparency ledger)
  | 'kharch'         // kharch_management + add_kharch_form
  | 'pending_queue'  // pending_pavti (admin UPI verification queue + pledged receivables)
  | 'cash_handled'   // authorized cash collectors list + add/delete action + cash totals
  | 'feedback'       // x_feedback_form
  | 'admin';         // admin_only_login + committee settings

export interface MandalConfig {
  mandalNameMr: string;
  mandalNameEn: string;
  regNumber: string;
  addressMr: string;
  addressEn: string;
  festivalYear: string;
  upiId: string;
  treasurerName: string;
  helplinePhone: string;
  cashCollectors: string;
  donationPurposes?: string;
  updatedAt?: unknown;
  updatedBy?: string;
}

export interface AdminMember {
  uid: string;
  email: string;
  displayName: string;
  designation: string;
  createdAt?: unknown;
}

export interface DonationSubmission {
  id: string;
  pavtiNumber: string;
  donorName: string;
  address: string;
  phone: string;
  gotra: string;
  donationPurpose?: string;
  donationDate?: string;
  publicDisplayConsent?: boolean;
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
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DonationTracking {
  trackingTokenHash: string;
  submissionId: string;
  pavtiNumber: string;
  donorName: string;
  donationPurpose?: string;
  donationDate?: string;
  amount: number;
  allocPooja: number;
  allocPrasad: number;
  allocCultural: number;
  allocMandap: number;
  allocMiravnuk: number;
  miravnukSubType: string;
  utrMasked: string;
  status: 'pending_verification' | 'clarification_requested' | 'verified' | 'rejected';
  adminNote: string;
  verifiedBy: string;
  publicDonationId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface VerifiedUtrLock {
  utrKey: string;
  utrReference: string;
  submissionId: string;
  publicDonationId: string;
  pavtiNumber: string;
  donorName: string;
  amount: number;
  verifiedBy: string;
  verifiedByUid: string;
  createdAt?: unknown;
}

export interface AuditLogEntry {
  id: string;
  submissionId: string;
  pavtiNumber: string;
  donorName: string;
  amount: number;
  utrReference: string;
  action:
    | 'APPROVE_PAYMENT'
    | 'REJECT_PAYMENT'
    | 'REQUEST_CLARIFICATION'
    | 'RECORD_COUNTER_PAVTI'
    | 'SETTLE_PLEDGE'
    | 'PARTIAL_PLEDGE_PAYMENT'
    | 'RECORD_EXPENSE'
    | 'UPDATE_EXPENSE_STATUS'
    | 'EDIT_RECEIPT';
  previousStatus: string;
  newStatus: string;
  reason: string;
  actorUid: string;
  actorEmail: string;
  actorName: string;
  createdAt?: unknown;
}

export interface PublicDonation {
  id: string;
  pavtiNumber: string;
  donorName: string;
  address: string;
  phone?: string;
  gotra: string;
  donationPurpose?: string;
  donationDate?: string;
  publicDisplayConsent?: boolean;
  donationType: 'monetary' | 'in_kind' | 'combined';
  paymentMode: 'upi_qr' | 'cash' | 'cheque' | 'in_kind';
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
  verifiedBy: string;
  createdAt?: unknown;
}

export interface ReceiptEditTarget {
  publicDonation?: PublicDonation | null;
  submission?: DonationSubmission | null;
}

export interface ReceiptEditPayload {
  pavtiNumber: string;
  donorName: string;
  address: string;
  phone: string;
  gotra: string;
  publicDisplayConsent: boolean;
  donationPurpose: string;
  donationDate: string;
  dueDate: string;
  donationType: 'monetary' | 'in_kind' | 'combined';
  paymentMode: 'upi_qr' | 'cash' | 'cheque' | 'in_kind' | 'pledge';
  status: DonationSubmission['status'];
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
  verifiedBy: string;
  adminNote: string;
  editReason: string;
}

/**
 * Metadata-only document stored in PostgreSQL /paymentProofs/{proofId}.
 * Binary image data is NEVER stored inside PostgreSQL documents.
 */
export interface PaymentProof {
  id: string;
  storagePath: string;
  storageProvider: 'postgresql_bytea';
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  sha256Hash: string;
  purpose: 'upi_screenshot' | 'expense_bill';
  createdAt?: unknown;
}

export interface ExpenseRecord {
  id: string;
  voucherNumber: string;
  title: string;
  category: 'mandap' | 'mahaprasad' | 'miravnuk' | 'sound_lights' | 'pooja' | 'security' | 'misc';
  donationPurpose?: string;
  amount: number;
  vendorName: string;
  paymentMode: 'upi' | 'cash' | 'bank_transfer' | 'cheque';
  status: 'paid' | 'approved_unpaid' | 'approved' | 'pending_approval';
  proofId: string;
  recordedBy: string;
  expenseDate: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PurposeQueueMetrics {
  pendingUpiAmount: number;
  pendingUpiCount: number;
  outstandingPledgesAmount: number;
  outstandingPledgesCount: number;
}

export interface QueueMetrics {
  pendingUpiAmount: number;
  pendingUpiCount: number;
  outstandingPledgesAmount: number;
  outstandingPledgesCount: number;
  byPurpose?: Record<string, PurposeQueueMetrics>;
  byYear?: Record<string, PurposeQueueMetrics>;
  byYearPurpose?: Record<string, PurposeQueueMetrics>;
  updatedAt?: unknown;
}

export interface DevoteeFeedback {
  id: string;
  rating: number;
  topic:
    | 'darshan_queue'
    | 'mahaprasad_cleanliness'
    | 'security_cctv'
    | 'senior_children'
    | 'sound_traffic'
    | 'appreciation_other';
  devoteeType: 'local_resident' | 'visiting_devotee' | 'donor' | 'senior_citizen';
  devoteeName: string;
  contactPhone: string;
  message: string;
  status: 'new' | 'acknowledged' | 'resolved';
  createdAt?: unknown;
}

export const LEGACY_DEFAULT_MANDAL_NAME_MR = 'श्री सार्वजनिक गणेशोत्सव मंडळ';
export const LEGACY_DEFAULT_MANDAL_NAME_EN = 'Shree Sarvajanik Ganeshotsav Mandal';

export const DEFAULT_DONATION_PURPOSES =
  'Ganesh Utsav, Granthraj Dnyaneshwari Parayan, Tulsi Vivah, Kakda Aarti';

export const DEFAULT_MANDAL_CONFIG: MandalConfig = {
  cashCollectors: '',
  donationPurposes: DEFAULT_DONATION_PURPOSES,
  mandalNameMr: 'अखिल साईनाथनगर विकास मित्र मंडळ',
  mandalNameEn: 'Akhil Sainathnager Vikas Mitra Mandal',
  regNumber: 'नोंदणी क्र. प्रशासकीय कक्षात जोडा',
  addressMr: 'मंडळाचा अधिकृत पत्ता प्रशासकीय कक्षात जोडा',
  addressEn: 'Configure Official Mandal Address in Admin Settings',
  festivalYear: '२०२६',
  upiId: '',
  treasurerName: 'अधिकृत खजिनदार (Authorized Treasurer)',
  helplinePhone: 'प्रशासकीय सेटिंगमध्ये जोडा',
};

export function parseDonationPurposes(raw?: string): string[] {
  const source =
    raw === undefined || raw === null ? DEFAULT_DONATION_PURPOSES : String(raw);
  const seen = new Set<string>();
  const list: string[] = [];
  for (const part of source.split(/[,，;\n]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      list.push(trimmed);
    }
  }
  return list;
}

export function formatDonationPurposeLabel(purpose: string, lang: Language): string {
  const clean = (purpose || '').trim();
  const lower = clean.toLowerCase();
  if (lower === 'ganesh utsav' || clean === 'गणेश उत्सव') {
    return lang === 'mr' ? 'गणेश उत्सव' : 'Ganesh Utsav';
  }
  if (
    lower === 'granthraj dnyaneshwari parayan' ||
    lower === 'granthraj dyaneshvari parayan' ||
    clean === 'ग्रंथराज ज्ञानेश्वरी पारायण'
  ) {
    return lang === 'mr'
      ? 'ग्रंथराज ज्ञानेश्वरी पारायण'
      : 'Granthraj Dnyaneshwari Parayan';
  }
  if (
    lower === 'tulsi vivah' ||
    lower === 'talsi vivah' ||
    clean === 'तुळशी विवाह'
  ) {
    return lang === 'mr' ? 'तुळशी विवाह' : 'Tulsi Vivah';
  }
  if (
    lower === 'kakda aarti' ||
    lower === 'kakda arti' ||
    clean === 'काकडा आरती'
  ) {
    return lang === 'mr' ? 'काकडा आरती' : 'Kakda Aarti';
  }
  return clean;
}

/**
 * Normalizes a donation/expense purpose into a canonical lowercase key so English/Marathi aliases match
 * and older untagged records default to Ganesh Utsav.
 */
export function normalizePurposeKey(
  raw?: string,
  fallbackPurpose = 'Ganesh Utsav'
): string {
  const clean = String(raw || '').trim();
  if (!clean) {
    return normalizePurposeKey(fallbackPurpose || 'Ganesh Utsav', 'Ganesh Utsav');
  }
  const lower = clean.toLowerCase();
  if (lower === 'ganesh utsav' || clean === 'गणेश उत्सव') {
    return 'ganesh utsav';
  }
  if (
    lower === 'granthraj dnyaneshwari parayan' ||
    lower === 'granthraj dyaneshvari parayan' ||
    clean === 'ग्रंथराज ज्ञानेश्वरी पारायण'
  ) {
    return 'granthraj dnyaneshwari parayan';
  }
  if (
    lower === 'tulsi vivah' ||
    lower === 'talsi vivah' ||
    clean === 'तुळशी विवाह'
  ) {
    return 'tulsi vivah';
  }
  if (
    lower === 'kakda aarti' ||
    lower === 'kakda arti' ||
    clean === 'काकडा आरती'
  ) {
    return 'kakda aarti';
  }
  return lower;
}

/**
 * Checks whether a record's donationPurpose belongs to the selected festival/purpose filter.
 * When selectedPurpose is 'ALL', returns true for all records.
 * Untagged older records default to Ganesh Utsav.
 */
export function matchesDonationPurpose(
  recordPurpose: string | undefined,
  selectedPurpose: string,
  fallbackPurpose = 'Ganesh Utsav'
): boolean {
  if (!selectedPurpose || selectedPurpose === 'ALL') return true;
  return (
    normalizePurposeKey(recordPurpose, fallbackPurpose) ===
    normalizePurposeKey(selectedPurpose, fallbackPurpose)
  );
}

const DEVANAGARI_DIGITS_MAP: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

function toAsciiYearDigits(raw: string): string {
  return raw.replace(/[०-९]/g, (ch) => DEVANAGARI_DIGITS_MAP[ch] ?? ch);
}

/**
 * Extracts a 4-digit calendar year (e.g., "2026") from a date string, Date, timestamp object, or reference code.
 */
export function extractYearFromValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return String(value.getFullYear());
  }
  if (typeof value === 'object') {
    const rec = value as { toDate?: () => Date; seconds?: number };
    if (typeof rec.toDate === 'function') {
      const d = rec.toDate();
      if (!Number.isNaN(d.getTime())) return String(d.getFullYear());
    }
    if (typeof rec.seconds === 'number' && Number.isFinite(rec.seconds)) {
      return String(new Date(rec.seconds * 1000).getFullYear());
    }
    return null;
  }
  const str = toAsciiYearDigits(String(value).trim());
  if (!str) return null;
  // ISO or YYYY-MM-DD / YYYY/MM/DD
  const leadingIso = str.match(/^(19|20)\d{2}/);
  if (leadingIso) return leadingIso[0];
  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = str.match(/(?:^|[-/.\s])((?:19|20)\d{2})(?:$|[-/.\sT])/);
  if (dmy) return dmy[1];
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    if (y >= 1900 && y <= 2100) return String(y);
  }
  const anyYear = str.match(/(19|20)\d{2}/);
  return anyYear ? anyYear[0] : null;
}

/**
 * Deterministically determines the 4-digit year of a donation, submission, or expense record.
 * Prioritizes explicit donationDate / expenseDate, then timestamps, then receipt/voucher year, then fallback.
 */
export function extractRecordYear(
  record: {
    donationDate?: string;
    expenseDate?: string;
    verifiedAt?: unknown;
    submittedAt?: unknown;
    createdAt?: unknown;
    pavtiNumber?: string;
    voucherNumber?: string;
  },
  fallbackYear?: string
): string {
  const candidates: unknown[] = [
    record.donationDate,
    record.expenseDate,
    record.verifiedAt,
    record.submittedAt,
    record.createdAt,
    record.pavtiNumber,
    record.voucherNumber,
    fallbackYear,
  ];
  for (const candidate of candidates) {
    const y = extractYearFromValue(candidate);
    if (y) return y;
  }
  return String(new Date().getFullYear());
}

/**
 * Checks whether a record's 4-digit year matches the active year filter ('ALL' matches every year).
 */
export function matchesYearFilter(recordYear: string, selectedYear: string): boolean {
  if (!selectedYear || selectedYear === 'ALL') return true;
  return recordYear === selectedYear;
}

/**
 * Resolves the appropriate zero-PII queue metrics bucket for any (selectedPurpose, selectedYear) filter combination.
 */
export function resolveQueueMetricsBucket(
  queueMetrics: QueueMetrics,
  selectedPurpose = 'ALL',
  selectedYear = 'ALL'
): PurposeQueueMetrics {
  const hasPurpose = Boolean(selectedPurpose && selectedPurpose !== 'ALL');
  const hasYear = Boolean(selectedYear && selectedYear !== 'ALL');

  let source: Partial<PurposeQueueMetrics> | undefined;
  if (hasPurpose && hasYear) {
    const key = `${selectedYear}::${normalizePurposeKey(selectedPurpose)}`;
    source = queueMetrics.byYearPurpose?.[key];
  } else if (hasPurpose) {
    source = queueMetrics.byPurpose?.[normalizePurposeKey(selectedPurpose)];
  } else if (hasYear) {
    source = queueMetrics.byYear?.[selectedYear];
  } else {
    source = queueMetrics;
  }

  return {
    pendingUpiAmount: Number(source?.pendingUpiAmount) || 0,
    pendingUpiCount: Number(source?.pendingUpiCount) || 0,
    outstandingPledgesAmount: Number(source?.outstandingPledgesAmount) || 0,
    outstandingPledgesCount: Number(source?.outstandingPledgesCount) || 0,
  };
}

export function normalizeMandalConfig(raw?: Partial<MandalConfig> | null): MandalConfig {
  const merged: MandalConfig = {
    ...DEFAULT_MANDAL_CONFIG,
    ...(raw || {}),
  };
  const cleanMr = (merged.mandalNameMr || '').trim();
  const cleanEn = (merged.mandalNameEn || '').trim();
  const resolvedPurposes =
    raw && typeof raw.donationPurposes === 'string'
      ? raw.donationPurposes
      : DEFAULT_DONATION_PURPOSES;

  return {
    ...merged,
    donationPurposes: resolvedPurposes,
    mandalNameMr:
      !cleanMr || cleanMr === LEGACY_DEFAULT_MANDAL_NAME_MR
        ? DEFAULT_MANDAL_CONFIG.mandalNameMr
        : cleanMr,
    mandalNameEn:
      !cleanEn || cleanEn === LEGACY_DEFAULT_MANDAL_NAME_EN
        ? DEFAULT_MANDAL_CONFIG.mandalNameEn
        : cleanEn,
  };
}

export function isOfficialUpiConfigured(upiId: string | undefined): boolean {
  const clean = (upiId || '').trim().toLowerCase();
  if (!clean) return false;
  // Reject sample/placeholder Stitch UPI IDs unless replaced by real Mandal UPI VPA
  if (
    clean === 'ssgmmandal.pune@sbi' ||
    clean === 'example@upi' ||
    clean === 'test@upi' ||
    clean === 'sample@upi'
  ) {
    return false;
  }
  return /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/.test(clean);
}

export function isOfficialSettingsComplete(config: MandalConfig): boolean {
  return Boolean(config.mandalNameMr?.trim() && config.mandalNameEn?.trim() &&
    config.festivalYear?.trim() &&
    config.regNumber?.trim() && config.regNumber !== DEFAULT_MANDAL_CONFIG.regNumber &&
    config.addressMr?.trim() && config.addressMr !== DEFAULT_MANDAL_CONFIG.addressMr &&
    config.addressEn?.trim() && config.addressEn !== DEFAULT_MANDAL_CONFIG.addressEn &&
    isOfficialUpiConfigured(config.upiId));
}

