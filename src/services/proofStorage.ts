import { doc, getDoc, auth, db } from '../postgresClient';
import { PaymentProof } from '../types';
import { dataUrlToBytes, sha256Hex } from '../utils/helpers';

export interface UploadedProofMetadata {
  proofId: string;
  storagePath: string;
  storageProvider: 'postgresql_bytea';
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  sha256Hash: string;
  purpose: 'upi_screenshot' | 'expense_bill';
}

export async function resolveSafeIdToken(): Promise<string | null> {
  if (!auth.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken(false);
  } catch {
    return null;
  }
}

/**
 * Uploads a compressed payment screenshot or vendor expense bill to persistent private
 * PostgreSQL private proof storage without storing any image binary/base64 data inside PostgreSQL documents.
 *
 * - Enforces write-once semantics (prevents overwriting existing proofId/storagePath).
 * - Donor UPI screenshots (`upi_screenshot`) can be uploaded without a Google account.
 * - Vendor expense bills (`expense_bill`) require an authenticated administrator Bearer token.
 * - Returns ONLY metadata (`storagePath`, `storageProvider`, `sizeBytes`, `sha256Hash`, etc.)
 *   to be stored in PostgreSQL `/paymentProofs/{proofId}`.
 */
export async function uploadPrivateProofImage(
  proofId: string,
  purpose: 'upi_screenshot' | 'expense_bill',
  image: {
    dataUrl: string;
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    fileName: string;
  }
): Promise<UploadedProofMetadata> {
  const bytes = dataUrlToBytes(image.dataUrl);
  const sha256Hash = await sha256Hex(bytes);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  const idToken = await resolveSafeIdToken();
  if (idToken) {
    headers['Authorization'] = `Bearer ${idToken}`;
  }

  // 1. Validate magic bytes, SHA-256 integrity, write-once lock, and upload to PostgreSQL private proof storage via backend
  const resp = await fetch('/api/storage/upload', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      proofId,
      purpose,
      fileName: image.fileName.slice(0, 140),
      mimeType: image.mimeType,
      base64Data: image.dataUrl,
      sha256Hash,
    }),
  });

  if (!resp.ok) {
    const errBody = await resp.json().catch(() => ({}));
    throw new Error(
      errBody.error || `Failed to upload private proof image (${resp.status})`
    );
  }

  const result = (await resp.json()) as {
    ok?: boolean;
    proofId: string;
    storagePath: string;
    storageProvider: 'postgresql_bytea';
    fileName: string;
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    sizeBytes: number;
    sha256Hash: string;
    generation?: string;
    uploadedToBucket?: boolean;
    error?: string;
  };

  if (!result.ok || result.uploadedToBucket !== true || !result.generation) {
    throw new Error(
      result.error ||
        'PostgreSQL proof upload failed verification.'
    );
  }

  return {
    proofId: result.proofId,
    storagePath: result.storagePath,
    storageProvider: result.storageProvider,
    fileName: result.fileName,
    mimeType: result.mimeType,
    sizeBytes: result.sizeBytes,
    sha256Hash: result.sha256Hash,
    purpose,
  };
}

/**
 * Fetches a private payment screenshot or expense bill for inspection by an authorized administrator.
 *
 * 1. Reads the metadata pointer from PostgreSQL `/paymentProofs/{proofId}` (protected by `isAdmin()` in `server authorization policy`).
 * 2. Retrieves the private object from PostgreSQL private proof storage via authenticated admin token or SDK download URL.
 */
export async function fetchPrivateProofForAdmin(proofId: string): Promise<{
  dataUrl: string;
  fileName: string;
  storagePath: string;
  sizeBytes: number;
  sha256Hash: string;
}> {
  if (!auth.currentUser) {
    throw new Error('Administrator authentication required to access private payment proofs.');
  }

  // Step 1: Read metadata document from PostgreSQL (enforces PostgreSQL isAdmin() rule)
  const metaSnap = await getDoc(doc(db, 'paymentProofs', proofId));
  if (!metaSnap.exists()) {
    throw new Error('Proof metadata record not found in PostgreSQL.');
  }

  const meta = metaSnap.data() as Omit<PaymentProof, 'id'>;
  const idToken = (await resolveSafeIdToken()) || '';

  // Step 2: Request verified admin retrieval from backend Cloud Storage proxy first
  const resp = await fetch(`/api/storage/proofs/${encodeURIComponent(proofId)}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  if (resp.ok) {
    const data = (await resp.json()) as {
      dataUrl: string;
      fileName: string;
      storagePath: string;
      sizeBytes: number;
      sha256Hash: string;
    };

    return {
      dataUrl: data.dataUrl,
      fileName: data.fileName || meta.fileName,
      storagePath: data.storagePath || meta.storagePath,
      sizeBytes: data.sizeBytes || meta.sizeBytes,
      sha256Hash: data.sha256Hash || meta.sha256Hash,
    };
  }

  const errBody = await resp.json().catch(() => ({}));
  throw new Error(errBody.error || 'Private proof could not be retrieved from PostgreSQL.');
}

