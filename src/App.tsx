import { AdminConsoleView } from './components/AdminConsoleView';
import { ADMIN_IDENTITY, isApprovedAdmin } from './utils/adminPolicy';
import React, { useState, useEffect } from 'react';
import {
  onIdTokenChanged,
  signInWithEmailAndPassword,
  updatePassword,
  signOut,
  type AppUser as User,
  collection,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  writeBatch,
  onSnapshot,
  refreshSnapshots,
  serverTimestamp,
  query,
  orderBy,
  auth,
  db,
  handleDatabaseError,
  OperationType,
} from './postgresClient';
import {
  Language,
  AppTab,
  MandalConfig,
  DEFAULT_MANDAL_CONFIG,
  DonationSubmission,
  PublicDonation,
  ExpenseRecord,
  QueueMetrics,
  DevoteeFeedback,
  VerifiedUtrLock,
  AuditLogEntry,
  isOfficialUpiConfigured,
  isOfficialSettingsComplete,
  normalizeMandalConfig,
  parseDonationPurposes,
  formatDonationPurposeLabel,
  normalizePurposeKey,
  matchesDonationPurpose,
  extractRecordYear,
  matchesYearFilter,
  resolveQueueMetricsBucket,
  PurposeQueueMetrics,
  ReceiptEditTarget,
  ReceiptEditPayload,
} from './types';
import {
  computeTrackingTokenHash,
  maskUtrReference,
  generateUniquePavtiNumber,
  getFestivalYearAscii,
  normalizePavtiPrefix,
  sanitizeDonorForPublicLedger,
  dataUrlToBytes,
  formatPavtiNumberForLang,
} from './utils/helpers';
import {
  uploadPrivateProofImage,
  fetchPrivateProofForAdmin,
  resolveSafeIdToken,
} from './services/proofStorage';
import {
  DonateFlowView,
  ReceiptSubmittedView,
} from './components/DonateFlowView';
import {
  DigitalPavtiView,
  BlankAndCounterPavtiView,
} from './components/PavtiViews';
import {
  DesktopOverviewView,
  PublicLedgerView,
} from './components/PublicLedgerView';
import { KharchManagementView } from './components/KharchManagementView';
import {
  PendingQueueView,
  normalizeUtrKey,
  AdminBankVerificationInput,
} from './components/PendingAndAdminView';
import { FeedbackView } from './components/FeedbackView';
import { CashHandledListView } from './components/CashHandledListView';
import { WhatsAppShareModal } from './components/WhatsAppShareModal';
import { EditReceiptModal } from './components/EditReceiptModal';
import { downloadOfficialPavtiPdf } from './utils/pdfGenerator';

const ADMIN_LOGIN_EMAIL = (
  import.meta.env.VITE_ADMIN_LOGIN_EMAIL ||
  ADMIN_IDENTITY.email ||
  ''
).trim();
const RECENT_SUBMISSION_STORAGE_KEY = 'ssgm_recent_submission_v2';
type PublicDataState = 'loading' | 'ready' | 'empty' | 'missing' | 'incomplete' | 'stale' | 'permission' | 'quota' | 'network';
const describeDataError = (error: { code?: string }): PublicDataState =>
  error.code === 'permission-denied'
    ? 'permission'
    : error.code === 'DB_QUOTA_EXCEEDED'
    ? 'quota'
    : 'network';

export default function App() {
  const [lang, setLang] = useState<Language>('mr');
  const [activeTab, setActiveTab] = useState<AppTab>('overview');
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [authReady, setAuthReady] = useState<boolean>(false);

  // PostgreSQL-backed application state.
  const [mandalConfig, setMandalConfig] = useState<MandalConfig>(DEFAULT_MANDAL_CONFIG);
  const [verifiedDonations, setVerifiedDonations] = useState<PublicDonation[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [submissions, setSubmissions] = useState<DonationSubmission[]>([]);
  const [queueMetrics, setQueueMetrics] = useState<QueueMetrics>({
    pendingUpiAmount: 0,
    pendingUpiCount: 0,
    outstandingPledgesAmount: 0,
    outstandingPledgesCount: 0,
  });
  const [verifiedUtrs, setVerifiedUtrs] = useState<VerifiedUtrLock[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [feedbacks, setFeedbacks] = useState<DevoteeFeedback[]>([]);
  const [publicDataStates, setPublicDataStates] = useState<Record<string, PublicDataState>>({
    settings: 'loading', donations: 'loading', expenses: 'loading', queue: 'loading',
  });
  const setPublicState = (key: string, state: PublicDataState) =>
    setPublicDataStates((previous) => ({ ...previous, [key]: state }));
  const setPublicErrorState = (key: string, state: PublicDataState) =>
    setPublicDataStates((previous) => {
      const curr = previous[key];
      if ((curr === 'ready' || curr === 'empty') && state !== 'permission') {
        return previous;
      }
      return { ...previous, [key]: state };
    });
  const publicDataReady = Object.values(publicDataStates).every((state) => state === 'ready' || state === 'empty');

  const [recentSubmission, setRecentSubmission] = useState<DonationSubmission | null>(() => {
    try {
      const saved = localStorage.getItem(RECENT_SUBMISSION_STORAGE_KEY);
      return saved ? (JSON.parse(saved) as DonationSubmission) : null;
    } catch {
      return null;
    }
  });
  const [selectedPavti, setSelectedPavti] = useState<PublicDonation | null>(null);
  const [selectedPurpose, setSelectedPurpose] = useState<string>(() => {
    try {
      return sessionStorage.getItem('asvmm_global_filter_purpose') || 'ALL';
    } catch {
      return 'ALL';
    }
  });
  const [selectedYear, setSelectedYear] = useState<string>(() => {
    try {
      return sessionStorage.getItem('asvmm_global_filter_year') || 'ALL';
    } catch {
      return 'ALL';
    }
  });
  const configuredPurposes = React.useMemo(
    () => parseDonationPurposes(mandalConfig.donationPurposes),
    [mandalConfig.donationPurposes]
  );

  const fallbackYearAscii = React.useMemo(
    () => getFestivalYearAscii(mandalConfig.festivalYear),
    [mandalConfig.festivalYear]
  );

  const availableYears = React.useMemo(() => {
    const yearSet = new Set<string>();
    if (/^(19|20)\d{2}$/.test(fallbackYearAscii)) {
      yearSet.add(fallbackYearAscii);
    }
    yearSet.add(String(new Date().getFullYear()));
    verifiedDonations.forEach((d) => yearSet.add(extractRecordYear(d, fallbackYearAscii)));
    expenses.forEach((e) => yearSet.add(extractRecordYear(e, fallbackYearAscii)));
    submissions.forEach((s) => yearSet.add(extractRecordYear(s, fallbackYearAscii)));
    Object.keys(queueMetrics.byYear || {}).forEach((y) => {
      if (/^(19|20)\d{2}$/.test(y)) yearSet.add(y);
    });
    return Array.from(yearSet).sort((a, b) => Number(b) - Number(a));
  }, [fallbackYearAscii, verifiedDonations, expenses, submissions, queueMetrics.byYear]);

  useEffect(() => {
    try {
      sessionStorage.setItem('asvmm_global_filter_purpose', selectedPurpose);
    } catch {
      // Ignore storage restrictions
    }
  }, [selectedPurpose]);

  useEffect(() => {
    try {
      sessionStorage.setItem('asvmm_global_filter_year', selectedYear);
    } catch {
      // Ignore storage restrictions
    }
  }, [selectedYear]);

  useEffect(() => {
    if (selectedPurpose !== 'ALL' && !configuredPurposes.includes(selectedPurpose)) {
      setSelectedPurpose('ALL');
    }
  }, [selectedPurpose, configuredPurposes]);

  useEffect(() => {
    if (
      publicDataReady &&
      selectedYear !== 'ALL' &&
      !availableYears.includes(selectedYear)
    ) {
      setSelectedYear('ALL');
    }
  }, [publicDataReady, selectedYear, availableYears]);

  // Centralized Global Filter derived datasets (Year + Donation Purpose / Festival)
  const isGlobalFilterActive = selectedPurpose !== 'ALL' || selectedYear !== 'ALL';
  const activePurposeLabel =
    selectedPurpose !== 'ALL'
      ? formatDonationPurposeLabel(selectedPurpose, lang)
      : lang === 'mr'
      ? 'सर्व एकत्रित'
      : 'All Combined';
  const activeYearLabel =
    selectedYear !== 'ALL'
      ? lang === 'mr'
        ? `वर्ष ${selectedYear}`
        : selectedYear
      : lang === 'mr'
      ? 'सर्व वर्षे'
      : 'All Years';
  const activeFilterSummary = `${activeYearLabel} • ${activePurposeLabel}`;

  const handleResetGlobalFilters = () => {
    setSelectedPurpose('ALL');
    setSelectedYear('ALL');
  };

  const filteredVerifiedDonations = React.useMemo(
    () =>
      verifiedDonations.filter(
        (d) =>
          matchesDonationPurpose(d.donationPurpose, selectedPurpose) &&
          matchesYearFilter(extractRecordYear(d, fallbackYearAscii), selectedYear)
      ),
    [verifiedDonations, selectedPurpose, selectedYear, fallbackYearAscii]
  );

  const filteredExpenses = React.useMemo(
    () =>
      expenses.filter(
        (e) =>
          matchesDonationPurpose(e.donationPurpose, selectedPurpose) &&
          matchesYearFilter(extractRecordYear(e, fallbackYearAscii), selectedYear)
      ),
    [expenses, selectedPurpose, selectedYear, fallbackYearAscii]
  );

  const filteredSubmissions = React.useMemo(
    () =>
      submissions.filter(
        (s) =>
          matchesDonationPurpose(s.donationPurpose, selectedPurpose) &&
          matchesYearFilter(extractRecordYear(s, fallbackYearAscii), selectedYear)
      ),
    [submissions, selectedPurpose, selectedYear, fallbackYearAscii]
  );

  const filteredAuditLogs = React.useMemo(() => {
    if (!isGlobalFilterActive) return auditLogs;
    const validSubIds = new Set(filteredSubmissions.map((s) => s.id));
    const validPavtis = new Set([
      ...filteredSubmissions.map((s) => normalizePavtiPrefix(s.pavtiNumber || '').toUpperCase()),
      ...filteredVerifiedDonations.map((d) =>
        normalizePavtiPrefix(d.pavtiNumber || '').toUpperCase()
      ),
      ...filteredExpenses.map((e) => (e.voucherNumber || '').toUpperCase()),
    ]);
    return auditLogs.filter((log) => {
      if (log.submissionId && validSubIds.has(log.submissionId)) return true;
      const pNo = normalizePavtiPrefix(log.pavtiNumber || '').toUpperCase();
      if (pNo && validPavtis.has(pNo)) return true;
      return (
        selectedPurpose === 'ALL' &&
        matchesYearFilter(extractRecordYear(log, fallbackYearAscii), selectedYear)
      );
    });
  }, [
    auditLogs,
    isGlobalFilterActive,
    filteredSubmissions,
    filteredVerifiedDonations,
    filteredExpenses,
    selectedPurpose,
    selectedYear,
    fallbackYearAscii,
  ]);

  const filteredRecentSubmission = React.useMemo(() => {
    if (!recentSubmission) return null;
    const okPurpose = matchesDonationPurpose(recentSubmission.donationPurpose, selectedPurpose);
    const okYear = matchesYearFilter(
      extractRecordYear(recentSubmission, fallbackYearAscii),
      selectedYear
    );
    return okPurpose && okYear ? recentSubmission : null;
  }, [recentSubmission, selectedPurpose, selectedYear, fallbackYearAscii]);

  // Keep selectedPavti aligned with the active Global Filter
  useEffect(() => {
    if (!selectedPavti) return;
    const stillVisible = filteredVerifiedDonations.some((d) => d.id === selectedPavti.id);
    if (!stillVisible) {
      setSelectedPavti(null);
    }
  }, [selectedPavti, filteredVerifiedDonations]);
  const [plannedSevaFromOverview, setPlannedSevaFromOverview] = useState<{
    pooja: number;
    prasad: number;
    cultural: number;
    mandap: number;
    miravnuk: number;
    miravnukSubType?: string;
  } | null>({
    pooja: 251,
    prasad: 501,
    cultural: 100,
    mandap: 250,
    miravnuk: 400,
    miravnukSubType: 'पारंपारिक ढोल-ताशा व ध्वज पथक',
  });

  // Proof inspection modal state (for Admin viewing UPI screenshot or vendor bill from private Cloud Storage)
  const [proofModal, setProofModal] = useState<{
    title: string;
    dataUrl: string;
    fileName: string;
    storagePath: string;
    sizeBytes: number;
    sha256Hash: string;
  } | null>(null);

  // Shared WhatsApp Pavti Share modal state
  const [whatsAppShareTarget, setWhatsAppShareTarget] = useState<{
    pavti: PublicDonation;
    phone: string;
  } | null>(null);

  // Admin-only Receipt Edit modal state
  const [editReceiptTarget, setEditReceiptTarget] = useState<ReceiptEditTarget | null>(null);
  const deepLinkHandledRef = React.useRef<boolean>(false);

  // Toast notification state
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3500);
  };

  const resolveDonorPhoneForPavti = (pavti: PublicDonation): string => {
    const direct = (pavti.phone || '').trim();
    if (direct && !direct.toUpperCase().startsWith('N/A')) {
      return direct;
    }
    const targetNo = normalizePavtiPrefix(pavti.pavtiNumber || '').toUpperCase();
    const matchedSubmission = submissions.find(
      (sub) => normalizePavtiPrefix(sub.pavtiNumber || '').toUpperCase() === targetNo
    );
    const subPhone = (matchedSubmission?.phone || '').trim();
    if (subPhone && !subPhone.toUpperCase().startsWith('N/A')) {
      return subPhone;
    }
    return '';
  };

  const handleOpenWhatsAppShare = (pavti: PublicDonation) => {
    const resolvedPhone = resolveDonorPhoneForPavti(pavti);
    setWhatsAppShareTarget({
      pavti: { ...pavti, phone: resolvedPhone || pavti.phone },
      phone: resolvedPhone,
    });
  };

  // Admin-only: open full Receipt Editor with both PublicDonation and DonationSubmission resolved
  const handleOpenEditReceipt = (input: {
    pavti?: PublicDonation;
    submission?: DonationSubmission;
    submissionId?: string;
    pavtiNumber?: string;
  }) => {
    if (!isAdmin) {
      showToast(
        lang === 'mr'
          ? 'पावती संपादित करण्यासाठी प्रशासकीय लॉगिन आवश्यक आहे.'
          : 'Admin sign-in is required to edit receipts.'
      );
      setActiveTab('admin');
      return;
    }

    let matchedPublic: PublicDonation | undefined = input.pavti;
    let matchedSubmission: DonationSubmission | undefined = input.submission;

    const candidateSubId =
      matchedSubmission?.id ||
      input.submissionId ||
      (matchedPublic?.id
        ? matchedPublic.id.startsWith('pub_')
          ? matchedPublic.id.slice(4)
          : matchedPublic.id
        : '');
    const candidatePavtiNo = normalizePavtiPrefix(
      matchedPublic?.pavtiNumber || matchedSubmission?.pavtiNumber || input.pavtiNumber || ''
    ).toUpperCase();

    if (!matchedSubmission) {
      matchedSubmission = submissions.find(
        (s) =>
          (candidateSubId && s.id === candidateSubId) ||
          (candidatePavtiNo &&
            normalizePavtiPrefix(s.pavtiNumber || '').toUpperCase() === candidatePavtiNo)
      );
    }

    if (!matchedPublic) {
      const expectedPubId = candidateSubId ? `pub_${candidateSubId}` : '';
      matchedPublic = verifiedDonations.find(
        (d) =>
          (expectedPubId && d.id === expectedPubId) ||
          (candidateSubId && d.id === candidateSubId) ||
          (candidatePavtiNo &&
            normalizePavtiPrefix(d.pavtiNumber || '').toUpperCase() === candidatePavtiNo)
      );
    }

    if (!matchedPublic && !matchedSubmission) {
      showToast(
        lang === 'mr'
          ? 'संपादनासाठी पावती नोंद सापडली नाही.'
          : 'Could not locate the receipt record for editing.'
      );
      return;
    }

    setEditReceiptTarget({
      publicDonation: matchedPublic,
      submission: matchedSubmission,
    });
  };

  // Admin-only: atomically save edited receipt across donationSubmissions, publicDonations, donationTracking, and auditLogs
  const handleSaveEditedReceipt = async (
    target: ReceiptEditTarget,
    payload: ReceiptEditPayload
  ) => {
    if (!isAdmin || !user) {
      throw new Error(
        lang === 'mr'
          ? 'केवळ अधिकृत प्रशासक पावती संपादित करू शकतात.'
          : 'Only authorized Administrators can edit receipts.'
      );
    }

    const existingSub = target.submission || null;
    const existingPub = target.publicDonation || null;

    const subId =
      existingSub?.id ||
      (existingPub?.id
        ? existingPub.id.startsWith('pub_')
          ? existingPub.id.slice(4)
          : existingPub.id
        : `sub_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`);
    const pubId = existingPub?.id || `pub_${subId}`;

    const actorName = mandalConfig.treasurerName || user.displayName || 'Treasurer';
    const actorEmail = (user.email || '').toLowerCase();
    const auditLogId = `audit_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;

    const previousStatus = existingSub?.status || (existingPub ? 'verified' : 'pending_verification');
    const previousPavtiNo = existingPub?.pavtiNumber || existingSub?.pavtiNumber || '';
    const previousAmount = existingPub?.amount ?? existingSub?.amount ?? 0;

    const cleanPavtiNumber = normalizePavtiPrefix(payload.pavtiNumber);
    const cleanVerifiedBy = (payload.verifiedBy || existingPub?.verifiedBy || existingSub?.verifiedBy || actorName).trim();
    const cleanPurpose = (payload.donationPurpose || 'Ganesh Utsav').trim();
    const cleanDonationDate = (payload.donationDate || '').trim();
    const cleanDueDate = (payload.dueDate || '').trim();
    const cleanPhone = (payload.phone || '').trim();
    const cleanUtr = (payload.utrReference || '').trim();
    const cleanAdminNote = (payload.adminNote || '').trim();
    const cleanEditReason =
      payload.editReason.trim() ||
      (lang === 'mr'
        ? `प्रशासकाद्वारे पावती तपशील अद्ययावत (#${previousPavtiNo || cleanPavtiNumber} → #${cleanPavtiNumber}, ₹${previousAmount} → ₹${payload.amount})`
        : `Admin edited receipt (#${previousPavtiNo || cleanPavtiNumber} -> #${cleanPavtiNumber}, ₹${previousAmount} -> ₹${payload.amount})`);

    const submissionDocData: Record<string, unknown> = {
      pavtiNumber: cleanPavtiNumber,
      donorName: payload.donorName,
      address: payload.address,
      phone: cleanPhone,
      gotra: payload.gotra,
      publicDisplayConsent: payload.publicDisplayConsent,
      donationPurpose: cleanPurpose,
      donationDate: cleanDonationDate,
      donationType: payload.donationType,
      paymentMode: payload.paymentMode,
      amount: payload.amount,
      allocPooja: payload.allocPooja,
      allocPrasad: payload.allocPrasad,
      allocCultural: payload.allocCultural,
      allocMandap: payload.allocMandap,
      allocMiravnuk: payload.allocMiravnuk,
      miravnukSubType: payload.miravnukSubType,
      inKindItemName: payload.inKindItemName,
      inKindQuantity: payload.inKindQuantity,
      inKindEstimatedValue: payload.inKindEstimatedValue,
      inKindCategory: payload.inKindCategory,
      utrReference: cleanUtr,
      proofId: existingSub?.proofId || '',
      trackingTokenHash: existingSub?.trackingTokenHash || '',
      status: payload.status,
      dueDate: cleanDueDate,
      adminNote: cleanAdminNote,
      verifiedBy: cleanVerifiedBy,
      updatedAt: serverTimestamp(),
    };
    if (!existingSub) {
      submissionDocData.createdAt = existingPub?.createdAt || serverTimestamp();
    }

    const sanitizedPublicDonor = sanitizeDonorForPublicLedger({
      donorName: payload.donorName,
      address: payload.address,
      gotra: payload.gotra,
      publicDisplayConsent: payload.publicDisplayConsent,
    });
    const publicPaymentMode: PublicDonation['paymentMode'] =
      payload.paymentMode === 'pledge' ? 'cash' : payload.paymentMode;

    const publicDocData: Record<string, unknown> = {
      pavtiNumber: cleanPavtiNumber,
      donorName: sanitizedPublicDonor.donorName,
      address: sanitizedPublicDonor.address,
      phone: cleanPhone,
      gotra: sanitizedPublicDonor.gotra,
      publicDisplayConsent: sanitizedPublicDonor.publicDisplayConsent,
      donationPurpose: cleanPurpose,
      donationDate: cleanDonationDate,
      donationType: payload.donationType,
      paymentMode: publicPaymentMode,
      amount: payload.amount,
      allocPooja: payload.allocPooja,
      allocPrasad: payload.allocPrasad,
      allocCultural: payload.allocCultural,
      allocMandap: payload.allocMandap,
      allocMiravnuk: payload.allocMiravnuk,
      miravnukSubType: payload.miravnukSubType,
      inKindItemName: payload.inKindItemName,
      inKindQuantity: payload.inKindQuantity,
      inKindEstimatedValue: payload.inKindEstimatedValue,
      inKindCategory: payload.inKindCategory,
      verifiedBy: cleanVerifiedBy,
      updatedAt: serverTimestamp(),
    };
    if (!existingPub) {
      publicDocData.createdAt = existingSub?.createdAt || serverTimestamp();
    }

    const batch = writeBatch(db);

    // 1. Update or create the authoritative submission record
    batch.set(doc(db, 'donationSubmissions', subId), submissionDocData, { merge: true });

    // 2. Keep publicDonations strictly synchronized with verification status
    if (payload.status === 'verified') {
      batch.set(doc(db, 'publicDonations', pubId), publicDocData, { merge: true });
    } else {
      batch.delete(doc(db, 'publicDonations', pubId));
      if (existingPub && existingPub.id !== pubId) {
        batch.delete(doc(db, 'publicDonations', existingPub.id));
      }
    }

    // 3. Synchronize private donor tracking record if present
    const trackingHash = existingSub?.trackingTokenHash || '';
    if (trackingHash.length === 64) {
      batch.set(
        doc(db, 'donationTracking', trackingHash),
        {
          submissionId: subId,
          pavtiNumber: cleanPavtiNumber,
          donorName: payload.donorName,
          donationPurpose: cleanPurpose,
          donationDate: cleanDonationDate,
          amount: payload.amount,
          allocPooja: payload.allocPooja,
          allocPrasad: payload.allocPrasad,
          allocCultural: payload.allocCultural,
          allocMandap: payload.allocMandap,
          allocMiravnuk: payload.allocMiravnuk,
          miravnukSubType: payload.miravnukSubType,
          utrMasked: maskUtrReference(cleanUtr || cleanPavtiNumber),
          status: payload.status,
          adminNote: cleanAdminNote,
          verifiedBy: cleanVerifiedBy,
          publicDonationId: payload.status === 'verified' ? pubId : '',
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }

    // 4. Write immutable audit log entry
    batch.set(doc(db, 'auditLogs', auditLogId), {
      submissionId: subId,
      pavtiNumber: cleanPavtiNumber,
      donorName: payload.donorName,
      amount: payload.amount,
      utrReference: (cleanUtr || `EDIT-${payload.paymentMode.toUpperCase()}`).slice(0, 80),
      action: 'EDIT_RECEIPT',
      previousStatus,
      newStatus: payload.status,
      reason: cleanEditReason.slice(0, 240),
      actorUid: user.uid,
      actorEmail,
      actorName,
      createdAt: serverTimestamp(),
    });

    try {
      await batch.commit();
    } catch (err) {
      handleDatabaseError(err, OperationType.UPDATE, `editReceipt/${subId}`);
      throw err;
    }

    // Update local selected receipt and recent submission immediately for crisp UI reflection
    if (selectedPavti && (selectedPavti.id === pubId || selectedPavti.id === existingPub?.id)) {
      if (payload.status === 'verified') {
        setSelectedPavti({
          ...selectedPavti,
          id: pubId,
          pavtiNumber: cleanPavtiNumber,
          donorName: sanitizedPublicDonor.donorName,
          address: sanitizedPublicDonor.address,
          phone: cleanPhone,
          gotra: sanitizedPublicDonor.gotra,
          publicDisplayConsent: sanitizedPublicDonor.publicDisplayConsent,
          donationPurpose: cleanPurpose,
          donationDate: cleanDonationDate,
          donationType: payload.donationType,
          paymentMode: publicPaymentMode,
          amount: payload.amount,
          allocPooja: payload.allocPooja,
          allocPrasad: payload.allocPrasad,
          allocCultural: payload.allocCultural,
          allocMandap: payload.allocMandap,
          allocMiravnuk: payload.allocMiravnuk,
          miravnukSubType: payload.miravnukSubType,
          inKindItemName: payload.inKindItemName,
          inKindQuantity: payload.inKindQuantity,
          inKindEstimatedValue: payload.inKindEstimatedValue,
          inKindCategory: payload.inKindCategory,
          verifiedBy: cleanVerifiedBy,
        });
      } else {
        setSelectedPavti(null);
      }
    }

    if (recentSubmission && recentSubmission.id === subId) {
      setRecentSubmission({
        ...recentSubmission,
        pavtiNumber: cleanPavtiNumber,
        donorName: payload.donorName,
        address: payload.address,
        phone: cleanPhone,
        gotra: payload.gotra,
        publicDisplayConsent: payload.publicDisplayConsent,
        donationPurpose: cleanPurpose,
        donationDate: cleanDonationDate,
        donationType: payload.donationType,
        paymentMode: payload.paymentMode,
        amount: payload.amount,
        allocPooja: payload.allocPooja,
        allocPrasad: payload.allocPrasad,
        allocCultural: payload.allocCultural,
        allocMandap: payload.allocMandap,
        allocMiravnuk: payload.allocMiravnuk,
        miravnukSubType: payload.miravnukSubType,
        inKindItemName: payload.inKindItemName,
        inKindQuantity: payload.inKindQuantity,
        inKindEstimatedValue: payload.inKindEstimatedValue,
        inKindCategory: payload.inKindCategory,
        utrReference: cleanUtr,
        status: payload.status,
        dueDate: cleanDueDate,
        adminNote: cleanAdminNote,
        verifiedBy: cleanVerifiedBy,
      });
    }

    setEditReceiptTarget(null);
    const formattedNo = formatPavtiNumberForLang(cleanPavtiNumber, lang);
    showToast(
      lang === 'mr'
        ? `पावती #${formattedNo} यशस्वीरित्या अद्ययावत झाली व सर्व अहवालांमध्ये बदल लागू झाले!`
        : `Receipt #${formattedNo} updated successfully across all records, summaries, and PDFs!`
    );
  };

  // Support direct WhatsApp receipt deep links: /?pavti=ASVMM-2026-1001&download=pdf
  useEffect(() => {
    if (deepLinkHandledRef.current || !publicDataReady) return;
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const rawPavtiParam = (params.get('pavti') || '').trim();
    if (!rawPavtiParam) {
      deepLinkHandledRef.current = true;
      return;
    }

    const normalizedTarget = normalizePavtiPrefix(rawPavtiParam).toUpperCase();
    const matched = verifiedDonations.find(
      (item) => normalizePavtiPrefix(item.pavtiNumber || '').toUpperCase() === normalizedTarget
    );

    deepLinkHandledRef.current = true;
    const shouldAutoDownload = params.get('download') === 'pdf';

    // Clean query string so refreshing does not repeatedly re-trigger downloads
    try {
      const cleanUrl = `${window.location.pathname}${window.location.hash}`;
      window.history.replaceState({}, '', cleanUrl);
    } catch {
      // Ignore history API restrictions
    }

    if (matched) {
      // Ensure shared deep-link receipt is visible even if a previous filter was active in sessionStorage
      if (
        !matchesDonationPurpose(matched.donationPurpose, selectedPurpose) ||
        !matchesYearFilter(extractRecordYear(matched, fallbackYearAscii), selectedYear)
      ) {
        setSelectedPurpose('ALL');
        setSelectedYear('ALL');
      }
      setSelectedPavti(matched);
      setActiveTab('digital_pavti');
      if (shouldAutoDownload) {
        const resolvedPhone = resolveDonorPhoneForPavti(matched);
        setTimeout(() => {
          downloadOfficialPavtiPdf(
            { ...matched, phone: resolvedPhone || matched.phone },
            mandalConfig,
            lang
          );
          showToast(
            lang === 'mr'
              ? `पावती #${normalizePavtiPrefix(matched.pavtiNumber)} उघडली व PDF डाउनलोड सुरू झाले!`
              : `Receipt #${normalizePavtiPrefix(matched.pavtiNumber)} opened & PDF download started!`
          );
        }, 250);
      }
    } else {
      showToast(
        lang === 'mr'
          ? `पावती #${rawPavtiParam} प्रमाणित यादीत आढळली नाही.`
          : `Receipt #${rawPavtiParam} was not found in verified receipts.`
      );
    }
  }, [publicDataReady, verifiedDonations, mandalConfig, lang]);

  // Persist recentSubmission in localStorage so devotee can track verification across reloads
  useEffect(() => {
    try {
      if (recentSubmission) {
        localStorage.setItem(RECENT_SUBMISSION_STORAGE_KEY, JSON.stringify(recentSubmission));
      } else {
        localStorage.removeItem(RECENT_SUBMISSION_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [recentSubmission]);

  // A password-authenticated session for exactly the approved UID; legacy claims are ignored.
  useEffect(() => {
    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = onIdTokenChanged(auth, async currentUser => {
      const check = ++generation;
      clearTimeout(timer);
      setIsAdmin(false);
      setUser(currentUser);
      if (!currentUser) { setAuthReady(true); return; }
      try {
        const result = await currentUser.getIdTokenResult();
        if (check !== generation || auth.currentUser?.uid !== currentUser.uid) return;
        const authTime = Number(result.claims.auth_time);
        const approved = isApprovedAdmin({ uid: currentUser.uid, provider: result.signInProvider || '', emailVerified: currentUser.emailVerified, authTime });
        setIsAdmin(approved);
        if (!approved) { await signOut(auth); return; }
        timer = setTimeout(() => { setIsAdmin(false); void signOut(auth); }, Math.max(0, (authTime + ADMIN_IDENTITY.sessionMaxAgeSeconds) * 1000 - Date.now()));
      } catch { setIsAdmin(false); await signOut(auth).catch(() => undefined); }
      finally { if (check === generation) setAuthReady(true); }
    });
    return () => { generation++; clearTimeout(timer); unsubscribe(); };
  }, []);

  // Public PostgreSQL API subscriptions.
  useEffect(() => {
    if (!authReady) return;

    const unsubConfig = onSnapshot(
      doc(db, 'mandalConfig', 'main'),
      { includeMetadataChanges: true },
      (snap) => {
        const normalized = snap.exists()
          ? normalizeMandalConfig(snap.data() as MandalConfig)
          : DEFAULT_MANDAL_CONFIG;
        setPublicState(
          'settings',
          snap.metadata.fromCache
            ? 'stale'
            : !snap.exists()
            ? 'missing'
            : isOfficialSettingsComplete(normalized)
            ? 'ready'
            : 'incomplete'
        );
        setMandalConfig((prev) => {
          const same =
            prev.mandalNameMr === normalized.mandalNameMr &&
            prev.mandalNameEn === normalized.mandalNameEn &&
            prev.regNumber === normalized.regNumber &&
            prev.addressMr === normalized.addressMr &&
            prev.addressEn === normalized.addressEn &&
            prev.festivalYear === normalized.festivalYear &&
            prev.upiId === normalized.upiId &&
            prev.treasurerName === normalized.treasurerName &&
            prev.helplinePhone === normalized.helplinePhone &&
            prev.cashCollectors === normalized.cashCollectors &&
            prev.donationPurposes === normalized.donationPurposes;
          return same ? prev : normalized;
        });
      },
      (err) => {
        setPublicErrorState('settings', describeDataError(err));
      }
    );

    const unsubPublicDonations = onSnapshot(
      query(collection(db, 'publicDonations'), orderBy('createdAt', 'desc')),
      { includeMetadataChanges: true },
      (snap) => {
        setPublicState('donations', snap.metadata.fromCache ? 'stale' : snap.empty ? 'empty' : 'ready');
        const docs: PublicDonation[] = snap.docs
          .filter((d: any) => !d.id.startsWith('pub_stitch_'))
          .map((d: any) => {
            const raw = d.data() as Omit<PublicDonation, 'id'>;
            return {
              ...raw,
              pavtiNumber: normalizePavtiPrefix(raw.pavtiNumber),
              id: d.id,
            };
          });
        setVerifiedDonations(docs);
        setSelectedPavti((prev) => {
          if (prev) {
            const updatedMatch = docs.find((d) => d.id === prev.id);
            if (updatedMatch) return updatedMatch;
          }
          return docs[0] || null;
        });
      },
      (err) => {
        setPublicErrorState('donations', describeDataError(err));
      }
    );

    const unsubExpenses = onSnapshot(
      query(collection(db, 'expenses'), orderBy('createdAt', 'desc')),
      { includeMetadataChanges: true },
      (snap) => {
        setPublicState('expenses', snap.metadata.fromCache ? 'stale' : snap.empty ? 'empty' : 'ready');
        const docs: ExpenseRecord[] = snap.docs
          .filter((d: any) => !d.id.startsWith('exp_stitch_'))
          .map((d: any) => ({
            ...(d.data() as Omit<ExpenseRecord, 'id'>),
            id: d.id,
          }));
        setExpenses(docs);
      },
      (err) => {
        setPublicErrorState('expenses', describeDataError(err));
      }
    );

    const unsubQueueMetrics = onSnapshot(
      doc(db, 'queueMetrics', 'main'),
      { includeMetadataChanges: true },
      (snap) => {
        setPublicState('queue', snap.metadata.fromCache ? 'stale' : snap.exists() ? 'ready' : 'missing');
        if (snap.exists()) {
          setQueueMetrics(snap.data() as QueueMetrics);
        }
      },
      (err) => {
        setPublicErrorState('queue', describeDataError(err));
      }
    );

    return () => {
      unsubConfig();
      unsubPublicDonations();
      unsubExpenses();
      unsubQueueMetrics();
    };
  }, [authReady]);

  // 3. Admin-Only PostgreSQL Listeners (donationSubmissions, verifiedUtrs, auditLogs, feedback, admins)
  useEffect(() => {
    if (!isAdmin) {
      setSubmissions([]);
      setVerifiedUtrs([]);
      setAuditLogs([]);
      setFeedbacks([]);
      return;
    }

    const unsubSubmissions = onSnapshot(
      query(collection(db, 'donationSubmissions'), orderBy('createdAt', 'desc')),
      (snap) => {
        const docs: DonationSubmission[] = snap.docs
          .filter((d: any) => !d.id.startsWith('pledge_stitch_'))
          .map((d: any) => {
            const raw = d.data() as Omit<DonationSubmission, 'id'>;
            return {
              ...raw,
              pavtiNumber: normalizePavtiPrefix(raw.pavtiNumber),
              id: d.id,
            };
          });
        setSubmissions(docs);

        // Keep /queueMetrics/main synchronized with the real /donationSubmissions records
        const pendingUpiList = docs.filter(
          (s) => s.status === 'pending_verification' || s.status === 'clarification_requested'
        );
        const pledgeList = docs.filter(
          (s) => s.status === 'pledged_pending' || s.status === 'pledged_overdue'
        );
        const pendingUpiAmount = pendingUpiList.reduce(
          (acc, s) => acc + (Number(s.amount) || 0),
          0
        );
        const outstandingPledgesAmount = pledgeList.reduce(
          (acc, s) => acc + (Number(s.amount) || 0),
          0
        );

        const emptyBucket = (): PurposeQueueMetrics => ({
          pendingUpiAmount: 0,
          pendingUpiCount: 0,
          outstandingPledgesAmount: 0,
          outstandingPledgesCount: 0,
        });
        const byPurpose: Record<string, PurposeQueueMetrics> = {};
        const byYear: Record<string, PurposeQueueMetrics> = {};
        const byYearPurpose: Record<string, PurposeQueueMetrics> = {};
        const addToBuckets = (
          sub: DonationSubmission,
          kind: 'pending' | 'pledge',
          amt: number
        ) => {
          const pKey = normalizePurposeKey(sub.donationPurpose);
          const yKey = extractRecordYear(sub);
          const ypKey = `${yKey}::${pKey}`;
          if (!byPurpose[pKey]) byPurpose[pKey] = emptyBucket();
          if (!byYear[yKey]) byYear[yKey] = emptyBucket();
          if (!byYearPurpose[ypKey]) byYearPurpose[ypKey] = emptyBucket();
          if (kind === 'pending') {
            byPurpose[pKey].pendingUpiAmount += amt;
            byPurpose[pKey].pendingUpiCount += 1;
            byYear[yKey].pendingUpiAmount += amt;
            byYear[yKey].pendingUpiCount += 1;
            byYearPurpose[ypKey].pendingUpiAmount += amt;
            byYearPurpose[ypKey].pendingUpiCount += 1;
          } else {
            byPurpose[pKey].outstandingPledgesAmount += amt;
            byPurpose[pKey].outstandingPledgesCount += 1;
            byYear[yKey].outstandingPledgesAmount += amt;
            byYear[yKey].outstandingPledgesCount += 1;
            byYearPurpose[ypKey].outstandingPledgesAmount += amt;
            byYearPurpose[ypKey].outstandingPledgesCount += 1;
          }
        };
        pendingUpiList.forEach((s) => addToBuckets(s, 'pending', Number(s.amount) || 0));
        pledgeList.forEach((s) => addToBuckets(s, 'pledge', Number(s.amount) || 0));

        // Update local queueMetrics state directly (server computes /api/documents/queueMetrics/main live).
        // Avoid calling setDoc() inside onSnapshot, which previously triggered notifySnapshots() in a tight loop.
        setQueueMetrics({
          pendingUpiAmount,
          pendingUpiCount: pendingUpiList.length,
          outstandingPledgesAmount,
          outstandingPledgesCount: pledgeList.length,
          byPurpose,
          byYear,
          byYearPurpose,
        });
      },
      (err) => {
        if (err?.code === 'permission-denied') {
          setIsAdmin(false);
        }
      }
    );

    const unsubVerifiedUtrs = onSnapshot(
      collection(db, 'verifiedUtrs'),
      (snap) => {
        const docs: VerifiedUtrLock[] = snap.docs.map((d: any) => {
          const raw = d.data() as Omit<VerifiedUtrLock, 'utrKey'>;
          return {
            ...raw,
            pavtiNumber: normalizePavtiPrefix(raw.pavtiNumber),
            utrKey: d.id,
          };
        });
        setVerifiedUtrs(docs);
      },
      (err) => {
        if (err?.code === 'permission-denied') {
          setIsAdmin(false);
        }
      }
    );

    const unsubAuditLogs = onSnapshot(
      query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc')),
      (snap) => {
        const docs: AuditLogEntry[] = snap.docs.map((d: any) => {
          const raw = d.data() as Omit<AuditLogEntry, 'id'>;
          return {
            ...raw,
            pavtiNumber: normalizePavtiPrefix(raw.pavtiNumber),
            id: d.id,
          };
        });
        setAuditLogs(docs);
      },
      (err) => {
        if (err?.code === 'permission-denied') {
          setIsAdmin(false);
        }
      }
    );

    const unsubFeedback = onSnapshot(
      query(collection(db, 'feedback'), orderBy('createdAt', 'desc')),
      (snap) => {
        const docs: DevoteeFeedback[] = snap.docs.filter((d: any) => !JSON.stringify(d.data()).includes('QA-20261101-SAMEENV-01')).map((d: any) => ({
          ...(d.data() as Omit<DevoteeFeedback, 'id'>),
          id: d.id,
        }));
        setFeedbacks(docs);
      },
      (err) => {
        if (err?.code === 'permission-denied') {
          setIsAdmin(false);
        }
      }
    );

    return () => {
      unsubSubmissions();
      unsubVerifiedUtrs();
      unsubAuditLogs();
      unsubFeedback();
    };
  }, [isAdmin]);

  // Handler: Devotee submits Manual UPI QR Screenshot & UTR (without creating a Google account)
  // Pending screenshot does NOT increase verified collection or available cash balance!
  const handleSubmitUpiDonation = async (
    submissionData: Omit<DonationSubmission, 'id' | 'createdAt' | 'updatedAt'>,
    screenshotData: {
      dataUrl: string;
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      fileName: string;
    }
  ): Promise<DonationSubmission> => {
    // 1. Validate UTR reference, amount, and screenshot MIME type with backend API
    const valResp = await fetch('/api/validate-utr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        utrReference: submissionData.utrReference,
        amount: submissionData.amount,
        mimeType: screenshotData.mimeType,
        sizeBytes: dataUrlToBytes(screenshotData.dataUrl).byteLength,
      }),
    });
    const valJson = (await valResp.json()) as {
      valid?: boolean;
      error?: string;
      message?: string;
    };
    if (!valResp.ok || valJson.valid === false) {
      throw new Error(
        valJson.error ||
          valJson.message ||
          (lang === 'mr'
            ? 'देणगीची रक्कम आणि स्क्रीनशॉट तपासा.'
            : 'Please check the donation amount and screenshot.')
      );
    }

    // 2. Compute deterministic 64-char SHA-256 capability token hash for private donor tracking
    const trackingTokenHash =
      submissionData.trackingTokenHash && submissionData.trackingTokenHash.length === 64
        ? submissionData.trackingTokenHash
        : await computeTrackingTokenHash(submissionData.utrReference || submissionData.pavtiNumber, submissionData.phone);

    // 3. Check if this (UTR + Phone) capability token already exists to prevent duplicate submission
    const existingTrackingSnap = await getDoc(doc(db, 'donationTracking', trackingTokenHash));
    if (existingTrackingSnap.exists()) {
      throw new Error(
        lang === 'mr'
          ? 'हा पेमेंट संदर्भ आणि मोबाईल क्रमांक यापूर्वीच नोंदवला गेला आहे! कृपया पावती शोधा.'
          : 'This payment reference and mobile number were already submitted. Please check Search Receipt.'
      );
    }

    const proofId = `proof_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
    const submissionId = `sub_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
    const yearAscii = getFestivalYearAscii(mandalConfig.festivalYear);
    const pendingRefNo =
      submissionData.pavtiNumber && submissionData.pavtiNumber.trim().length >= 3
        ? submissionData.pavtiNumber.trim()
        : `REQ-${yearAscii}-${String(Date.now()).slice(-6)}`;

    // 4. Upload binary screenshot to private PostgreSQL private proof storage (NO image data in PostgreSQL)
    const uploadedMeta = await uploadPrivateProofImage(
      proofId,
      'upi_screenshot',
      screenshotData
    );

    // 5. Atomically write proof metadata, private tracking doc, and submission record
    // Note: /queueMetrics is strictly admin-only (Fix #4) so unauthenticated donors never write to /queueMetrics.
    const batch = writeBatch(db);

    batch.set(doc(db, 'paymentProofs', proofId), {
      storagePath: uploadedMeta.storagePath,
      storageProvider: uploadedMeta.storageProvider,
      fileName: uploadedMeta.fileName,
      mimeType: uploadedMeta.mimeType,
      sizeBytes: uploadedMeta.sizeBytes,
      sha256Hash: uploadedMeta.sha256Hash,
      purpose: 'upi_screenshot',
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'donationTracking', trackingTokenHash), {
      submissionId,
      pavtiNumber: pendingRefNo,
      donorName: submissionData.donorName,
      donationPurpose: submissionData.donationPurpose || '',
      donationDate: submissionData.donationDate || '',
      amount: submissionData.amount,
      allocPooja: submissionData.allocPooja,
      allocPrasad: submissionData.allocPrasad,
      allocCultural: submissionData.allocCultural,
      allocMandap: submissionData.allocMandap,
      allocMiravnuk: submissionData.allocMiravnuk,
      miravnukSubType: submissionData.miravnukSubType,
      utrMasked: maskUtrReference(submissionData.utrReference || pendingRefNo),
      status: 'pending_verification',
      adminNote: submissionData.adminNote,
      verifiedBy: '',
      publicDonationId: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'donationSubmissions', submissionId), {
      ...submissionData,
      publicDisplayConsent: submissionData.publicDisplayConsent ?? true,
      pavtiNumber: pendingRefNo,
      proofId,
      trackingTokenHash,
      status: 'pending_verification',
      verifiedBy: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    try {
      await batch.commit();
    } catch (err) {
      handleDatabaseError(err, OperationType.CREATE, `donationSubmissions/${submissionId}`);
    }

    const created: DonationSubmission = {
      ...submissionData,
      id: submissionId,
      pavtiNumber: pendingRefNo,
      proofId,
      trackingTokenHash,
      status: 'pending_verification',
      verifiedBy: '',
    };

    setRecentSubmission(created);
    showToast(
      lang === 'mr'
        ? 'पेमेंट सादर झाले — खजिनदार बँक पडताळणी प्रलंबित'
        : 'Payment Submitted - Awaiting Admin Verification'
    );
    return created;
  };

  const handleSubmitOfflineDonation = async (
    submissionData: Omit<DonationSubmission, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<DonationSubmission> => {
    const submissionId = `sub_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
    const created: DonationSubmission = { ...submissionData, id: submissionId };
    try {
      await setDoc(doc(db, 'donationSubmissions', submissionId), {
        ...submissionData,
        publicDisplayConsent: submissionData.publicDisplayConsent ?? true,
        proofId: '',
        trackingTokenHash: '',
        verifiedBy: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleDatabaseError(err, OperationType.CREATE, `donationSubmissions/${submissionId}`);
    }
    setRecentSubmission(created);
    showToast(
      submissionData.paymentMode === 'cash'
        ? lang === 'mr'
          ? 'रोख देणगी नोंदवली गेली — खजिनदार पडताळणी प्रलंबित आहे.'
          : 'Cash submission recorded — awaiting administrator confirmation.'
        : lang === 'mr'
        ? 'नंतर पैसे द्या नोंद जतन झाली — रक्कम जमा झाल्यानंतर अधिकृत पावती दिली जाईल.'
        : 'Pay Later record saved — an official receipt will be issued after payment is received.'
    );
    return created;
  };

  // Handler: Admin approves a pending UPI submission or settles a pledged receivable in full
  // Fix #3, #4, #5: Executed strictly by the trusted backend (/api/admin/approve-donation) which validates
  // the authoritative PostgreSQL submission record, verifies independent bank credit details, and commits
  // atomically to PostgreSQL. Fails closed if any backend check or transaction fails!
  const handleApproveSubmission = async (
    sub: DonationSubmission,
    reason: string,
    bankVerification?: AdminBankVerificationInput
  ) => {
    if (!user || !isAdmin) {
      setActiveTab('admin');
      return;
    }

    if (sub.status === 'verified') {
      showToast(
        lang === 'mr'
          ? 'ही देणगी नोंद यापूर्वीच मंजूर झाली आहे. दुबार पावती जारी करता येत नाही.'
          : 'This submission is already verified. Duplicate approval is blocked.'
      );
      return;
    }

    const publicDocId = `pub_${sub.id}`;
    if (verifiedDonations.some((v) => v.id === publicDocId)) {
      showToast(
        lang === 'mr'
          ? 'या नोंदीसाठी आधीच अधिकृत पावती जारी झालेली आहे.'
          : 'An official receipt has already been generated for this submission.'
      );
      return;
    }

    const isUpiPayment = sub.paymentMode === 'upi_qr';
    const confirmedBankReference = bankVerification?.bankReferenceUtr?.trim() || '';
    const utrKey = isUpiPayment && /^[0-9]{12}$/.test(confirmedBankReference)
      ? normalizeUtrKey(confirmedBankReference) : '';

    if (isUpiPayment && utrKey) {
      const existingLockInState = verifiedUtrs.find((u) => u.utrKey === utrKey);
      if (existingLockInState) {
        showToast(
          lang === 'mr'
            ? `डुप्लिकेट व्यवहार प्रतिबंधित: UTR ${confirmedBankReference} आधीच पावती #${existingLockInState.pavtiNumber} साठी मंजूर आहे!`
            : `Duplicate UTR blocked: UTR ${confirmedBankReference} was already approved under Pavti #${existingLockInState.pavtiNumber}!`
        );
        return;
      }
    }

    if (isUpiPayment) {
      if (!bankVerification || bankVerification.bankStatementConfirmed !== true) {
        showToast(
          lang === 'mr'
            ? 'कृपया प्रथम मंडळाच्या बँक स्टेटमेंटमध्ये प्रत्यक्ष रक्कम व UTR जमा झाल्याची स्वतंत्र पडताळणी नोंदवा.'
            : 'Please independently confirm bank statement credit verification before approving.'
        );
        return;
      }
    }

    const approvalNote = (
      reason.trim() ||
      (lang === 'mr'
        ? `बँक/UPI खात्यात UTR (${confirmedBankReference}) तपासून पावती मंजूर केली`
        : `Verified UTR (${confirmedBankReference}) in Mandal bank/UPI statement`)
    ).slice(0, 240);

    const actorName = mandalConfig.treasurerName || user.displayName || 'Treasurer';

    try {
      const idToken = await resolveSafeIdToken();
      if (!idToken) {
        showToast(
          lang === 'mr'
            ? 'प्रशासकीय टोकन उपलब्ध नाही. कृपया पुन्हा लॉगिन करा.'
            : 'Administrator session token missing. Please sign in again.'
        );
        return;
      }

      const serverResp = await fetch('/api/admin/approve-donation', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          submissionId: sub.id,
          bankVerification: isUpiPayment
            ? {
                bankStatementConfirmed: bankVerification?.bankStatementConfirmed === true,
                verifiedAmount: Number(bankVerification?.verifiedAmount),
                bankReferenceUtr: String(bankVerification?.bankReferenceUtr || '').trim(),
                verificationNote: approvalNote,
              }
            : undefined,
          reason: approvalNote,
          festivalYear: mandalConfig.festivalYear,
          actorName,
          treasurerName: actorName,
        }),
      });

      const serverJson = (await serverResp.json().catch(() => ({}))) as {
        ok?: boolean;
        pavtiNumber?: string;
        publicDonation?: PublicDonation;
        error?: string;
      };

      // Fix #3: Fail closed! Never bypass backend failure with client-side PostgreSQL writes.
      if (!serverResp.ok || !serverJson.ok || !serverJson.pavtiNumber) {
        showToast(
          serverJson.error ||
            (lang === 'mr'
              ? `मंजुरी नाकारली (${serverResp.status}): बँक पडताळणी किंवा सर्व्हर व्यवहार अयशस्वी.`
              : `Approval failed (${serverResp.status}): Server transaction rejected.`)
        );
        return;
      }

      if (serverJson.publicDonation) {
        setSelectedPavti(serverJson.publicDonation);
      }
      if (recentSubmission?.id === sub.id) {
        setRecentSubmission({
          ...sub,
          status: 'verified',
          pavtiNumber: serverJson.pavtiNumber,
          adminNote: approvalNote,
          verifiedBy: actorName,
        });
      }

      showToast(
        lang === 'mr'
          ? `पावती #${serverJson.pavtiNumber} प्रमाणित झाली, व्यवहार सारांशात जोडली गेली व ऑडिट नोंद झाली!`
          : `Official Pavti #${serverJson.pavtiNumber} verified, published to Transaction Summary & logged in audit history!`
      );
    } catch (err) {
      // Fail closed on network or server errors
      showToast(
        err instanceof Error
          ? err.message
          : lang === 'mr'
          ? 'सर्व्हरशी संपर्क होऊ शकला नाही. पावती मंजूर केली गेली नाही.'
          : 'Could not reach verification server. Approval aborted (failed closed).'
      );
    }
  };

  // Handler: Admin records a Partial Installment Payment on a Pledged Receivable
  // Issues a unique verified Pavti for the paid installment and reduces the remaining pledge balance!
  const handlePartialPledgePayment = async (
    pledge: DonationSubmission,
    paidAmount: number,
    paymentMode: 'cash' | 'upi_qr' | 'cheque',
    note: string
  ) => {
    if (!user || !isAdmin) {
      setActiveTab('admin');
      return;
    }

    const cleanPaid = Math.round(paidAmount);
    if (cleanPaid <= 0 || cleanPaid >= pledge.amount) {
      showToast(
        lang === 'mr'
          ? 'आंशिक हप्ता रक्कम ही शिल्लक येणे रकमेपेक्षा कमी असणे आवश्यक आहे.'
          : 'Partial installment must be greater than ₹0 and less than remaining pledge balance.'
      );
      return;
    }

    const remainingAmount = pledge.amount - cleanPaid;
    const ratioPaid = cleanPaid / pledge.amount;

    // Proportional Seva allocation for the paid installment Pavti
    const paidPooja = Math.round(pledge.allocPooja * ratioPaid);
    const paidPrasad = Math.round(pledge.allocPrasad * ratioPaid);
    const paidCultural = Math.round(pledge.allocCultural * ratioPaid);
    const paidMandap = Math.round(pledge.allocMandap * ratioPaid);
    const paidMiravnuk = Math.max(
      0,
      cleanPaid - (paidPooja + paidPrasad + paidCultural + paidMandap)
    );

    // Remaining Seva allocation on the pledge receivable
    const remPooja = Math.max(0, pledge.allocPooja - paidPooja);
    const remPrasad = Math.max(0, pledge.allocPrasad - paidPrasad);
    const remCultural = Math.max(0, pledge.allocCultural - paidCultural);
    const remMandap = Math.max(0, pledge.allocMandap - paidMandap);
    const remMiravnuk = Math.max(
      0,
      remainingAmount - (remPooja + remPrasad + remCultural + remMandap)
    );

    const actorName = mandalConfig.treasurerName || user.displayName || 'Treasurer';
    const actorEmail = (user.email || '').toLowerCase();
    const resolvedInstallmentMode: 'cash' | 'cheque' =
      paymentMode === 'cheque' ? 'cheque' : 'cash';

    try {
      // 1. Issue the official verified Pavti for the paid installment via the trusted backend (/api/admin/counter-pavti)
      //    Never create publicDonations documents directly from the browser!
      await handleAdminRecordCounterDonation({
        pavtiNumber: '',
        donorName: pledge.donorName,
        address: pledge.address,
        phone: pledge.phone,
        gotra: pledge.gotra,
        publicDisplayConsent: pledge.publicDisplayConsent ?? true,
        donationType: 'monetary',
        paymentMode: resolvedInstallmentMode,
        amount: cleanPaid,
        allocPooja: paidPooja,
        allocPrasad: paidPrasad,
        allocCultural: paidCultural,
        allocMandap: paidMandap,
        allocMiravnuk: paidMiravnuk,
        miravnukSubType: pledge.miravnukSubType,
        inKindItemName: '',
        inKindQuantity: '',
        inKindEstimatedValue: 0,
        inKindCategory: 'none',
        utrReference: `PARTIAL-${resolvedInstallmentMode.toUpperCase()}`,
        proofId: '',
        trackingTokenHash: '',
        status: 'verified',
        dueDate: '',
        adminNote: (
          note.trim() || `आंशिक हप्ता ₹${cleanPaid} जमा • उर्वरित येणे ₹${remainingAmount}`
        ).slice(0, 180),
        verifiedBy: actorName,
      });

      const updatedNote = (
        note.trim()
          ? `${note.trim()} (आंशिक हप्ता ₹${cleanPaid} जमा • बाकी ₹${remainingAmount})`
          : `आंशिक हप्ता ₹${cleanPaid} जमा • उर्वरित येणे ₹${remainingAmount}`
      ).slice(0, 240);

      const auditLogId = `audit_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
      const batch = writeBatch(db);

      // 2. Reduce remaining balance on the unverified pledged receivable (status remains pledged_pending/pledged_overdue)
      batch.update(doc(db, 'donationSubmissions', pledge.id), {
        amount: remainingAmount,
        allocPooja: remPooja,
        allocPrasad: remPrasad,
        allocCultural: remCultural,
        allocMandap: remMandap,
        allocMiravnuk: remMiravnuk,
        adminNote: updatedNote,
        verifiedBy: actorName,
        updatedAt: serverTimestamp(),
      });

      // 3. Log balance reduction in immutable audit trail
      batch.set(doc(db, 'auditLogs', auditLogId), {
        submissionId: pledge.id,
        pavtiNumber: pledge.pavtiNumber,
        donorName: pledge.donorName,
        amount: cleanPaid,
        utrReference: `PARTIAL-${resolvedInstallmentMode.toUpperCase()}`,
        action: 'PARTIAL_PLEDGE_PAYMENT',
        previousStatus: pledge.status,
        newStatus: pledge.status,
        reason: updatedNote,
        actorUid: user.uid,
        actorEmail,
        actorName,
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      showToast(
        lang === 'mr'
          ? `आंशिक हप्ता ₹${cleanPaid} साठी अधिकृत पावती जारी झाली! उर्वरित येणे: ₹${remainingAmount}`
          : `Issued official Pavti for ₹${cleanPaid} installment! Remaining pledge: ₹${remainingAmount}`
      );
    } catch (err) {
      handleDatabaseError(err, OperationType.WRITE, `partialPledge/${pledge.id}`);
    }
  };

  // Handler: Admin requests clarification on a pending UPI submission with a recorded reason
  const handleRequestClarification = async (sub: DonationSubmission, reason: string) => {
    if (!user || !isAdmin) {
      setActiveTab('admin');
      return;
    }
    if (sub.status === 'verified') return;

    const cleanReason = (
      reason.trim() ||
      (lang === 'mr'
        ? 'कृपया स्पष्ट UTR क्रमांक व पूर्ण बँक स्क्रीनशॉट पुन्हा तपासा.'
        : 'Please provide a clearer screenshot showing the 12-digit UTR number.')
    ).slice(0, 240);

    const actorName = mandalConfig.treasurerName || user.displayName || 'Treasurer';
    const actorEmail = (user.email || '').toLowerCase();
    const auditLogId = `audit_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;

    const batch = writeBatch(db);

    batch.update(doc(db, 'donationSubmissions', sub.id), {
      status: 'clarification_requested',
      adminNote: cleanReason,
      verifiedBy: actorName,
      updatedAt: serverTimestamp(),
    });

    if (sub.trackingTokenHash && sub.trackingTokenHash.length === 64) {
      batch.update(doc(db, 'donationTracking', sub.trackingTokenHash), {
        pavtiNumber: sub.pavtiNumber,
        status: 'clarification_requested',
        adminNote: cleanReason,
        verifiedBy: actorName,
        publicDonationId: '',
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'auditLogs', auditLogId), {
      submissionId: sub.id,
      pavtiNumber: sub.pavtiNumber,
      donorName: sub.donorName,
      amount: sub.amount,
      utrReference: sub.utrReference.slice(0, 80),
      action: 'REQUEST_CLARIFICATION',
      previousStatus: sub.status,
      newStatus: 'clarification_requested',
      reason: cleanReason,
      actorUid: user.uid,
      actorEmail,
      actorName,
      createdAt: serverTimestamp(),
    });

    try {
      await batch.commit();

      if (recentSubmission?.id === sub.id) {
        setRecentSubmission({
          ...sub,
          status: 'clarification_requested',
          adminNote: cleanReason,
          verifiedBy: actorName,
        });
      }

      showToast(
        lang === 'mr'
          ? 'स्पष्टीकरण विनंती कारणासह नोंदवली गेली व ऑडिट इतिहासात जतन झाली!'
          : 'Clarification request recorded with reason and saved to audit history!'
      );
    } catch (err) {
      handleDatabaseError(err, OperationType.UPDATE, `donationSubmissions/${sub.id}`);
    }
  };

  // Handler: Admin rejects an unverified submission with a recorded reason
  const handleRejectSubmission = async (sub: DonationSubmission, reason: string) => {
    if (!user || !isAdmin) return;
    if (sub.status === 'verified') return;

    const cleanReason = (
      reason.trim() ||
      (lang === 'mr'
        ? 'बँक स्टेटमेंटमध्ये UTR आढळला नाही'
        : 'UTR reference not matched in Mandal bank statement')
    ).slice(0, 240);

    const actorName = mandalConfig.treasurerName || user.displayName || 'Treasurer';
    const actorEmail = (user.email || '').toLowerCase();
    const auditLogId = `audit_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;

    const batch = writeBatch(db);

    batch.update(doc(db, 'donationSubmissions', sub.id), {
      status: 'rejected',
      adminNote: cleanReason,
      verifiedBy: actorName,
      updatedAt: serverTimestamp(),
    });

    if (sub.trackingTokenHash && sub.trackingTokenHash.length === 64) {
      batch.update(doc(db, 'donationTracking', sub.trackingTokenHash), {
        pavtiNumber: sub.pavtiNumber,
        status: 'rejected',
        adminNote: cleanReason,
        verifiedBy: actorName,
        publicDonationId: '',
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'auditLogs', auditLogId), {
      submissionId: sub.id,
      pavtiNumber: sub.pavtiNumber,
      donorName: sub.donorName,
      amount: sub.amount,
      utrReference: sub.utrReference.slice(0, 80),
      action: 'REJECT_PAYMENT',
      previousStatus: sub.status,
      newStatus: 'rejected',
      reason: cleanReason,
      actorUid: user.uid,
      actorEmail,
      actorName,
      createdAt: serverTimestamp(),
    });

    try {
      await batch.commit();

      if (recentSubmission?.id === sub.id) {
        setRecentSubmission({
          ...sub,
          status: 'rejected',
          adminNote: cleanReason,
          verifiedBy: actorName,
        });
      }

      showToast(
        lang === 'mr'
          ? 'अप्रमाणित देणगी नोंद कारणासह नाकारण्यात आली व ऑडिटमध्ये नोंदवली गेली.'
          : 'Submission rejected with reason and logged in audit trail.'
      );
    } catch (err) {
      handleDatabaseError(err, OperationType.UPDATE, `donationSubmissions/${sub.id}`);
    }
  };

  // Handler: Admin records direct Counter Cash / In-Kind Donation via trusted backend (/api/admin/counter-pavti)
  const handleAdminRecordCounterDonation = async (
    data: Omit<DonationSubmission, 'id' | 'createdAt' | 'updatedAt'>
  ) => {
    if (!user || !isAdmin) return;
    const idToken = await resolveSafeIdToken();
    if (!idToken) {
      throw new Error(
        lang === 'mr'
          ? 'प्रशासकीय टोकन उपलब्ध नाही. कृपया पुन्हा लॉगिन करा.'
          : 'Administrator session token missing. Please sign in again.'
      );
    }

    const resp = await fetch('/api/admin/counter-pavti', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        donation: data,
        festivalYear: mandalConfig.festivalYear,
      }),
    });

    const json = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      pavtiNumber?: string;
      publicDonation?: PublicDonation;
      error?: string;
    };

    if (!resp.ok || !json.ok || !json.publicDonation) {
      throw new Error(
        json.error ||
          (lang === 'mr'
            ? `काउंटर पावती नोंदणी अयशस्वी (${resp.status})`
            : `Counter Pavti recording failed (${resp.status})`)
      );
    }

    setSelectedPavti(json.publicDonation);
  };

  // Handler: Admin adds a Pledged Receivable (`प्रलंबित येणे पावती`)
  const handleAddPledgeReceivable = async (
    pledge: Omit<DonationSubmission, 'id' | 'createdAt' | 'updatedAt'>
  ) => {
    const pledgeId = `pledge_${Date.now()}`;
    try {
      await setDoc(doc(db, 'donationSubmissions', pledgeId), {
        ...pledge,
        trackingTokenHash: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleDatabaseError(err, OperationType.CREATE, `donationSubmissions/${pledgeId}`);
    }
  };

  // Handler: Admin adds a Kharch (Expense) with optional vendor bill stored in private Cloud Storage
  const handleAddExpense = async (
    expense: Omit<ExpenseRecord, 'id' | 'createdAt' | 'updatedAt'>,
    billProof?: {
      dataUrl: string;
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      fileName: string;
    } | null
  ) => {
    if (!user || !isAdmin) return;
    let proofId = '';
    if (billProof) {
      proofId = `bill_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
      const uploadedBill = await uploadPrivateProofImage(
        proofId,
        'expense_bill',
        billProof
      );
      try {
        await setDoc(doc(db, 'paymentProofs', proofId), {
          storagePath: uploadedBill.storagePath,
          storageProvider: uploadedBill.storageProvider,
          fileName: uploadedBill.fileName,
          mimeType: uploadedBill.mimeType,
          sizeBytes: uploadedBill.sizeBytes,
          sha256Hash: uploadedBill.sha256Hash,
          purpose: 'expense_bill',
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleDatabaseError(err, OperationType.CREATE, `paymentProofs/${proofId}`);
      }
    }

    const expId = `exp_${Date.now()}`;
    const auditLogId = `audit_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
    const actorName = mandalConfig.treasurerName || user.displayName || 'Treasurer';
    const actorEmail = (user.email || '').toLowerCase();

    const batch = writeBatch(db);
    batch.set(doc(db, 'expenses', expId), {
      ...expense,
      proofId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'auditLogs', auditLogId), {
      submissionId: expId,
      pavtiNumber: expense.voucherNumber,
      donorName: `${expense.title} (${expense.vendorName})`,
      amount: expense.amount,
      utrReference: `KHARCH-${expense.paymentMode.toUpperCase()}`,
      action: 'RECORD_EXPENSE',
      previousStatus: 'new_voucher',
      newStatus: expense.status,
      reason: `Recorded festival expense voucher #${expense.voucherNumber} for ${expense.vendorName}`.slice(
        0,
        240
      ),
      actorUid: user.uid,
      actorEmail,
      actorName,
      createdAt: serverTimestamp(),
    });

    try {
      await batch.commit();
    } catch (err) {
      handleDatabaseError(err, OperationType.CREATE, `expenses/${expId}`);
    }
  };

  const handleUpdateExpenseStatus = async (
    expense: ExpenseRecord,
    newStatus: 'paid' | 'approved_unpaid' | 'pending_approval'
  ) => {
    if (!user || !isAdmin) return;
    const auditLogId = `audit_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
    const actorName = mandalConfig.treasurerName || user.displayName || 'Treasurer';
    const actorEmail = (user.email || '').toLowerCase();

    const batch = writeBatch(db);
    batch.update(doc(db, 'expenses', expense.id), {
      title: expense.title,
      category: expense.category,
      amount: expense.amount,
      vendorName: expense.vendorName,
      paymentMode: expense.paymentMode,
      status: newStatus,
      proofId: expense.proofId,
      recordedBy: expense.recordedBy,
      expenseDate: expense.expenseDate,
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'auditLogs', auditLogId), {
      submissionId: expense.id,
      pavtiNumber: expense.voucherNumber,
      donorName: `${expense.title} (${expense.vendorName})`,
      amount: expense.amount,
      utrReference: `KHARCH-${expense.paymentMode.toUpperCase()}`,
      action: 'UPDATE_EXPENSE_STATUS',
      previousStatus: expense.status,
      newStatus,
      reason: `Updated expense voucher #${expense.voucherNumber} status from ${expense.status} to ${newStatus}`.slice(
        0,
        240
      ),
      actorUid: user.uid,
      actorEmail,
      actorName,
      createdAt: serverTimestamp(),
    });

    try {
      await batch.commit();
      showToast(
        newStatus === 'paid'
          ? lang === 'mr'
            ? `व्हाउचर #${expense.voucherNumber} रक्कम अदा केली!`
            : `Voucher #${expense.voucherNumber} marked as Paid!`
          : lang === 'mr'
          ? `व्हाउचर #${expense.voucherNumber} समिती मंजूर!`
          : `Voucher #${expense.voucherNumber} approved (awaiting payment)!`
      );
    } catch (err) {
      handleDatabaseError(err, OperationType.UPDATE, `expenses/${expense.id}`);
    }
  };

  // Handler: Admin views a private payment screenshot or bill proof from private Cloud Storage
  const handleViewProof = async (proofId: string, label: string) => {
    if (!isAdmin) {
      setActiveTab('admin');
      return;
    }
    try {
      const privateProof = await fetchPrivateProofForAdmin(proofId);
      setProofModal({
        title: label,
        dataUrl: privateProof.dataUrl,
        fileName: privateProof.fileName,
        storagePath: privateProof.storagePath,
        sizeBytes: privateProof.sizeBytes,
        sha256Hash: privateProof.sha256Hash,
      });
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : lang === 'mr'
          ? 'खाजगी स्क्रीनशॉट उघडता आला नाही.'
          : 'Could not load private proof image.'
      );
    }
  };

  // Handler: Devotee submits 24x7 Feedback
  const handleSubmitFeedback = async (
    fb: Omit<DevoteeFeedback, 'id' | 'status' | 'createdAt'>
  ) => {
    const fbId = `fb_${Date.now()}_${Math.floor(100 + Math.random() * 900)}`;
    try {
      await setDoc(doc(db, 'feedback', fbId), {
        ...fb,
        status: 'new',
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      handleDatabaseError(err, OperationType.CREATE, `feedback/${fbId}`);
    }
  };

  const handleUpdateFeedbackStatus = async (
    fb: DevoteeFeedback,
    status: DevoteeFeedback['status']
  ) => {
    try {
      await updateDoc(doc(db, 'feedback', fb.id), { status });
      showToast(lang === 'mr' ? 'अभिप्राय स्थिती अद्ययावत झाली!' : 'Feedback status updated!');
    } catch (err) {
      handleDatabaseError(err, OperationType.UPDATE, `feedback/${fb.id}`);
    }
  };

  // Handler: Admin updates Mandal Settings
  const handleSaveMandalConfig = async (updated: MandalConfig) => {
    if (!user || !isAdmin) return;
    const cleanedConfig: MandalConfig = {
      mandalNameMr: (updated.mandalNameMr || mandalConfig.mandalNameMr || '').trim().slice(0, 160),
      mandalNameEn: (updated.mandalNameEn || mandalConfig.mandalNameEn || '').trim().slice(0, 160),
      regNumber: (updated.regNumber || mandalConfig.regNumber || '').trim().slice(0, 60),
      addressMr: (updated.addressMr || mandalConfig.addressMr || '').trim().slice(0, 200),
      addressEn: (updated.addressEn || mandalConfig.addressEn || '').trim().slice(0, 200),
      festivalYear: (updated.festivalYear || mandalConfig.festivalYear || '').trim().slice(0, 20),
      upiId: (updated.upiId || mandalConfig.upiId || '').trim().slice(0, 100),
      treasurerName: (updated.treasurerName || mandalConfig.treasurerName || '').trim().slice(0, 100),
      helplinePhone: (updated.helplinePhone || mandalConfig.helplinePhone || '').trim().slice(0, 30),
      cashCollectors: String(updated.cashCollectors ?? '')
        .split(/[,，;\n]+/)
        .map((name) => name.trim())
        .filter(Boolean)
        .join(', ')
        .slice(0, 500),
      donationPurposes: String(
        updated.donationPurposes ?? mandalConfig.donationPurposes ?? ''
      )
        .split(/[,，;\n]+/)
        .map((p) => p.trim())
        .filter(Boolean)
        .join(', ')
        .slice(0, 600),
    };
    try {
      await setDoc(doc(db, 'mandalConfig', 'main'), {
        ...cleanedConfig,
        updatedAt: serverTimestamp(),
        updatedBy: user.uid,
      });
      setMandalConfig((prev) => ({
        ...prev,
        ...cleanedConfig,
      }));
    } catch (err) {
      handleDatabaseError(err, OperationType.WRITE, 'mandalConfig/main');
    }
  };

  const handleAdminLogin = async (username: string, password: string) => {
    const normalizedInput = username.trim().toLowerCase();
    const validUsername = ADMIN_IDENTITY.username.toLowerCase();
    const validEmail = ADMIN_LOGIN_EMAIL.toLowerCase();
    if (
      normalizedInput !== validUsername &&
      (!validEmail || normalizedInput !== validEmail)
    ) {
      throw new Error('admin/username');
    }
    if (!ADMIN_LOGIN_EMAIL) throw new Error('admin/config');
    const credential = await signInWithEmailAndPassword(auth, ADMIN_LOGIN_EMAIL, password);
    const result = await credential.user.getIdTokenResult();
    if (!isApprovedAdmin({ uid: credential.user.uid, provider: result.signInProvider || '', emailVerified: credential.user.emailVerified, authTime: Number(result.claims.auth_time) })) {
      await signOut(auth); throw new Error('admin/identity');
    }
  };
  const handleSetAdminPassword = async (newPassword: string) => {
    if (!auth.currentUser || auth.currentUser.uid !== ADMIN_IDENTITY.uid) {
      throw new Error('admin/identity');
    }
    await updatePassword(auth.currentUser, newPassword);
    if (ADMIN_LOGIN_EMAIL) {
      await signInWithEmailAndPassword(auth, ADMIN_LOGIN_EMAIL, newPassword);
    }
  };
  const handleLogout = async () => {
    await signOut(auth);
    showToast(lang === 'mr' ? 'लॉगआउट पूर्ण झाले.' : 'Signed out.');
  };

  const pendingActionCount = React.useMemo(() => {
    if (isAdmin && submissions.length > 0) {
      return filteredSubmissions.filter(
        (s) =>
          s.status === 'pending_verification' ||
          s.status === 'clarification_requested' ||
          s.status === 'pledged_pending' ||
          s.status === 'pledged_overdue'
      ).length;
    }
    const bucket = resolveQueueMetricsBucket(queueMetrics, selectedPurpose, selectedYear);
    return bucket.pendingUpiCount + bucket.outstandingPledgesCount;
  }, [isAdmin, submissions.length, filteredSubmissions, queueMetrics, selectedPurpose, selectedYear]);

  useEffect(() => {
    const activeBrandName =
      lang === 'mr' ? mandalConfig.mandalNameMr : mandalConfig.mandalNameEn;
    document.title = `${activeBrandName} — वर्गणी, पावती आणि व्यवहार सारांश`;
  }, [lang, mandalConfig.mandalNameMr, mandalConfig.mandalNameEn]);

  return (
    <div className="modern-mandal min-h-screen flex flex-col bg-[#FCFBF7] text-[#171c23] pb-20 lg:pb-0">
      {/* Top Ceremonial Navigation Header following 3-Zone Contract */}
      <header className="no-print sticky top-0 z-40 bg-[#fffaf0]/95 text-[#3a2418] backdrop-blur-xl shadow-sm border-b border-[#eadcca]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-[76px] flex items-center justify-between gap-3">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            aria-label={lang === 'mr' ? mandalConfig.mandalNameMr : mandalConfig.mandalNameEn}
            className="text-sm sm:text-base md:text-lg font-extrabold tracking-tight text-[#55290f] min-w-0 lg:flex-none flex-1 cursor-pointer flex items-center gap-2 min-h-[44px]"
          >
            <img src="/ganesha-line-art.png" alt="" className="h-12 w-12 object-contain drop-shadow-sm shrink-0" />
            <span className="truncate min-w-0">
              {lang === 'mr' ? mandalConfig.mandalNameMr : mandalConfig.mandalNameEn}
            </span>
          </button>

          {/* Zone 2: Concise Single-Line Navigation Links on Desktop */}
          <nav
            aria-label="Primary Navigation"
            className="hidden"
          >
            {[
              { id: 'overview' as AppTab, mr: 'डॅशबोर्ड', en: 'Dashboard' },
              { id: 'donate' as AppTab, mr: 'वर्गणी द्या', en: 'Donate' },
              { id: 'blank_pavti' as AppTab, mr: 'रोख / वस्तू पावती', en: 'Cash / In-Kind Receipt' },
              { id: 'submitted' as AppTab, mr: 'पावती शोधा', en: 'Search Receipt' },
              { id: 'digital_pavti' as AppTab, mr: 'जमा पावत्या', en: 'Deposit Receipt/Records' },
            ].map((nav) => (
              <button
                key={nav.id}
                type="button"
                onClick={() => setActiveTab(nav.id)}
                aria-current={activeTab === nav.id ? 'page' : undefined}
                className={`px-3 py-2 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeTab === nav.id
                    ? 'bg-[#fff0d6] text-[#9c3d08] shadow-sm'
                    : 'text-[#654b3a] hover:bg-[#fff5e6] hover:text-[#9c3d08]'
                }`}
              >
                {lang === 'mr' ? nav.mr : nav.en}
              </button>
            ))}
            <details className="relative group">
              <summary className="list-none cursor-pointer px-3 py-2 rounded-xl text-xs font-bold text-[#654b3a] hover:bg-[#fff5e6]">{lang === 'mr' ? 'अधिक' : 'More'} <span aria-hidden="true">⌄</span></summary>
              <div className="absolute right-0 top-full mt-3 w-56 rounded-2xl border border-[#eadcca] bg-white p-2 shadow-xl grid gap-1">
                {[
                  { id: 'ledger' as AppTab, mr: 'व्यवहार सारांश', en: 'Transaction Summary' },
                  { id: 'kharch' as AppTab, mr: 'खर्च व्यवस्थापन', en: 'Expenses' },
                  { id: 'pending_queue' as AppTab, mr: 'पडताळणी व येणे', en: 'Verify & Pledges' },
                  { id: 'cash_handled' as AppTab, mr: 'रोख संकलक यादी', en: 'Cash Handled List' },
                  { id: 'feedback' as AppTab, mr: 'अभिप्राय', en: 'Feedback' },
                ].map((nav) => <button key={nav.id} type="button" onClick={() => setActiveTab(nav.id)} className={`text-left rounded-xl px-3 py-2.5 text-xs font-bold ${activeTab === nav.id ? 'bg-[#fff0d6] text-[#9c3d08]' : 'text-[#4a382c] hover:bg-[#fff5e6]'}`}>{lang === 'mr' ? nav.mr : nav.en}</button>)}
              </div>
            </details>
          </nav>

          {/* Zone 3: Language Switch & Admin Access */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLang(lang === 'mr' ? 'en' : 'mr')}
              aria-label="Toggle Language Marathi or English"
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white hover:bg-[#fff0d6] border border-[#eadcca] text-[#703b1e] text-xs font-extrabold whitespace-nowrap shrink-0 cursor-pointer"
            >
              {lang === 'mr' ? 'मराठी | EN' : 'EN | मराठी'}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('admin')}
              className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-extrabold whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors cursor-pointer ${
                isAdmin
                  ? 'bg-[#fff0d6] text-[#814009] border border-[#efc982]'
                  : 'bg-[#a43700] hover:bg-[#8c2d00] text-white'
              }`}
            >
              <span className="material-symbols-outlined text-[16px]">
                {isAdmin ? 'verified_user' : 'admin_panel_settings'}
              </span>
              <span>
                {isAdmin
                  ? lang === 'mr'
                    ? 'खजिनदार कक्ष'
                    : 'Admin Active'
                  : lang === 'mr'
                  ? 'प्रशासकीय लॉगिन'
                  : 'Admin Login'}
              </span>
            </button>
          </div>
        </div>

        {/* Secondary Horizontal Navigation Strip for Mobile, Tablet & Laptop (< 1280px) */}
        <div role="navigation" aria-label="Page navigation" className="lg:hidden bg-[#fffaf0] border-t border-[#f0e6d8] px-3 py-2 flex items-center gap-2 overflow-x-auto no-scrollbar">
          {[
            { id: 'overview' as AppTab, mr: 'डॅशबोर्ड', en: 'Dashboard' },
            { id: 'donate' as AppTab, mr: 'वर्गणी द्या', en: 'Donate' },
            { id: 'blank_pavti' as AppTab, mr: 'रोख / वस्तू पावती', en: 'Cash / In-Kind Receipt' },
            { id: 'submitted' as AppTab, mr: 'पावती शोधा', en: 'Search Receipt' },
            { id: 'digital_pavti' as AppTab, mr: 'जमा पावत्या', en: 'Deposit Receipt/Records' },
            { id: 'ledger' as AppTab, mr: 'व्यवहार सारांश', en: 'Transaction Summary' },
            { id: 'kharch' as AppTab, mr: 'खर्च व्यवस्थापन', en: 'Expenses' },
            { id: 'pending_queue' as AppTab, mr: 'पडताळणी व येणे', en: 'Verify & Pledges' },
            { id: 'cash_handled' as AppTab, mr: 'रोख संकलक यादी', en: 'Cash Handled List' },
            { id: 'feedback' as AppTab, mr: 'अभिप्राय', en: 'Feedback' },
          ].map((subNav) => (
            <button
              key={subNav.id}
              type="button"
              onClick={() => setActiveTab(subNav.id)}
              aria-current={activeTab === subNav.id ? 'page' : undefined}
              className={`min-h-[34px] px-3 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeTab === subNav.id
                  ? 'bg-[#a43700] text-white shadow-sm'
                  : 'bg-white text-[#654b3a] border border-[#eadcca] hover:bg-[#fff0d6]'
              }`}
            >
              {lang === 'mr' ? subNav.mr : subNav.en}
            </button>
          ))}
        </div>
      </header>

      <div className="flex flex-1 w-full max-w-[1600px] mx-auto">
        <aside className="no-print hidden lg:flex w-[232px] xl:w-[252px] shrink-0 flex-col self-start sticky top-[76px] min-h-[calc(100vh-76px)] border-r border-[#eadcca] bg-[#fff9ef] px-3 py-6">
          <div className="px-3 pb-5 text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#aa704b]">{lang === 'mr' ? 'मंडळ सेवा' : 'Mandal Services'}</div>
          <nav aria-label="All pages" className="grid gap-1.5">
            {[
              { id: 'overview' as AppTab, icon: 'home', mr: 'डॅशबोर्ड', en: 'Dashboard' },
              { id: 'donate' as AppTab, icon: 'qr_code_2', mr: 'वर्गणी द्या', en: 'Donate' },
              { id: 'blank_pavti' as AppTab, icon: 'receipt', mr: 'रोख / वस्तू पावती', en: 'Cash / In-Kind Receipt' },
              { id: 'submitted' as AppTab, icon: 'monitoring', mr: 'पावती शोधा', en: 'Search Receipt' },
              { id: 'digital_pavti' as AppTab, icon: 'receipt_long', mr: 'जमा पावत्या', en: 'Deposit Receipt/Records' },
              { id: 'ledger' as AppTab, icon: 'menu_book', mr: 'व्यवहार सारांश', en: 'Transaction Summary' },
              { id: 'kharch' as AppTab, icon: 'account_balance_wallet', mr: 'खर्च व्यवस्थापन', en: 'Expenses' },
              { id: 'pending_queue' as AppTab, icon: 'verified_user', mr: 'पडताळणी व येणे', en: 'Verify & Pledges' },
              { id: 'cash_handled' as AppTab, icon: 'payments', mr: 'रोख संकलक यादी', en: 'Cash Handled List' },
              { id: 'feedback' as AppTab, icon: 'forum', mr: 'अभिप्राय', en: 'Feedback' },
            ].map((item) => <button key={item.id} type="button" onClick={() => setActiveTab(item.id)} aria-current={activeTab === item.id ? 'page' : undefined} className={`sidebar-link flex items-center gap-3 w-full rounded-xl px-3 py-3 text-left text-[13px] font-bold transition-all ${activeTab === item.id ? 'bg-[#d85e08] text-white shadow-md' : 'text-[#543d2e] hover:bg-[#ffedce]'}`}><span className="material-symbols-outlined text-[20px]">{item.icon}</span><span>{lang === 'mr' ? item.mr : item.en}</span>{item.id === 'pending_queue' && pendingActionCount > 0 && <span className="ml-auto rounded-full bg-[#ffefcf] px-1.5 text-[10px] text-[#9c3d08]">{pendingActionCount}</span>}</button>)}
          </nav>
          <div className="mt-auto pt-7 px-3 opacity-80"><img src="/ganesha-line-art.png" alt="" className="w-28 mx-auto opacity-20" /><div className="text-center text-xs font-semibold text-[#9c633f]">{lang === 'mr' ? 'गणपती बाप्पा मोरया' : 'Ganpati Bappa Morya'}</div></div>
        </aside>
      {/* Main Content Area */}
      <main className="flex-1 min-w-0">
        {activeTab === 'overview' ? (
          <div className="no-print sticky top-[68px] sm:top-[76px] z-30 border-b border-[#eadcca] bg-[#fff9ef]/95 backdrop-blur-md">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
              <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[#9c3d08] shrink-0">
                <span className="material-symbols-outlined text-[16px]">festival</span>
                <span>{lang === 'mr' ? 'देणगीचे उद्दिष्ट / उत्सव:' : 'Donate For / Festival:'}</span>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:pb-0">
                <button
                  type="button"
                  onClick={() => setSelectedPurpose('ALL')}
                  aria-pressed={selectedPurpose === 'ALL'}
                  className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all border ${
                    selectedPurpose === 'ALL'
                      ? 'bg-[#d85e08] text-white border-[#d85e08] shadow-sm'
                      : 'bg-white text-[#543d2e] border-[#e6d6c3] hover:bg-[#ffedce]'
                  }`}
                >
                  {lang === 'mr' ? 'सर्व एकत्रित' : 'All Combined'}
                </button>
                {configuredPurposes.map((purpose) => {
                  const isActive = selectedPurpose === purpose;
                  return (
                    <button
                      key={purpose}
                      type="button"
                      onClick={() => setSelectedPurpose(purpose)}
                      aria-pressed={isActive}
                      className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                        isActive
                          ? 'bg-[#d85e08] text-white border-[#d85e08] shadow-sm'
                          : 'bg-white text-[#543d2e] border-[#e6d6c3] hover:bg-[#ffedce]'
                      }`}
                    >
                      {formatDonationPurposeLabel(purpose, lang)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <div className="no-print sticky top-[68px] sm:top-[76px] z-30 border-b border-[#eadcca] bg-[#fff9ef]/95 backdrop-blur-md">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="flex items-center gap-1 text-[11px] font-extrabold uppercase tracking-wider text-[#9c3d08]">
                  <span className="material-symbols-outlined text-[15px]">filter_alt</span>
                  <span>{lang === 'mr' ? 'ग्लोबल फिल्टर:' : 'Global Filter:'}</span>
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#fff0d6] border border-[#efc982] text-[#802a00] font-extrabold text-[11px]">
                  <span className="material-symbols-outlined text-[14px]">event</span>
                  <span>{activeYearLabel}</span>
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#fff0d6] border border-[#efc982] text-[#802a00] font-extrabold text-[11px]">
                  <span className="material-symbols-outlined text-[14px]">festival</span>
                  <span>{activePurposeLabel}</span>
                </span>
              </div>
              <div className="flex items-center gap-2">
                {isGlobalFilterActive && (
                  <button
                    type="button"
                    onClick={handleResetGlobalFilters}
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-[#ffedce] border border-[#e6d6c3] text-[#802a00] text-[11px] font-extrabold cursor-pointer"
                  >
                    {lang === 'mr' ? 'रीसेट' : 'Reset'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab('overview')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#d85e08]/10 hover:bg-[#d85e08]/20 text-[#9c3d08] text-[11px] font-extrabold cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[14px]">tune</span>
                  <span>{lang === 'mr' ? 'डॅशबोर्डवर बदला' : 'Change on Dashboard'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
        {(activeTab === 'overview' || activeTab === 'ledger') && !publicDataReady && (
          <section role="status" aria-live="polite" className="max-w-5xl mx-auto m-4 rounded-xl border border-amber-400 bg-amber-50 p-4 text-amber-950">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-bold">
                  {Object.values(publicDataStates).includes('quota')
                    ? lang === 'mr'
                      ? 'डेटाबेस कोटा मर्यादा पूर्ण झाली आहे (Neon PostgreSQL)'
                      : 'Database Quota Exceeded (Neon PostgreSQL)'
                    : lang === 'mr'
                    ? 'डॅशबोर्ड सेटअप अपूर्ण आहे'
                    : 'Dashboard setup is incomplete'}
                </h2>
                <p className="mt-1 text-sm">
                  {Object.values(publicDataStates).includes('quota')
                    ? lang === 'mr'
                      ? 'तुमच्या Neon PostgreSQL डेटाबेसची मोफत मर्यादा (Quota) संपल्यामुळे सर्व्हरकडून डेटा लोड होऊ शकत नाही. कृपया Neon Console मध्ये प्लॅन अपग्रेड करा किंवा मासिक कोटा रीसेट होण्याची प्रतीक्षा करा; त्यानंतर सर्व नोंदी आपोआप दिसतील.'
                      : 'Your Neon PostgreSQL database has exceeded its plan quota, so records cannot be loaded right now. Please upgrade the Neon plan or wait for the monthly quota reset; all existing records will reappear automatically.'
                    : lang === 'mr'
                    ? 'खालील माहिती उपलब्ध झाल्यावर अचूक शिल्लक आणि ताळमेळ दाखवला जाईल.'
                    : 'The dashboard will show balances and reconciliation after the items below are available.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => refreshSnapshots()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#d85e08] hover:bg-[#b84c04] text-white text-xs font-bold cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[15px]">refresh</span>
                <span>{lang === 'mr' ? 'पुन्हा प्रयत्न करा' : 'Retry'}</span>
              </button>
            </div>
            <ul className="mt-2 list-disc pl-5 text-sm">
              {Object.entries(publicDataStates).filter(([, state]) => state !== 'ready' && state !== 'empty').map(([key, state]) => (
                <li key={key}>{({ settings: lang === 'mr' ? 'अधिकृत सेटिंग्ज' : 'Official settings', donations: lang === 'mr' ? 'देणग्या' : 'Donations', expenses: lang === 'mr' ? 'खर्च' : 'Expenses', queue: lang === 'mr' ? 'प्रलंबित देणग्या' : 'Pending totals' } as Record<string, string>)[key]}: {({ loading: lang === 'mr' ? 'माहिती लोड होत आहे' : 'Loading', missing: lang === 'mr' ? 'नोंद उपलब्ध नाही; प्रशासकीय सेटअप आवश्यक' : 'Record missing; administrator setup required', incomplete: lang === 'mr' ? 'नोंदणी, पत्ता आणि UPI तपशील प्रशासकीय कक्षात पूर्ण करा' : 'Complete registration, address, and UPI in Admin Settings', stale: lang === 'mr' ? 'जुनी माहिती; सर्व्हरची पुष्टी बाकी' : 'Cached data; awaiting server confirmation', permission: lang === 'mr' ? 'वाचनाची परवानगी नाही' : 'Read permission denied', quota: lang === 'mr' ? 'डेटाबेस कोटा मर्यादा संपली आहे' : 'Database quota exceeded', network: lang === 'mr' ? 'नेटवर्क किंवा सेवा उपलब्ध नाही' : 'Network or service unavailable' } as Record<string, string>)[state]}</li>
              ))}
            </ul>
          </section>
        )}
        {activeTab === 'overview' && publicDataReady && (
          <DesktopOverviewView
            lang={lang}
            mandalConfig={mandalConfig}
            verifiedDonations={verifiedDonations}
            expenses={expenses}
            submissions={submissions}
            queueMetrics={queueMetrics}
            pendingCount={pendingActionCount}
            isAdmin={isAdmin}
            selectedPurpose={selectedPurpose}
            onSelectPurpose={setSelectedPurpose}
            selectedYear={selectedYear}
            onSelectYear={setSelectedYear}
            availableYears={availableYears}
            onSelectPavtiAndOpen={(pavti) => {
              setSelectedPavti(pavti);
              setActiveTab('digital_pavti');
            }}
            onEditReceipt={isAdmin ? handleOpenEditReceipt : undefined}
            onPlanSevaAndDonate={(planned) => {
              setPlannedSevaFromOverview(planned);
              setActiveTab('donate');
            }}
            onNavigate={setActiveTab}
            showToast={showToast}
          />
        )}

        {activeTab === 'donate' && publicDataStates.settings === 'ready' && (
          <DonateFlowView
            lang={lang}
            mandalConfig={mandalConfig}
            initialPurpose={selectedPurpose !== 'ALL' ? selectedPurpose : undefined}
            initialSeva={plannedSevaFromOverview}
            onSevaAllocationChange={setPlannedSevaFromOverview}
            isAdmin={isAdmin}
            onSaveMandalConfig={handleSaveMandalConfig}
            onSubmitUpiDonation={handleSubmitUpiDonation}
            onSubmitOfflineDonation={handleSubmitOfflineDonation}
            recentSubmission={filteredRecentSubmission}
            onNavigate={setActiveTab}
            showToast={showToast}
          />
        )}
        {activeTab === 'donate' && publicDataStates.settings !== 'ready' && (
          <section role="status" className="max-w-3xl mx-auto m-4 rounded-xl border border-amber-400 bg-amber-50 p-5 text-amber-950">
            <h1 className="font-bold">{lang === 'mr' ? 'अधिकृत सेटिंग्ज अपूर्ण आहेत' : 'Official settings are incomplete'}</h1>
            <p>{lang === 'mr' ? 'मंडळाची नोंदणी, पत्ता आणि UPI तपशील प्रशासकीय कक्षात पूर्ण केल्यावर वर्गणी स्वीकारता येईल.' : 'Donations open after the administrator completes the Mandal registration, addresses, and UPI details.'}</p>
            <button type="button" onClick={() => setActiveTab('admin')} className="mt-3 rounded-lg bg-[#a43700] px-4 py-2 text-white font-bold">
              {lang === 'mr' ? 'प्रशासकीय कक्ष' : 'Admin settings'}
            </button>
          </section>
        )}

        {activeTab === 'submitted' && (
          <ReceiptSubmittedView
            lang={lang}
            mandalConfig={mandalConfig}
            submission={filteredRecentSubmission}
            verifiedDonations={filteredVerifiedDonations}
            selectedPurpose={selectedPurpose}
            selectedYear={selectedYear}
            isAdmin={isAdmin}
            isGlobalFilterActive={isGlobalFilterActive}
            activeFilterSummary={activeFilterSummary}
            onResetGlobalFilters={handleResetGlobalFilters}
            onSelectPavtiAndOpen={(pavti) => {
              setSelectedPavti(pavti);
              setActiveTab('digital_pavti');
            }}
            onEditReceipt={isAdmin ? handleOpenEditReceipt : undefined}
            onClearRecentSubmission={() => setRecentSubmission(null)}
            onNavigate={setActiveTab}
          />
        )}

        {activeTab === 'digital_pavti' && (
          <DigitalPavtiView
            lang={lang}
            mandalConfig={mandalConfig}
            verifiedDonations={filteredVerifiedDonations}
            submissions={filteredSubmissions}
            selectedPavti={selectedPavti}
            isAdmin={isAdmin}
            isGlobalFilterActive={isGlobalFilterActive}
            activeFilterSummary={activeFilterSummary}
            onResetGlobalFilters={handleResetGlobalFilters}
            onSelectPavti={setSelectedPavti}
            onEditReceipt={isAdmin ? handleOpenEditReceipt : undefined}
            onShareWhatsApp={handleOpenWhatsAppShare}
            onNavigate={setActiveTab}
            showToast={showToast}
          />
        )}

        {activeTab === 'blank_pavti' && (
          <BlankAndCounterPavtiView
            lang={lang}
            mandalConfig={mandalConfig}
            verifiedDonations={verifiedDonations}
            submissions={submissions}
            initialPurpose={selectedPurpose !== 'ALL' ? selectedPurpose : undefined}
            initialSeva={plannedSevaFromOverview}
            onSevaAllocationChange={setPlannedSevaFromOverview}
            isAdmin={isAdmin}
            onSaveMandalConfig={handleSaveMandalConfig}
            onAdminRecordCounterDonation={handleAdminRecordCounterDonation}
            onSubmitOfflineDonation={handleSubmitOfflineDonation}
            onNavigate={setActiveTab}
            showToast={showToast}
          />
        )}

        {activeTab === 'ledger' && publicDataReady && (
          <PublicLedgerView
            lang={lang}
            mandalConfig={mandalConfig}
            verifiedDonations={filteredVerifiedDonations}
            expenses={filteredExpenses}
            selectedPurpose={selectedPurpose}
            selectedYear={selectedYear}
            isAdmin={isAdmin}
            onSelectPavtiAndOpen={(pavti) => {
              setSelectedPavti(pavti);
              setActiveTab('digital_pavti');
            }}
            onEditReceipt={isAdmin ? handleOpenEditReceipt : undefined}
            onShareWhatsApp={handleOpenWhatsAppShare}
            showToast={showToast}
          />
        )}

        {activeTab === 'kharch' && (
          <KharchManagementView
            lang={lang}
            mandalConfig={mandalConfig}
            verifiedDonations={filteredVerifiedDonations}
            expenses={filteredExpenses}
            queueMetrics={queueMetrics}
            selectedPurpose={selectedPurpose}
            selectedYear={selectedYear}
            isAdmin={isAdmin}
            onAddExpense={handleAddExpense}
            onUpdateExpenseStatus={handleUpdateExpenseStatus}
            onViewProof={handleViewProof}
            onNavigate={setActiveTab}
            showToast={showToast}
          />
        )}

        {activeTab === 'pending_queue' && (
          <PendingQueueView
            lang={lang}
            mandalConfig={mandalConfig}
            submissions={filteredSubmissions}
            verifiedUtrs={verifiedUtrs}
            auditLogs={filteredAuditLogs}
            initialPurpose={selectedPurpose !== 'ALL' ? selectedPurpose : undefined}
            isAdmin={isAdmin}
            onApproveSubmission={handleApproveSubmission}
            onPartialPledgePayment={handlePartialPledgePayment}
            onRequestClarification={handleRequestClarification}
            onRejectSubmission={handleRejectSubmission}
            onAddPledgeReceivable={handleAddPledgeReceivable}
            onEditReceipt={isAdmin ? handleOpenEditReceipt : undefined}
            onViewProof={handleViewProof}
            onNavigate={setActiveTab}
            showToast={showToast}
          />
        )}

        {activeTab === 'cash_handled' && (
          <CashHandledListView
            lang={lang}
            mandalConfig={mandalConfig}
            verifiedDonations={filteredVerifiedDonations}
            submissions={filteredSubmissions}
            isAdmin={isAdmin}
            onSaveMandalConfig={handleSaveMandalConfig}
            onSelectPavtiAndOpen={(pavti) => {
              setSelectedPavti(pavti);
              setActiveTab('digital_pavti');
            }}
            onEditReceipt={isAdmin ? handleOpenEditReceipt : undefined}
            onNavigate={setActiveTab}
            showToast={showToast}
          />
        )}

        {activeTab === 'feedback' && (
          <FeedbackView
            lang={lang}
            feedbacks={feedbacks}
            isAdmin={isAdmin}
            onSubmitFeedback={handleSubmitFeedback}
            onUpdateFeedbackStatus={handleUpdateFeedbackStatus}
            showToast={showToast}
          />
        )}

        {activeTab === 'admin' && (
          <AdminConsoleView
            lang={lang}
            mandalConfig={mandalConfig}
            isAdmin={isAdmin}
            onLogin={handleAdminLogin}
            onSetPassword={handleSetAdminPassword}
            onLogout={handleLogout}
            onSaveMandalConfig={handleSaveMandalConfig}
          />
        )}

      </main>
      </div>

      {/* Ceremonial Responsive Footer */}
      <footer className="no-print bg-[#f8f5ee] border-t border-[#e4d8c5] mt-10 py-8 px-4 text-xs text-[#5a4138]">
        <div className="max-w-7xl mx-auto flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
          <div className="space-y-1.5 max-w-xl">
            <div className="flex items-center gap-2 font-extrabold text-sm text-[#a43700]">
              <span className="material-symbols-outlined text-[18px]">temple_hindu</span>
              <span>
                {lang === 'mr' ? mandalConfig.mandalNameMr : mandalConfig.mandalNameEn} (
                {mandalConfig.festivalYear})
              </span>
            </div>
            <p className="text-xs text-[#5a4138]">
              {lang === 'mr' ? mandalConfig.addressMr : mandalConfig.addressEn} •{' '}
              {lang === 'mr' ? 'नोंदणी क्र.:' : 'Reg. No.:'} {mandalConfig.regNumber} •{' '}
              {lang === 'mr' ? 'अधिकृत UPI:' : 'Official UPI:'}{' '}
              <span className="font-mono font-bold text-[#171c23]">
                {isOfficialUpiConfigured(mandalConfig.upiId)
                  ? mandalConfig.upiId
                  : lang === 'mr'
                  ? 'प्रशासकीय सेटिंग्जमध्ये कॉन्फिगर करणे बाकी'
                  : 'Pending Admin Configuration'}
              </span>
            </p>
            <p className="text-[11px] text-[#802a00] font-medium">
              {lang === 'mr'
                ? '१००% पारदर्शक व्यवहार सारांश • कोणतेही स्वयंचलित पेमेंट गेटवे नाही • प्रत्येक पावती खजिनदार बँक स्टेटमेंट पडताळणीनंतरच जारी होते.'
                : '100% Transparent Transaction Summary • No automatic payment gateway • Every Digital Pavti is issued only after independent Treasurer bank statement verification.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('donate')}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#e65100] text-white font-bold cursor-pointer"
            >
              {lang === 'mr' ? 'वर्गणी द्या' : 'Donate'}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('submitted')}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-white border border-[#e2d9cc] text-[#171c23] font-bold cursor-pointer"
            >
              {lang === 'mr' ? 'पावती शोधा' : 'Search Receipt'}
            </button>
          </div>
        </div>
      </footer>

      {/* Mobile & Tablet Fixed Bottom Navigation Bar (<= 15% Viewport Height) */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#efe8dc] grid grid-cols-5 items-center h-16 px-1"
      >
        {[
          { id: 'overview' as AppTab, icon: 'home', mr: 'डॅशबोर्ड', en: 'Dashboard' },
          { id: 'donate' as AppTab, icon: 'volunteer_activism', mr: 'वर्गणी द्या', en: 'Donate' },
          { id: 'submitted' as AppTab, icon: 'monitoring', mr: 'पावती शोधा', en: 'Search Receipt' },
          { id: 'digital_pavti' as AppTab, icon: 'receipt_long', mr: 'जमा पावत्या', en: 'Deposit Receipt' },
          { id: 'ledger' as AppTab, icon: 'account_balance_wallet', mr: 'व्यवहार सारांश', en: 'Transaction Summary' },
        ].map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center h-full cursor-pointer transition-colors ${
                active ? 'text-[#e65100] font-extrabold' : 'text-[#5a4138] font-medium'
              }`}
            >
              <span className="material-symbols-outlined text-[21px]">{item.icon}</span>
              <span className="text-[10px] mt-0.5 truncate">
                {lang === 'mr' ? item.mr : item.en}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Private Proof Inspection Modal (Admin UPI Screenshot / Expense Bill Viewer) */}
      {proofModal && (
        <div
          onClick={() => setProofModal(null)}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl border border-[#efe8dc]"
          >
            <div className="px-5 py-3.5 bg-[#a43700] text-white flex items-center justify-between">
              <div>
                <div className="text-xs text-[#ffdeac] font-semibold">
                  {lang === 'mr'
                    ? 'खाजगी क्लाउड स्टोरेज पुरावा'
                    : 'Private Cloud Storage Verification Proof'}
                </div>
                <h4 className="font-bold text-sm truncate">{proofModal.title}</h4>
              </div>
              <button
                type="button"
                onClick={() => setProofModal(null)}
                className="p-1 rounded-lg hover:bg-white/15 cursor-pointer"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <div className="p-4 bg-[#f8f5ee] flex flex-col items-center space-y-2">
              <img
                src={proofModal.dataUrl}
                alt={proofModal.fileName}
                className="max-h-[60vh] w-auto rounded-xl border border-[#e2d9cc] object-contain"
              />
              <div className="w-full bg-white p-2.5 rounded-xl border border-[#efe8dc] text-[11px] font-mono text-[#5a4138] space-y-0.5">
                <div className="truncate">
                  <strong>Path:</strong> {proofModal.storagePath} ({Math.round(proofModal.sizeBytes / 1024)} KB)
                </div>
                <div className="truncate">
                  <strong>SHA-256:</strong> {proofModal.sha256Hash}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* WhatsApp Direct Pavti Share Modal */}
      {whatsAppShareTarget && (
        <WhatsAppShareModal
          lang={lang}
          mandalConfig={mandalConfig}
          pavti={whatsAppShareTarget.pavti}
          initialPhone={whatsAppShareTarget.phone}
          onClose={() => setWhatsAppShareTarget(null)}
          showToast={showToast}
        />
      )}

      {/* Admin-Only Full Receipt Edit Modal */}
      {isAdmin && editReceiptTarget && (
        <EditReceiptModal
          lang={lang}
          isAdmin={isAdmin}
          mandalConfig={mandalConfig}
          target={editReceiptTarget}
          allVerifiedDonations={verifiedDonations}
          allSubmissions={submissions}
          onClose={() => setEditReceiptTarget(null)}
          onSave={handleSaveEditedReceipt}
        />
      )}

      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed bottom-20 lg:bottom-6 right-4 z-50 bg-[#171c23] text-white px-4 py-3 rounded-xl shadow-lg border border-[#feb300] flex items-center gap-2.5 text-xs font-bold max-w-sm"
        >
          <span className="material-symbols-outlined text-[#feb300] text-[18px]">
            check_circle
          </span>
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
