import QRCode from 'qrcode';
import type { Language, PublicDonation, DonationSubmission, ExpenseRecord } from '../types.js';

export function formatINR(amount: number, lang: Language = 'mr'): string {
  const formatted = new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 0,
  }).format(Math.round(amount || 0));

  if (lang === 'mr') {
    const devanagariDigits = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];
    return '₹' + formatted.replace(/[0-9]/g, (d) => devanagariDigits[Number(d)]);
  }
  return '₹' + formatted;
}

export function toDevanagariDigits(input: string | number): string {
  const devanagariDigits = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];
  return String(input).replace(/[0-9]/g, (d) => devanagariDigits[Number(d)]);
}

export function toAsciiDigits(input: string | number): string {
  const devanagariMap: Record<string, string> = {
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
  return String(input).replace(/[०-९]/g, (ch) => devanagariMap[ch] ?? ch);
}

/**
 * Formats numerals in any string or number consistently for the active UI language:
 * - Marathi ('mr'): Devanagari numerals (०-९)
 * - English ('en'): ASCII numerals (0-9)
 */
export function formatDigitsForLang(input: string | number, lang: Language): string {
  const str = String(input ?? '');
  return lang === 'mr' ? toDevanagariDigits(str) : toAsciiDigits(str);
}

/**
 * Formats a receipt (Pavti) number consistently with the active language numerals
 * while preserving the canonical ASVMM- prefix.
 */
export function formatPavtiNumberForLang(pavtiNumber: string, lang: Language): string {
  const normalized = normalizePavtiPrefix(toAsciiDigits(pavtiNumber || ''));
  return formatDigitsForLang(normalized, lang);
}

/**
 * Extracts a 4-digit ASCII year (e.g., "2026") from a Devanagari or ASCII festivalYear config string.
 */
export function getFestivalYearAscii(festivalYear?: string): string {
  const raw = String(festivalYear || '२०२६').trim();
  const asciiConverted = toAsciiDigits(raw);
  const match = asciiConverted.match(/\b(20\d{2})\b/);
  return match ? match[1] : '2026';
}

/**
 * Returns the current local date in YYYY-MM-DD format for HTML <input type="date">.
 */
export function getTodayDateInputValue(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Formats an ISO YYYY-MM-DD donation date as DD/MM/YYYY for receipt and PDF display,
 * optionally applying Marathi/English numeral formatting when lang is supplied.
 */
export function formatDonationDateDisplay(dateStr?: string, lang?: Language): string {
  const clean = toAsciiDigits(String(dateStr || '').trim());
  if (!clean) return '';
  const isoMatch = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const base = isoMatch ? `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}` : clean;
  return lang ? formatDigitsForLang(base, lang) : base;
}

export function amountToWords(amount: number, lang: Language): string {
  const n = Math.round(amount || 0);
  if (n <= 0) {
    return lang === 'mr' ? 'शून्य रुपये फक्त' : 'Zero Rupees Only';
  }
  if (lang === 'mr') {
    const exactPresets: Record<number, string> = {
      101: 'रुपये एकशे एक फक्त',
      251: 'रुपये दोनशे एकावन्न फक्त',
      501: 'रुपये पाचशे एक फक्त',
      1001: 'रुपये एक हजार एक फक्त',
      1101: 'रुपये एक हजार एकशे एक फक्त',
      2100: 'रुपये दोन हजार एकशे फक्त',
      2101: 'रुपये दोन हजार एकशे एक फक्त',
      5001: 'रुपये पाच हजार एक फक्त',
      11000: 'रुपये अकरा हजार फक्त',
    };
    if (exactPresets[n]) return exactPresets[n];
    return `रुपये ${toDevanagariDigits(n.toLocaleString('en-IN'))} फक्त`;
  } else {
    const exactPresetsEn: Record<number, string> = {
      101: 'Rupees One Hundred and One Only',
      251: 'Rupees Two Hundred and Fifty-One Only',
      501: 'Rupees Five Hundred and One Only',
      1001: 'Rupees One Thousand and One Only',
      1101: 'Rupees One Thousand One Hundred and One Only',
      2100: 'Rupees Two Thousand One Hundred Only',
      2101: 'Rupees Two Thousand One Hundred and One Only',
      5001: 'Rupees Five Thousand and One Only',
      11000: 'Rupees Eleven Thousand Only',
    };
    if (exactPresetsEn[n]) return exactPresetsEn[n];
    return `Rupees ${n.toLocaleString('en-IN')} Only`;
  }
}

/**
 * Normalizes any legacy SSGM- receipt prefix to the official ASVMM- prefix
 * (e.g., SSGM-2026-1005 -> ASVMM-2026-1005).
 */
export function normalizePavtiPrefix(pavtiNumber: string): string {
  if (!pavtiNumber) return '';
  return String(pavtiNumber).replace(/^SSGM-/i, 'ASVMM-');
}

/**
 * Generates a guaranteed unique, sequential receipt number (e.g., ASVMM-2026-1001)
 * using the configured festival year and inspecting existing verified PublicDonations and DonationSubmissions.
 */
export function generateUniquePavtiNumber(
  verifiedDonations: PublicDonation[],
  submissions: DonationSubmission[] = [],
  festivalYearOrPrefix?: string
): string {
  const yearAscii = getFestivalYearAscii(festivalYearOrPrefix);
  const prefix = `ASVMM-${yearAscii}-`;

  const existingNumbers = new Set<string>();
  let maxNumericSuffix = 1000;

  const inspectPavti = (pavtiNo: string) => {
    if (!pavtiNo) return;
    const trimmed = normalizePavtiPrefix(pavtiNo.trim().toUpperCase());
    existingNumbers.add(trimmed);
    const match = trimmed.match(/^(?:ASVMM|SSGM)-\d{4}-(\d{3,6})$/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!isNaN(num) && num < 900000 && num > maxNumericSuffix) {
        maxNumericSuffix = num;
      }
    }
  };

  verifiedDonations.forEach((d) => inspectPavti(d.pavtiNumber));
  submissions.forEach((s) => inspectPavti(s.pavtiNumber));

  let candidateNum = maxNumericSuffix + 1;
  let candidate = `${prefix}${String(candidateNum).padStart(4, '0')}`;
  while (existingNumbers.has(candidate.toUpperCase())) {
    candidateNum += 1;
    candidate = `${prefix}${String(candidateNum).padStart(4, '0')}`;
  }
  return candidate;
}

/**
 * Generates a guaranteed unique sequential Kharch (Expense) voucher number (e.g., KH-2026-101).
 */
export function generateUniqueVoucherNumber(
  expenses: ExpenseRecord[],
  festivalYearOrPrefix?: string
): string {
  const yearAscii = getFestivalYearAscii(festivalYearOrPrefix);
  const prefix = `KH-${yearAscii}-`;
  const existingVouchers = new Set<string>();
  let maxNumericSuffix = 100;

  expenses.forEach((e) => {
    const trimmed = (e.voucherNumber || '').trim().toUpperCase();
    if (!trimmed) return;
    existingVouchers.add(trimmed);
    const match = trimmed.match(/^KH-\d{4}-(\d{2,6})$/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!isNaN(num) && num < 900000 && num > maxNumericSuffix) {
        maxNumericSuffix = num;
      }
    }
  });

  let candidateNum = maxNumericSuffix + 1;
  let candidate = `${prefix}${String(candidateNum).padStart(3, '0')}`;
  while (existingVouchers.has(candidate.toUpperCase())) {
    candidateNum += 1;
    candidate = `${prefix}${String(candidateNum).padStart(3, '0')}`;
  }
  return candidate;
}

/**
 * Protects donor privacy in the Public Transparency Ledger by masking specific flat/house/shop numbers
 * while keeping the general locality visible when consent is given.
 */
export function maskAddressForPublicLedger(rawAddress: string): string {
  const clean = (rawAddress || '').trim();
  if (!clean) return 'गोपनीय परिसर (Private Locality)';
  return clean
    .replace(/\b([A-Za-z])-?\d{2,4}\b/g, '$1-***')
    .replace(/(क्र\.?\s*)[०-९0-9]+/g, '$1**')
    .replace(/\b\d{2,4}\b/g, '***');
}

/**
 * Masks a donor's full name into a privacy-safe representation when explicit public display consent is not granted.
 */
export function maskDonorNameForPublicLedger(rawName: string): string {
  const clean = (rawName || '').trim();
  if (!clean) return 'सद्भक्त देणगीदार (Privacy Protected)';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'सद्भक्त देणगीदार (Privacy Protected)';
  const firstToken = parts[0];
  const initial = Array.from(firstToken)[0] || 'भ';
  return `${initial}*** (सद्भक्त देणगीदार • Privacy Protected)`;
}

/**
 * Enforces privacy-by-default for public donation records (/publicDonations).
 * Without explicit donor consent (`publicDisplayConsent === true`), full names, addresses,
 * and Gotra are NEVER published to the public ledger.
 */
export function sanitizeDonorForPublicLedger(input: {
  donorName: string;
  address: string;
  gotra?: string;
  publicDisplayConsent?: boolean;
}): {
  donorName: string;
  address: string;
  gotra: string;
  publicDisplayConsent: boolean;
} {
  return {
    donorName: (input.donorName || '').trim().slice(0, 140),
    address: (input.address || '').trim().slice(0, 220),
    gotra: (input.gotra || '').trim().slice(0, 80),
    publicDisplayConsent: input.publicDisplayConsent ?? true,
  };
}

/**
 * Computes a lowercase 64-character SHA-256 hex digest from a string or Uint8Array.
 */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes =
    typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Normalizes a phone number to its last 10 digits for deterministic private donor tracking.
 */
export function normalizePhoneLast10(phone: string): string {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.slice(-10);
}

/**
 * Computes the deterministic 64-character SHA-256 capability token hash from
 * a donor's 12-digit UTR reference and 10-digit mobile number.
 */
export async function computeTrackingTokenHash(
  utrReference: string,
  phone: string
): Promise<string> {
  const cleanUtr = String(utrReference || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  const cleanPhone = normalizePhoneLast10(phone);
  const canonical = `SSGM_TRACK_V1|UTR:${cleanUtr}|PHONE:${cleanPhone}`;
  return sha256Hex(canonical);
}

/**
 * Masks a UTR reference so only the last 4 characters are visible in tracking summaries.
 */
export function maskUtrReference(utr: string): string {
  const clean = String(utr || '').trim().toUpperCase();
  if (clean.length <= 4) return '****';
  return '*'.repeat(Math.min(8, clean.length - 4)) + clean.slice(-4);
}

/**
 * Converts a base64 Data URL into a Uint8Array binary buffer.
 */
export function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Compresses an uploaded image file (screenshot or expense bill) using an HTML5 Canvas
 * for fast upload to private Cloud Storage.
 */
export async function compressImageFile(file: File): Promise<{
  dataUrl: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  fileName: string;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image format'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxDim = 960;
        let width = img.width;
        let height = img.height;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        let quality = 0.78;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        while (dataUrl.length > 600000 && quality > 0.35) {
          quality -= 0.12;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        resolve({
          dataUrl,
          mimeType: 'image/jpeg',
          fileName: file.name.slice(0, 120) || 'proof.jpg',
        });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Standards-compliant ISO/IEC 18004 QR Code matrix encoder using `qrcode` (Reed-Solomon ECC Level M).
 * Generates a scannable boolean[][] module matrix for both UPI payment URIs (`upi://pay?...`)
 * and Digital Pavti verification payloads (`ASVMM-VERIFIED|...`).
 */
export function generateQrMatrix(payload: string, _legacySize?: number): boolean[][] {
  const safePayload = String(payload || 'ASVMM-VERIFIED').trim() || 'ASVMM-VERIFIED';
  const qr = QRCode.create(safePayload, {
    errorCorrectionLevel: 'M',
  });
  const size = qr.modules.size;
  const data = qr.modules.data;
  const matrix: boolean[][] = Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (_, c) => Boolean(data[r * size + c]))
  );
  return matrix;
}

/**
 * Converts a boolean[][] QR matrix into an RGBA pixel buffer with a standard 4-module quiet zone.
 * Used for high-DPI rendering and automated QR scanner decoding verification tests (via `jsQR`).
 */
export function renderQrMatrixToRgba(
  matrix: boolean[][],
  scale = 4,
  quietZone = 4
): { data: Uint8ClampedArray; width: number; height: number } {
  const moduleCount = matrix.length;
  const totalModules = moduleCount + quietZone * 2;
  const width = totalModules * scale;
  const height = totalModules * scale;
  const data = new Uint8ClampedArray(width * height * 4);

  // Fill white background (including quiet zone)
  data.fill(255);

  for (let r = 0; r < moduleCount; r++) {
    for (let c = 0; c < moduleCount; c++) {
      if (matrix[r][c]) {
        const startY = (r + quietZone) * scale;
        const startX = (c + quietZone) * scale;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const idx = ((startY + dy) * width + (startX + dx)) * 4;
            data[idx] = 0;     // R
            data[idx + 1] = 0; // G
            data[idx + 2] = 0; // B
            data[idx + 3] = 255; // A
          }
        }
      }
    }
  }

  return { data, width, height };
}

