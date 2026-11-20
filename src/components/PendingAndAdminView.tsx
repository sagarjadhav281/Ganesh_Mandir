import React, { useState, useMemo, useEffect } from 'react';
import {
  Language,
  MandalConfig,
  DonationSubmission,
  PublicDonation,
  AppTab,
  VerifiedUtrLock,
  AuditLogEntry,
  isOfficialUpiConfigured,
  parseDonationPurposes,
  formatDonationPurposeLabel,
} from '../types';
import {
  formatINR,
  getFestivalYearAscii,
  getTodayDateInputValue,
  formatPavtiNumberForLang,
  formatDigitsForLang,
} from '../utils/helpers';

export interface AdminBankVerificationInput {
  bankStatementConfirmed: boolean;
  verifiedAmount: number;
  bankReferenceUtr: string;
  verificationNote?: string;
}

interface PendingQueueProps {
  lang: Language;
  mandalConfig: MandalConfig;
  submissions: DonationSubmission[];
  verifiedUtrs: VerifiedUtrLock[];
  auditLogs: AuditLogEntry[];
  initialPurpose?: string;
  isAdmin: boolean;
  onApproveSubmission: (
    sub: DonationSubmission,
    reason: string,
    bankVerification?: AdminBankVerificationInput
  ) => Promise<void>;
  onPartialPledgePayment: (
    pledge: DonationSubmission,
    paidAmount: number,
    paymentMode: 'cash' | 'upi_qr' | 'cheque',
    note: string
  ) => Promise<void>;
  onRequestClarification: (sub: DonationSubmission, reason: string) => Promise<void>;
  onRejectSubmission: (sub: DonationSubmission, reason: string) => Promise<void>;
  onAddPledgeReceivable: (
    pledge: Omit<DonationSubmission, 'id' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onEditReceipt?: (target: { pavti?: PublicDonation; submission?: DonationSubmission }) => void;
  onViewProof: (proofId: string, label: string) => Promise<void>;
  onNavigate: (tab: AppTab) => void;
  showToast: (msg: string) => void;
}

export function normalizeUtrKey(rawUtr: string): string {
  const cleaned = (rawUtr || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  return cleaned ? `utr_${cleaned.slice(0, 80)}` : '';
}

const PLEDGE_SETTLEMENT_READY = true;

function formatAuditTimestamp(ts: unknown, lang: Language): string {
  if (!ts) return lang === 'mr' ? 'आत्ताच' : 'Just now';
  try {
    if (
      typeof ts === 'object' &&
      ts !== null &&
      'toDate' in ts &&
      typeof (ts as { toDate: () => Date }).toDate === 'function'
    ) {
      return (ts as { toDate: () => Date }).toDate().toLocaleString(lang === 'mr' ? 'mr-IN' : 'en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
    if (typeof ts === 'string' || typeof ts === 'number') {
      return new Date(ts).toLocaleString(lang === 'mr' ? 'mr-IN' : 'en-IN');
    }
  } catch {
    // Fallback
  }
  return lang === 'mr' ? 'नोंदवलेले' : 'Recorded';
}

/**
 * Recreates `pending_pavti` Stitch screen + Complete Admin Manual UPI Verification Dashboard & Audit Trail.
 */
export const PendingQueueView: React.FC<PendingQueueProps> = ({
  lang,
  mandalConfig,
  submissions,
  verifiedUtrs,
  auditLogs,
  initialPurpose,
  isAdmin,
  onApproveSubmission,
  onPartialPledgePayment,
  onRequestClarification,
  onRejectSubmission,
  onAddPledgeReceivable,
  onEditReceipt,
  onViewProof,
  onNavigate,
  showToast,
}) => {
  const [subView, setSubView] = useState<'upi_verification' | 'pledged_yene' | 'audit_history'>(
    'upi_verification'
  );
  const [upiStatusFilter, setUpiStatusFilter] = useState<
    'action_needed' | 'pending_only' | 'clarification' | 'verified' | 'rejected' | 'all'
  >('action_needed');
  const [upiSearch, setUpiSearch] = useState('');
  const [auditFilter, setAuditFilter] = useState<string>('ALL');

  // Per-submission admin verification state: independent bank statement checkbox + verified bank credit amount + verified bank UTR + reason input
  const [bankCheckedMap, setBankCheckedMap] = useState<Record<string, boolean>>({});
  const [verifiedBankAmountMap, setVerifiedBankAmountMap] = useState<Record<string, string>>({});
  const [verifiedBankUtrMap, setVerifiedBankUtrMap] = useState<Record<string, string>>({});
  const [reasonMap, setReasonMap] = useState<Record<string, string>>({});

  const [pledgeFilter, setPledgeFilter] = useState<'all' | 'due_today' | 'overdue'>('all');
  const [showAddPledge, setShowAddPledge] = useState(false);

  // Partial payment state for pledged receivables
  const [partialPledgeId, setPartialPledgeId] = useState<string | null>(null);
  const [partialPaidAmount, setPartialPaidAmount] = useState<number>(1000);
  const [partialPayMode, setPartialPayMode] = useState<'cash' | 'upi_qr' | 'cheque'>('cash');
  const [partialPayNote, setPartialPayNote] = useState<string>('');

  // New Pledge form state
  const donationPurposes = useMemo(
    () => parseDonationPurposes(mandalConfig.donationPurposes),
    [mandalConfig.donationPurposes]
  );
  const [pledgePurpose, setPledgePurpose] = useState<string>(
    () =>
      initialPurpose ||
      parseDonationPurposes(mandalConfig.donationPurposes)[0] ||
      'Ganesh Utsav'
  );
  useEffect(() => {
    if (initialPurpose && donationPurposes.includes(initialPurpose)) {
      setPledgePurpose(initialPurpose);
    }
  }, [initialPurpose, donationPurposes]);
  const [pledgeDonor, setPledgeDonor] = useState('');
  const [pledgeAddress, setPledgeAddress] = useState('');
  const [pledgePhone, setPledgePhone] = useState('');
  const [pledgeAmount, setPledgeAmount] = useState<number>(5001);
  const [pledgeDueDate, setPledgeDueDate] = useState('आज देय (Due Today)');
  const [pledgeStatus, setPledgeStatus] = useState<'pledged_pending' | 'pledged_overdue'>(
    'pledged_pending'
  );
  const [pledgeNote, setPledgeNote] = useState('मंडप रोषणाई व महाप्रसाद प्रायोजक');
  const [isBusyId, setIsBusyId] = useState<string | null>(null);

  // Map of verified UTR keys for instant O(1) duplicate UTR detection
  const verifiedUtrMap = useMemo(() => {
    const map = new Map<string, VerifiedUtrLock>();
    verifiedUtrs.forEach((lock) => {
      map.set(lock.utrKey, lock);
    });
    return map;
  }, [verifiedUtrs]);

  // All UPI submissions (excluding pledged receivables and counter cash entries)
  const allUpiSubmissions = useMemo(
    () =>
      submissions.filter(
        (s) =>
          s.paymentMode === 'upi_qr' ||
          s.status === 'pending_verification' ||
          s.status === 'clarification_requested'
      ),
    [submissions]
  );

  // Count how many times each normalized UTR appears across submissions
  const utrSubmissionCountMap = useMemo(() => {
    const counts = new Map<string, DonationSubmission[]>();
    allUpiSubmissions.forEach((s) => {
      const key = normalizeUtrKey(s.utrReference);
      if (!key) return;
      const existing = counts.get(key) || [];
      existing.push(s);
      counts.set(key, existing);
    });
    return counts;
  }, [allUpiSubmissions]);

  const actionNeededUpiCount = useMemo(
    () =>
      allUpiSubmissions.filter(
        (s) => s.status === 'pending_verification' || s.status === 'clarification_requested'
      ).length,
    [allUpiSubmissions]
  );

  const filteredUpiList = useMemo(() => {
    return allUpiSubmissions.filter((item) => {
      if (upiStatusFilter === 'action_needed') {
        if (item.status !== 'pending_verification' && item.status !== 'clarification_requested') {
          return false;
        }
      } else if (upiStatusFilter === 'pending_only') {
        if (item.status !== 'pending_verification') return false;
      } else if (upiStatusFilter === 'clarification') {
        if (item.status !== 'clarification_requested') return false;
      } else if (upiStatusFilter === 'verified') {
        if (item.status !== 'verified') return false;
      } else if (upiStatusFilter === 'rejected') {
        if (item.status !== 'rejected') return false;
      }

      if (upiSearch.trim()) {
        const q = upiSearch.trim().toLowerCase();
        const matchDonor = item.donorName.toLowerCase().includes(q);
        const matchUtr = item.utrReference.toLowerCase().includes(q);
        const matchPavti = item.pavtiNumber.toLowerCase().includes(q);
        const matchPhone = item.phone.toLowerCase().includes(q);
        if (!matchDonor && !matchUtr && !matchPavti && !matchPhone) return false;
      }
      return true;
    });
  }, [allUpiSubmissions, upiStatusFilter, upiSearch]);

  const pledgedList = useMemo(
    () =>
      submissions.filter(
        (s) => s.status === 'pledged_pending' || s.status === 'pledged_overdue'
      ),
    [submissions]
  );

  const filteredPledges = useMemo(() => {
    if (pledgeFilter === 'due_today') {
      return pledgedList.filter((p) => p.status === 'pledged_pending');
    }
    if (pledgeFilter === 'overdue') {
      return pledgedList.filter((p) => p.status === 'pledged_overdue');
    }
    return pledgedList;
  }, [pledgedList, pledgeFilter]);

  const filteredAuditLogs = useMemo(() => {
    if (auditFilter === 'ALL') return auditLogs;
    return auditLogs.filter((log) => log.action === auditFilter);
  }, [auditLogs, auditFilter]);

  const overdueTotal = useMemo(
    () =>
      pledgedList
        .filter((p) => p.status === 'pledged_overdue')
        .reduce((acc, p) => acc + (p.amount || 0), 0),
    [pledgedList]
  );

  const dueTodayTotal = useMemo(
    () =>
      pledgedList
        .filter((p) => p.status === 'pledged_pending')
        .reduce((acc, p) => acc + (p.amount || 0), 0),
    [pledgedList]
  );

  const getReasonFor = (sub: DonationSubmission): string => {
    if (reasonMap[sub.id] !== undefined) return reasonMap[sub.id];
    return '';
  };

  const setReasonFor = (subId: string, val: string) => {
    setReasonMap((prev) => ({ ...prev, [subId]: val }));
  };

  const toggleBankChecked = (subId: string) => {
    setBankCheckedMap((prev) => ({ ...prev, [subId]: !prev[subId] }));
  };

  const handleCreatePledge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) {
      onNavigate('admin');
      return;
    }
    if (pledgeDonor.trim().length < 2 || pledgeAddress.trim().length < 2) {
      showToast(lang === 'mr' ? 'कृपया नाव व पत्ता पूर्ण भरा.' : 'Please enter name and address.');
      return;
    }
    setIsBusyId('creating_pledge');
    try {
      const yearAscii = getFestivalYearAscii(mandalConfig.festivalYear);
      const yeneNum = `ASVMM-${yearAscii}-YENE-${Math.floor(100 + Math.random() * 900)}`;
      const cleanPledgeAmt = Math.max(1, Math.round(Number(pledgeAmount) || 0));
      const pPooja = Math.round(cleanPledgeAmt * 0.3);
      const pPrasad = Math.round(cleanPledgeAmt * 0.4);
      const pMandap = Math.max(0, cleanPledgeAmt - pPooja - pPrasad);
      await onAddPledgeReceivable({
        pavtiNumber: yeneNum,
        donorName: pledgeDonor.trim(),
        address: pledgeAddress.trim(),
        phone: pledgePhone.trim() || 'N/A-PLEDGE',
        gotra: '',
        donationPurpose: pledgePurpose || donationPurposes[0] || 'Ganesh Utsav',
        donationDate: getTodayDateInputValue(),
        donationType: 'monetary',
        paymentMode: 'pledge',
        amount: cleanPledgeAmt,
        allocPooja: pPooja,
        allocPrasad: pPrasad,
        allocCultural: 0,
        allocMandap: pMandap,
        allocMiravnuk: 0,
        miravnukSubType: '',
        inKindItemName: '',
        inKindQuantity: '',
        inKindEstimatedValue: 0,
        inKindCategory: 'none',
        utrReference: 'PLEDGED-RECEIVABLE',
        proofId: '',
        trackingTokenHash: '',
        status: pledgeStatus,
        dueDate: pledgeDueDate.trim() || 'आज देय',
        adminNote: pledgeNote.trim(),
        verifiedBy: '',
      });
      setPledgeDonor('');
      setPledgeAddress('');
      setShowAddPledge(false);
      showToast(
        lang === 'mr'
          ? `प्रलंबित येणे पावती #${yeneNum} नोंदवली गेली!`
          : `Pledged receivable #${yeneNum} added!`
      );
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : lang === 'mr'
          ? 'येणे पावती नोंदवताना त्रुटी आली.'
          : 'Failed to record pledged receivable.'
      );
    } finally {
      setIsBusyId(null);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-6">
      {/* Top Header & Sub-View Toggle */}
      <div className="bg-white rounded-2xl p-5 md:p-6 border border-[#efe8dc] shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold text-[#a43700]">
            <span className="material-symbols-outlined text-[18px]">fact_check</span>
            <span>
              {lang === 'mr'
                ? 'खजिनदार बँक पडताळणी, प्रलंबित येणे व संपूर्ण ऑडिट इतिहास'
                : 'Treasurer Bank Verification Queue, Pledged Receivables & Complete Audit History'}
            </span>
          </div>
          <h2 className="text-2xl font-extrabold text-[#171c23] mt-0.5">
            {lang === 'mr'
              ? 'UPI पेमेंट पडताळणी कक्ष व ऑडिट नोंदवही'
              : 'Manual UPI Payment Verification & Audit Dashboard'}
          </h2>
          <p className="text-xs text-[#5a4138]">
            {lang === 'mr'
              ? 'मंडळाच्या बँक/UPI खात्यात प्रत्यक्षात जमा तपासून पावती मंजूर करा, स्पष्टीकरण मागवा किंवा कारणासह नाकारा.'
              : 'Independently verify actual bank/UPI credits before approving, requesting clarification, or rejecting with a recorded reason.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#f8f5ee] rounded-xl border border-[#e4d8c5]">
          <button
            type="button"
            onClick={() => setSubView('upi_verification')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              subView === 'upi_verification'
                ? 'bg-[#e65100] text-white'
                : 'text-[#5a4138] hover:text-[#171c23]'
            }`}
          >
            {lang === 'mr'
              ? `१. UPI पडताळणी (${actionNeededUpiCount})`
              : `1. UPI Verification (${actionNeededUpiCount})`}
          </button>
          <button
            type="button"
            onClick={() => setSubView('pledged_yene')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              subView === 'pledged_yene'
                ? 'bg-[#e65100] text-white'
                : 'text-[#5a4138] hover:text-[#171c23]'
            }`}
          >
            {lang === 'mr'
              ? `२. प्रलंबित येणे (${pledgedList.length})`
              : `2. Pledged Receivables (${pledgedList.length})`}
          </button>
          <button
            type="button"
            onClick={() => setSubView('audit_history')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              subView === 'audit_history'
                ? 'bg-[#e65100] text-white'
                : 'text-[#5a4138] hover:text-[#171c23]'
            }`}
          >
            {lang === 'mr'
              ? `३. ऑडिट इतिहास (${auditLogs.length})`
              : `3. Audit History (${auditLogs.length})`}
          </button>
        </div>
      </div>

      {!isAdmin && (
        <div className="bg-[#fff8e1] border-2 border-[#feb300] rounded-2xl p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-sm font-extrabold text-[#281900] flex items-center gap-2">
              <span className="material-symbols-outlined text-[#a43700]">admin_panel_settings</span>
              <span>
                {lang === 'mr'
                  ? 'पुढील पडताळणी आणि मंजुरीसाठी सुरक्षित प्रशासकीय लॉगिन आवश्यक आहे'
                  : 'Authorized Administrator Sign-In Required for Verification'}
              </span>
            </div>
            <p className="text-xs text-[#5a4138]">
              {lang === 'mr'
                ? 'गोपनीयता आणि सुरक्षिततेसाठी भाविकांचे बँक स्क्रीनशॉट व मोबाईल क्रमांक केवळ अधिकृत खजिनदारांनाच लॉगिननंतर दिसतात.'
                : 'For donor privacy and zero-trust security, banking screenshots and phone numbers are restricted to authenticated Mandal administrators.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('admin')}
            className="px-5 py-2.5 rounded-full bg-[#a43700] hover:bg-[#802a00] text-white text-xs font-bold shrink-0 cursor-pointer"
          >
            {lang === 'mr' ? 'प्रशासकीय लॉगिन करा' : 'Sign In as Administrator'}
          </button>
        </div>
      )}

      {subView === 'upi_verification' ? (
        /* 1. UPI Screenshot Verification Queue */
        <div className="space-y-4">
          {/* Summary Metrics & Filter Bar */}
          <div className="bg-white rounded-2xl p-4 border border-[#efe8dc] space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  {
                    id: 'action_needed',
                    mr: `कृती आवश्यक (${actionNeededUpiCount})`,
                    en: `Action Needed (${actionNeededUpiCount})`,
                  },
                  {
                    id: 'pending_only',
                    mr: `पडताळणी प्रलंबित (${
                      allUpiSubmissions.filter((s) => s.status === 'pending_verification').length
                    })`,
                    en: `Pending (${
                      allUpiSubmissions.filter((s) => s.status === 'pending_verification').length
                    })`,
                  },
                  {
                    id: 'clarification',
                    mr: `स्पष्टीकरण मागवले (${
                      allUpiSubmissions.filter((s) => s.status === 'clarification_requested').length
                    })`,
                    en: `Clarification (${
                      allUpiSubmissions.filter((s) => s.status === 'clarification_requested').length
                    })`,
                  },
                  {
                    id: 'verified',
                    mr: `प्रमाणित (${
                      allUpiSubmissions.filter((s) => s.status === 'verified').length
                    })`,
                    en: `Verified (${
                      allUpiSubmissions.filter((s) => s.status === 'verified').length
                    })`,
                  },
                  {
                    id: 'rejected',
                    mr: `नाकारलेले (${
                      allUpiSubmissions.filter((s) => s.status === 'rejected').length
                    })`,
                    en: `Rejected (${
                      allUpiSubmissions.filter((s) => s.status === 'rejected').length
                    })`,
                  },
                  {
                    id: 'all',
                    mr: `सर्व (${allUpiSubmissions.length})`,
                    en: `All (${allUpiSubmissions.length})`,
                  },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() =>
                      setUpiStatusFilter(
                        f.id as
                          | 'action_needed'
                          | 'pending_only'
                          | 'clarification'
                          | 'verified'
                          | 'rejected'
                          | 'all'
                      )
                    }
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                      upiStatusFilter === f.id
                        ? 'bg-[#a43700] text-white'
                        : 'bg-[#f8f5ee] text-[#5a4138] hover:text-[#171c23]'
                    }`}
                  >
                    {lang === 'mr' ? f.mr : f.en}
                  </button>
                ))}
              </div>

              <div className="relative md:w-72">
                <input
                  type="text"
                  value={upiSearch}
                  onChange={(e) => setUpiSearch(e.target.value)}
                  placeholder={
                    lang === 'mr'
                      ? 'नाव, UTR क्र. किंवा पावती शोधा...'
                      : 'Search donor, UTR, or Pavti...'
                  }
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#e2d9cc] bg-[#fcfbf7] text-xs focus:outline-none focus:border-[#e65100]"
                />
                <span className="material-symbols-outlined text-[16px] text-[#5a4138] absolute left-3 top-2.5">
                  search
                </span>
              </div>
            </div>

            {/* Mandatory Bank Reconciliation Protocol Notice */}
            <div className="p-3 rounded-xl bg-[#fff8e1] border border-[#ffb300] text-xs text-[#281900] flex items-start gap-2.5">
              <span className="material-symbols-outlined text-[18px] text-[#a43700] shrink-0 mt-0.5">
                account_balance
              </span>
              <div>
                <strong>
                  {lang === 'mr'
                    ? 'खजिनदार बँक पडताळणी नियम:'
                    : 'Mandatory Independent Bank Verification Protocol:'}
                </strong>{' '}
                {lang === 'mr'
                  ? `कोणतीही UPI नोंद मंजूर करण्यापूर्वी मंडळाच्या अधिकृत बँक / UPI स्टेटमेंटमध्ये (${mandalConfig.upiId}) १२-अंकी बँक UTR संदर्भ आणि रक्कम प्रत्यक्षात जमा झाल्याची खात्री करा. डुप्लिकेट UTR किंवा एकदा मंजूर झालेली पावती पुन्हा मंजूर करता येत नाही.`
                  : `Before approving, independently verify the 12-digit bank UTR and credited amount in the Mandal's bank/UPI statement (${mandalConfig.upiId}). Duplicate bank UTR approvals and receipts remain blocked.`}
              </div>
            </div>
          </div>

          {filteredUpiList.length === 0 ? (
            <div className="bg-white rounded-2xl p-8 border border-[#efe8dc] text-center space-y-2">
              <span className="material-symbols-outlined text-[40px] text-emerald-600">
                task_alt
              </span>
              <h3 className="font-bold text-base text-[#171c23]">
                {lang === 'mr'
                  ? 'या फिल्टरमध्ये कोणतीही UPI पडताळणी नोंद नाही'
                  : 'No UPI Submissions Match This Filter'}
              </h3>
              <p className="text-xs text-[#5a4138]">
                {lang === 'mr'
                  ? 'जेव्हा एखादा भाविक UPI QR ने पेमेंट करून स्क्रीनशॉट अपलोड करेल, तेव्हा तो येथे पडताळणीसाठी दिसेल.'
                  : 'When a devotee uploads a UPI payment screenshot and UTR reference, it appears here for bank reconciliation.'}
              </p>
            </div>
          ) : (
            filteredUpiList.map((item) => {
              const bankReferenceCandidate = verifiedBankUtrMap[item.id] !== undefined
                ? verifiedBankUtrMap[item.id] : item.utrReference;
              const utrKey = /^[0-9]{12}$/.test(bankReferenceCandidate.trim())
                ? normalizeUtrKey(bankReferenceCandidate) : '';
              const existingUtrLock = utrKey ? verifiedUtrMap.get(utrKey) : undefined;
              const isLockedByAnotherSubmission = Boolean(
                existingUtrLock && existingUtrLock.submissionId !== item.id
              );
              const matchingUtrSubmissions =
                (utrKey ? utrSubmissionCountMap.get(utrKey) : []) || [];
              const hasDuplicateSubmissionsWithSameUtr = matchingUtrSubmissions.length > 1;
              const isAlreadyVerified = item.status === 'verified';
              const requiresBankCheck = item.paymentMode === 'upi_qr';
              const isBankChecked = !requiresBankCheck || Boolean(bankCheckedMap[item.id]);
              const currentReason = getReasonFor(item);

              return (
                <div
                  key={item.id}
                  className={`bg-white rounded-2xl p-5 border-2 shadow-xs space-y-4 ${
                    isLockedByAnotherSubmission
                      ? 'border-[#ba1a1a] bg-[#ffdad6]/10'
                      : item.status === 'verified'
                      ? 'border-emerald-600/60'
                      : item.status === 'clarification_requested'
                      ? 'border-amber-600'
                      : item.status === 'rejected'
                      ? 'border-neutral-300 opacity-85'
                      : 'border-[#feb300]'
                  }`}
                >
                  {/* Top Row: Status, Pavti/Tracking Code, UTR Reference, Amount */}
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    <div className="space-y-2 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-xs font-extrabold ${
                            item.status === 'verified'
                              ? 'text-emerald-700'
                              : item.status === 'rejected'
                              ? 'text-[#ba1a1a]'
                              : item.status === 'clarification_requested'
                              ? 'text-amber-800'
                              : 'text-[#802a00]'
                          }`}
                        >
                          {item.status === 'verified'
                            ? lang === 'mr'
                              ? '✓ प्रमाणित व पावती जारी'
                              : '✓ Verified & Pavti Issued'
                            : item.status === 'rejected'
                            ? lang === 'mr'
                              ? '✕ नाकारले'
                              : '✕ Rejected'
                            : item.status === 'clarification_requested'
                            ? lang === 'mr'
                              ? '⚠️ स्पष्टीकरण मागवले'
                              : '⚠️ Clarification Requested'
                            : lang === 'mr'
                            ? '⏳ बँक पडताळणी प्रलंबित'
                            : '⏳ Pending Bank Verification'}
                        </span>
                        <span className="text-neutral-300">•</span>
                        <span className="font-mono text-xs font-bold text-[#5a4138]">
                          #{formatPavtiNumberForLang(item.pavtiNumber, lang)}
                        </span>
                        <span className="text-neutral-300">•</span>
                        <span className="text-xs font-mono font-bold text-[#a43700] bg-[#fff8e1] px-2.5 py-0.5 rounded border border-[#ffb300]">
                          {lang === 'mr'
                            ? `पेमेंट संदर्भ: ${formatDigitsForLang(item.utrReference || 'दिलेला नाही', 'mr')}`
                            : `Payment reference: ${formatDigitsForLang(item.utrReference || 'Not provided', 'en')}`}
                        </span>
                      </div>

                      <h4 className="text-lg font-extrabold text-[#171c23]">{item.donorName}</h4>
                      <p className="text-xs text-[#5a4138]">
                        {item.address} • {formatDigitsForLang(item.phone, lang)}
                      </p>

                      {/* Seva Allocation Breakdown */}
                      <div className="text-xs text-[#5a4138] bg-[#fcfbf7] p-2.5 rounded-xl border border-[#efe8dc]">
                        <strong>{lang === 'mr' ? 'सेवा वाटप:' : 'Seva Allocation:'}</strong>{' '}
                        {lang === 'mr' ? 'पूजा' : 'Pooja'} {formatINR(item.allocPooja, lang)} ·{' '}
                        {lang === 'mr' ? 'प्रसाद' : 'Prasad'} {formatINR(item.allocPrasad, lang)} ·{' '}
                        {lang === 'mr' ? 'सांस्कृतिक' : 'Cultural'}{' '}
                        {formatINR(item.allocCultural, lang)} ·{' '}
                        {lang === 'mr' ? 'मंडप' : 'Mandap'} {formatINR(item.allocMandap, lang)} ·{' '}
                        {lang === 'mr' ? 'मिरवणूक' : 'Miravnuk'}{' '}
                        {formatINR(item.allocMiravnuk, lang)}
                        {item.miravnukSubType ? ` (${item.miravnukSubType})` : ''}
                      </div>

                      {/* Duplicate UTR Lock Warning Banner */}
                      {isLockedByAnotherSubmission && existingUtrLock && (
                        <div className="p-3 rounded-xl bg-[#ffdad6] border border-[#ba1a1a] text-[#93000a] text-xs font-bold flex items-start gap-2">
                          <span className="material-symbols-outlined text-[18px] shrink-0">
                            gpp_bad
                          </span>
                          <div>
                            {lang === 'mr'
                              ? `⚠️ डुप्लिकेट UTR प्रतिबंधित: हा UTR (${bankReferenceCandidate}) यापूर्वीच पावती क्र. #${existingUtrLock.pavtiNumber} (${existingUtrLock.donorName}) साठी मंजूर झाला आहे. दुबार पावती रोखण्यासाठी मंजुरी लॉक केली आहे.`
                              : `⚠️ DUPLICATE UTR BLOCKED: This UTR (${bankReferenceCandidate}) was already approved under Pavti #${existingUtrLock.pavtiNumber} (${existingUtrLock.donorName}). Duplicate approval is locked.`}
                          </div>
                        </div>
                      )}

                      {!isLockedByAnotherSubmission && hasDuplicateSubmissionsWithSameUtr && (
                        <div className="p-2.5 rounded-xl bg-amber-100 border border-amber-500 text-amber-950 text-xs font-bold flex items-center gap-2">
                          <span className="material-symbols-outlined text-[18px]">warning</span>
                          <span>
                            {lang === 'mr'
                              ? `सूचना: हाच UTR क्रमांक (${item.utrReference}) एकूण ${matchingUtrSubmissions.length} नोंदींमध्ये वापरला गेला आहे. कृपया बँक स्टेटमेंट काळजीपूर्वक तपासा.`
                              : `Warning: This UTR (${item.utrReference}) appears in ${matchingUtrSubmissions.length} submissions. Verify carefully before approving one.`}
                          </span>
                        </div>
                      )}

                      {/* Recorded Admin Note / Reason */}
                      {item.adminNote && (
                        <div className="text-xs text-[#802a00] bg-[#f8f5ee] px-3 py-2 rounded-xl border border-[#e4d8c5] flex items-start justify-between gap-2">
                          <div>
                            <strong>
                              {lang === 'mr'
                                ? 'नोंदवलेले कारण / खजिनदार शेरा:'
                                : 'Recorded Reason / Treasurer Note:'}
                            </strong>{' '}
                            {item.adminNote}
                          </div>
                          {item.verifiedBy && (
                            <span className="text-[11px] text-[#5a4138] shrink-0">
                              — {item.verifiedBy}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Right Column: Amount & Screenshot Inspection */}
                    <div className="flex flex-row lg:flex-col items-center lg:items-end justify-between gap-3 shrink-0">
                      <div className="text-left lg:text-right">
                        <div className="text-xs text-[#5a4138]">
                          {lang === 'mr' ? 'सादर केलेली रक्कम' : 'Submitted Amount'}
                        </div>
                        <div className="text-2xl font-extrabold tabular-nums text-[#a43700]">
                          {formatINR(item.amount, lang)}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {isAdmin && onEditReceipt && (
                          <button
                            type="button"
                            onClick={() => onEditReceipt({ submission: item })}
                            className="px-3.5 py-2 rounded-xl bg-[#fff0d6] hover:bg-[#ffe4b5] border border-[#efc982] text-xs font-extrabold text-[#802a00] flex items-center gap-1.5 cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[16px]">edit</span>
                            <span>{lang === 'mr' ? 'पावती संपादित करा' : 'Edit Receipt'}</span>
                          </button>
                        )}
                        {item.proofId ? (
                          <button
                            type="button"
                            onClick={() =>
                              onViewProof(
                                item.proofId,
                                `${item.donorName} • ${formatINR(item.amount, lang)} (UTR: ${
                                  item.utrReference
                                })`
                              )
                            }
                            className="px-4 py-2 rounded-xl bg-[#f8f5ee] hover:bg-[#ffdbcf] border border-[#e2d9cc] text-xs font-bold text-[#802a00] flex items-center gap-1.5 cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[17px]">receipt</span>
                            <span>
                              {lang === 'mr'
                                ? 'पेमेंट स्क्रीनशॉट तपासा'
                                : 'Inspect Uploaded Screenshot'}
                            </span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-[#5a4138] italic">
                            {lang === 'mr' ? 'स्क्रीनशॉट जोडलेला नाही' : 'No screenshot attached'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Admin Verification Controls (Shown for non-verified items when admin is signed in) */}
                  {isAdmin && !isAlreadyVerified && (
                    <div className="pt-3 border-t border-[#efe8dc] space-y-3">
                      {/* UPI needs bank reconciliation; cash needs collector receipt confirmation. */}
                      {requiresBankCheck ? <div className="p-3.5 rounded-xl bg-[#fcfbf7] border border-[#e2d9cc] space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] font-bold text-[#5a4138] mb-1">
                              {lang === 'mr'
                                ? 'बँक स्टेटमेंटमधील प्रत्यक्ष जमा रक्कम (₹) *'
                                : 'Verified Bank Statement Credit Amount (₹) *'}
                            </label>
                            <input
                              type="number"
                              min={1}
                              value={
                                verifiedBankAmountMap[item.id] !== undefined
                                  ? verifiedBankAmountMap[item.id]
                                  : String(item.amount)
                              }
                              onChange={(e) =>
                                setVerifiedBankAmountMap((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value,
                                }))
                              }
                              disabled={isLockedByAnotherSubmission}
                              className="w-full px-3 py-1.5 rounded-lg border border-[#e2d9cc] bg-white text-xs font-extrabold text-[#171c23]"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold text-[#5a4138] mb-1">
                              {lang === 'mr'
                                ? 'बँक स्टेटमेंटमधील UTR क्र. *'
                                : 'Verified Bank Statement UTR Reference *'}
                            </label>
                            <input
                              type="text"
                              value={
                                verifiedBankUtrMap[item.id] !== undefined
                                  ? verifiedBankUtrMap[item.id]
                                  : item.utrReference
                              }
                              onChange={(e) => {
                                setVerifiedBankUtrMap((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value,
                                }));
                                setBankCheckedMap((prev) => ({ ...prev, [item.id]: false }));
                              }}
                              className="w-full px-3 py-1.5 rounded-lg border border-[#e2d9cc] bg-white text-xs font-mono font-bold text-[#a43700]"
                            />
                          </div>
                        </div>

                        <label className="flex items-start gap-2.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={isBankChecked}
                            onChange={() => toggleBankChecked(item.id)}
                            disabled={isLockedByAnotherSubmission}
                            className="mt-0.5 w-4 h-4 accent-emerald-600 rounded cursor-pointer"
                          />
                          <span className="text-xs font-bold text-[#171c23]">
                            {lang === 'mr'
                              ? `मी मंडळाच्या अधिकृत बँक / UPI खात्यात (${mandalConfig.upiId}) UTR क्र. ${bankReferenceCandidate} आणि रक्कम ${formatINR(
                                  item.amount,
                                  lang
                                )} प्रत्यक्षात जमा झाल्याची स्वतंत्र पडताळणी केली आहे.`
                              : `I have independently verified in the Mandal's bank/UPI account (${mandalConfig.upiId}) that UTR ${bankReferenceCandidate} for ${formatINR(
                                  item.amount,
                                  lang
                                )} was actually received.`}
                          </span>
                        </label>
                      </div> : <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-300 text-xs font-bold text-emerald-950">{lang === 'mr' ? 'मंजूर करण्यापूर्वी संबंधित सदस्याकडे ही रोख रक्कम प्रत्यक्षात जमा झाल्याची खात्री करा. निवडलेल्या सदस्याचे नाव वरील संदर्भात आणि शेऱ्यात दिले आहे.' : 'Confirm that the named collector physically received this cash before approving it. The collector selected by the donor is shown in the payment reference and note above.'}</div>}

                      {/* Step 2: Recorded Reason Input + Preset Chips */}
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="text-xs font-bold text-[#5a4138]">
                            {lang === 'mr'
                              ? 'पडताळणी कारण / शेरा नोंदवा *'
                              : 'Record Verification Reason / Note (Required for Audit Trail) *'}
                          </label>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {[
                              {
                                mr: '✓ बँक स्टेटमेंटमध्ये UTR व रक्कम जुळली',
                                en: '✓ Bank statement UTR & amount matched',
                              },
                              {
                                mr: '⚠️ स्क्रीनशॉट अस्पष्ट आहे / UTR दिसत नाही',
                                en: '⚠️ Screenshot unclear / UTR not visible',
                              },
                              {
                                mr: '⚠️ बँक खात्यात अद्याप रक्कम जमा दिसत नाही',
                                en: '⚠️ Credit not yet reflected in bank statement',
                              },
                              {
                                mr: '✕ बँक स्टेटमेंटमध्ये UTR आढळला नाही / चुकीचा संदर्भ',
                                en: '✕ UTR not found in bank statement',
                              },
                            ].map((preset) => (
                              <button
                                key={preset.en}
                                type="button"
                                onClick={() =>
                                  setReasonFor(item.id, lang === 'mr' ? preset.mr : preset.en)
                                }
                                className="px-2 py-1 rounded-md bg-[#f8f5ee] hover:bg-[#ffdbcf] border border-[#e4d8c5] text-[11px] font-semibold text-[#802a00] cursor-pointer"
                              >
                                {lang === 'mr' ? preset.mr : preset.en}
                              </button>
                            ))}
                          </div>
                        </div>

                        <input
                          type="text"
                          value={currentReason}
                          onChange={(e) => setReasonFor(item.id, e.target.value)}
                          placeholder={
                            lang === 'mr'
                              ? 'उदा. SBI बँक स्टेटमेंट दि. आज रोजी UTR 5241... तपासून मंजूर / किंवा स्पष्टीकरणाचे कारण लिहा'
                              : 'Enter verification note, clarification question, or rejection reason...'
                          }
                          className="w-full px-3.5 py-2 rounded-xl border border-[#e2d9cc] bg-white text-xs focus:outline-none focus:border-[#e65100]"
                        />
                      </div>

                      {/* Step 3: Three Action Buttons (Approve, Request Clarification, Reject) */}
                      <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                        {/* Request Clarification Button */}
                        <button
                          type="button"
                          disabled={isBusyId === item.id}
                          onClick={async () => {
                            const reasonToRecord =
                              currentReason.trim() ||
                              (lang === 'mr'
                                ? 'कृपया स्पष्ट UTR क्रमांक व पूर्ण बँक स्क्रीनशॉट पुन्हा तपासा.'
                                : 'Please provide a clearer screenshot showing the 12-digit UTR number.');
                            setIsBusyId(item.id);
                            try {
                              await onRequestClarification(item, reasonToRecord);
                            } finally {
                              setIsBusyId(null);
                            }
                          }}
                          className="px-3.5 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 border border-amber-500 text-amber-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-[16px]">help_center</span>
                          <span>
                            {lang === 'mr'
                              ? 'स्पष्टीकरण मागवा'
                              : 'Request Clarification'}
                          </span>
                        </button>

                        {/* Reject Button */}
                        <button
                          type="button"
                          disabled={isBusyId === item.id}
                          onClick={async () => {
                            const reasonToRecord =
                              currentReason.trim() ||
                              (lang === 'mr'
                                ? 'बँक स्टेटमेंटमध्ये UTR आढळला नाही'
                                : 'UTR reference not matched in Mandal bank statement');
                            setIsBusyId(item.id);
                            try {
                              await onRejectSubmission(item, reasonToRecord);
                            } finally {
                              setIsBusyId(null);
                            }
                          }}
                          className="px-3.5 py-2 rounded-xl border border-[#ba1a1a]/50 text-[#ba1a1a] hover:bg-[#ffdad6] text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-[16px]">cancel</span>
                          <span>{lang === 'mr' ? 'नाकारा' : 'Reject'}</span>
                        </button>

                        {/* Approve & Issue Official Digital Pavti Button */}
                        <button
                          type="button"
                          disabled={
                            isBusyId === item.id ||
                            !isBankChecked ||
                            isLockedByAnotherSubmission
                          }
                          onClick={async () => {
                            if (requiresBankCheck && !isBankChecked) {
                              showToast(
                                lang === 'mr'
                                  ? 'कृपया प्रथम बँक खात्यात रक्कम जमा झाल्याची पुष्टी करणारा चेकबॉक्स निवडा.'
                                  : 'Please check the independent bank statement verification box first.'
                              );
                              return;
                            }
                            const confirmedAmt = Number(
                              verifiedBankAmountMap[item.id] !== undefined
                                ? verifiedBankAmountMap[item.id]
                                : item.amount
                            );
                            const confirmedUtr = String(
                              verifiedBankUtrMap[item.id] !== undefined
                                ? verifiedBankUtrMap[item.id]
                                : item.utrReference
                            ).trim();
                            const reasonToRecord =
                              currentReason.trim() ||
                              (lang === 'mr'
                                ? `बँक/UPI खात्यात UTR (${confirmedUtr}) व रक्कम ₹${confirmedAmt} तपासून पावती मंजूर केली`
                                : `Verified UTR (${confirmedUtr}) & ₹${confirmedAmt} in Mandal bank/UPI statement`);
                            setIsBusyId(item.id);
                            try {
                              await onApproveSubmission(item, reasonToRecord, {
                                bankStatementConfirmed: isBankChecked,
                                verifiedAmount: confirmedAmt,
                                bankReferenceUtr: confirmedUtr,
                                verificationNote: reasonToRecord,
                              });
                            } finally {
                              setIsBusyId(null);
                            }
                          }}
                          className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-45"
                        >
                          <span className="material-symbols-outlined text-[16px]">verified</span>
                          <span>
                            {isBusyId === item.id
                              ? lang === 'mr'
                                ? 'मंजूर होत आहे...'
                                : 'Approving...'
                              : lang === 'mr'
                              ? 'मंजूर करा व अधिकृत पावती द्या'
                              : 'Approve & Issue Official Pavti'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      ) : subView === 'pledged_yene' ? (
        /* 2. Pledged Receivables (`pending_pavti` Stitch screen) */
        <div className="space-y-5">
          {/* Top Metrics Strip from pending_pavti/code.html */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white p-4 rounded-2xl border border-[#efe8dc] flex items-center justify-between">
              <div>
                <div className="text-xs font-bold text-[#5a4138]">
                  {lang === 'mr' ? 'आज वसुली नियोजित' : 'Scheduled Due Today'}
                </div>
                <div className="text-2xl font-extrabold tabular-nums text-[#a43700] mt-1">
                  {formatINR(dueTodayTotal, lang)}
                </div>
              </div>
              <span className="material-symbols-outlined text-[28px] text-[#a43700]">schedule</span>
            </div>

            <div className="bg-[#ffdad6]/40 p-4 rounded-2xl border border-[#ba1a1a]/30 flex items-center justify-between">
              <div>
                <div className="text-xs font-bold text-[#93000a]">
                  {lang === 'mr' ? 'मुदत उलटलेली' : 'Overdue Pledges'}
                </div>
                <div className="text-2xl font-extrabold tabular-nums text-[#93000a] mt-1">
                  {formatINR(overdueTotal, lang)}
                </div>
              </div>
              <span className="material-symbols-outlined text-[28px] text-[#ba1a1a]">warning</span>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-[#efe8dc] flex items-center justify-between">
              <div>
                <div className="text-xs font-bold text-[#5a4138]">
                  {lang === 'mr' ? 'नवीन येणे पावती नोंदवा' : 'Record New Pledge'}
                </div>
                <p className="text-[11px] text-[#5a4138] mt-0.5">
                  {lang === 'mr' ? 'व्यापारी किंवा प्रायोजक कबूल रक्कम' : 'Sponsor / Shopkeeper pledge'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddPledge(!showAddPledge)}
                className="px-4 py-2 rounded-full bg-[#e65100] text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">add_circle</span>
                <span>{lang === 'mr' ? 'येणे जोडा' : 'Add Pledge'}</span>
              </button>
            </div>
          </div>

          {showAddPledge && (
            <form
              onSubmit={handleCreatePledge}
              className="bg-white rounded-2xl p-5 border-2 border-[#e65100] space-y-4"
            >
              <h4 className="font-bold text-sm text-[#171c23]">
                {lang === 'mr'
                  ? 'नवीन कबूल केलेली येणे पावती नोंदवा'
                  : 'Record New Pledged Vargani Receivable'}
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  value={pledgeDonor}
                  onChange={(e) => setPledgeDonor(e.target.value)}
                  placeholder={
                    lang === 'mr'
                      ? 'उदा. श्री. विलासराव कदम (व्यापारी मंडळ)'
                      : 'e.g., Shri Vilasrao Kadam (Merchants Assoc.)'
                  }
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#e2d9cc] text-sm"
                />
                <input
                  type="text"
                  required
                  value={pledgeAddress}
                  onChange={(e) => setPledgeAddress(e.target.value)}
                  placeholder={
                    lang === 'mr' ? 'गाळा क्र. १२, मेन मार्केट' : 'Shop No. 12, Main Market'
                  }
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#e2d9cc] text-sm"
                />
                <input
                  type="tel"
                  inputMode="numeric"
                  value={pledgePhone}
                  onChange={(e) => setPledgePhone(e.target.value)}
                  placeholder="+91 98200 12345"
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#e2d9cc] text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="number"
                  required
                  min={1}
                  value={pledgeAmount}
                  onChange={(e) => setPledgeAmount(Number(e.target.value) || 0)}
                  placeholder={lang === 'mr' ? 'कबूल रक्कम (₹)' : 'Pledged Amount (₹)'}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#e2d9cc] font-bold text-sm"
                />
                <input
                  type="text"
                  value={pledgeDueDate}
                  onChange={(e) => setPledgeDueDate(e.target.value)}
                  placeholder={
                    lang === 'mr' ? 'देय तारीख (उदा. आज देय)' : 'Due Date (e.g., Due Today)'
                  }
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#e2d9cc] text-sm"
                />
                <select
                  value={pledgeStatus}
                  onChange={(e) =>
                    setPledgeStatus(e.target.value as 'pledged_pending' | 'pledged_overdue')
                  }
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#e2d9cc] bg-white text-sm font-semibold"
                >
                  <option value="pledged_pending">
                    {lang === 'mr' ? 'आज देय / प्रलंबित' : 'Due Today / Pending'}
                  </option>
                  <option value="pledged_overdue">
                    {lang === 'mr' ? 'मुदत उलटलेली' : 'Overdue Receivable'}
                  </option>
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  value={pledgePurpose}
                  onChange={(e) => setPledgePurpose(e.target.value)}
                  aria-label={lang === 'mr' ? 'देणगीचे उद्दिष्ट / उत्सव' : 'Donation Purpose / Festival'}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#e2d9cc] bg-white text-sm font-semibold"
                >
                  {donationPurposes.map((purpose) => (
                    <option key={purpose} value={purpose}>
                      {formatDonationPurposeLabel(purpose, lang)}
                    </option>
                  ))}
                </select>
                <div className="flex justify-between items-center gap-3">
                  <input
                    type="text"
                    value={pledgeNote}
                    onChange={(e) => setPledgeNote(e.target.value)}
                    placeholder={lang === 'mr' ? 'प्रायोजक तपशील' : 'Sponsorship / Seva Note'}
                    className="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl border border-[#e2d9cc] text-sm"
                  />
                  <button
                    type="submit"
                    disabled={!isAdmin || isBusyId === 'creating_pledge'}
                    className="min-h-[44px] px-5 py-2 rounded-full bg-[#e65100] text-white text-xs font-bold cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {lang === 'mr' ? 'येणे नोंदवा' : 'Save Pledge'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Filter Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: 'all', labelMr: `सर्व येणे (${pledgedList.length})`, labelEn: `All Pledges (${pledgedList.length})` },
              { id: 'due_today', labelMr: 'आज देय', labelEn: 'Due Today' },
              { id: 'overdue', labelMr: 'मुदत संपलेले', labelEn: 'Overdue' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setPledgeFilter(f.id as 'all' | 'due_today' | 'overdue')}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  pledgeFilter === f.id
                    ? 'bg-[#e65100] text-white'
                    : 'bg-white border border-[#e2d9cc] text-[#5a4138]'
                }`}
              >
                {lang === 'mr' ? f.labelMr : f.labelEn}
              </button>
            ))}
          </div>

          {/* Pledged Receivables Cards matching pending_pavti/code.html + Partial Installment Collection */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredPledges.map((pledge) => {
              const isOverdue = pledge.status === 'pledged_overdue';
              const isPartialOpen = partialPledgeId === pledge.id;

              return (
                <div
                  key={pledge.id}
                  className="bg-white rounded-2xl p-5 border border-[#efe8dc] shadow-xs space-y-3 flex flex-col justify-between"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-[#5a4138]">
                        #{formatPavtiNumberForLang(pledge.pavtiNumber, lang)}
                      </span>
                      <span
                        className={`text-xs font-extrabold ${
                          isOverdue ? 'text-[#ba1a1a]' : 'text-[#a43700]'
                        }`}
                      >
                        {isOverdue
                          ? `⚠️ ${formatDigitsForLang(
                              pledge.dueDate || (lang === 'mr' ? 'मुदत उलटली' : 'Overdue'),
                              lang
                            )}`
                          : `⏳ ${formatDigitsForLang(
                              pledge.dueDate || (lang === 'mr' ? 'आज देय' : 'Due Today'),
                              lang
                            )}`}
                      </span>
                    </div>

                    <h4 className="font-extrabold text-base text-[#171c23]">{pledge.donorName}</h4>
                    <div className="text-xs text-[#5a4138] flex items-center gap-1">
                      <span className="material-symbols-outlined text-[15px]">location_on</span>
                      <span>{pledge.address}</span>
                    </div>
                    {pledge.adminNote && (
                      <div className="text-xs text-[#802a00] font-medium">
                        🎉 {pledge.adminNote}
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t border-[#efe8dc] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="text-[11px] text-[#5a4138]">
                          {lang === 'mr'
                            ? 'शिल्लक कबूल येणे'
                            : 'Remaining Pledged Balance'}
                        </div>
                        <div className="text-xl font-extrabold tabular-nums text-[#171c23]">
                          {formatINR(pledge.amount, lang)}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {isAdmin && onEditReceipt && (
                          <button
                            type="button"
                            onClick={() => onEditReceipt({ submission: pledge })}
                            className="min-h-[40px] px-3 py-2 rounded-xl bg-[#fff0d6] hover:bg-[#ffe4b5] border border-[#efc982] text-xs font-extrabold text-[#802a00] flex items-center gap-1 cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[15px]">edit</span>
                            <span>{lang === 'mr' ? 'संपादित करा' : 'Edit'}</span>
                          </button>
                        )}
                        {PLEDGE_SETTLEMENT_READY && pledge.amount > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              if (isPartialOpen) {
                                setPartialPledgeId(null);
                              } else {
                                setPartialPledgeId(pledge.id);
                                setPartialPaidAmount(
                                  Math.max(100, Math.round(pledge.amount / 2))
                                );
                                setPartialPayMode('cash');
                                setPartialPayNote('');
                              }
                            }}
                            className="min-h-[40px] px-3 py-2 rounded-xl bg-[#fff8e1] hover:bg-[#ffdeac] border border-[#feb300] text-xs font-bold text-[#802a00] cursor-pointer"
                          >
                            {lang === 'mr' ? 'आंशिक / हप्ता जमा' : 'Partial Payment'}
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={!isAdmin || isBusyId === pledge.id}
                          onClick={async () => {
                            setIsBusyId(pledge.id);
                            try {
                              await onApproveSubmission(
                                pledge,
                                lang === 'mr'
                                  ? 'कबूल केलेली संपूर्ण येणे रक्कम प्रत्यक्ष वसूल होऊन पावती जारी केली'
                                  : 'Full pledged receivable collected and verified'
                              );
                            } finally {
                              setIsBusyId(null);
                            }
                          }}
                          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#e65100] hover:bg-[#bf360c] text-white text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-[15px]">payments</span>
                          <span>
                            {lang === 'mr' ? 'पूर्ण जमा करा' : 'Settle Full'}
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Inline Partial Payment Recording Form */}
                    {!PLEDGE_SETTLEMENT_READY && (
                      <p className="text-xs text-[#802a00]">
                        {lang === 'mr'
                          ? 'येणे वसुलीची पावती सुरक्षित पडताळणी प्रक्रिया तयार झाल्यावर उपलब्ध होईल.'
                          : 'Pledge settlement receipts will be available after the clearance-safe workflow is ready.'}
                      </p>
                    )}
                    {PLEDGE_SETTLEMENT_READY && isPartialOpen && (
                      <div className="p-3.5 rounded-xl bg-[#fcfbf7] border-2 border-[#feb300] space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-extrabold text-[#802a00]">
                            {lang === 'mr'
                              ? `आंशिक हप्ता वसुली (एकूण येणे: ${formatINR(pledge.amount, lang)})`
                              : `Record Partial Installment (Total Due: ${formatINR(
                                  pledge.amount,
                                  lang
                                )})`}
                          </span>
                          <span className="text-[11px] font-bold text-emerald-700">
                            {lang === 'mr'
                              ? `उर्वरित येणे: ${formatINR(
                                  Math.max(0, pledge.amount - partialPaidAmount),
                                  lang
                                )}`
                              : `New Balance: ${formatINR(
                                  Math.max(0, pledge.amount - partialPaidAmount),
                                  lang
                                )}`}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-bold text-[#5a4138] mb-1">
                              {lang === 'mr'
                                ? 'आज जमा झालेली रक्कम (₹) *'
                                : 'Installment Amount Received (₹) *'}
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={pledge.amount - 1}
                              value={partialPaidAmount}
                              onChange={(e) =>
                                setPartialPaidAmount(
                                  Math.min(
                                    pledge.amount - 1,
                                    Math.max(1, Number(e.target.value) || 0)
                                  )
                                )
                              }
                              className="w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-white border border-[#e2d9cc] text-xs font-extrabold"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-bold text-[#5a4138] mb-1">
                              {lang === 'mr' ? 'पेमेंट माध्यम' : 'Payment Mode'}
                            </label>
                            <select
                              value={partialPayMode}
                              onChange={(e) =>
                                setPartialPayMode(
                                  e.target.value as 'cash' | 'upi_qr' | 'cheque'
                                )
                              }
                              className="w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-white border border-[#e2d9cc] text-xs font-semibold"
                            >
                              <option value="cash">
                                {lang === 'mr' ? 'रोख' : 'Counter Cash'}
                              </option>
                            </select>
                          </div>
                        </div>

                        <input
                          type="text"
                          value={partialPayNote}
                          onChange={(e) => setPartialPayNote(e.target.value)}
                          placeholder={
                            lang === 'mr'
                              ? 'हप्त्याचा तपशील / UTR किंवा धनादेश क्र. (ऐच्छिक)'
                              : 'Installment note / UTR or Cheque ref...'
                          }
                          className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#e2d9cc] text-xs"
                        />

                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setPartialPledgeId(null)}
                            className="px-3 py-1.5 rounded-lg bg-neutral-200 text-xs font-bold text-[#171c23] cursor-pointer"
                          >
                            {lang === 'mr' ? 'रद्द करा' : 'Cancel'}
                          </button>
                          <button
                            type="button"
                            disabled={
                              !isAdmin ||
                              isBusyId === pledge.id ||
                              partialPaidAmount <= 0 ||
                              partialPaidAmount >= pledge.amount
                            }
                            onClick={async () => {
                              setIsBusyId(pledge.id);
                              try {
                                await onPartialPledgePayment(
                                  pledge,
                                  partialPaidAmount,
                                  partialPayMode,
                                  partialPayNote
                                );
                                setPartialPledgeId(null);
                              } finally {
                                setIsBusyId(null);
                              }
                            }}
                            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            {lang === 'mr'
                              ? `₹${partialPaidAmount} ची स्वतंत्र पावती जारी करा`
                              : `Issue ₹${partialPaidAmount} Pavti & Reduce Balance`}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* 3. Complete Immutable Audit History (`/auditLogs`) */
        <div className="space-y-4">
          <div className="bg-white rounded-2xl p-4 border border-[#efe8dc] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-sm text-[#171c23] flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[18px] text-[#a43700]">
                  history_edu
                </span>
                <span>
                  {lang === 'mr'
                    ? 'अपरिवर्तनीय प्रशासकीय ऑडिट नोंदवही'
                    : 'Immutable Administrative Verification Audit Log'}
                </span>
              </h3>
              <p className="text-xs text-[#5a4138]">
                {lang === 'mr'
                  ? 'प्रत्येक मंजुरी, आंशिक हप्ता, नकार आणि स्पष्टीकरण विनंतीची कारण व वेळेसह कायमस्वरूपी नोंद येथे जतन होते.'
                  : 'Every approval, partial pledge installment, rejection, and clarification request is permanently recorded.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'ALL', mr: 'सर्व कृती', en: 'All Actions' },
                { id: 'APPROVE_PAYMENT', mr: 'मंजूर', en: 'Approved' },
                {
                  id: 'PARTIAL_PLEDGE_PAYMENT',
                  mr: 'आंशिक हप्ता',
                  en: 'Partial Pledge',
                },
                {
                  id: 'REQUEST_CLARIFICATION',
                  mr: 'स्पष्टीकरण',
                  en: 'Clarification',
                },
                { id: 'REJECT_PAYMENT', mr: 'नाकारलेले', en: 'Rejected' },
                { id: 'RECORD_COUNTER_PAVTI', mr: 'काउंटर पावती', en: 'Counter Pavti' },
                { id: 'EDIT_RECEIPT', mr: 'पावती संपादन', en: 'Receipt Edited' },
                { id: 'RECORD_EXPENSE', mr: 'खर्च नोंद', en: 'Expense Recorded' },
              ].map((af) => (
                <button
                  key={af.id}
                  type="button"
                  onClick={() => setAuditFilter(af.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    auditFilter === af.id
                      ? 'bg-[#a43700] text-white'
                      : 'bg-[#f8f5ee] text-[#5a4138]'
                  }`}
                >
                  {lang === 'mr' ? af.mr : af.en}
                </button>
              ))}
            </div>
          </div>

          {filteredAuditLogs.length === 0 ? (
            <div className="bg-white rounded-2xl p-8 border border-[#efe8dc] text-center space-y-2">
              <span className="material-symbols-outlined text-[38px] text-[#a43700]">
                policy
              </span>
              <h4 className="font-bold text-base text-[#171c23]">
                {lang === 'mr'
                  ? 'अद्याप कोणतीही ऑडिट नोंद उपलब्ध नाही'
                  : 'No Audit History Entries Recorded Yet'}
              </h4>
              <p className="text-xs text-[#5a4138]">
                {lang === 'mr'
                  ? 'जेव्हा खजिनदार एखादी पावती मंजूर करतील, स्पष्टीकरण मागवतील किंवा नाकारतील, तेव्हा त्याची संपूर्ण नोंद येथे दिसेल.'
                  : 'Whenever an administrator approves, requests clarification, or rejects a payment, an immutable record appears here.'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredAuditLogs.map((log) => {
                const isApprove =
                  log.action === 'APPROVE_PAYMENT' ||
                  log.action === 'RECORD_COUNTER_PAVTI' ||
                  log.action === 'SETTLE_PLEDGE' ||
                  log.action === 'PARTIAL_PLEDGE_PAYMENT' ||
                  log.action === 'RECORD_EXPENSE' ||
                  log.action === 'UPDATE_EXPENSE_STATUS';
                const isReject = log.action === 'REJECT_PAYMENT';
                const isEdit = log.action === 'EDIT_RECEIPT';
                return (
                  <div
                    key={log.id}
                    className="bg-white rounded-2xl p-4 border border-[#efe8dc] shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`font-extrabold ${
                            isApprove
                              ? 'text-emerald-700'
                              : isReject
                              ? 'text-[#ba1a1a]'
                              : isEdit
                              ? 'text-[#802a00]'
                              : 'text-amber-800'
                          }`}
                        >
                          {log.action === 'APPROVE_PAYMENT'
                            ? lang === 'mr'
                              ? '✓ UPI पेमेंट मंजूर'
                              : '✓ UPI PAYMENT APPROVED'
                            : log.action === 'PARTIAL_PLEDGE_PAYMENT'
                            ? lang === 'mr'
                              ? '✓ आंशिक येणे हप्ता जमा'
                              : '✓ PARTIAL PLEDGE INSTALLMENT'
                            : log.action === 'REQUEST_CLARIFICATION'
                            ? lang === 'mr'
                              ? '⚠️ स्पष्टीकरण मागवले'
                              : '⚠️ CLARIFICATION REQUESTED'
                            : log.action === 'REJECT_PAYMENT'
                            ? lang === 'mr'
                              ? '✕ पेमेंट नाकारले'
                              : '✕ PAYMENT REJECTED'
                            : log.action === 'SETTLE_PLEDGE'
                            ? lang === 'mr'
                              ? '✓ येणे पावती पूर्ण जमा'
                              : '✓ PLEDGE SETTLED IN FULL'
                            : log.action === 'RECORD_EXPENSE'
                            ? lang === 'mr'
                              ? '✓ उत्सव खर्च व्हाउचर नोंद'
                              : '✓ EXPENSE VOUCHER RECORDED'
                            : log.action === 'UPDATE_EXPENSE_STATUS'
                            ? lang === 'mr'
                              ? '✓ खर्च व्हाउचर स्थिती अद्ययावत'
                              : '✓ EXPENSE STATUS UPDATED'
                            : log.action === 'EDIT_RECEIPT'
                            ? lang === 'mr'
                              ? '✎ पावती तपशील संपादित'
                              : '✎ RECEIPT EDITED BY ADMIN'
                            : lang === 'mr'
                            ? '✓ प्रत्यक्ष काउंटर पावती'
                            : '✓ COUNTER PAVTI RECORDED'}
                        </span>
                        <span className="text-neutral-300">•</span>
                        <span className="font-mono font-bold text-[#171c23]">
                          #{formatPavtiNumberForLang(log.pavtiNumber, lang)}
                        </span>
                        <span className="text-neutral-300">•</span>
                        <span className="font-mono text-[#a43700] font-semibold">
                          UTR: {formatDigitsForLang(log.utrReference, lang)}
                        </span>
                        <span className="text-neutral-300">•</span>
                        <span className="text-[#5a4138]">
                          {log.previousStatus} → <strong>{log.newStatus}</strong>
                        </span>
                      </div>

                      <div className="text-sm font-bold text-[#171c23]">
                        {log.donorName} —{' '}
                        <span className="text-[#a43700] tabular-nums">
                          {formatINR(log.amount, lang)}
                        </span>
                      </div>

                      <div className="text-xs text-[#5a4138] bg-[#fcfbf7] px-3 py-1.5 rounded-lg border border-[#efe8dc]">
                        <strong>{lang === 'mr' ? 'नोंदवलेले कारण:' : 'Recorded Reason:'}</strong>{' '}
                        {log.reason}
                      </div>
                    </div>

                    <div className="text-left md:text-right text-xs text-[#5a4138] shrink-0 space-y-0.5">
                      <div className="font-bold text-[#171c23]">{log.actorName}</div>
                      <div className="font-mono text-[11px]">{log.actorEmail}</div>
                      <div className="text-[11px] text-[#802a00] font-medium">
                        {formatAuditTimestamp(log.createdAt, lang)}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
