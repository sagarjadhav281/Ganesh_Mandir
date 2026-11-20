import React, { useState, useMemo, useEffect } from 'react';
import { doc, getDoc, onSnapshot, db } from '../postgresClient';
import { toPaise } from '../utils/money';
import {
  Language,
  MandalConfig,
  DonationSubmission,
  DonationTracking,
  PublicDonation,
  AppTab,
  isOfficialUpiConfigured,
  parseDonationPurposes,
  formatDonationPurposeLabel,
  matchesDonationPurpose,
  extractRecordYear,
  matchesYearFilter,
} from '../types';
import {
  formatINR,
  amountToWords,
  generateQrMatrix,
  compressImageFile,
  computeTrackingTokenHash,
  getFestivalYearAscii,
  getTodayDateInputValue,
  formatPavtiNumberForLang,
  formatDigitsForLang,
} from '../utils/helpers';

interface DonateFlowProps {
  lang: Language;
  mandalConfig: MandalConfig;
  initialSeva?: {
    pooja: number;
    prasad: number;
    cultural: number;
    mandap: number;
    miravnuk: number;
    miravnukSubType?: string;
  } | null;
  onSevaAllocationChange?: (seva: {
    pooja: number;
    prasad: number;
    cultural: number;
    mandap: number;
    miravnuk: number;
    miravnukSubType?: string;
  }) => void;
  initialPurpose?: string;
  isAdmin?: boolean;
  onSaveMandalConfig?: (config: MandalConfig) => Promise<void>;
  onSubmitUpiDonation: (
    submission: Omit<DonationSubmission, 'id' | 'createdAt' | 'updatedAt'>,
    screenshotProof: {
      dataUrl: string;
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      fileName: string;
    }
  ) => Promise<DonationSubmission>;
  onSubmitOfflineDonation: (
    submission: Omit<DonationSubmission, 'id' | 'createdAt' | 'updatedAt'>
  ) => Promise<DonationSubmission>;
  recentSubmission: DonationSubmission | null;
  onNavigate: (tab: AppTab) => void;
  showToast: (msg: string) => void;
}

const MIRAVNUK_SUB_OPTIONS = [
  {
    id: 'पारंपारिक ढोल-ताशा व ध्वज पथक',
    mr: 'पारंपारिक ढोल-ताशा व ध्वज पथक',
    en: 'Traditional Dhol-Tasha & Dhwaj Pathak',
    tagMr: 'सर्वात लोकप्रिय सेवा',
    tagEn: 'Most Popular Seva',
  },
  {
    id: 'पुष्पवृष्टी रथ व तोफ सोहळा',
    mr: 'पुष्पवृष्टी रथ व तोफ सोहळा',
    en: 'Floral Chariot & Cannon Shower',
    tagMr: 'विशेष आकर्षण',
    tagEn: 'Special Attraction',
  },
  {
    id: 'पारंपारिक बँड पथक व लेझीम',
    mr: 'पारंपारिक बँड पथक व लेझीम',
    en: 'Traditional Brass Band & Lezim',
    tagMr: 'पारंपारिक',
    tagEn: 'Traditional',
  },
  {
    id: 'मिरवणूक प्रसाद व पाणी वाटप',
    mr: 'मिरवणूक प्रसाद व पाणी वाटप',
    en: 'Procession Prasad & Water Seva',
    tagMr: 'भक्त सेवा',
    tagEn: 'Devotee Refreshment',
  },
];

const QUICK_AMOUNT_PRESETS = [
  { total: 501, pooja: 101, prasad: 150, cultural: 50, mandap: 100, miravnuk: 100 },
  { total: 1101, pooja: 251, prasad: 350, cultural: 100, mandap: 200, miravnuk: 200 },
  { total: 2101, pooja: 501, prasad: 600, cultural: 200, mandap: 400, miravnuk: 400 },
  { total: 5001, pooja: 1101, prasad: 1500, cultural: 400, mandap: 1000, miravnuk: 1000 },
];

/**
 * Recreates `ganesh_vargani` Stitch screen (`ganesh_vargani/code.html`):
 * - 100% Devotee Choice Custom Seva Allocation across 5 categories
 * - Miravnuk Sub-Selection radio group
 * - Official Mandal Manual UPI QR Code + Mobile UPI Quick-Pay Suite (Copy UPI ID, Copy Amount, Save QR Image, Open UPI App / GPay / PhonePe / Paytm / BHIM)
 * - Mandatory payment screenshot and optional app transaction reference
 * - Zero automatic payment gateway (No Razorpay); submission stays `pending_verification` until Admin verifies real bank credit
 */
export const DonateFlowView: React.FC<DonateFlowProps> = ({
  lang,
  mandalConfig,
  initialSeva,
  onSevaAllocationChange,
  initialPurpose,
  isAdmin,
  onSaveMandalConfig,
  onSubmitUpiDonation,
  onSubmitOfflineDonation,
  onNavigate,
  showToast,
}) => {
  // Devotee Details
  const [donorName, setDonorName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [gotra, setGotra] = useState('');
  const [donationDate, setDonationDate] = useState<string>(() => getTodayDateInputValue());

  const donationPurposes = useMemo(
    () => parseDonationPurposes(mandalConfig.donationPurposes),
    [mandalConfig.donationPurposes]
  );
  const [donationPurpose, setDonationPurpose] = useState<string>(
    () =>
      initialPurpose ||
      parseDonationPurposes(mandalConfig.donationPurposes)[0] ||
      'Ganesh Utsav'
  );
  const [showManagePurposes, setShowManagePurposes] = useState(false);
  const [newPurposeInput, setNewPurposeInput] = useState('');
  const [isSavingPurposes, setIsSavingPurposes] = useState(false);

  useEffect(() => {
    if (initialPurpose && donationPurposes.includes(initialPurpose)) {
      setDonationPurpose(initialPurpose);
    }
  }, [initialPurpose, donationPurposes]);

  useEffect(() => {
    if (donationPurposes.length > 0 && !donationPurposes.includes(donationPurpose)) {
      setDonationPurpose(donationPurposes[0]);
    }
  }, [donationPurposes, donationPurpose]);

  const handleSavePurposesList = async (nextList: string[]) => {
    if (!onSaveMandalConfig || isSavingPurposes) return;
    if (nextList.length === 0) {
      showToast(
        lang === 'mr'
          ? 'किमान एक देणगीचे उद्दिष्ट असणे आवश्यक आहे.'
          : 'At least one Donate For purpose is required.'
      );
      return;
    }
    setIsSavingPurposes(true);
    try {
      await onSaveMandalConfig({
        ...mandalConfig,
        donationPurposes: nextList.join(', '),
      });
      showToast(
        lang === 'mr'
          ? 'देणगीचे उद्दिष्ट यादी अद्ययावत झाली!'
          : 'Donate For purposes updated!'
      );
    } finally {
      setIsSavingPurposes(false);
    }
  };

  // 5-Part Seva Allocation (100% Devotee Choice)
  const initialTotalAmount = initialSeva
    ? initialSeva.pooja +
      initialSeva.prasad +
      initialSeva.cultural +
      initialSeva.mandap +
      initialSeva.miravnuk
    : 1502;
  const [amount, setAmount] = useState<number>(initialTotalAmount);
  const [allocPooja, setAllocPooja] = useState<number>(initialSeva?.pooja ?? 251);
  const [allocPrasad, setAllocPrasad] = useState<number>(initialSeva?.prasad ?? 501);
  const [allocCultural, setAllocCultural] = useState<number>(initialSeva?.cultural ?? 100);
  const [allocMandap, setAllocMandap] = useState<number>(initialSeva?.mandap ?? 250);
  const [allocMiravnuk, setAllocMiravnuk] = useState<number>(initialSeva?.miravnuk ?? 400);
  const [miravnukSubType, setMiravnukSubType] = useState<string>(
    initialSeva?.miravnukSubType || MIRAVNUK_SUB_OPTIONS[0].id
  );

  const syncSevaToParent = (next: {
    pooja: number;
    prasad: number;
    cultural: number;
    mandap: number;
    miravnuk: number;
    miravnukSubType?: string;
  }) => {
    onSevaAllocationChange?.({
      ...next,
      miravnukSubType: next.miravnukSubType ?? miravnukSubType,
    });
  };

  // Sync planned Seva if passed from Overview planner or Rokh Pavti page
  useEffect(() => {
    if (initialSeva) {
      const nextSum =
        initialSeva.pooja +
        initialSeva.prasad +
        initialSeva.cultural +
        initialSeva.mandap +
        initialSeva.miravnuk;
      setAmount(nextSum);
      setAllocPooja(initialSeva.pooja);
      setAllocPrasad(initialSeva.prasad);
      setAllocCultural(initialSeva.cultural);
      setAllocMandap(initialSeva.mandap);
      setAllocMiravnuk(initialSeva.miravnuk);
      if (initialSeva.miravnukSubType) {
        setMiravnukSubType(initialSeva.miravnukSubType);
      }
    }
  }, [initialSeva]);

  const handleMonetaryTotalChange = (newAmt: number) => {
    const clean = Math.max(0, Math.round(newAmt));
    setAmount(clean);
    const p1 = Math.round(clean * 0.25);
    const p2 = Math.round(clean * 0.35);
    const p3 = Math.round(clean * 0.1);
    const p4 = Math.round(clean * 0.15);
    const p5 = Math.max(0, clean - (p1 + p2 + p3 + p4));
    setAllocPooja(p1);
    setAllocPrasad(p2);
    setAllocCultural(p3);
    setAllocMandap(p4);
    setAllocMiravnuk(p5);
    syncSevaToParent({ pooja: p1, prasad: p2, cultural: p3, mandap: p4, miravnuk: p5 });
    setErrorMsg(null);
  };

  // Manual UPI Verification Proof
  const [utrReference, setUtrReference] = useState('');
  const [screenshotFile, setScreenshotFile] = useState<{
    dataUrl: string;
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    fileName: string;
  } | null>(null);
  const [isCompressingImage, setIsCompressingImage] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);

  // Mobile UPI helper states
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [copiedAmount, setCopiedAmount] = useState(false);

  const isLiveUpiConfigured = isOfficialUpiConfigured(mandalConfig.upiId);
  const activeUpiId = isLiveUpiConfigured ? mandalConfig.upiId : '';

  const totalAmount = useMemo(
    () => {
      const parts = [allocPooja, allocPrasad, allocCultural, allocMandap, allocMiravnuk].map((value) => toPaise(value, 0));
      return parts.every((part) => part !== null)
        ? parts.reduce<number>((sum, part) => sum + (part ?? 0), 0) / 100
        : NaN;
    },
    [allocPooja, allocPrasad, allocCultural, allocMandap, allocMiravnuk]
  );

  const upiUri = useMemo(() => {
    if (!activeUpiId || toPaise(totalAmount) === null) return '';
    const encodedName = encodeURIComponent(mandalConfig.mandalNameEn);
    const note = encodeURIComponent(`Ganeshotsav ${mandalConfig.festivalYear} Vargani`);
    return `upi://pay?pa=${encodeURIComponent(
      activeUpiId
    )}&pn=${encodedName}&am=${totalAmount.toFixed(2)}&cu=INR&tn=${note}`;
  }, [mandalConfig, activeUpiId, totalAmount]);

  const qrMatrix = useMemo(
    () => generateQrMatrix(upiUri || 'UNCONFIGURED-MANDAL-UPI', 25),
    [upiUri]
  );

  // Validation helpers
  const cleanPhoneDigits = useMemo(() => phone.replace(/\D/g, ''), [phone]);

  const isNameValid = donorName.trim().length >= 2;
  const isAddressValid = address.trim().length >= 2;
  const isPhoneValid = cleanPhoneDigits.length >= 10 && cleanPhoneDigits.length <= 13;
  const isDonationDateValid = donationDate.trim().length > 0;
  const isAmountValid =
    toPaise(amount) !== null &&
    toPaise(totalAmount) !== null &&
    [allocPooja, allocPrasad, allocCultural, allocMandap, allocMiravnuk].every(
      (value) => toPaise(value, 0) !== null
    );
  const displayAmount = isAmountValid ? formatINR(totalAmount, lang) : lang === 'mr' ? 'रक्कम तपासा' : 'Check amounts';
  const isScreenshotValid = Boolean(screenshotFile);

  const applyPreset = (preset: (typeof QUICK_AMOUNT_PRESETS)[0]) => {
    setAmount(preset.total);
    setAllocPooja(preset.pooja);
    setAllocPrasad(preset.prasad);
    setAllocCultural(preset.cultural);
    setAllocMandap(preset.mandap);
    setAllocMiravnuk(preset.miravnuk);
    syncSevaToParent({
      pooja: preset.pooja,
      prasad: preset.prasad,
      cultural: preset.cultural,
      mandap: preset.mandap,
      miravnuk: preset.miravnuk,
    });
    setErrorMsg(null);
  };

  const handleCopyUpiId = async () => {
    if (!activeUpiId) return;
    try {
      await navigator.clipboard.writeText(activeUpiId);
      setCopiedUpi(true);
      setTimeout(() => setCopiedUpi(false), 2500);
      showToast(
        lang === 'mr'
          ? `UPI ID कॉपी झाला: ${activeUpiId}`
          : `UPI ID copied: ${activeUpiId}`
      );
    } catch {
      showToast(activeUpiId);
    }
  };

  const handleCopyExactAmount = async () => {
    try {
      await navigator.clipboard.writeText(String(totalAmount));
      setCopiedAmount(true);
      setTimeout(() => setCopiedAmount(false), 2500);
      showToast(
        lang === 'mr'
          ? `रक्कम ₹${totalAmount} कॉपी झाली!`
          : `Exact amount ₹${totalAmount} copied!`
      );
    } catch {
      showToast(`₹${totalAmount}`);
    }
  };

  // Download high-resolution PNG QR card so single-phone mobile users can scan from Gallery in GPay/PhonePe
  const handleDownloadQrImage = () => {
    if (!isLiveUpiConfigured || !isAmountValid || !upiUri) {
      setErrorMsg('Configure the official UPI ID and enter a valid amount before exporting.');
      return;
    }
    const canvas = document.createElement('canvas');
    const width = 600;
    const height = 740;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Warm cream background
    ctx.fillStyle = '#FCFBF7';
    ctx.fillRect(0, 0, width, height);

    // Top Saffron Header
    ctx.fillStyle = '#A43700';
    ctx.fillRect(0, 0, width, 120);
    ctx.fillStyle = '#FEB300';
    ctx.fillRect(0, 116, width, 6);

    ctx.fillStyle = '#FFDEAC';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('|| श्री गणेशाय नमः || • OFFICIAL MANDAL UPI QR', width / 2, 38);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText(mandalConfig.mandalNameMr, width / 2, 72);

    ctx.fillStyle = '#FFDBCF';
    ctx.font = '14px sans-serif';
    ctx.fillText(`${mandalConfig.regNumber} • ${mandalConfig.upiId}`, width / 2, 100);

    // White QR Container Box
    const qrBoxSize = 380;
    const qrBoxX = (width - qrBoxSize) / 2;
    const qrBoxY = 150;
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#E2D9CC';
    ctx.lineWidth = 3;
    ctx.fillRect(qrBoxX, qrBoxY, qrBoxSize, qrBoxSize);
    ctx.strokeRect(qrBoxX, qrBoxY, qrBoxSize, qrBoxSize);

    // Draw QR Matrix
    const matrixSize = qrMatrix.length;
    const padding = 28;
    const cellSize = (qrBoxSize - padding * 2) / matrixSize;
    ctx.fillStyle = '#171C23';
    qrMatrix.forEach((row, rIdx) => {
      row.forEach((cell, cIdx) => {
        if (cell) {
          ctx.fillRect(
            qrBoxX + padding + cIdx * cellSize,
            qrBoxY + padding + rIdx * cellSize,
            Math.ceil(cellSize),
            Math.ceil(cellSize)
          );
        }
      });
    });

    // Amount & UPI ID Footer
    ctx.fillStyle = '#A43700';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(`रक्कम / Amount: ₹${totalAmount} /-`, width / 2, 585);

    ctx.fillStyle = '#171C23';
    ctx.font = 'bold 18px monospace';
    ctx.fillText(`UPI ID: ${mandalConfig.upiId}`, width / 2, 625);

    ctx.fillStyle = '#5A4138';
    ctx.font = '14px sans-serif';
    ctx.fillText(
      lang === 'mr'
        ? 'GPay / PhonePe मध्ये "Scan from Gallery" निवडून हा QR स्कॅन करा'
        : 'In GPay / PhonePe, choose "Upload from Gallery" to scan this QR',
      width / 2,
      668
    );

    ctx.fillStyle = '#802A00';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(
      lang === 'mr'
        ? 'पेमेंट केल्यानंतर स्क्रीनशॉट वेबसाइटवर अपलोड करा'
        : 'After payment, upload the screenshot on the website',
      width / 2,
      702
    );

    canvas.toBlob((blob) => {
      if (!blob) { setErrorMsg('QR image export failed. Please retry.'); return; }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `SSGM_UPI_QR_Rs_${totalAmount.toFixed(2)}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      showToast('QR download requested. Check your browser downloads.');
    }, 'image/png');

  };

  const handleOpenUpiApp = () => {
    if (totalAmount <= 0) {
      showToast(
        lang === 'mr'
          ? 'कृपया आधी किमान १ सेवेसाठी वर्गणी रक्कम निवडा.'
          : 'Please enter a valid Seva amount above ₹0 first.'
      );
      return;
    }
    window.location.href = upiUri;
  };

  const handleScreenshotChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setIsCompressingImage(true);
    try {
      const compressed = await compressImageFile(file);
      setScreenshotFile(compressed);
      showToast(
        lang === 'mr'
          ? 'पेमेंट स्क्रीनशॉट यशस्वीरित्या जोडला गेला!'
          : 'Payment screenshot attached successfully!'
      );
    } catch {
      setErrorMsg(
        lang === 'mr'
          ? 'कृपया वैध इमेज फाईल (JPG/PNG/WEBP) निवडा.'
          : 'Please select a valid image file (JPG/PNG/WEBP).'
      );
    } finally {
      setIsCompressingImage(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAttemptedSubmit(true);
    setErrorMsg(null);

    if (!isNameValid || !isAddressValid) {
      setErrorMsg(
        lang === 'mr'
          ? 'कृपया देणगीदाराचे पूर्ण नाव आणि पत्ता प्रविष्ट करा.'
          : 'Please enter the donor full name and address.'
      );
      return;
    }

    if (!isPhoneValid) {
      setErrorMsg(
        lang === 'mr'
          ? 'कृपया वैध १०-अंकी मोबाईल क्रमांक प्रविष्ट करा (पावती ट्रॅकिंगसाठी आवश्यक).'
          : 'Please enter a valid 10-digit mobile number (required for private receipt tracking).'
      );
      return;
    }

    if (!isDonationDateValid) {
      setErrorMsg(
        lang === 'mr'
          ? 'कृपया देणगीचा दिनांक / तारीख निवडा.'
          : 'Please select the donation date.'
      );
      return;
    }

    if (!isAmountValid) {
      setErrorMsg(
        lang === 'mr'
          ? 'एकूण वर्गणी रक्कम किमान ₹१ पेक्षा जास्त असावी.'
          : 'Total Vargani amount must be greater than ₹0.'
      );
      return;
    }

    if (!screenshotFile) {
      setErrorMsg(
        lang === 'mr'
          ? 'कृपया तुमच्या UPI पेमेंटचा स्क्रीनशॉट अपलोड करा. खजिनदार पडताळणीसाठी हा पुरावा अनिवार्य आहे.'
          : 'Please upload your UPI payment screenshot. It is mandatory for Treasurer verification.'
      );
      return;
    }

    if (!isLiveUpiConfigured) {
      setErrorMsg(
        lang === 'mr'
          ? 'मंडळाचा अधिकृत बँक UPI ID अद्याप कॉन्फिगर केलेला नाही. कृपया खजिनदारांनी प्रशासकीय सेटिंग्जमध्ये अधिकृत UPI ID जोडावा आणि नंतर पुन्हा प्रयत्न करावा.'
          : 'Official Mandal UPI ID is not yet configured in Admin Settings. Please configure it in Admin Console or contact the treasurer.'
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const yearAscii = getFestivalYearAscii(mandalConfig.festivalYear);
      const pendingRefNo = `REQ-${yearAscii}-${crypto.randomUUID().replace(/-/g, '')}`;
      const submission = {
        pavtiNumber: pendingRefNo,
        donorName: donorName.trim(),
        address: address.trim(),
        phone: phone.trim(),
        gotra: gotra.trim(),
        donationPurpose: donationPurpose.trim() || donationPurposes[0] || 'Ganesh Utsav',
        donationDate: donationDate.trim(),
        publicDisplayConsent: true,
        donationType: 'monetary' as const,
        paymentMode: 'upi_qr' as const,
        amount: totalAmount,
        allocPooja,
        allocPrasad,
        allocCultural,
        allocMandap,
        allocMiravnuk,
        miravnukSubType: allocMiravnuk > 0 ? miravnukSubType : '',
        inKindItemName: '',
        inKindQuantity: '',
        inKindEstimatedValue: 0,
        inKindCategory: 'none' as const,
        utrReference: utrReference.trim(),
        proofId: '',
        trackingTokenHash: '',
        status: 'pending_verification' as const,
        dueDate: '',
        adminNote: '',
        verifiedBy: '',
      };
      await onSubmitUpiDonation(submission, screenshotFile);
      setUtrReference('');
      setScreenshotFile(null);
      setAttemptedSubmit(false);
      onNavigate('submitted');
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : lang === 'mr'
          ? 'नोंदणी करताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.'
          : 'Failed to submit donation. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-6">
      {/* Top Devotional Banner matching ganesh_vargani/code.html */}
      <div className="rounded-3xl bg-gradient-to-r from-[#a43700] via-[#c94600] to-[#e65100] text-white p-6 md:p-8 shadow-lg border border-[#ffb300]/30 relative overflow-hidden">
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[#ffdeac]">
              <span className="material-symbols-outlined text-[18px]">volunteer_activism</span>
              <span>
                {lang === 'mr'
                  ? '१००% भक्तांची पसंती • १००% पारदर्शक आणि सुरक्षित'
                  : '100% Devotee Choice • 100% Transparent & Bank-Verified'}
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              {lang === 'mr'
                ? 'गणेश उत्सव वर्गणी व सेवा समर्पण'
                : 'Ganesh Utsav Vargani & Seva Contribution'}
            </h1>
            <p className="text-xs sm:text-sm text-[#ffdbcf] max-w-2xl leading-relaxed">
              {lang === 'mr'
                ? 'आपण दिलेला प्रत्येक रुपया आपण निवडलेल्याच सेवेसाठी वापरला जातो! मंडळाचा अधिकृत UPI QR स्कॅन करा किंवा मोबाईल UPI ॲपने पेमेंट करून स्क्रीनशॉट अपलोड करा.'
                : 'Every rupee you contribute is strictly ring-fenced to the Seva categories you choose! Scan the official Mandal UPI QR or tap Open UPI App, then upload your payment screenshot.'}
            </p>
          </div>

          <div className="bg-black/25 backdrop-blur-xs rounded-2xl p-4 border border-white/20 text-right shrink-0">
            <div className="text-xs text-[#ffdeac] font-medium">
              {lang === 'mr' ? 'आपली एकूण निवडलेली वर्गणी' : 'Your Selected Total Vargani'}
            </div>
            <div className="text-3xl font-extrabold tabular-nums text-[#feb300]">
              {displayAmount}
            </div>
            <div className="text-[11px] text-[#ffdbcf] mt-0.5">
              {isAmountValid ? amountToWords(totalAmount, lang) : ''}
            </div>
          </div>
        </div>
      </div>

      {/* Step Progress Strip for Mobile & Desktop Clarity */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-white rounded-2xl p-3.5 border border-[#efe8dc] shadow-2xs text-xs">
        <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[#fff8e1] border border-[#feb300]/50">
          <span className="w-6 h-6 rounded-full bg-[#a43700] text-white font-extrabold flex items-center justify-center shrink-0">
            1
          </span>
          <div>
            <div className="font-extrabold text-[#171c23]">
              {lang === 'mr' ? '१. सेवा व माहिती निवडा' : '1. Choose Seva & Details'}
            </div>
            <div className="text-[11px] text-[#5a4138]">
              {lang === 'mr' ? 'नाव, पत्ता व ५ सेवा निधी वाटप' : 'Name, address & 5 Seva split'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[#fff8e1] border border-[#feb300]/50">
          <span className="w-6 h-6 rounded-full bg-[#e65100] text-white font-extrabold flex items-center justify-center shrink-0">
            2
          </span>
          <div>
            <div className="font-extrabold text-[#171c23]">
              {lang === 'mr' ? '२. UPI QR / ॲपने पेमेंट करा' : '2. Pay via UPI QR or App'}
            </div>
            <div className="text-[11px] text-[#5a4138]">
              {lang === 'mr' ? 'QR स्कॅन, कॉपी UPI किंवा थेट ॲप उघडा' : 'Scan QR, Copy UPI ID, or Open App'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[#fff8e1] border border-[#feb300]/50">
          <span className="w-6 h-6 rounded-full bg-emerald-700 text-white font-extrabold flex items-center justify-center shrink-0">
            3
          </span>
          <div>
            <div className="font-extrabold text-[#171c23]">
              {lang === 'mr' ? '३. पेमेंट स्क्रीनशॉट जोडा' : '3. Upload Payment Screenshot'}
            </div>
            <div className="text-[11px] text-[#5a4138]">
              {lang === 'mr' ? 'खजिनदार बँक पडताळणीनंतर पक्की पावती' : 'Paid Pavti issued after bank check'}
            </div>
          </div>
        </div>
      </div>

      <form onSubmit={handleSubmit} noValidate className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 Columns: Devotee Details + 5-Category Seva Allocation */}
        <div className="lg:col-span-7 space-y-6">
          {/* Card 1: Devotee Information */}
          <div className="bg-white rounded-2xl p-5 sm:p-6 border border-[#efe8dc] shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-[#efe8dc] pb-3">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[#a43700]">person</span>
                <h2 className="text-base font-extrabold text-[#171c23]">
                  {lang === 'mr'
                    ? '१. देणगीदाराची माहिती'
                    : '1. Devotee Information'}
                </h2>
              </div>
              <span className="text-[11px] font-bold text-[#a43700]">
                {lang === 'mr' ? '* अनिवार्य माहिती' : '* Required Fields'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-[#5a4138] mb-1">
                  {lang === 'mr'
                    ? 'देणगीदाराचे पूर्ण नाव (पावतीवर छापण्यासाठी) *'
                    : 'Full Name of Devotee / Family (For Official Pavti) *'}
                </label>
                <input
                  type="text"
                  required
                  value={donorName}
                  aria-label={lang === 'mr' ? 'देणगीदाराचे पूर्ण नाव' : 'Donor full name'}
                  aria-invalid={attemptedSubmit && !isNameValid}
                  onChange={(e) => setDonorName(e.target.value)}
                  placeholder={
                    lang === 'mr'
                      ? 'उदा. श्री. राजेंद्र अनंत कुलकर्णी व परिवार'
                      : 'e.g., Shri Rajendra Anant Kulkarni & Family'
                  }
                  className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#fcfbf7] border text-sm font-medium focus:outline-none ${
                    attemptedSubmit && !isNameValid
                      ? 'border-[#ba1a1a] bg-[#ffdad6]/20'
                      : 'border-[#e2d9cc] focus:border-[#e65100]'
                  }`}
                />
                {attemptedSubmit && !isNameValid && (
                  <p className="text-[11px] font-bold text-[#ba1a1a] mt-1">
                    {lang === 'mr'
                      ? 'कृपया देणगीदाराचे पूर्ण नाव लिहा (किमान २ अक्षरे).'
                      : 'Please enter donor full name (at least 2 characters).'}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-[#5a4138] mb-1">
                  {lang === 'mr'
                    ? 'पत्ता / सोसायटी / विंग व फ्लॅट क्र. *'
                    : 'Address / Wing & Flat No. *'}
                </label>
                <input
                  type="text"
                  required
                  value={address}
                  aria-label={lang === 'mr' ? 'पत्ता' : 'Address'}
                  aria-invalid={attemptedSubmit && !isAddressValid}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder={
                    lang === 'mr'
                      ? 'उदा. बी-४०२, भक्ती रेसिडेन्सी, टिळक रोड'
                      : 'e.g., B-402, Bhakti Residency, Tilak Road'
                  }
                  className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#fcfbf7] border text-sm font-medium focus:outline-none ${
                    attemptedSubmit && !isAddressValid
                      ? 'border-[#ba1a1a] bg-[#ffdad6]/20'
                      : 'border-[#e2d9cc] focus:border-[#e65100]'
                  }`}
                />
                {attemptedSubmit && !isAddressValid && (
                  <p className="text-[11px] font-bold text-[#ba1a1a] mt-1">
                    {lang === 'mr'
                      ? 'कृपया पत्ता किंवा सोसायटीचे नाव लिहा.'
                      : 'Please enter your address or society name.'}
                  </p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-[#5a4138]">
                    {lang === 'mr' ? '१०-अंकी मोबाईल क्र. *' : '10-Digit Mobile No. *'}
                  </label>
                  <span
                    className={`text-[10px] font-mono font-bold ${
                      isPhoneValid ? 'text-emerald-700' : 'text-[#5a4138]'
                    }`}
                  >
                    {cleanPhoneDigits.length}/10 {lang === 'mr' ? 'अंक' : 'digits'}
                  </span>
                </div>
                <input
                  type="tel"
                  required
                  inputMode="numeric"
                  value={phone}
                  aria-label={lang === 'mr' ? 'मोबाईल क्रमांक' : 'Mobile number'}
                  aria-invalid={attemptedSubmit && !isPhoneValid}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder={lang === 'mr' ? 'उदा. 9820012345' : 'e.g., 9820012345'}
                  className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#fcfbf7] border text-sm font-mono font-medium focus:outline-none ${
                    attemptedSubmit && !isPhoneValid
                      ? 'border-[#ba1a1a] bg-[#ffdad6]/20'
                      : 'border-[#e2d9cc] focus:border-[#e65100]'
                  }`}
                />
                {attemptedSubmit && !isPhoneValid && (
                  <p className="text-[11px] font-bold text-[#ba1a1a] mt-1">
                    {lang === 'mr'
                      ? 'कृपया वैध १०-अंकी मोबाईल क्रमांक टाका.'
                      : 'Please enter a valid 10-digit mobile number.'}
                  </p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="donate-for-purpose"
                    className="block text-xs font-bold text-[#5a4138]"
                  >
                    {lang === 'mr'
                      ? 'देणगीचे उद्दिष्ट / उत्सव निवडा (Donate For) *'
                      : 'Donate For *'}
                  </label>
                  {isAdmin && onSaveMandalConfig && (
                    <button
                      type="button"
                      onClick={() => setShowManagePurposes((prev) => !prev)}
                      className="text-[11px] font-bold text-[#a43700] hover:underline cursor-pointer"
                    >
                      {showManagePurposes
                        ? lang === 'mr'
                          ? 'बंद करा'
                          : 'Close Manager'
                        : lang === 'mr'
                        ? '+ उद्दिष्ट जोडा / हटवा (Admin)'
                        : '+ Add / Delete Purpose (Admin)'}
                    </button>
                  )}
                </div>
                <select
                  id="donate-for-purpose"
                  required
                  value={donationPurpose}
                  aria-label={lang === 'mr' ? 'देणगीचे उद्दिष्ट' : 'Donate For'}
                  onChange={(e) => setDonationPurpose(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#fcfbf7] border border-[#e2d9cc] text-sm font-bold text-[#171c23] focus:outline-none focus:border-[#e65100]"
                >
                  {donationPurposes.map((purpose) => (
                    <option key={purpose} value={purpose}>
                      {formatDonationPurposeLabel(purpose, lang)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="donate-date"
                  className="block text-xs font-bold text-[#5a4138] mb-1"
                >
                  {lang === 'mr' ? 'दिनांक / तारीख *' : 'Donation Date / तारीख *'}
                </label>
                <input
                  id="donate-date"
                  type="date"
                  required
                  value={donationDate}
                  aria-label={lang === 'mr' ? 'देणगी दिनांक / तारीख' : 'Donation Date'}
                  aria-invalid={attemptedSubmit && !isDonationDateValid}
                  onChange={(e) => setDonationDate(e.target.value)}
                  className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#fcfbf7] border text-sm font-medium focus:outline-none ${
                    attemptedSubmit && !isDonationDateValid
                      ? 'border-[#ba1a1a] bg-[#ffdad6]/20'
                      : 'border-[#e2d9cc] focus:border-[#e65100]'
                  }`}
                />
                {attemptedSubmit && !isDonationDateValid && (
                  <p className="text-[11px] font-bold text-[#ba1a1a] mt-1">
                    {lang === 'mr'
                      ? 'कृपया देणगीचा दिनांक / तारीख निवडा.'
                      : 'Please select a valid donation date.'}
                  </p>
                )}
              </div>

              {isAdmin && onSaveMandalConfig && showManagePurposes && (
                <div className="sm:col-span-2 p-3.5 rounded-xl bg-[#fff8e1] border border-[#efc982] space-y-2.5">
                  <div className="text-xs font-bold text-[#802a00]">
                    {lang === 'mr'
                      ? 'देणगीचे उद्दिष्ट / उत्सव व्यवस्थापन (जोडा किंवा हटवा):'
                      : 'Manage Donate For Purposes (Add or Delete):'}
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={newPurposeInput}
                      onChange={(e) => setNewPurposeInput(e.target.value)}
                      placeholder={
                        lang === 'mr'
                          ? 'नवीन उत्सव / उपक्रमाचे नाव लिहा...'
                          : 'Enter new purpose (e.g., Ganesh Utsav)...'
                      }
                      className="flex-1 min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#d8c7b2] text-xs font-medium"
                    />
                    <button
                      type="button"
                      disabled={isSavingPurposes}
                      onClick={() => {
                        const trimmed = newPurposeInput.replace(/,/g, ' ').trim();
                        if (!trimmed) return;
                        if (donationPurposes.includes(trimmed)) {
                          setNewPurposeInput('');
                          return;
                        }
                        const next = [...donationPurposes, trimmed];
                        setNewPurposeInput('');
                        setDonationPurpose(trimmed);
                        void handleSavePurposesList(next);
                      }}
                      className="px-3.5 py-1.5 rounded-lg bg-[#a43700] hover:bg-[#8a2e00] text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                    >
                      {lang === 'mr' ? '+ जोडा' : '+ Add Purpose'}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {donationPurposes.map((purpose, idx) => (
                      <span
                        key={`${purpose}-${idx}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-[#d8c7b2] text-xs font-semibold text-[#171c23]"
                      >
                        <span>{formatDonationPurposeLabel(purpose, lang)}</span>
                        <button
                          type="button"
                          disabled={isSavingPurposes || donationPurposes.length <= 1}
                          onClick={() => {
                            const next = donationPurposes.filter((_, i) => i !== idx);
                            void handleSavePurposesList(next);
                          }}
                          className="px-1.5 py-0.5 rounded bg-[#ffdad6]/70 hover:bg-[#ffdad6] text-[#ba1a1a] text-[10px] font-bold disabled:opacity-40 cursor-pointer"
                        >
                          {lang === 'mr' ? 'हटवा' : 'Delete'}
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Card 2: 100% Devotee Choice Custom Seva Allocation */}
          <div className="bg-white rounded-2xl p-5 sm:p-6 border border-[#efe8dc] shadow-xs space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#efe8dc] pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[#a43700]">tune</span>
                  <h2 className="text-base font-extrabold text-[#171c23]">
                    {lang === 'mr'
                      ? '२. १००% आपल्या पसंतीचे सेवा निधी वर्गीकरण'
                      : '2. 100% Devotee Choice Custom Seva Allocation'}
                  </h2>
                </div>
                <p className="text-xs text-[#5a4138] mt-0.5">
                  {lang === 'mr'
                    ? 'कोणत्याही सेवेत ₹० किंवा आपल्या इच्छेनुसार रक्कम भरा — खालील झटपट पर्याय देखील निवडू शकता'
                    : 'Allocate any amount (even ₹0) per Seva category or pick a quick preset below'}
                </p>
              </div>

              {/* Quick Preset Buttons */}
              <div className="flex flex-wrap items-center gap-1.5">
                {QUICK_AMOUNT_PRESETS.map((preset) => (
                  <button
                    key={preset.total}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                      totalAmount === preset.total
                        ? 'bg-[#e65100] text-white shadow-2xs'
                        : 'bg-[#f8f5ee] hover:bg-[#ffdbcf] text-[#802a00]'
                    }`}
                  >
                    ₹{preset.total}
                  </button>
                ))}
              </div>
            </div>

            {/* Base Monetary Amount Input (Distributes across 5 Seva Categories) */}
            <div className="p-4 rounded-2xl bg-[#f8f5ee] border border-[#e4d8c5] space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex-1">
                  <label
                    htmlFor="donate-monetary-amount"
                    className="block text-xs font-bold text-[#5a4138] mb-1"
                  >
                    {lang === 'mr' ? 'रोख / धनादेश रक्कम (₹) *' : 'Monetary Amount (₹) *'}
                  </label>
                  <input
                    id="donate-monetary-amount"
                    type="number"
                    min={1}
                    required
                    value={amount}
                    aria-label={
                      lang === 'mr' ? 'रोख / धनादेश रक्कम (₹) *' : 'Monetary Amount (₹) *'
                    }
                    aria-invalid={attemptedSubmit && !isAmountValid}
                    onChange={(e) => handleMonetaryTotalChange(Number(e.target.value) || 0)}
                    className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white border font-bold text-sm tabular-nums focus:outline-none ${
                      attemptedSubmit && !isAmountValid
                        ? 'border-[#ba1a1a] bg-[#ffdad6]/20'
                        : 'border-[#e2d9cc] focus:border-[#e65100]'
                    }`}
                  />
                  {attemptedSubmit && !isAmountValid && (
                    <p className="text-[11px] font-bold text-[#ba1a1a] mt-1">
                      {lang === 'mr'
                        ? 'कृपया वैध रक्कम प्रविष्ट करा (किमान ₹१).'
                        : 'Please enter a valid Monetary Amount (at least ₹1).'}
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-4">
              {/* 1. Pooja & Aarti */}
              <div className="p-4 rounded-2xl bg-[#fcfbf7] border border-[#efe8dc] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#ffdbcf] text-[#a43700] flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined">water_drop</span>
                  </div>
                  <div>
                    <h4 className="font-bold text-sm text-[#171c23]">
                      {lang === 'mr'
                        ? '१. पूजा व अभिषेक सेवा'
                        : '1. Pooja & Abhishek Seva'}
                    </h4>
                    <p className="text-xs text-[#5a4138]">
                      {lang === 'mr'
                        ? 'श्रींची प्राणप्रतिष्ठा, दैनंदिन षोडशोपचार पूजा, दुर्वा व आरती साहित्य'
                        : 'Pranpratishtha, daily Shodashopchar Pooja, Durva, and Aarti offerings'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-sm font-bold text-[#5a4138]">₹</span>
                  <input
                    type="number"
                    min={0}
                    value={allocPooja}
                    aria-label={lang === 'mr' ? 'पूजा वाटप रुपये' : 'Pooja allocation in rupees'}
                    step="0.01"
                    onChange={(e) => {
                      const nextVal = Math.max(0, Number(e.target.value) || 0);
                      setAllocPooja(nextVal);
                      const nextTotal =
                        nextVal + allocPrasad + allocCultural + allocMandap + allocMiravnuk;
                      setAmount(nextTotal);
                      syncSevaToParent({
                        pooja: nextVal,
                        prasad: allocPrasad,
                        cultural: allocCultural,
                        mandap: allocMandap,
                        miravnuk: allocMiravnuk,
                      });
                    }}
                    className="w-28 min-h-[44px] px-3 py-2 rounded-xl bg-white border border-[#e2d9cc] font-bold text-right tabular-nums text-sm"
                  />
                </div>
              </div>

              {/* 2. Prasad & Modak */}
              <div className="p-4 rounded-2xl bg-[#fcfbf7] border border-[#efe8dc] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#ffdeac] text-[#802a00] flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined">bakery_dining</span>
                  </div>
                  <div>
                    <h4 className="font-bold text-sm text-[#171c23]">
                      {lang === 'mr'
                        ? '२. प्रसाद व मोदक नैवेद्य'
                        : '2. Prasad & Modak Naivedya (Mahaprasad)'}
                    </h4>
                    <p className="text-xs text-[#5a4138]">
                      {lang === 'mr'
                        ? 'उकडीचे मोदक नैवेद्य, पंचखाद्य आणि १० दिवस सर्व भक्तांसाठी महाप्रसाद अन्नदान'
                        : 'Daily Modak Naivedya and 10-day community Mahaprasad Annadan'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-sm font-bold text-[#5a4138]">₹</span>
                  <input
                    type="number"
                    min={0}
                    value={allocPrasad}
                    aria-label={lang === 'mr' ? 'प्रसाद वाटप रुपये' : 'Prasad allocation in rupees'}
                    step="0.01"
                    onChange={(e) => {
                      const nextVal = Math.max(0, Number(e.target.value) || 0);
                      setAllocPrasad(nextVal);
                      const nextTotal =
                        allocPooja + nextVal + allocCultural + allocMandap + allocMiravnuk;
                      setAmount(nextTotal);
                      syncSevaToParent({
                        pooja: allocPooja,
                        prasad: nextVal,
                        cultural: allocCultural,
                        mandap: allocMandap,
                        miravnuk: allocMiravnuk,
                      });
                    }}
                    className="w-28 min-h-[44px] px-3 py-2 rounded-xl bg-white border border-[#e2d9cc] font-bold text-right tabular-nums text-sm"
                  />
                </div>
              </div>

              {/* 3. Cultural & Social */}
              <div className="p-4 rounded-2xl bg-[#fcfbf7] border border-[#efe8dc] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-purple-100 text-purple-800 flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined">theater_comedy</span>
                  </div>
                  <div>
                    <h4 className="font-bold text-sm text-[#171c23]">
                      {lang === 'mr'
                        ? '३. सांस्कृतिक कार्यक्रम व स्पर्धा'
                        : '3. Cultural Programs & Youth Competitions'}
                    </h4>
                    <p className="text-xs text-[#5a4138]">
                      {lang === 'mr'
                        ? 'लहान मुलांच्या गुणदर्शन स्पर्धा, भजन संध्या, रक्तदान शिबिर व शैक्षणिक मदत'
                        : 'Children talent shows, Bhajan Sandhya, blood donation camp & social aid'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-sm font-bold text-[#5a4138]">₹</span>
                  <input
                    type="number"
                    min={0}
                    value={allocCultural}
                    aria-label={lang === 'mr' ? 'सांस्कृतिक वाटप रुपये' : 'Cultural allocation in rupees'}
                    step="0.01"
                    onChange={(e) => {
                      const nextVal = Math.max(0, Number(e.target.value) || 0);
                      setAllocCultural(nextVal);
                      const nextTotal =
                        allocPooja + allocPrasad + nextVal + allocMandap + allocMiravnuk;
                      setAmount(nextTotal);
                      syncSevaToParent({
                        pooja: allocPooja,
                        prasad: allocPrasad,
                        cultural: nextVal,
                        mandap: allocMandap,
                        miravnuk: allocMiravnuk,
                      });
                    }}
                    className="w-28 min-h-[44px] px-3 py-2 rounded-xl bg-white border border-[#e2d9cc] font-bold text-right tabular-nums text-sm"
                  />
                </div>
              </div>

              {/* 4. Mandap & Lighting */}
              <div className="p-4 rounded-2xl bg-[#fcfbf7] border border-[#efe8dc] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-900 flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined">lightbulb</span>
                  </div>
                  <div>
                    <h4 className="font-bold text-sm text-[#171c23]">
                      {lang === 'mr'
                        ? '४. देखावा व मंडप रोषणाई'
                        : '4. Mandap & Floral Illumination'}
                    </h4>
                    <p className="text-xs text-[#5a4138]">
                      {lang === 'mr'
                        ? 'ऐतिहासिक/पौराणिक देखावा, मंडप उभारणी, फुलांची आरास व विद्युत रोषणाई'
                        : 'Thematic spiritual decor, Mandap pandal, floral arches & lighting'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-sm font-bold text-[#5a4138]">₹</span>
                  <input
                    type="number"
                    min={0}
                    value={allocMandap}
                    aria-label={lang === 'mr' ? 'मंडप वाटप रुपये' : 'Mandap allocation in rupees'}
                    step="0.01"
                    onChange={(e) => {
                      const nextVal = Math.max(0, Number(e.target.value) || 0);
                      setAllocMandap(nextVal);
                      const nextTotal =
                        allocPooja + allocPrasad + allocCultural + nextVal + allocMiravnuk;
                      setAmount(nextTotal);
                      syncSevaToParent({
                        pooja: allocPooja,
                        prasad: allocPrasad,
                        cultural: allocCultural,
                        mandap: nextVal,
                        miravnuk: allocMiravnuk,
                      });
                    }}
                    className="w-28 min-h-[44px] px-3 py-2 rounded-xl bg-white border border-[#e2d9cc] font-bold text-right tabular-nums text-sm"
                  />
                </div>
              </div>

              {/* 5. Visarjan Miravnuk + Sub-Selection Radio Cards from ganesh_vargani/code.html */}
              <div className="p-4 rounded-2xl bg-[#fff8e1]/70 border-2 border-[#ffb300]/50 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[#feb300] text-[#281900] flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined">music_note</span>
                    </div>
                    <div>
                      <h4 className="font-bold text-sm text-[#171c23]">
                        {lang === 'mr'
                          ? '५. आगमन व विसर्जन मिरवणूक सोहळा'
                          : '5. Aagman & Visarjan Miravnuk Procession'}
                      </h4>
                      <p className="text-xs text-[#5a4138]">
                        {lang === 'mr'
                          ? 'आपल्या पसंतीची मिरवणूक सेवा खाली निवडा (ढोल-ताशा, पुष्पवृष्टी रथ, बँड पथक)'
                          : 'Select your preferred Miravnuk sub-seva below (Dhol-Tasha, Floral Chariot, Band)'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-sm font-bold text-[#5a4138]">₹</span>
                    <input
                      type="number"
                      min={0}
                      value={allocMiravnuk}
                      aria-label={lang === 'mr' ? 'मिरवणूक वाटप रुपये' : 'Procession allocation in rupees'}
                      step="0.01"
                      onChange={(e) => {
                        const nextVal = Math.max(0, Number(e.target.value) || 0);
                        setAllocMiravnuk(nextVal);
                        const nextTotal =
                          allocPooja + allocPrasad + allocCultural + allocMandap + nextVal;
                        setAmount(nextTotal);
                        syncSevaToParent({
                          pooja: allocPooja,
                          prasad: allocPrasad,
                          cultural: allocCultural,
                          mandap: allocMandap,
                          miravnuk: nextVal,
                        });
                      }}
                      className="w-28 min-h-[44px] px-3 py-2 rounded-xl bg-white border border-[#ffb300] font-bold text-right tabular-nums text-sm"
                    />
                  </div>
                </div>

                {/* Miravnuk Sub-Selection Cards */}
                {allocMiravnuk > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-[#ffb300]/30">
                    {MIRAVNUK_SUB_OPTIONS.map((sub) => {
                      const active = miravnukSubType === sub.id;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => {
                            setMiravnukSubType(sub.id);
                            syncSevaToParent({
                              pooja: allocPooja,
                              prasad: allocPrasad,
                              cultural: allocCultural,
                              mandap: allocMandap,
                              miravnuk: allocMiravnuk,
                              miravnukSubType: sub.id,
                            });
                          }}
                          className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                            active
                              ? 'bg-white border-[#e65100] ring-2 ring-[#e65100]/20'
                              : 'bg-white/60 border-[#e2d9cc] hover:bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#171c23]">
                              {lang === 'mr' ? sub.mr : sub.en}
                            </span>
                            <span
                              className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                active ? 'border-[#e65100] bg-[#e65100]' : 'border-neutral-400'
                              }`}
                            >
                              {active && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                            </span>
                          </div>
                          <div className="text-[10px] font-semibold text-[#a43700] mt-1">
                            {lang === 'mr' ? sub.tagMr : sub.tagEn}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Right 5 Columns: Manual UPI QR Code + Mobile UPI Quick-Pay + Screenshot Upload */}
        <div className="lg:col-span-5 space-y-6 lg:sticky lg:top-20">
          <div className="bg-white rounded-3xl border-2 border-[#e4d8c5] shadow-md overflow-hidden">
            {/* Top QR Header */}
            <div className="bg-[#a43700] text-white p-5 text-center space-y-1 border-b-4 border-[#feb300]">
              <div className="text-[11px] font-bold text-[#ffdeac] uppercase tracking-wider">
                {lang === 'mr'
                  ? '३. मंडळाचा अधिकृत UPI QR कोड व मोबाईल पेमेंट'
                  : '3. Official Mandal Manual UPI QR & Mobile Pay'}
              </div>
              <h3 className="text-lg font-extrabold">
                {lang === 'mr' ? mandalConfig.mandalNameMr : mandalConfig.mandalNameEn}
              </h3>
              <p className="text-xs text-[#ffdbcf] font-mono">
                {isLiveUpiConfigured
                  ? mandalConfig.upiId
                  : lang === 'mr'
                  ? 'अधिकृत UPI ID कॉन्फिगर करणे बाकी'
                  : 'Official UPI ID Pending Admin Configuration'}
              </p>
            </div>

            <div className="p-5 space-y-5">
              {!isLiveUpiConfigured ? (
                <div className="rounded-2xl bg-[#fff8e1] border-2 border-[#feb300] p-5 text-center space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-[#a43700] text-white flex items-center justify-center mx-auto">
                    <span className="material-symbols-outlined text-[26px]">lock_clock</span>
                  </div>
                  <div className="space-y-1">
                    <h4 className="text-sm font-extrabold text-[#171c23]">
                      {lang === 'mr'
                        ? 'थेट UPI वर्गणी संकलन तात्पुरते थांबवले आहे (अधिकृत UPI ID प्रलंबित)'
                        : 'Live UPI Collection Paused — Awaiting Official Mandal UPI ID'}
                    </h4>
                    <p className="text-xs text-[#5a4138] leading-relaxed">
                      {lang === 'mr'
                        ? 'सुरक्षेच्या कारणास्तव कोणताही अप्रामाणिक किंवा नमुना (Sample) UPI QR कोड येथे दाखवला जात नाही. कृपया मंडळाच्या खजिनदारांनी "प्रशासकीय लॉगिन" मध्ये जाऊन मंडळाचा खरा बँक UPI ID सेव्ह करावा.'
                        : 'For devotee safety, unverified or sample UPI details are blocked on production screens. An authorized administrator must configure the official Mandal bank UPI VPA in Admin Settings to activate live QR collection.'}
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onNavigate('admin')}
                      className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[#a43700] hover:bg-[#802a00] text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[16px]">
                        admin_panel_settings
                      </span>
                      <span>
                        {isAdmin
                          ? lang === 'mr'
                            ? 'Admin सेटिंग्जमध्ये अधिकृत UPI ID जोडा'
                            : 'Configure Official UPI ID in Admin Settings'
                          : lang === 'mr'
                          ? 'खजिनदार लॉगिन करा (Configure UPI ID)'
                          : 'Admin Sign-In to Configure Official UPI'}
                      </span>
                    </button>
                  </div>
                </div>
              ) : !isAmountValid ? (
                <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-900">
                  {lang === 'mr' ? 'रक्कम तपासा: किमान ₹१, कमाल ₹१,००,००,००० आणि जास्तीत जास्त दोन दशांश अंक आवश्यक.' : 'Check amounts: INR 1.00–10,000,000.00, with at most two decimal places.'}
                </p>
              ) : (
                /* Scannable QR Code + Mobile Single-Phone Payment Tools */
                <div className="bg-[#f8f5ee] rounded-2xl p-4 border border-[#e4d8c5] flex flex-col items-center text-center space-y-3.5">
                  <div className="bg-white p-3.5 rounded-2xl border-2 border-[#e2d9cc] shadow-xs relative">
                    <svg
                      viewBox={`0 0 ${qrMatrix.length} ${qrMatrix.length}`}
                      className="w-44 h-44 sm:w-48 sm:h-48"
                    >
                      {qrMatrix.map((row, rIdx) =>
                        row.map((cell, cIdx) =>
                          cell ? (
                            <rect
                              key={`${rIdx}-${cIdx}`}
                              x={cIdx}
                              y={rIdx}
                              width={1}
                              height={1}
                              fill="#171c23"
                            />
                          ) : null
                        )
                      )}
                    </svg>
                  </div>

                  <div className="space-y-1">
                    <div className="text-xs font-bold text-[#5a4138]">
                      {lang === 'mr' ? 'देय वर्गणी रक्कम:' : 'Exact Amount to Pay:'}
                    </div>
                    <div className="text-2xl font-extrabold text-[#a43700] tabular-nums">
                      {displayAmount}
                    </div>
                    <p className="text-[11px] text-[#5a4138]">
                      {lang === 'mr'
                        ? 'कोणतेही स्वयंचलित पेमेंट गेटवे नाही • थेट मंडळाच्या बँक खात्यात जमा'
                        : 'No middleman gateway • Direct credit to Mandal bank account'}
                    </p>
                  </div>

                  {/* Copy UPI ID + Copy Amount + Save QR Image Row */}
                  <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleCopyUpiId}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      copiedUpi
                        ? 'bg-emerald-50 border-emerald-600 text-emerald-800'
                        : 'bg-white hover:bg-[#ffdbcf]/40 border-[#e2d9cc] text-[#802a00]'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      {copiedUpi ? 'check_circle' : 'content_copy'}
                    </span>
                    <span className="truncate">
                      {copiedUpi
                        ? lang === 'mr'
                          ? 'UPI ID कॉपी झाला!'
                          : 'UPI ID Copied!'
                        : lang === 'mr'
                        ? 'UPI ID कॉपी करा'
                        : 'Copy UPI ID'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyExactAmount}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      copiedAmount
                        ? 'bg-emerald-50 border-emerald-600 text-emerald-800'
                        : 'bg-white hover:bg-[#ffdbcf]/40 border-[#e2d9cc] text-[#802a00]'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      {copiedAmount ? 'check_circle' : 'currency_rupee'}
                    </span>
                    <span>
                      {copiedAmount
                        ? lang === 'mr'
                          ? `₹${totalAmount} कॉपी झाले!`
                          : `₹${totalAmount} Copied!`
                        : lang === 'mr'
                        ? `रक्कम ₹${totalAmount} कॉपी करा`
                        : `Copy ₹${totalAmount}`}
                    </span>
                  </button>
                </div>

                {/* Download QR Image for Single-Phone Gallery Scan */}
                <button
                  type="button"
                  onClick={handleDownloadQrImage}
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white hover:bg-[#fff8e1] border border-[#ffb300] text-xs font-extrabold text-[#802a00] flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px] text-[#a43700]">
                    download
                  </span>
                  <span>
                    {lang === 'mr'
                      ? 'एकाच फोनवरून पेमेंटसाठी QR फोटो गॅलरीत सेव्ह करा'
                      : 'Save QR Image to Gallery (For Single-Phone Scan)'}
                  </span>
                </button>

                {/* Primary Mobile Deep-Link: Open Any UPI App */}
                <div className="w-full pt-1 space-y-2">
                  <button
                    type="button"
                    onClick={handleOpenUpiApp}
                    className="w-full min-h-[48px] py-3 px-4 rounded-xl bg-[#e65100] hover:bg-[#bf360c] text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[20px]">
                      open_in_new
                    </span>
                    <span>
                      {lang === 'mr'
                        ? `मोबाईल UPI ॲप उघडा (${displayAmount} पे करा)`
                        : `Open UPI App on Phone (Pay ${displayAmount})`}
                    </span>
                  </button>

                  {/* Quick UPI App Launchers for Mobile Users */}
                  <div className="grid grid-cols-4 gap-1.5 pt-0.5">
                    {[
                      { label: 'GPay', href: upiUri },
                      { label: 'PhonePe', href: upiUri },
                      { label: 'Paytm', href: upiUri },
                      { label: 'BHIM', href: upiUri },
                    ].map((app) => (
                      <a
                        key={app.label}
                        href={app.href}
                        className="min-h-[38px] px-2 py-1.5 rounded-lg bg-white hover:bg-[#ffdbcf]/50 border border-[#e2d9cc] text-[11px] font-extrabold text-[#171c23] flex items-center justify-center gap-1 transition-colors"
                      >
                        <span className="material-symbols-outlined text-[14px] text-[#a43700]">
                          smartphone
                        </span>
                        <span>{app.label}</span>
                      </a>
                    ))}
                  </div>
                </div>
                </div>
              )}

              {/* Step 4: Upload Payment Proof & UTR */}
              <div className="space-y-4 pt-2 border-t border-[#efe8dc]">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[#a43700]">receipt_long</span>
                  <h4 className="text-sm font-extrabold text-[#171c23]">
                    {lang === 'mr'
                      ? '४. पेमेंट स्क्रीनशॉट जोडा (संदर्भ ऐच्छिक)'
                      : '4. Submit Payment Screenshot (Reference Optional)'}
                  </h4>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#5a4138] mb-1">
                    {lang === 'mr' ? 'UPI व्यवहार संदर्भ (ऐच्छिक)' : 'UPI payment reference (optional)'}
                  </label>
                  <input
                    type="text"
                    value={utrReference}
                    maxLength={80}
                    autoComplete="off"
                    aria-label={lang === 'mr' ? 'UPI व्यवहार संदर्भ' : 'UPI payment reference'}
                    onChange={(event) => setUtrReference(event.target.value)}
                    placeholder={lang === 'mr' ? 'असल्यास व्यवहार संदर्भ टाका' : 'Enter the transaction ID if available'}
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#fcfbf7] border border-[#e2d9cc] focus:border-[#e65100] font-mono text-sm font-bold focus:outline-none"
                  />
                  <p className="text-[11px] text-[#5a4138] mt-1">
                    {lang === 'mr'
                      ? 'GPay, PhonePe, Paytm किंवा BHIM मध्ये दिसणारा संदर्भ जसाच्या तसा टाका. कमाल ८० अक्षरे.'
                      : 'If available, copy the reference shown in GPay, PhonePe, Paytm or BHIM. Up to 80 characters.'}
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#5a4138] mb-1.5">
                    {lang === 'mr'
                      ? 'पेमेंट यशस्वी झाल्याचा स्क्रीनशॉट अपलोड करा *'
                      : 'Upload Payment Success Screenshot *'}
                  </label>

                  <label
                    className={`flex flex-col items-center justify-center p-4 rounded-2xl border-2 border-dashed transition-colors cursor-pointer ${
                      screenshotFile
                        ? 'border-emerald-600 bg-emerald-50/40'
                        : attemptedSubmit && !isScreenshotValid
                        ? 'border-[#ba1a1a] bg-[#ffdad6]/20'
                        : 'border-[#e65100]/40 bg-[#fcfbf7] hover:bg-[#ffdbcf]/20'
                    }`}
                  >
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleScreenshotChange}
                      className="hidden"
                    />
                    {isCompressingImage ? (
                      <div className="flex items-center gap-2 py-3 text-xs font-bold text-[#a43700]">
                        <span className="material-symbols-outlined animate-spin text-[20px]">
                          progress_activity
                        </span>
                        <span>
                          {lang === 'mr'
                            ? 'स्क्रीनशॉट तयार होत आहे...'
                            : 'Optimizing screenshot...'}
                        </span>
                      </div>
                    ) : screenshotFile ? (
                      <div className="space-y-2 text-center">
                        <img
                          src={screenshotFile.dataUrl}
                          alt="Uploaded UPI Proof"
                          className="max-h-40 rounded-xl mx-auto border border-emerald-300 object-contain"
                        />
                        <div className="text-xs font-bold text-emerald-800 flex items-center justify-center gap-1">
                          <span className="material-symbols-outlined text-[16px]">
                            check_circle
                          </span>
                          <span>{screenshotFile.fileName}</span>
                        </div>
                        <span className="text-[11px] text-[#5a4138] underline block">
                          {lang === 'mr'
                            ? 'दुसरा फोटो निवडण्यासाठी येथे टॅप करा'
                            : 'Tap to replace screenshot'}
                        </span>
                      </div>
                    ) : (
                      <div className="text-center space-y-1 py-2">
                        <span className="material-symbols-outlined text-[30px] text-[#e65100]">
                          upload_file
                        </span>
                        <div className="text-xs font-bold text-[#171c23]">
                          {lang === 'mr'
                            ? 'UPI पेमेंट स्क्रीनशॉट निवडण्यासाठी येथे टॅप करा'
                            : 'Tap to Select UPI Payment Screenshot'}
                        </div>
                        <div className="text-[11px] text-[#5a4138]">
                          {lang === 'mr'
                            ? 'JPG, PNG किंवा WEBP (खाजगी क्लाउड स्टोरेजवर सुरक्षित)'
                            : 'JPG, PNG or WEBP (Stored in Private Cloud Storage)'}
                        </div>
                      </div>
                    )}
                  </label>
                </div>

                {errorMsg && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-xl bg-[#ffdad6] text-[#93000a] text-xs font-bold flex items-start gap-2"
                  >
                    <span className="material-symbols-outlined text-[18px] shrink-0">error</span>
                    <span>{errorMsg}</span>
                  </div>
                )}

                <div className="p-3 rounded-xl bg-[#fff8e1] border border-[#ffb300]/50 text-[11px] text-[#5a4138] leading-relaxed">
                  <strong className="text-[#802a00]">
                    {lang === 'mr' ? 'पारदर्शक पडताळणी नियम:' : 'Verification Policy:'}
                  </strong>{' '}
                  {lang === 'mr'
                    ? 'आपला अर्ज सादर केल्यावर तो "पडताळणी प्रलंबित" राहील. मंडळाचे खजिनदार बँक स्टेटमेंटमध्ये UTR तपासल्यानंतरच अधिकृत डिजिटल पावती तयार होईल व एकूण संकलनात रक्कम जोडली जाईल.'
                    : 'Your submission remains Pending until an authorized administrator independently verifies the bank/UPI credit. Only then is a Paid Pavti generated and added to verified totals.'}
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting || isCompressingImage}
                  className="w-full min-h-[48px] py-3.5 px-6 rounded-full bg-gradient-to-r from-[#a43700] to-[#e65100] hover:from-[#802a00] hover:to-[#c94600] text-white font-extrabold text-sm shadow-lg flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <span
                    className={`material-symbols-outlined text-[20px] ${
                      isSubmitting ? 'animate-spin' : ''
                    }`}
                  >
                    {isSubmitting ? 'progress_activity' : 'verified_user'}
                  </span>
                  <span>
                    {isSubmitting
                      ? lang === 'mr'
                        ? 'सुरक्षित क्लाउडवर नोंदणी होत आहे...'
                        : 'Uploading Proof & Submitting...'
                      : lang === 'mr'
                      ? `पेमेंट स्क्रीनशॉट सादर करा (${displayAmount})`
                      : `Submit Payment Proof (${displayAmount})`}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onNavigate('submitted')}
                  className="w-full min-h-[42px] py-2 px-4 rounded-xl bg-[#f8f5ee] hover:bg-[#ffdbcf]/50 text-[#802a00] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">manage_search</span>
                  <span>
                    {lang === 'mr'
                      ? 'आधीच वर्गणी पाठवली आहे? पावती शोधा'
                      : 'Already submitted? Search Receipt'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
};

interface ReceiptSubmittedProps {
  lang: Language;
  mandalConfig: MandalConfig;
  submission: DonationSubmission | null;
  verifiedDonations: PublicDonation[];
  selectedPurpose?: string;
  selectedYear?: string;
  isAdmin?: boolean;
  isGlobalFilterActive?: boolean;
  activeFilterSummary?: string;
  onResetGlobalFilters?: () => void;
  onSelectPavtiAndOpen: (pavti: PublicDonation) => void;
  onEditReceipt?: (target: {
    pavti?: PublicDonation;
    submission?: DonationSubmission;
    submissionId?: string;
    pavtiNumber?: string;
  }) => void;
  onClearRecentSubmission?: () => void;
  onNavigate: (tab: AppTab) => void;
}

/**
 * Recreates `receipt_submitted` Stitch screen (`receipt_submitted/code.html`):
 * - Shows Pending Verification status immediately after donor uploads UPI screenshot
 * - Includes a Private Donor Status Lookup (by UTR + 10-Digit Mobile No.) using SHA-256 capability token
 *   so donors can check their status across sessions without logging in or exposing PII publicly.
 */
export const ReceiptSubmittedView: React.FC<ReceiptSubmittedProps> = ({
  lang,
  mandalConfig,
  submission,
  verifiedDonations,
  selectedPurpose = 'ALL',
  selectedYear = 'ALL',
  isAdmin = false,
  isGlobalFilterActive = false,
  activeFilterSummary = '',
  onResetGlobalFilters,
  onSelectPavtiAndOpen,
  onEditReceipt,
  onClearRecentSubmission,
  onNavigate,
}) => {
  const [trackUtr, setTrackUtr] = useState('');
  const [trackPhone, setTrackPhone] = useState('');
  const [activeTokenHash, setActiveTokenHash] = useState<string>(
    submission?.trackingTokenHash || ''
  );
  const [liveTrackingDoc, setLiveTrackingDoc] = useState<DonationTracking | null>(null);
  const [matchedResults, setMatchedResults] = useState<DonationTracking[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  const [trackError, setTrackError] = useState<string | null>(null);
  const [hiddenByFilterCount, setHiddenByFilterCount] = useState<number>(0);

  const fallbackYearAscii = useMemo(
    () => getFestivalYearAscii(mandalConfig.festivalYear),
    [mandalConfig.festivalYear]
  );

  const matchesActiveGlobalFilter = (rec: {
    donationPurpose?: string;
    donationDate?: string;
    createdAt?: unknown;
    pavtiNumber?: string;
  }): boolean => {
    return (
      matchesDonationPurpose(rec.donationPurpose, selectedPurpose) &&
      matchesYearFilter(extractRecordYear(rec, fallbackYearAscii), selectedYear)
    );
  };

  useEffect(() => {
    if (!hasSearched && submission?.trackingTokenHash) {
      setActiveTokenHash(submission.trackingTokenHash);
    } else if (!hasSearched && !submission) {
      setActiveTokenHash('');
    }
  }, [submission, hasSearched]);

  // Clear previously displayed search record if Global Filter changes and it no longer matches
  useEffect(() => {
    if (liveTrackingDoc && !matchesActiveGlobalFilter(liveTrackingDoc)) {
      setLiveTrackingDoc(null);
      setActiveTokenHash('');
    }
    if (matchedResults.length > 0) {
      const remaining = matchedResults.filter((m) => matchesActiveGlobalFilter(m));
      if (remaining.length !== matchedResults.length) {
        setMatchedResults(remaining);
        if (remaining.length > 0 && (!liveTrackingDoc || !matchesActiveGlobalFilter(liveTrackingDoc))) {
          setLiveTrackingDoc(remaining[0]);
        }
      }
    }
    setHiddenByFilterCount(0);
  }, [selectedPurpose, selectedYear]);

  // Attach real-time PostgreSQL listener to /donationTracking/{activeTokenHash}
  useEffect(() => {
    if (!activeTokenHash || activeTokenHash.length !== 64) {
      return;
    }

    const unsub = onSnapshot(
      doc(db, 'donationTracking', activeTokenHash),
      (snap) => {
        if (snap.exists()) {
          setLiveTrackingDoc({
            ...(snap.data() as Omit<DonationTracking, 'trackingTokenHash'>),
            trackingTokenHash: snap.id,
          });
          setTrackError(null);
        }
      },
      () => {
        // Ignore transient permission/network errors
      }
    );

    return () => unsub();
  }, [activeTokenHash]);

  const toAsciiDigits = (value: string) =>
    value.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));

  const handlePrivateLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setTrackError(null);

    const cleanUtr = toAsciiDigits(trackUtr).trim().replace(/^#+/, '').trim();
    const cleanPhone = toAsciiDigits(trackPhone).replace(/\D/g, '');
    const hasUtr = cleanUtr.length > 0;
    const hasPhone = cleanPhone.length > 0;

    if (!hasUtr && !hasPhone) {
      setTrackError(
        lang === 'mr'
          ? 'कृपया पेमेंट संदर्भ/विनंती क्रमांक किंवा मोबाईल क्रमांक यापैकी किमान एक माहिती टाका.'
          : 'Please enter either your payment reference/request number or your mobile number.'
      );
      return;
    }

    if (!hasUtr && hasPhone && cleanPhone.length < 6) {
      setTrackError(
        lang === 'mr'
          ? 'कृपया वैध मोबाईल क्रमांक टाका.'
          : 'Please enter a valid mobile number.'
      );
      return;
    }

    setHasSearched(true);
    setIsChecking(true);
    try {
      let foundRecord: DonationTracking | null = null;
      let allMatches: DonationTracking[] = [];

      // 1. Query backend single-or-dual field lookup endpoint (/api/tracking/search)
      const params = new URLSearchParams();
      if (hasUtr) params.set('ref', cleanUtr);
      if (hasPhone) params.set('phone', cleanPhone);
      const res = await fetch(`/api/tracking/search?${params.toString()}`);
      if (res.ok) {
        const payload = (await res.json()) as {
          tracking?: DonationTracking | null;
          matches?: DonationTracking[];
        };
        if (payload?.tracking) {
          foundRecord = payload.tracking;
          allMatches = Array.isArray(payload.matches) && payload.matches.length > 0
            ? payload.matches
            : [payload.tracking];
        }
      }

      // 2. If both fields are provided and not found yet, check capability token hash directly
      if (!foundRecord && cleanUtr.length >= 6 && cleanPhone.length >= 10) {
        const tokenHash = await computeTrackingTokenHash(cleanUtr, cleanPhone);
        const snap = await getDoc(doc(db, 'donationTracking', tokenHash));
        if (snap.exists()) {
          foundRecord = {
            ...(snap.data() as Omit<DonationTracking, 'trackingTokenHash'>),
            trackingTokenHash: snap.id,
          };
          allMatches = [foundRecord];
        }
      }

      // 3. Fallback check against in-memory verifiedDonations if still not found
      if (!foundRecord) {
        const lowerRef = cleanUtr.toLowerCase();
        const phone10 = cleanPhone.length >= 10 ? cleanPhone.slice(-10) : cleanPhone;
        const localMatches = verifiedDonations.filter((v) => {
          const pavtiLower = v.pavtiNumber.toLowerCase();
          const matchRef =
            hasUtr &&
            (pavtiLower === lowerRef ||
              pavtiLower.endsWith(`-${lowerRef}`) ||
              v.id.toLowerCase() === lowerRef ||
              (lowerRef.length >= 3 &&
                (pavtiLower.includes(lowerRef) || v.donorName.toLowerCase().includes(lowerRef))));
          const vPhoneDigits = toAsciiDigits(v.phone || '').replace(/\D/g, '');
          const matchPhone =
            hasPhone &&
            vPhoneDigits.length > 0 &&
            (vPhoneDigits === cleanPhone ||
              (vPhoneDigits.length >= 10 &&
                phone10.length === 10 &&
                vPhoneDigits.slice(-10) === phone10) ||
              (cleanPhone.length >= 6 && vPhoneDigits.endsWith(cleanPhone)));

          if (hasUtr && hasPhone) return matchRef || matchPhone;
          if (hasUtr) return matchRef;
          return matchPhone;
        });

        if (localMatches.length > 0) {
          allMatches = localMatches.map((m) => ({
            trackingTokenHash: '',
            submissionId: m.id.replace(/^pub_/, ''),
            pavtiNumber: m.pavtiNumber,
            donorName: m.donorName,
            amount: m.amount,
            allocPooja: m.allocPooja,
            allocPrasad: m.allocPrasad,
            allocCultural: m.allocCultural,
            allocMandap: m.allocMandap,
            allocMiravnuk: m.allocMiravnuk,
            miravnukSubType: m.miravnukSubType,
            utrMasked: m.pavtiNumber,
            status: 'verified',
            adminNote: '',
            verifiedBy: m.verifiedBy,
            publicDonationId: m.id,
            createdAt: m.createdAt,
          }));
          foundRecord = allMatches[0];
        }
      }

      const unfilteredCount = allMatches.length;
      const scopedMatches = allMatches.filter((m) => matchesActiveGlobalFilter(m));
      const hiddenCount = Math.max(0, unfilteredCount - scopedMatches.length);
      setHiddenByFilterCount(hiddenCount);

      if (scopedMatches.length > 0) {
        const primary = scopedMatches[0];
        setActiveTokenHash(
          primary.trackingTokenHash && primary.trackingTokenHash.length === 64
            ? primary.trackingTokenHash
            : ''
        );
        setLiveTrackingDoc(primary);
        setMatchedResults(scopedMatches);
      } else {
        setActiveTokenHash('');
        setLiveTrackingDoc(null);
        setMatchedResults([]);
        setTrackError(
          hiddenCount > 0 && isGlobalFilterActive
            ? lang === 'mr'
              ? `सध्याच्या ग्लोबल फिल्टरमध्ये (${activeFilterSummary}) ही पावती आढळली नाही. इतर वर्ष किंवा उत्सवातील ${hiddenCount} नोंद(ी) उपलब्ध आहेत.`
              : `No receipt matched under the active Global Filter (${activeFilterSummary}). ${hiddenCount} matching record(s) exist in another Year or Festival.`
            : lang === 'mr'
            ? 'या माहितीशी जुळणारी कोणतीही देणगी किंवा पावती नोंद सापडली नाही.'
            : 'No donation or receipt record matched the entered information.'
        );
      }
    } catch {
      setTrackError(
        lang === 'mr'
          ? 'पावती शोधताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.'
          : 'Could not search receipt right now. Please try again.'
      );
    } finally {
      setIsChecking(false);
    }
  };

  // Isolate manual search results from local submission fallback so stale localStorage never overrides searches
  const useSearchResult = hasSearched || Boolean(liveTrackingDoc);
  const fallbackSub = useSearchResult ? null : submission;

  const effectiveStatus =
    liveTrackingDoc?.status || fallbackSub?.status || 'pending_verification';
  const effectivePavtiNo = liveTrackingDoc?.pavtiNumber || fallbackSub?.pavtiNumber || '';
  const effectiveDonorName = liveTrackingDoc?.donorName || fallbackSub?.donorName || '';
  const effectiveAmount = liveTrackingDoc ? liveTrackingDoc.amount : fallbackSub?.amount || 0;
  const effectiveAllocPooja = liveTrackingDoc
    ? liveTrackingDoc.allocPooja
    : fallbackSub?.allocPooja || 0;
  const effectiveAllocPrasad = liveTrackingDoc
    ? liveTrackingDoc.allocPrasad
    : fallbackSub?.allocPrasad || 0;
  const effectiveAllocCultural = liveTrackingDoc
    ? liveTrackingDoc.allocCultural
    : fallbackSub?.allocCultural || 0;
  const effectiveAllocMandap = liveTrackingDoc
    ? liveTrackingDoc.allocMandap
    : fallbackSub?.allocMandap || 0;
  const effectiveAllocMiravnuk = liveTrackingDoc
    ? liveTrackingDoc.allocMiravnuk
    : fallbackSub?.allocMiravnuk || 0;
  const effectiveMiravnukSub = liveTrackingDoc
    ? liveTrackingDoc.miravnukSubType
    : fallbackSub?.miravnukSubType || '';
  const effectiveAdminNote = liveTrackingDoc
    ? liveTrackingDoc.adminNote
    : fallbackSub?.adminNote || '';
  const effectiveVerifiedBy = liveTrackingDoc
    ? liveTrackingDoc.verifiedBy
    : fallbackSub?.verifiedBy || '';

  // Match verified PublicDonation in ledger strictly for the active record
  const matchedVerified = verifiedDonations.find((v) => {
    if (liveTrackingDoc) {
      return (
        (liveTrackingDoc.publicDonationId && v.id === liveTrackingDoc.publicDonationId) ||
        (liveTrackingDoc.submissionId &&
          (v.id === `pub_${liveTrackingDoc.submissionId}` ||
            v.id === liveTrackingDoc.submissionId)) ||
        (liveTrackingDoc.pavtiNumber &&
          v.pavtiNumber.toLowerCase() === liveTrackingDoc.pavtiNumber.toLowerCase())
      );
    }
    if (fallbackSub) {
      return (
        v.id === `pub_${fallbackSub.id}` ||
        (fallbackSub.pavtiNumber &&
          v.pavtiNumber.toLowerCase() === fallbackSub.pavtiNumber.toLowerCase())
      );
    }
    return false;
  });

  const isVerified = effectiveStatus === 'verified' || Boolean(matchedVerified);
  const isRejected = effectiveStatus === 'rejected';
  const isClarificationRequested = effectiveStatus === 'clarification_requested';
  const hasRecord = Boolean(liveTrackingDoc || fallbackSub);

  return (
    <div className="max-w-2xl mx-auto px-4 py-6 space-y-6">
      {/* Private Donor Lookup Card (Single or Dual Field Lookup) */}
      <div className="bg-white rounded-2xl p-5 border border-[#efe8dc] shadow-xs space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#a43700]">
              <span className="material-symbols-outlined text-[17px]">enhanced_encryption</span>
              <span>
                {lang === 'mr'
                  ? 'पावती शोधा'
                  : 'Search Receipt'}
              </span>
            </div>
            <h3 className="text-base font-extrabold text-[#171c23]">
              {lang === 'mr'
                ? 'पेमेंट संदर्भ/विनंती क्रमांक किंवा मोबाईल क्रमांक टाकून पावती शोधा'
                : 'Search receipt using your payment reference/request number or mobile number.'}
            </h3>
            <p className="text-xs text-[#5a4138]">
              {lang === 'mr'
                ? 'दोन्हीपैकी कोणतीही एक माहिती (पेमेंट संदर्भ/पावती क्रमांक किंवा मोबाईल क्रमांक) टाकून आपण आपला व्यवहार शोधू शकता.'
                : 'Enter either your payment reference/receipt number or your mobile number to search your transaction.'}
            </p>
          </div>
        </div>

        <form onSubmit={handlePrivateLookup} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-5">
            <label className="block text-[11px] font-bold text-[#5a4138] mb-1">
              {lang === 'mr' ? 'पेमेंट संदर्भ किंवा विनंती क्रमांक' : 'Payment reference or request number'}
            </label>
            <input
              type="text"
              value={trackUtr}
              aria-label={lang === 'mr' ? 'पावती ट्रॅकिंग संदर्भ' : 'Receipt tracking reference'}
              onChange={(e) => setTrackUtr(e.target.value)}
              placeholder={lang === 'mr' ? 'उदा. ASVMM-2026-1015 किंवा UTR' : 'e.g., ASVMM-2026-1015 or UTR'}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#e2d9cc] bg-[#fcfbf7] font-mono text-xs"
            />
          </div>
          <div className="sm:col-span-4">
            <label className="block text-[11px] font-bold text-[#5a4138] mb-1">
              {lang === 'mr' ? '१०-अंकी मोबाईल क्रमांक' : '10-Digit Mobile No.'}
            </label>
            <input
              type="tel"
              inputMode="numeric"
              value={trackPhone}
              aria-label={lang === 'mr' ? 'ट्रॅकिंग मोबाईल क्रमांक' : 'Tracking mobile number'}
              onChange={(e) => setTrackPhone(e.target.value)}
              placeholder={lang === 'mr' ? 'उदा. 9822011001' : 'e.g., 9822011001'}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#e2d9cc] bg-[#fcfbf7] font-mono text-xs"
            />
          </div>
          <div className="sm:col-span-3 flex items-end">
            <button
              type="submit"
              disabled={isChecking}
              className="w-full min-h-[44px] py-2 px-4 rounded-xl bg-[#a43700] hover:bg-[#802a00] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isChecking && (
                <span className="material-symbols-outlined animate-spin text-[16px]">
                  progress_activity
                </span>
              )}
              <span>
                {isChecking
                  ? lang === 'mr'
                    ? 'शोधत आहे...'
                    : 'Searching...'
                  : lang === 'mr'
                  ? 'पावती शोधा'
                  : 'Search Receipt'}
              </span>
            </button>
          </div>
        </form>

        {trackError && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-[#ffdad6] text-[#93000a] text-xs font-semibold flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px]">error</span>
              <span>{trackError}</span>
            </div>
            {isGlobalFilterActive && onResetGlobalFilters && (
              <button
                type="button"
                onClick={() => {
                  onResetGlobalFilters();
                  setTrackError(null);
                  setHiddenByFilterCount(0);
                }}
                className="px-3 py-1.5 rounded-lg bg-white hover:bg-[#fff8e1] border border-[#93000a]/20 text-[#802a00] text-xs font-extrabold cursor-pointer shrink-0"
              >
                {lang === 'mr' ? 'ग्लोबल फिल्टर रीसेट करा' : 'Reset Global Filters'}
              </button>
            )}
          </div>
        )}

        {matchedResults.length > 1 && (
          <div className="pt-2 border-t border-[#efe8dc] space-y-2">
            <div className="text-[11px] font-bold text-[#5a4138]">
              {lang === 'mr'
                ? `या माहितीशी जुळणाऱ्या ${formatDigitsForLang(matchedResults.length, lang)} नोंदी सापडल्या (पावती निवडा):`
                : `Found ${matchedResults.length} matching records (select a receipt):`}
            </div>
            <div className="flex flex-wrap gap-2">
              {matchedResults.map((item) => {
                const isSelected =
                  liveTrackingDoc?.submissionId === item.submissionId &&
                  liveTrackingDoc?.pavtiNumber === item.pavtiNumber;
                return (
                  <button
                    key={`${item.submissionId}_${item.pavtiNumber}`}
                    type="button"
                    onClick={() => {
                      setLiveTrackingDoc(item);
                      setActiveTokenHash(
                        item.trackingTokenHash && item.trackingTokenHash.length === 64
                          ? item.trackingTokenHash
                          : ''
                      );
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#a43700] text-white border-[#a43700]'
                        : 'bg-[#fcfbf7] text-[#171c23] border-[#e2d9cc] hover:bg-[#fff0d6]'
                    }`}
                  >
                    #{formatPavtiNumberForLang(item.pavtiNumber, lang)} • {item.donorName} (
                    {formatINR(item.amount, lang)})
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {!hasRecord ? (
        <div className="bg-white rounded-2xl p-6 border border-[#efe8dc] shadow-xs text-center space-y-4">
          <div className="w-14 h-14 rounded-full bg-[#ffdbcf] text-[#a43700] flex items-center justify-center mx-auto">
            <span className="material-symbols-outlined text-[28px]">receipt_long</span>
          </div>
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-[#171c23]">
              {lang === 'mr'
                ? 'वरील बॉक्समध्ये तुमचा संदर्भ/विनंती क्रमांक किंवा मोबाईल नंबर टाका'
                : 'Enter your reference/request number or mobile number above.'}
            </h2>
            <p className="text-xs text-[#5a4138] max-w-md mx-auto">
              {lang === 'mr'
                ? 'नवीन वर्गणी देण्यासाठी व UPI स्क्रीनशॉट अपलोड करण्यासाठी "वर्गणी द्या (UPI)" पृष्ठावर जा.'
                : 'To contribute Vargani and upload a UPI screenshot without creating an account, open the Donate (UPI) page.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('donate')}
              className="min-h-[44px] px-5 py-2.5 rounded-full bg-[#e65100] text-white text-xs font-bold cursor-pointer"
            >
              {lang === 'mr' ? 'वर्गणी व UPI स्क्रीनशॉट पाठवा' : 'Contribute Vargani via UPI QR'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('ledger')}
              className="min-h-[44px] px-5 py-2.5 rounded-full border border-[#e2d9cc] text-xs font-bold text-[#171c23] cursor-pointer"
            >
              {lang === 'mr' ? 'व्यवहार सारांश पहा' : 'View Transaction Summary'}
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Live Status Banner */}
          <div
            className={`rounded-2xl p-5 border-2 shadow-sm ${
              isVerified
                ? 'bg-emerald-50 border-emerald-600 text-emerald-950'
                : isRejected
                ? 'bg-[#ffdad6]/50 border-[#ba1a1a] text-[#93000a]'
                : isClarificationRequested
                ? 'bg-amber-50 border-amber-600 text-amber-950'
                : 'bg-[#fff8e1] border-[#feb300] text-[#281900]'
            }`}
          >
            <div className="flex items-start gap-3.5">
              <div
                className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 ${
                  isVerified
                    ? 'bg-emerald-600 text-white'
                    : isRejected
                    ? 'bg-[#ba1a1a] text-white'
                    : isClarificationRequested
                    ? 'bg-amber-600 text-white'
                    : 'bg-[#feb300] text-[#281900]'
                }`}
              >
                <span className="material-symbols-outlined text-[26px]">
                  {isVerified
                    ? 'verified'
                    : isRejected
                    ? 'error'
                    : isClarificationRequested
                    ? 'help_center'
                    : 'hourglass_top'}
                </span>
              </div>
              <div className="space-y-1">
                <span className="text-xs font-extrabold uppercase tracking-wider">
                  {isVerified
                    ? lang === 'mr'
                      ? 'पडताळणी पूर्ण • अधिकृत सशुल्क पावती तयार'
                      : 'Verified by Admin • Official Paid Pavti Issued'
                    : isRejected
                    ? lang === 'mr'
                      ? 'पडताळणी नाकारली • कृपया खजिनदार कारण तपासा'
                      : 'Verification Rejected • Please Check Treasurer Reason'
                    : isClarificationRequested
                    ? lang === 'mr'
                      ? 'खजिनदारांनी स्पष्टीकरण मागवले आहे'
                      : 'Clarification Requested by Admin • Please Review Treasurer Note'
                    : lang === 'mr'
                    ? 'पेमेंट सादर झाले — खजिनदार बँक पडताळणी प्रलंबित'
                    : 'Payment Submitted - Awaiting Admin Verification'}
                </span>
                <h2 className="text-xl font-bold">
                  {isVerified
                    ? lang === 'mr'
                      ? 'तुमची देणगी खजिनदारांनी बँक खात्यात तपासून प्रमाणित केली आहे!'
                      : 'Your Vargani has been reconciled in the bank statement and verified!'
                    : isRejected
                    ? lang === 'mr'
                      ? 'तुमची UPI नोंद बँक खात्यातील नोंदीशी जुळली नाही'
                      : 'Your UPI submission could not be matched in the bank statement'
                    : isClarificationRequested
                    ? lang === 'mr'
                      ? 'खजिनदारांना तुमच्या पेमेंट पुराव्याबाबत अतिरिक्त स्पष्टीकरण हवे आहे'
                      : 'The Treasurer has requested clarification regarding your payment proof'
                    : lang === 'mr'
                    ? 'पेमेंट सादर झाले — खजिनदार बँक पडताळणी प्रलंबित'
                    : 'Payment Submitted - Awaiting Admin Verification'}
                </h2>
                <p className="text-xs leading-relaxed opacity-90">
                  {isVerified
                    ? lang === 'mr'
                      ? 'तुम्ही आता तुमची अधिकृत डिजिटल पावती डाउनलोड करू शकता.'
                      : 'You can now view and download your official verified Digital Pavti PDF.'
                    : isRejected || isClarificationRequested
                    ? effectiveAdminNote ||
                      (lang === 'mr'
                        ? 'कृपया खजिनदार कार्यालयाशी संपर्क साधा किंवा स्पष्ट स्क्रीनशॉटसह पुन्हा नोंदवा.'
                        : 'Please check the recorded reason below or submit a clear screenshot.')
                    : lang === 'mr'
                    ? 'महत्त्वाची सूचना: मंडळाचे खजिनदार बँक/UPI खात्यात प्रत्यक्षात रक्कम जमा झाल्याची स्वतंत्र पडताळणी करतील. त्यानंतरच ही पावती प्रमाणित होईल आणि व्यवहार सारांशात समाविष्ट केली जाईल.'
                    : 'Important: Your submission remains pending until an authorized Mandal administrator independently verifies the actual credit in the Mandal bank/UPI statement. Only then is a Paid Pavti generated and added to verified totals.'}
                </p>
              </div>
            </div>
          </div>

          {/* Receipt Submitted Card matching receipt_submitted/code.html */}
          <div className="bg-white rounded-2xl border border-[#efe8dc] shadow-md overflow-hidden">
            <div className="bg-gradient-to-r from-[#a43700] to-[#cd4700] p-5 text-white text-center space-y-1">
              <div className="text-xs font-semibold text-[#ffdeac]">
                {lang === 'mr' ? 'देणगी पावती नोंद तपशील' : 'Vargani Submission Summary'}
              </div>
              <h3 className="text-xl font-bold">
                {lang === 'mr' ? mandalConfig.mandalNameMr : mandalConfig.mandalNameEn}
              </h3>
              <p className="text-xs text-[#ffdbcf]">
                {lang === 'mr' ? mandalConfig.addressMr : mandalConfig.addressEn} •{' '}
                {mandalConfig.regNumber}
              </p>
              <div className="pt-1 text-xs font-bold text-[#ffdeac]">
                {lang === 'mr' ? '॥ गणपती बाप्पा मोरया ॥' : '|| Ganpati Bappa Morya ||'}
              </div>
            </div>

            <div className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#f8f5ee] p-3.5 rounded-xl border border-[#e4d8c5]">
                <div>
                  <div className="text-[11px] text-[#5a4138]">
                    {lang === 'mr' ? 'संदर्भ / पावती क्र.' : 'Tracking / Pavti No.'}
                  </div>
                  <div className="font-mono font-bold text-sm text-[#171c23]">
                    #{formatPavtiNumberForLang(matchedVerified?.pavtiNumber || effectivePavtiNo, lang)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] text-[#5a4138]">
                    {lang === 'mr' ? 'पडताळणी स्थिती' : 'Verification Status'}
                  </div>
                  <div
                    className={`text-xs font-bold ${
                      isVerified
                        ? 'text-emerald-700'
                        : isRejected
                        ? 'text-[#ba1a1a]'
                        : isClarificationRequested
                        ? 'text-amber-800'
                        : 'text-amber-700'
                    }`}
                  >
                    {isVerified
                      ? lang === 'mr'
                        ? '✓ खजिनदार प्रमाणित'
                        : '✓ Verified Paid Pavti'
                      : isRejected
                      ? lang === 'mr'
                        ? '✕ नाकारले'
                        : '✕ Rejected'
                      : isClarificationRequested
                      ? lang === 'mr'
                        ? '⚠️ स्पष्टीकरण आवश्यक'
                        : '⚠️ Clarification Requested'
                      : lang === 'mr'
                      ? '⏳ पडताळणी प्रलंबित'
                      : '⏳ Payment Submitted - Awaiting Admin Verification'}
                  </div>
                </div>
              </div>

              <div className="space-y-2 text-sm border-b border-[#efe8dc] pb-4">
                <div className="flex justify-between gap-4">
                  <span className="text-[#5a4138]">
                    {lang === 'mr' ? 'देणगीदार / भाविक:' : 'Devotee Name:'}
                  </span>
                  <span className="font-bold text-[#171c23] text-right">{effectiveDonorName}</span>
                </div>
                {(matchedVerified?.address || fallbackSub?.address) && (
                  <div className="flex justify-between gap-4">
                    <span className="text-[#5a4138]">{lang === 'mr' ? 'पत्ता:' : 'Address:'}</span>
                    <span className="font-medium text-[#171c23] text-right">
                      {matchedVerified?.address || fallbackSub?.address}
                    </span>
                  </div>
                )}
                <div className="flex justify-between gap-4">
                  <span className="text-[#5a4138]">
                    {lang === 'mr' ? 'पेमेंट संदर्भ:' : 'Payment reference:'}
                  </span>
                  <span className="font-mono font-bold text-[#802a00]">
                    {liveTrackingDoc
                      ? liveTrackingDoc.utrMasked || liveTrackingDoc.pavtiNumber || 'N/A'
                      : fallbackSub?.utrReference || fallbackSub?.pavtiNumber || 'N/A'}
                  </span>
                </div>
                {effectiveVerifiedBy && (
                  <div className="flex justify-between gap-4">
                    <span className="text-[#5a4138]">
                      {lang === 'mr' ? 'पडताळणी अधिकारी:' : 'Reviewed By:'}
                    </span>
                    <span className="font-semibold text-[#171c23]">{effectiveVerifiedBy}</span>
                  </div>
                )}
                {effectiveAdminNote && (
                  <div className="flex justify-between gap-4">
                    <span className="text-[#5a4138]">
                      {lang === 'mr' ? 'खजिनदार शेरा:' : 'Treasurer Note:'}
                    </span>
                    <span className="font-medium text-[#802a00] text-right">
                      {effectiveAdminNote}
                    </span>
                  </div>
                )}
              </div>

              {/* Total Monetary Amount */}
              <div className="bg-[#fff8e1] rounded-xl p-4 border border-[#ffb300] flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-[#604100]">
                    {lang === 'mr' ? 'एकूण वर्गणी रक्कम' : 'Submitted Vargani Amount'}
                  </div>
                  <div className="text-xs text-[#5a4138] mt-0.5">
                    {amountToWords(effectiveAmount, lang)}
                  </div>
                </div>
                <div className="text-2xl font-extrabold tabular-nums text-[#a43700]">
                  {formatINR(effectiveAmount, lang)} /-
                </div>
              </div>

              {/* Breakdown List */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-[#5a4138] uppercase tracking-wider">
                  {lang === 'mr'
                    ? 'सेवा निधी वर्गीकरण तपशील:'
                    : 'Seva Allocation Breakdown:'}
                </h4>
                <div className="divide-y divide-[#efe8dc] text-xs bg-[#fcfbf7] rounded-xl border border-[#efe8dc] px-3.5">
                  {effectiveAllocPooja > 0 && (
                    <div className="py-2.5 flex justify-between items-center">
                      <span className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-[16px] text-[#a43700]">
                          water_drop
                        </span>
                        <span>
                          {lang === 'mr' ? 'पूजा व अभिषेक सेवा' : 'Pooja & Abhishek Seva'}
                        </span>
                      </span>
                      <span className="font-bold tabular-nums">
                        {formatINR(effectiveAllocPooja, lang)}
                      </span>
                    </div>
                  )}
                  {effectiveAllocPrasad > 0 && (
                    <div className="py-2.5 flex justify-between items-center">
                      <span className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-[16px] text-[#a43700]">
                          bakery_dining
                        </span>
                        <span>
                          {lang === 'mr' ? 'प्रसाद व मोदक नैवेद्य' : 'Prasad & Modak Naivedya'}
                        </span>
                      </span>
                      <span className="font-bold tabular-nums">
                        {formatINR(effectiveAllocPrasad, lang)}
                      </span>
                    </div>
                  )}
                  {effectiveAllocCultural > 0 && (
                    <div className="py-2.5 flex justify-between items-center">
                      <span className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-[16px] text-[#a43700]">
                          theater_comedy
                        </span>
                        <span>
                          {lang === 'mr'
                            ? 'सांस्कृतिक कार्यक्रम व स्पर्धा'
                            : 'Cultural & Bal Spardha'}
                        </span>
                      </span>
                      <span className="font-bold tabular-nums">
                        {formatINR(effectiveAllocCultural, lang)}
                      </span>
                    </div>
                  )}
                  {effectiveAllocMandap > 0 && (
                    <div className="py-2.5 flex justify-between items-center">
                      <span className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-[16px] text-[#a43700]">
                          lightbulb
                        </span>
                        <span>
                          {lang === 'mr'
                            ? 'देखावा व मंडप रोषणाई'
                            : 'Mandap & Floral Illumination'}
                        </span>
                      </span>
                      <span className="font-bold tabular-nums">
                        {formatINR(effectiveAllocMandap, lang)}
                      </span>
                    </div>
                  )}
                  {effectiveAllocMiravnuk > 0 && (
                    <div className="py-2.5 flex justify-between items-center">
                      <span className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-[16px] text-[#a43700]">
                          music_note
                        </span>
                        <span>
                          {lang === 'mr'
                            ? `विसर्जन मिरवणूक (${effectiveMiravnukSub})`
                            : `Visarjan Miravnuk (${effectiveMiravnukSub})`}
                        </span>
                      </span>
                      <span className="font-bold tabular-nums">
                        {formatINR(effectiveAllocMiravnuk, lang)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
                {isAdmin && onEditReceipt && (
                  <button
                    type="button"
                    onClick={() =>
                      onEditReceipt({
                        pavti: matchedVerified,
                        submission: fallbackSub || undefined,
                        submissionId: liveTrackingDoc?.submissionId,
                        pavtiNumber: matchedVerified?.pavtiNumber || effectivePavtiNo,
                      })
                    }
                    className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#fff0d6] hover:bg-[#ffe4b5] border border-[#efc982] text-[#802a00] text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[18px]">edit_note</span>
                    <span>
                      {lang === 'mr'
                        ? 'पावती तपशील संपादित करा (प्रशासक)'
                        : 'Edit Receipt Details (Admin)'}
                    </span>
                  </button>
                )}
                {matchedVerified ? (
                  <button
                    type="button"
                    onClick={() => onSelectPavtiAndOpen(matchedVerified)}
                    className="w-full min-h-[46px] py-3 px-4 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[18px]">download</span>
                    <span>
                      {lang === 'mr'
                        ? `अधिकृत प्रमाणित पावती #${formatPavtiNumberForLang(
                            matchedVerified.pavtiNumber,
                            lang
                          )} उघडा व डाउनलोड करा`
                        : `Open & Download Verified Digital Pavti #${formatPavtiNumberForLang(
                            matchedVerified.pavtiNumber,
                            lang
                          )}`}
                    </span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onNavigate('ledger')}
                      className="min-h-[44px] px-4 py-2.5 rounded-xl border border-[#e2d9cc] text-xs font-bold text-[#171c23] hover:bg-[#f8f5ee] cursor-pointer"
                    >
                      {lang === 'mr'
                        ? 'व्यवहार सारांश पहा'
                        : 'View Transaction Summary'}
                    </button>
                    <div className="flex flex-wrap items-center gap-2">
                      {onClearRecentSubmission && (
                        <button
                          type="button"
                          onClick={() => {
                            onClearRecentSubmission();
                            setActiveTokenHash('');
                            setLiveTrackingDoc(null);
                            setTrackUtr('');
                            setTrackPhone('');
                          }}
                          className="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[#e2d9cc] text-xs font-bold text-[#5a4138] hover:bg-neutral-100 cursor-pointer"
                        >
                          {lang === 'mr' ? 'स्थानिक सत्र साफ करा' : 'Clear Local Session'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onNavigate('donate')}
                        className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#a43700] text-white text-xs font-bold hover:bg-[#802a00] cursor-pointer"
                      >
                        {lang === 'mr' ? 'नवीन वर्गणी पाठवा' : 'Submit Another Vargani'}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
