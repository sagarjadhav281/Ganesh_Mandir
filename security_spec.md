# Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Zero Image Data in PostgreSQL (`/paymentProofs/{proofId}`)**: Payment screenshots and vendor bills are stored as binary objects in private Cloud Storage (`postgresql_bytea` / `private_cloud_vault`), never inside PostgreSQL documents. `/paymentProofs/{proofId}` strictly accepts only metadata (`storagePath`, `storageProvider`, `fileName`, `mimeType`, `sizeBytes`, `sha256Hash`, `purpose`, `createdAt`) and is readable (`get`, `list`) ONLY by verified administrators (`isAdmin()`).
2. **Accountless Donor Submission with Atomic Proof & Tracking**: Unauthenticated devotees can create `/paymentProofs/{proofId}` (`purpose == 'upi_screenshot'`), `/donationTracking/{trackingTokenHash}` (`status == 'pending_verification'`), and `/donationSubmissions/{submissionId}` (`status == 'pending_verification'`, `paymentMode == 'upi_qr'`), enforced atomically via `existsAfter()`.
3. **Private Capability-Keyed Donor Tracking (`/donationTracking/{trackingTokenHash}`)**: A donor can check their own donation status via a single-document `get()` on `/donationTracking/{trackingTokenHash}` only if they possess the 64-character SHA-256 `trackingTokenHash` (derived from their secret tracking code or exact UTR + mobile number). `list` on `/donationTracking` is strictly forbidden for non-admins (`allow list: if isVerifiedEmail() && isAdmin()`), preventing enumeration or scraping.
4. **Strict PII Isolation on `/donationSubmissions` & `/feedback`**: Donor phone numbers, full addresses, and unmasked UTRs in `/donationSubmissions` and `/feedback` are readable (`get`, `list`) ONLY by verified administrators (`isAdmin()`).
5. **Privilege Escalation Prevention on `/admins/{adminUid}`**: Only the verified bootstrapped owner (`prakharkapoor9892@gmail.com` with `email_verified == true`) can `create`, `update`, or `delete` documents in `/admins/{adminUid}`. No unauthenticated or regular signed-in user can ever grant themselves admin rights.

## 2. The "Dirty Dozen" Payloads
1. **Shadow Field Injection on `/donationSubmissions`**: Adding `"isAdminApproved": true` -> Rejected by `hasOnly()`.
2. **Base64 Image Data Injection in `/paymentProofs`**: Attempting to write a `dataUrl` field or oversized string into `/paymentProofs/{proofId}` -> Rejected by `hasOnly()` and `storagePath.size() <= 240`.
3. **Direct Verified Status Bypass by Donor**: Unauthenticated donor creating `/donationSubmissions/{id}` with `status: "verified"` -> Rejected because unauthenticated create requires `status == 'pending_verification'`.
4. **Public Ledger Poisoning**: Unauthenticated or non-admin user writing to `/publicDonations/{id}` -> Rejected because `allow create, update, delete` require `isAdmin()`.
5. **Email Spoofing Attack**: Authenticated user with `email: "prakharkapoor9892@gmail.com"` but `email_verified: false` attempting admin write -> Rejected by `isVerifiedEmail()`.
6. **PII Scraping Attack on `/donationSubmissions`**: Non-admin user calling `get` or `list` on `/donationSubmissions` -> Rejected by `isAdmin()`.
7. **Tracking Enumeration Attack on `/donationTracking`**: Non-admin user calling `list` on `/donationTracking` -> Rejected because `allow list` requires `isVerifiedEmail() && isAdmin()`.
8. **Private Screenshot Metadata Leak**: Non-admin user calling `get` on `/paymentProofs/{proofId}` -> Rejected by `isAdmin()`.
9. **Orphaned Submission Without Proof or Tracking**: Donor creating `/donationSubmissions/{id}` pointing to a non-existent `proofId` or `trackingTokenHash` -> Rejected by `existsAfter()`.
10. **Self-Assigned Admin Escalation**: Signed-in non-admin user creating `/admins/{theirUid}` -> Rejected because `/admins` write requires `isBootstrappedAdmin()`.
11. **Timestamp Forgery (Backdating)**: Client passing a past timestamp instead of `serverTimestamp()` (`request.time`) on `create` -> Rejected by `incoming().createdAt == request.time`.
12. **Immutable `createdAt` Tampering on Update**: Admin or user attempting to overwrite `createdAt` during an `update` -> Rejected by `incoming().createdAt == existing().createdAt`.
