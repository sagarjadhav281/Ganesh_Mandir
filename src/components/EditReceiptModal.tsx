import React, { useMemo, useState, useEffect } from 'react';
import {
  Language,
  MandalConfig,
  PublicDonation,
  DonationSubmission,
  ReceiptEditTarget,
  ReceiptEditPayload,
  parseDonationPurposes,
  formatDonationPurposeLabel,
} from '../types';
import {
  formatINR,
  amountToWords,
  formatPavtiNumberForLang,
  formatDigitsForLang,
  toAsciiDigits,
  normalizePavtiPrefix,
  getTodayDateInputValue,
} from '../utils/helpers';

interface EditReceiptModalProps {
  lang: Language;
  isAdmin: boolean;
  mandalConfig: MandalConfig;
  target: ReceiptEditTarget;
  allVerifiedDonations: PublicDonation[];
  allSubmissions: DonationSubmission[];
  onClose: () => void;
  onSave: (target: ReceiptEditTarget, payload: ReceiptEditPayload) => Promise<void>;
}

const MIRAVNUK_OPTIONS = [
  {
    id: 'पारंपारिक ढोल-ताशा व ध्वज पथक',
    mr: 'पारंपारिक ढोल-ताशा व ध्वज पथक',
    en: 'Traditional Dhol-Tasha & Dhwaj Pathak',
  },
  {
    id: 'पुष्पवृष्टी रथ व तोफ सोहळा',
    mr: 'पुष्पवृष्टी रथ व तोफ सोहळा',
    en: 'Floral Chariot & Cannon Shower',
  },
  {
    id: 'पारंपारिक बँड पथक व लेझीम',
    mr: 'पारंपारिक बँड पथक व लेझीम',
    en: 'Traditional Brass Band & Lezim',
  },
  {
    id: 'मिरवणूक प्रसाद व पाणी वाटप',
    mr: 'मिरवणूक प्रसाद व पाणी वाटप',
    en: 'Procession Prasad & Water Seva',
  },
];

export const EditReceiptModal: React.FC<EditReceiptModalProps> = ({
  lang,
  isAdmin,
  mandalConfig,
  target,
  allVerifiedDonations,
  allSubmissions,
  onClose,
  onSave,
}) => {
  const pub = target.publicDonation || null;
  const sub = target.submission || null;

  const configuredPurposes = useMemo(
    () => parseDonationPurposes(mandalConfig.donationPurposes),
    [mandalConfig.donationPurposes]
  );

  const initialPurpose =
    (sub?.donationPurpose || pub?.donationPurpose || '').trim() ||
    configuredPurposes[0] ||
    'Ganesh Utsav';

  const purposeOptions = useMemo(() => {
    const list = [...configuredPurposes];
    if (
      initialPurpose &&
      !list.some((p) => p.toLowerCase() === initialPurpose.toLowerCase())
    ) {
      list.push(initialPurpose);
    }
    return list;
  }, [configuredPurposes, initialPurpose]);

  const cashCollectorOptions = useMemo(
    () =>
      (mandalConfig.cashCollectors || '')
        .split(/[,，;\n]+/)
        .map((c) => c.trim())
        .filter(Boolean),
    [mandalConfig.cashCollectors]
  );

  const [pavtiNumber, setPavtiNumber] = useState<string>(() =>
    normalizePavtiPrefix(sub?.pavtiNumber || pub?.pavtiNumber || '')
  );
  const [donorName, setDonorName] = useState<string>(
    () => sub?.donorName || pub?.donorName || ''
  );
  const [address, setAddress] = useState<string>(
    () => sub?.address || pub?.address || ''
  );
  const [phone, setPhone] = useState<string>(() => {
    const raw = (sub?.phone || pub?.phone || '').trim();
    return raw.toUpperCase().startsWith('N/A') ? '' : raw;
  });
  const [gotra, setGotra] = useState<string>(() => sub?.gotra || pub?.gotra || '');
  const [publicDisplayConsent, setPublicDisplayConsent] = useState<boolean>(
    () => sub?.publicDisplayConsent ?? pub?.publicDisplayConsent ?? true
  );
  const [donationPurpose, setDonationPurpose] = useState<string>(initialPurpose);
  const [donationDate, setDonationDate] = useState<string>(
    () => sub?.donationDate || pub?.donationDate || getTodayDateInputValue()
  );
  const [dueDate, setDueDate] = useState<string>(() => sub?.dueDate || '');
  const [donationType, setDonationType] = useState<'monetary' | 'in_kind' | 'combined'>(
    () => sub?.donationType || pub?.donationType || 'monetary'
  );
  const [paymentMode, setPaymentMode] = useState<
    'upi_qr' | 'cash' | 'cheque' | 'in_kind' | 'pledge'
  >(() => sub?.paymentMode || pub?.paymentMode || 'cash');
  const [status, setStatus] = useState<DonationSubmission['status']>(
    () => sub?.status || (pub ? 'verified' : 'pending_verification')
  );

  const [amount, setAmount] = useState<number>(() =>
    Number(sub?.amount ?? pub?.amount ?? 0)
  );
  const [allocPooja, setAllocPooja] = useState<number>(() =>
    Number(sub?.allocPooja ?? pub?.allocPooja ?? 0)
  );
  const [allocPrasad, setAllocPrasad] = useState<number>(() =>
    Number(sub?.allocPrasad ?? pub?.allocPrasad ?? 0)
  );
  const [allocCultural, setAllocCultural] = useState<number>(() =>
    Number(sub?.allocCultural ?? pub?.allocCultural ?? 0)
  );
  const [allocMandap, setAllocMandap] = useState<number>(() =>
    Number(sub?.allocMandap ?? pub?.allocMandap ?? 0)
  );
  const [allocMiravnuk, setAllocMiravnuk] = useState<number>(() =>
    Number(sub?.allocMiravnuk ?? pub?.allocMiravnuk ?? 0)
  );
  const [miravnukSubType, setMiravnukSubType] = useState<string>(
    () => sub?.miravnukSubType || pub?.miravnukSubType || ''
  );

  const [inKindCategory, setInKindCategory] = useState<
    'none' | 'grains' | 'flowers' | 'pooja_silver' | 'other'
  >(() => sub?.inKindCategory || pub?.inKindCategory || 'none');
  const [inKindItemName, setInKindItemName] = useState<string>(
    () => sub?.inKindItemName || pub?.inKindItemName || ''
  );
  const [inKindQuantity, setInKindQuantity] = useState<string>(
    () => sub?.inKindQuantity || pub?.inKindQuantity || ''
  );
  const [inKindEstimatedValue, setInKindEstimatedValue] = useState<number>(() =>
    Number(sub?.inKindEstimatedValue ?? pub?.inKindEstimatedValue ?? 0)
  );

  const [utrReference, setUtrReference] = useState<string>(() => sub?.utrReference || '');
  const [verifiedBy, setVerifiedBy] = useState<string>(
    () => sub?.verifiedBy || pub?.verifiedBy || mandalConfig.treasurerName
  );
  const [adminNote, setAdminNote] = useState<string>(() => sub?.adminNote || '');
  const [editReason, setEditReason] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // Close modal on Escape key
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, isSaving]);

  if (!isAdmin) return null;

  const sevaSum =
    Math.round(
      (allocPooja + allocPrasad + allocCultural + allocMandap + allocMiravnuk) * 100
    ) / 100;
  const amountRounded = Math.round(amount * 100) / 100;
  const isSevaReconciled =
    donationType === 'in_kind' ||
    Math.round(sevaSum * 100) === Math.round(amountRounded * 100);

  const handleTotalAmountChange = (nextAmt: number) => {
    const clean = Math.max(0, Math.round(nextAmt * 100) / 100);
    setAmount(clean);
    if (clean === 0) {
      setAllocPooja(0);
      setAllocPrasad(0);
      setAllocCultural(0);
      setAllocMandap(0);
      setAllocMiravnuk(0);
      return;
    }
    const p1 = Math.round(clean * 0.25);
    const p2 = Math.round(clean * 0.35);
    const p3 = Math.round(clean * 0.1);
    const p4 = Math.round(clean * 0.15);
    const p5 = Math.max(0, Math.round((clean - (p1 + p2 + p3 + p4)) * 100) / 100);
    setAllocPooja(p1);
    setAllocPrasad(p2);
    setAllocCultural(p3);
    setAllocMandap(p4);
    setAllocMiravnuk(p5);
  };

  const updateSevaAllocation = (
    field: 'pooja' | 'prasad' | 'cultural' | 'mandap' | 'miravnuk',
    val: number
  ) => {
    const clean = Math.max(0, Number(val) || 0);
    const nextPooja = field === 'pooja' ? clean : allocPooja;
    const nextPrasad = field === 'prasad' ? clean : allocPrasad;
    const nextCultural = field === 'cultural' ? clean : allocCultural;
    const nextMandap = field === 'mandap' ? clean : allocMandap;
    const nextMiravnuk = field === 'miravnuk' ? clean : allocMiravnuk;

    if (field === 'pooja') setAllocPooja(clean);
    if (field === 'prasad') setAllocPrasad(clean);
    if (field === 'cultural') setAllocCultural(clean);
    if (field === 'mandap') setAllocMandap(clean);
    if (field === 'miravnuk') setAllocMiravnuk(clean);

    const nextSum =
      Math.round(
        (nextPooja + nextPrasad + nextCultural + nextMandap + nextMiravnuk) * 100
      ) / 100;
    setAmount(nextSum);
  };

  const handleDonationTypeChange = (nextType: 'monetary' | 'in_kind' | 'combined') => {
    setDonationType(nextType);
    if (nextType === 'in_kind') {
      setAmount(0);
      setAllocPooja(0);
      setAllocPrasad(0);
      setAllocCultural(0);
      setAllocMandap(0);
      setAllocMiravnuk(0);
      setPaymentMode('in_kind');
      if (inKindCategory === 'none') setInKindCategory('grains');
    } else if (nextType === 'monetary') {
      if (paymentMode === 'in_kind') setPaymentMode('cash');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const canonicalPavti = normalizePavtiPrefix(toAsciiDigits(pavtiNumber).trim()).toUpperCase();
    if (canonicalPavti.length < 3) {
      setErrorMsg(
        lang === 'mr'
          ? 'कृपया वैध पावती क्रमांक प्रविष्ट करा.'
          : 'Please enter a valid Receipt Number.'
      );
      return;
    }

    // Check duplicate receipt number across OTHER records (excluding self)
    const selfPubId = pub?.id || (sub ? `pub_${sub.id}` : '');
    const selfSubId = sub?.id || (pub ? pub.id.replace(/^pub_/, '') : '');
    const dupPub = allVerifiedDonations.find(
      (d) =>
        d.id !== selfPubId &&
        d.id.replace(/^pub_/, '') !== selfSubId &&
        normalizePavtiPrefix(d.pavtiNumber || '').toUpperCase() === canonicalPavti
    );
    const dupSub = allSubmissions.find(
      (s) =>
        s.id !== selfSubId &&
        `pub_${s.id}` !== selfPubId &&
        normalizePavtiPrefix(s.pavtiNumber || '').toUpperCase() === canonicalPavti
    );
    if (dupPub || dupSub) {
      setErrorMsg(
        lang === 'mr'
          ? `पावती क्रमांक #${formatPavtiNumberForLang(canonicalPavti, 'mr')} आधीच दुसऱ्या नोंदीसाठी वापरला आहे.`
          : `Receipt Number #${canonicalPavti} is already assigned to another receipt.`
      );
      return;
    }

    if (donorName.trim().length < 2) {
      setErrorMsg(
        lang === 'mr'
          ? 'कृपया देणगीदाराचे पूर्ण नाव प्रविष्ट करा.'
          : 'Please enter the Donor / Member name.'
      );
      return;
    }

    if (donationType !== 'in_kind' && amountRounded <= 0) {
      setErrorMsg(
        lang === 'mr'
          ? 'कृपया किमान ₹१ रोख / UPI देणगी रक्कम प्रविष्ट करा.'
          : 'Please enter a valid Monetary Amount (at least ₹1).'
      );
      return;
    }

    if (donationType !== 'monetary' && inKindItemName.trim().length < 2) {
      setErrorMsg(
        lang === 'mr'
          ? 'कृपया वस्तू / जिन्नस देणगीचे नाव लिहा.'
          : 'Please enter the In-Kind item name.'
      );
      return;
    }

    if (!isSevaReconciled) {
      setErrorMsg(
        lang === 'mr'
          ? 'सेवा निधी वर्गीकरणाची बेरीज एकूण रकमेइतकी असणे आवश्यक आहे.'
          : 'Service Fund Classification total must match the Monetary Amount.'
      );
      return;
    }

    setIsSaving(true);
    try {
      await onSave(target, {
        pavtiNumber: canonicalPavti,
        donorName: donorName.trim(),
        address: address.trim(),
        phone: toAsciiDigits(phone).trim(),
        gotra: gotra.trim(),
        publicDisplayConsent,
        donationPurpose: donationPurpose.trim() || 'Ganesh Utsav',
        donationDate: donationDate.trim() || getTodayDateInputValue(),
        dueDate: dueDate.trim(),
        donationType,
        paymentMode,
        status,
        amount: donationType === 'in_kind' ? 0 : amountRounded,
        allocPooja: donationType === 'in_kind' ? 0 : allocPooja,
        allocPrasad: donationType === 'in_kind' ? 0 : allocPrasad,
        allocCultural: donationType === 'in_kind' ? 0 : allocCultural,
        allocMandap: donationType === 'in_kind' ? 0 : allocMandap,
        allocMiravnuk: donationType === 'in_kind' ? 0 : allocMiravnuk,
        miravnukSubType: miravnukSubType.trim(),
        inKindItemName: donationType === 'monetary' ? '' : inKindItemName.trim(),
        inKindQuantity: donationType === 'monetary' ? '' : inKindQuantity.trim(),
        inKindEstimatedValue:
          donationType === 'monetary' ? 0 : Math.max(0, Number(inKindEstimatedValue) || 0),
        inKindCategory: donationType === 'monetary' ? 'none' : inKindCategory,
        utrReference: toAsciiDigits(utrReference).trim(),
        verifiedBy: verifiedBy.trim() || mandalConfig.treasurerName,
        adminNote: adminNote.trim(),
        editReason: editReason.trim(),
      });
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : lang === 'mr'
          ? 'पावती अद्यतनित करताना त्रुटी आली.'
          : 'Failed to update receipt.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const formattedPreviewPavti = formatPavtiNumberForLang(pavtiNumber || 'ASVMM-2026', lang);

  return (
    <div
      className="no-print fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-receipt-modal-title"
    >
      <div className="bg-[#FCFBF7] rounded-3xl max-w-4xl w-full max-h-[92vh] flex flex-col border border-[#e4d8c5] shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="bg-gradient-to-r from-[#802a00] via-[#a43700] to-[#cd4700] px-5 sm:px-6 py-4 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider text-[#ffdeac]">
              <span className="material-symbols-outlined text-[16px]">admin_panel_settings</span>
              <span>
                {lang === 'mr'
                  ? 'प्रशासकीय पावती संपादन (केवळ ॲडमिन)'
                  : 'Admin Receipt Editor (Admin Only)'}
              </span>
            </div>
            <h2
              id="edit-receipt-modal-title"
              className="text-lg sm:text-xl font-extrabold truncate mt-0.5"
            >
              {lang === 'mr'
                ? `पावती क्र. #${formattedPreviewPavti} संपादित करा`
                : `Edit Receipt #${formattedPreviewPavti}`}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label={lang === 'mr' ? 'बंद करा' : 'Close'}
            className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto p-5 sm:p-6 space-y-6">
          {errorMsg && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-[#ffdad6] border border-[#ba1a1a]/30 text-[#93000a] text-xs font-bold flex items-center gap-2"
            >
              <span className="material-symbols-outlined text-[18px]">error</span>
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Section 1: Receipt Core Metadata & Payment Status */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-[#efe8dc] space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-[#f1e7da] pb-2">
              <h3 className="text-sm font-extrabold text-[#a43700] flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[18px]">receipt_long</span>
                <span>
                  {lang === 'mr'
                    ? '१. पावती क्रमांक, उद्दिष्ट व पेमेंट स्थिती'
                    : '1. Receipt Number, Purpose & Payment Status'}
                </span>
              </h3>
              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-md bg-[#fff8e1] border border-[#efc982] text-[#802a00]">
                #{formattedPreviewPavti}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              <div>
                <label
                  htmlFor="edit-pavti-number"
                  className="block text-xs font-bold text-[#5a4138] mb-1"
                >
                  {lang === 'mr' ? 'पावती क्रमांक *' : 'Receipt Number *'}
                </label>
                <input
                  id="edit-pavti-number"
                  type="text"
                  required
                  value={pavtiNumber}
                  onChange={(e) => setPavtiNumber(e.target.value)}
                  placeholder="ASVMM-2026-1001"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-[#fcfbf7] font-mono text-sm font-bold text-[#171c23]"
                />
                <div className="text-[11px] text-[#806450] mt-1">
                  {lang === 'mr'
                    ? `मराठी प्रदर्शन: #${formattedPreviewPavti}`
                    : `Formatted Display: #${formattedPreviewPavti}`}
                </div>
              </div>

              <div>
                <label
                  htmlFor="edit-donation-purpose"
                  className="block text-xs font-bold text-[#5a4138] mb-1"
                >
                  {lang === 'mr' ? 'देणगीचे उद्दिष्ट / उत्सव *' : 'Donation Purpose / Festival *'}
                </label>
                <select
                  id="edit-donation-purpose"
                  value={donationPurpose}
                  onChange={(e) => setDonationPurpose(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white text-sm font-bold text-[#171c23]"
                >
                  {purposeOptions.map((purpose) => (
                    <option key={purpose} value={purpose}>
                      {formatDonationPurposeLabel(purpose, lang)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="edit-donation-date"
                  className="block text-xs font-bold text-[#5a4138] mb-1"
                >
                  {lang === 'mr' ? 'देणगी दिनांक / तारीख *' : 'Donation Date *'}
                </label>
                <input
                  id="edit-donation-date"
                  type="date"
                  required
                  value={donationDate}
                  onChange={(e) => setDonationDate(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white text-sm font-semibold text-[#171c23]"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-payment-mode"
                  className="block text-xs font-bold text-[#5a4138] mb-1"
                >
                  {lang === 'mr' ? 'पेमेंट माध्यम *' : 'Payment Mode *'}
                </label>
                <select
                  id="edit-payment-mode"
                  value={paymentMode}
                  onChange={(e) =>
                    setPaymentMode(
                      e.target.value as 'upi_qr' | 'cash' | 'cheque' | 'in_kind' | 'pledge'
                    )
                  }
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white text-sm font-bold text-[#171c23]"
                >
                  <option value="cash">{lang === 'mr' ? 'रोख (Cash)' : 'Cash'}</option>
                  <option value="upi_qr">{lang === 'mr' ? 'UPI QR' : 'UPI QR'}</option>
                  <option value="cheque">{lang === 'mr' ? 'धनादेश (Cheque)' : 'Cheque'}</option>
                  <option value="pledge">
                    {lang === 'mr' ? 'नंतर पैसे द्या / येणे' : 'Pay Later / Pledge'}
                  </option>
                  <option value="in_kind">
                    {lang === 'mr' ? 'वस्तू / जिन्नस दान' : 'In-Kind Material'}
                  </option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="edit-payment-status"
                  className="block text-xs font-bold text-[#5a4138] mb-1"
                >
                  {lang === 'mr' ? 'पेमेंट स्थिती *' : 'Payment Status *'}
                </label>
                <select
                  id="edit-payment-status"
                  value={status}
                  onChange={(e) =>
                    setStatus(e.target.value as DonationSubmission['status'])
                  }
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white text-sm font-bold text-[#171c23]"
                >
                  <option value="verified">
                    {lang === 'mr' ? '✓ प्रमाणित / जमा पूर्ण' : '✓ Verified / Paid'}
                  </option>
                  <option value="pending_verification">
                    {lang === 'mr' ? '⏳ पडताळणी प्रलंबित' : '⏳ Pending Verification'}
                  </option>
                  <option value="clarification_requested">
                    {lang === 'mr' ? '⚠️ स्पष्टीकरण आवश्यक' : '⚠️ Clarification Requested'}
                  </option>
                  <option value="pledged_pending">
                    {lang === 'mr' ? '🤝 कबूल येणे (देय)' : '🤝 Pledged Receivable (Due)'}
                  </option>
                  <option value="pledged_overdue">
                    {lang === 'mr' ? '🔴 मुदत उलटलेले येणे' : '🔴 Overdue Receivable'}
                  </option>
                  <option value="rejected">
                    {lang === 'mr' ? '✕ नाकारले' : '✕ Rejected'}
                  </option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="edit-due-date"
                  className="block text-xs font-bold text-[#5a4138] mb-1"
                >
                  {lang === 'mr' ? 'नियोजित पेमेंट तारीख (येणे असल्यास)' : 'Planned Payment Date (if Pledge)'}
                </label>
                <input
                  id="edit-due-date"
                  type="text"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  placeholder={lang === 'mr' ? 'उदा. २०२६-०९-१५ किंवा आज देय' : 'e.g., 2026-09-15 or Due Today'}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white text-sm text-[#171c23]"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Donor / Member Details */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-[#efe8dc] space-y-4">
            <h3 className="text-sm font-extrabold text-[#a43700] flex items-center gap-1.5 border-b border-[#f1e7da] pb-2">
              <span className="material-symbols-outlined text-[18px]">person</span>
              <span>
                {lang === 'mr'
                  ? '२. देणगीदार / सभासद तपशील'
                  : '2. Donor / Member Details'}
              </span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label
                  htmlFor="edit-donor-name"
                  className="block text-xs font-bold text-[#5a4138] mb-1"
                >
                  {lang === 'mr' ? 'देणगीदाराचे नाव *' : 'Donor / Member Name *'}
                </label>
                <input
                  id="edit-donor-name"
                  type="text"
                  required
                  value={donorName}
                  onChange={(e) => setDonorName(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white text-sm font-semibold text-[#171c23]"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-donor-phone"
                  className="block text-xs font-bold text-[#5a4138] mb-1"
                >
                  {lang === 'mr' ? 'मोबाईल क्रमांक' : 'Mobile Number'}
                </label>
                <input
                  id="edit-donor-phone"
                  type="tel"
                  inputMode="numeric"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder={lang === 'mr' ? '१०-अंकी मोबाईल क्र.' : '10-digit mobile number'}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white font-mono text-sm text-[#171c23]"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="edit-donor-address"
                  className="block text-xs font-bold text-[#5a4138] mb-1"
                >
                  {lang === 'mr' ? 'पत्ता / परिसर' : 'Address / Locality'}
                </label>
                <input
                  id="edit-donor-address"
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white text-sm text-[#171c23]"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-donor-gotra"
                  className="block text-xs font-bold text-[#5a4138] mb-1"
                >
                  {lang === 'mr' ? 'गोत्र / संकल्प' : 'Gotra / Sankalp'}
                </label>
                <input
                  id="edit-donor-gotra"
                  type="text"
                  value={gotra}
                  onChange={(e) => setGotra(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white text-sm text-[#171c23]"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-verified-by"
                  className="block text-xs font-bold text-[#5a4138] mb-1"
                >
                  {lang === 'mr'
                    ? 'प्रमाणित अधिकारी / रोख संकलक'
                    : 'Verified By / Cash Collector'}
                </label>
                <input
                  id="edit-verified-by"
                  type="text"
                  list="edit-receipt-collectors-list"
                  value={verifiedBy}
                  onChange={(e) => setVerifiedBy(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white text-sm text-[#171c23]"
                />
                {cashCollectorOptions.length > 0 && (
                  <datalist id="edit-receipt-collectors-list">
                    {cashCollectorOptions.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                )}
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#5a4138] cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={publicDisplayConsent}
                onChange={(e) => setPublicDisplayConsent(e.target.checked)}
                className="w-4 h-4 accent-[#a43700]"
              />
              <span>
                {lang === 'mr'
                  ? 'सार्वजनिक व्यवहार सारांशात नाव दाखवण्याची संमती'
                  : 'Consent to display donor name in Public Transaction Summary'}
              </span>
            </label>
          </div>

          {/* Section 3: Monetary Amount & Service Fund Classification */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-[#efe8dc] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f1e7da] pb-2">
              <h3 className="text-sm font-extrabold text-[#a43700] flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[18px]">payments</span>
                <span>
                  {lang === 'mr'
                    ? '३. रक्कम व सेवा निधी वर्गीकरण'
                    : '3. Monetary Amount & Service Fund Classification'}
                </span>
              </h3>

              <div className="flex items-center gap-1.5">
                {(
                  [
                    { id: 'monetary', mr: 'रोख / UPI', en: 'Monetary' },
                    { id: 'combined', mr: 'रोख + वस्तू', en: 'Combined' },
                    { id: 'in_kind', mr: 'केवळ वस्तू', en: 'In-Kind Only' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleDonationTypeChange(t.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                      donationType === t.id
                        ? 'bg-[#a43700] text-white border-[#a43700]'
                        : 'bg-[#f8f5ee] text-[#5a4138] border-[#e2d9cc]'
                    }`}
                  >
                    {lang === 'mr' ? t.mr : t.en}
                  </button>
                ))}
              </div>
            </div>

            {donationType !== 'in_kind' && (
              <>
                <div className="p-3.5 rounded-xl bg-[#fff8e1] border border-[#efc982] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex-1">
                    <label
                      htmlFor="edit-monetary-amount"
                      className="block text-xs font-extrabold text-[#802a00] mb-1"
                    >
                      {lang === 'mr' ? 'एकूण देणगी रक्कम (₹) *' : 'Total Monetary Amount (₹) *'}
                    </label>
                    <input
                      id="edit-monetary-amount"
                      type="number"
                      min={1}
                      step="0.01"
                      value={amount}
                      onChange={(e) => handleTotalAmountChange(Number(e.target.value) || 0)}
                      className="w-full sm:w-56 min-h-[42px] px-3 py-2 rounded-xl bg-white border border-[#feb300] font-extrabold text-base tabular-nums text-[#a43700]"
                    />
                  </div>
                  <div className="text-left sm:text-right space-y-0.5">
                    <div className="text-lg font-extrabold text-[#a43700] tabular-nums">
                      {formatINR(amount, lang)}
                    </div>
                    <div className="text-[11px] font-semibold text-[#5a4138]">
                      {amountToWords(amount, lang)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-[#5a4138] mb-1">
                      {lang === 'mr' ? '१. श्रींची पूजा व आरती (₹)' : '1. Pooja & Aarti (₹)'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={allocPooja}
                      onChange={(e) => updateSevaAllocation('pooja', Number(e.target.value) || 0)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-[#fcfbf7] text-sm font-bold text-right tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#5a4138] mb-1">
                      {lang === 'mr'
                        ? '२. महाप्रसाद व अन्नदान (₹)'
                        : '2. Mahaprasad & Annadan (₹)'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={allocPrasad}
                      onChange={(e) => updateSevaAllocation('prasad', Number(e.target.value) || 0)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-[#fcfbf7] text-sm font-bold text-right tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#5a4138] mb-1">
                      {lang === 'mr'
                        ? '३. सांस्कृतिक व स्पर्धा (₹)'
                        : '3. Cultural Events (₹)'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={allocCultural}
                      onChange={(e) =>
                        updateSevaAllocation('cultural', Number(e.target.value) || 0)
                      }
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-[#fcfbf7] text-sm font-bold text-right tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#5a4138] mb-1">
                      {lang === 'mr' ? '४. मंडप व रोषणाई (₹)' : '4. Mandap & Lighting (₹)'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={allocMandap}
                      onChange={(e) => updateSevaAllocation('mandap', Number(e.target.value) || 0)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-[#fcfbf7] text-sm font-bold text-right tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#5a4138] mb-1">
                      {lang === 'mr' ? '५. मिरवणूक सोहळा (₹)' : '5. Visarjan Miravnuk (₹)'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={allocMiravnuk}
                      onChange={(e) =>
                        updateSevaAllocation('miravnuk', Number(e.target.value) || 0)
                      }
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-[#fcfbf7] text-sm font-bold text-right tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#5a4138] mb-1">
                      {lang === 'mr' ? 'मिरवणूक उप-प्रकार' : 'Miravnuk Sub-Type'}
                    </label>
                    <select
                      value={miravnukSubType}
                      onChange={(e) => setMiravnukSubType(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white text-xs font-semibold"
                    >
                      <option value="">{lang === 'mr' ? '— निवडा —' : '— Select —'}</option>
                      {MIRAVNUK_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {lang === 'mr' ? opt.mr : opt.en}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div
                  className={`flex items-center justify-between text-xs font-bold px-3 py-2 rounded-xl border ${
                    isSevaReconciled
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-300 text-amber-900'
                  }`}
                >
                  <span>
                    {lang === 'mr'
                      ? `सेवा वाटप एकूण: ${formatINR(sevaSum, 'mr')} / पावती रक्कम: ${formatINR(
                          amountRounded,
                          'mr'
                        )}`
                      : `Seva Sum: ${formatINR(sevaSum, 'en')} / Total Amount: ${formatINR(
                          amountRounded,
                          'en'
                        )}`}
                  </span>
                  <span>
                    {isSevaReconciled
                      ? lang === 'mr'
                        ? '✓ ताळमेळ अचूक'
                        : '✓ Reconciled'
                      : lang === 'mr'
                      ? '⚠️ बेरीज जुळवा'
                      : '⚠️ Mismatch'}
                  </span>
                </div>
              </>
            )}

            {donationType !== 'monetary' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-[#f1e7da]">
                <div>
                  <label className="block text-[11px] font-bold text-[#5a4138] mb-1">
                    {lang === 'mr' ? 'वस्तू प्रकार' : 'In-Kind Category'}
                  </label>
                  <select
                    value={inKindCategory}
                    onChange={(e) =>
                      setInKindCategory(
                        e.target.value as 'none' | 'grains' | 'flowers' | 'pooja_silver' | 'other'
                      )
                    }
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white text-xs font-bold"
                  >
                    <option value="grains">{lang === 'mr' ? 'धान्य / किराणा' : 'Grains & Food'}</option>
                    <option value="flowers">{lang === 'mr' ? 'फुले / हार' : 'Flowers & Garlands'}</option>
                    <option value="pooja_silver">
                      {lang === 'mr' ? 'पूजा / चांदी साहित्य' : 'Pooja / Silver Items'}
                    </option>
                    <option value="other">{lang === 'mr' ? 'इतर वस्तू' : 'Other Items'}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#5a4138] mb-1">
                    {lang === 'mr' ? 'वस्तूचे नाव *' : 'Item Name *'}
                  </label>
                  <input
                    type="text"
                    value={inKindItemName}
                    onChange={(e) => setInKindItemName(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#5a4138] mb-1">
                    {lang === 'mr' ? 'परिमाण / संख्या' : 'Quantity'}
                  </label>
                  <input
                    type="text"
                    value={inKindQuantity}
                    onChange={(e) => setInKindQuantity(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#5a4138] mb-1">
                    {lang === 'mr' ? 'अंदाजित मूल्य (₹)' : 'Est. Value (₹)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={inKindEstimatedValue}
                    onChange={(e) => setInKindEstimatedValue(Number(e.target.value) || 0)}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white text-sm font-bold text-right tabular-nums"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Section 4: Payment Reference & Audit Note */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-[#efe8dc] space-y-3.5">
            <h3 className="text-sm font-extrabold text-[#a43700] flex items-center gap-1.5 border-b border-[#f1e7da] pb-2">
              <span className="material-symbols-outlined text-[18px]">fact_check</span>
              <span>
                {lang === 'mr'
                  ? '४. पेमेंट संदर्भ व संपादन नोंद'
                  : '4. Payment Reference & Audit Note'}
              </span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label
                  htmlFor="edit-utr-reference"
                  className="block text-xs font-bold text-[#5a4138] mb-1"
                >
                  {lang === 'mr' ? 'UTR / पेमेंट संदर्भ' : 'UTR / Payment Reference'}
                </label>
                <input
                  id="edit-utr-reference"
                  type="text"
                  value={utrReference}
                  onChange={(e) => setUtrReference(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white font-mono text-xs text-[#171c23]"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-admin-note"
                  className="block text-xs font-bold text-[#5a4138] mb-1"
                >
                  {lang === 'mr' ? 'खजिनदार शेरा / टीप' : 'Treasurer Note / Remarks'}
                </label>
                <input
                  id="edit-admin-note"
                  type="text"
                  value={adminNote}
                  onChange={(e) => setAdminNote(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white text-sm text-[#171c23]"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="edit-audit-reason"
                  className="block text-xs font-bold text-[#5a4138] mb-1"
                >
                  {lang === 'mr'
                    ? 'बदलाचे कारण (ऑडिट नोंदीसाठी)'
                    : 'Reason for Edit (recorded in Audit Log)'}
                </label>
                <input
                  id="edit-audit-reason"
                  type="text"
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder={
                    lang === 'mr'
                      ? 'उदा. रक्कम व उत्सव दुरुस्ती / मोबाईल क्रमांक सुधारणा'
                      : 'e.g., Corrected amount and donation purpose / updated phone number'
                  }
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#e2d9cc] bg-white text-sm text-[#171c23]"
                />
              </div>
            </div>
          </div>

          {/* Footer Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#e4d8c5]">
            <div className="text-[11px] font-semibold text-[#5a4138]">
              {lang === 'mr'
                ? `सध्याची पावती रक्कम: ${formatINR(amount, 'mr')} • सर्व डॅशबोर्ड, अहवाल व PDF त्वरित अद्यतनित होतील.`
                : `Current Total: ${formatINR(amount, 'en')} • All dashboards, summaries & PDFs update immediately.`}
            </div>

            <div className="flex items-center gap-2.5 ml-auto">
              <button
                type="button"
                onClick={onClose}
                disabled={isSaving}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-white hover:bg-[#f8f5ee] border border-[#e2d9cc] text-xs font-bold text-[#5a4138] cursor-pointer"
              >
                {lang === 'mr' ? 'रद्द करा' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-gradient-to-r from-[#a43700] to-[#e65100] hover:from-[#802a00] hover:to-[#bf360c] text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-[17px]">
                  {isSaving ? 'progress_activity' : 'save'}
                </span>
                <span>
                  {isSaving
                    ? lang === 'mr'
                      ? 'जतन होत आहे...'
                      : 'Saving...'
                    : lang === 'mr'
                    ? 'बदल जतन करा'
                    : 'Save Receipt Changes'}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
