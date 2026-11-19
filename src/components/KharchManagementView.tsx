import React, { useState, useMemo, useEffect } from 'react';
import {
  Language,
  MandalConfig,
  ExpenseRecord,
  PublicDonation,
  QueueMetrics,
  AppTab,
  parseDonationPurposes,
  formatDonationPurposeLabel,
  matchesDonationPurpose,
  extractRecordYear,
  matchesYearFilter,
  resolveQueueMetricsBucket,
} from '../types';
import {
  formatINR,
  compressImageFile,
  generateUniqueVoucherNumber,
  getFestivalYearAscii,
} from '../utils/helpers';
import { downloadFinancialReportPdf } from '../utils/pdfGenerator';

interface KharchProps {
  lang: Language;
  mandalConfig: MandalConfig;
  verifiedDonations: PublicDonation[];
  expenses: ExpenseRecord[];
  queueMetrics: QueueMetrics;
  selectedPurpose?: string;
  selectedYear?: string;
  isAdmin: boolean;
  onAddExpense: (
    expense: Omit<ExpenseRecord, 'id' | 'createdAt' | 'updatedAt'>,
    billProof?: {
      dataUrl: string;
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      fileName: string;
    } | null
  ) => Promise<void>;
  onUpdateExpenseStatus: (
    expense: ExpenseRecord,
    newStatus: 'paid' | 'approved_unpaid' | 'pending_approval'
  ) => Promise<void>;
  onViewProof: (proofId: string, label: string) => Promise<void>;
  onNavigate: (tab: AppTab) => void;
  showToast: (msg: string) => void;
}

const EXPENSE_CATEGORIES: {
  id: ExpenseRecord['category'];
  labelMr: string;
  labelEn: string;
  icon: string;
  color: string;
}[] = [
  {
    id: 'mandap',
    labelMr: 'मंडप व डेकोरेशन',
    labelEn: 'Mandap & Decor',
    icon: 'festival',
    color: 'bg-[#e65100]',
  },
  {
    id: 'mahaprasad',
    labelMr: 'महाप्रसाद व अन्नदान',
    labelEn: 'Mahaprasad',
    icon: 'restaurant',
    color: 'bg-[#feb300]',
  },
  {
    id: 'miravnuk',
    labelMr: 'मिरवणूक व वाद्य पथक',
    labelEn: 'Miravnuk',
    icon: 'celebration',
    color: 'bg-[#a43700]',
  },
  {
    id: 'sound_lights',
    labelMr: 'ध्वनी व विद्युत रोषणाई',
    labelEn: 'Sound & Lights',
    icon: 'speaker',
    color: 'bg-emerald-600',
  },
  {
    id: 'pooja',
    labelMr: 'पूजा साहित्य व दक्षिणा',
    labelEn: 'Pooja & Aarti',
    icon: 'self_improvement',
    color: 'bg-purple-600',
  },
  {
    id: 'security',
    labelMr: 'सुरक्षा व सीसीटीव्ही',
    labelEn: 'Security & CCTV',
    icon: 'shield',
    color: 'bg-sky-600',
  },
  {
    id: 'misc',
    labelMr: 'इतर किरकोळ खर्च',
    labelEn: 'Miscellaneous',
    icon: 'receipt_long',
    color: 'bg-neutral-500',
  },
];

/**
 * Recreates `kharch_management` and `add_kharch_form` Stitch screens
 * with explicit tracking for Paid Expenses, Approved Unpaid Expenses, and Pending Approval Vouchers.
 */
export const KharchManagementView: React.FC<KharchProps> = ({
  lang,
  mandalConfig,
  verifiedDonations,
  expenses,
  queueMetrics,
  selectedPurpose = 'ALL',
  selectedYear = 'ALL',
  isAdmin,
  onAddExpense,
  onUpdateExpenseStatus,
  onViewProof,
  onNavigate,
  showToast,
}) => {
  const [subView, setSubView] = useState<'dashboard' | 'add_form'>('dashboard');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'paid' | 'approved_unpaid' | 'pending_approval'
  >('all');

  const donationPurposes = useMemo(
    () => parseDonationPurposes(mandalConfig.donationPurposes),
    [mandalConfig.donationPurposes]
  );

  const fallbackYearAscii = useMemo(
    () => getFestivalYearAscii(mandalConfig.festivalYear),
    [mandalConfig.festivalYear]
  );

  // Scoped donations, expenses, and queue metrics for the active Donate For festival AND Year
  const scopedDonations = useMemo(
    () =>
      verifiedDonations.filter(
        (d) =>
          matchesDonationPurpose(d.donationPurpose, selectedPurpose) &&
          matchesYearFilter(extractRecordYear(d, fallbackYearAscii), selectedYear)
      ),
    [verifiedDonations, selectedPurpose, selectedYear, fallbackYearAscii]
  );

  const scopedExpenses = useMemo(
    () =>
      expenses.filter(
        (e) =>
          matchesDonationPurpose(e.donationPurpose, selectedPurpose) &&
          matchesYearFilter(extractRecordYear(e, fallbackYearAscii), selectedYear)
      ),
    [expenses, selectedPurpose, selectedYear, fallbackYearAscii]
  );

  const scopedQueueMetrics = useMemo(
    () => resolveQueueMetricsBucket(queueMetrics, selectedPurpose, selectedYear),
    [queueMetrics, selectedPurpose, selectedYear]
  );

  // Add Kharch Form State
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ExpenseRecord['category']>('mandap');
  const [expensePurpose, setExpensePurpose] = useState<string>(() =>
    selectedPurpose !== 'ALL'
      ? selectedPurpose
      : parseDonationPurposes(mandalConfig.donationPurposes)[0] || 'Ganesh Utsav'
  );
  const [amount, setAmount] = useState<number>(1500);
  const [vendorName, setVendorName] = useState('');
  const [paymentMode, setPaymentMode] = useState<ExpenseRecord['paymentMode']>('upi');
  const [initialStatus, setInitialStatus] = useState<
    'paid' | 'approved_unpaid' | 'pending_approval'
  >('paid');
  const [expenseDate, setExpenseDate] = useState(
    `०२ सप्टेंबर ${mandalConfig.festivalYear || '२०२६'}`
  );
  const [billFile, setBillFile] = useState<{
    dataUrl: string;
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    fileName: string;
  } | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (selectedPurpose !== 'ALL' && donationPurposes.includes(selectedPurpose)) {
      setExpensePurpose(selectedPurpose);
    } else if (donationPurposes.length > 0 && !donationPurposes.includes(expensePurpose)) {
      setExpensePurpose(donationPurposes[0]);
    }
  }, [selectedPurpose, donationPurposes, expensePurpose]);

  const nextUniqueVoucher = useMemo(
    () => generateUniqueVoucherNumber(expenses, mandalConfig.festivalYear),
    [expenses, mandalConfig.festivalYear]
  );

  // Financial Metrics computed from scoped database records
  const stats = useMemo(() => {
    const totalVerifiedMonetary = scopedDonations.reduce(
      (acc, d) => acc + (Number(d.amount) || 0),
      0
    );
    const totalCashCollected = scopedDonations
      .filter((d) => d.paymentMode === 'cash' || d.paymentMode === 'cheque')
      .reduce((acc, d) => acc + (Number(d.amount) || 0), 0);
    const totalVerifiedUpi = scopedDonations
      .filter((d) => d.paymentMode === 'upi_qr')
      .reduce((acc, d) => acc + (Number(d.amount) || 0), 0);

    const paidList = scopedExpenses.filter(
      (e) => e.status === 'paid'
    );
    const approvedUnpaidList = scopedExpenses.filter(
      (e) => (e.status === 'approved_unpaid' || e.status === 'approved')
    );
    const pendingApprovalList = scopedExpenses.filter(
      (e) => e.status === 'pending_approval'
    );

    const totalPaid = paidList.reduce((acc, e) => acc + (e.amount || 0), 0);
    const totalApprovedUnpaid = approvedUnpaidList.reduce(
      (acc, e) => acc + (e.amount || 0),
      0
    );
    const totalPendingApproval = pendingApprovalList.reduce(
      (acc, e) => acc + (e.amount || 0),
      0
    );
    const totalCommitted = totalPaid + totalApprovedUnpaid;

    const availableMonetaryBalance = totalVerifiedMonetary - totalPaid;
    const netUnencumberedBalance = availableMonetaryBalance - totalApprovedUnpaid;

    const byCategory = EXPENSE_CATEGORIES.map((cat) => {
      const catPaid = paidList
        .filter((e) => e.category === cat.id)
        .reduce((acc, e) => acc + (e.amount || 0), 0);
      const catUnpaid = approvedUnpaidList
        .filter((e) => e.category === cat.id)
        .reduce((acc, e) => acc + (e.amount || 0), 0);
      const sum = catPaid + catUnpaid;
      const pct = totalCommitted > 0 ? Math.round((sum / totalCommitted) * 100) : 0;
      return { ...cat, sum, catPaid, catUnpaid, pct };
    });

    const inKindItems = scopedDonations.filter(
      (d) => d.donationType === 'in_kind' || d.donationType === 'combined' || d.inKindItemName
    );
    const inKindEstimatedTotal = inKindItems.reduce(
      (acc, d) => acc + (Number(d.inKindEstimatedValue) || 0),
      0
    );

    return {
      totalVerifiedMonetary,
      totalCashCollected,
      totalVerifiedUpi,
      totalPaid,
      paidCount: paidList.length,
      totalApprovedUnpaid,
      approvedUnpaidCount: approvedUnpaidList.length,
      totalPendingApproval,
      pendingApprovalCount: pendingApprovalList.length,
      availableMonetaryBalance,
      netUnencumberedBalance,
      byCategory,
      inKindCount: inKindItems.length,
      inKindEstimatedTotal,
    };
  }, [scopedExpenses, scopedDonations]);

  const filteredExpenses = useMemo(() => {
    return scopedExpenses.filter((exp) => {
      if (statusFilter === 'paid') {
        return exp.status === 'paid';
      }
      if (statusFilter === 'approved_unpaid') {
        return (exp.status === 'approved_unpaid' || exp.status === 'approved');
      }
      if (statusFilter === 'pending_approval') {
        return exp.status === 'pending_approval';
      }
      return true;
    });
  }, [scopedExpenses, statusFilter]);

  const handleBillUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      setBillFile(compressed);
      showToast(
        lang === 'mr' ? 'खर्चाचे बिल यशस्वीरित्या जोडले!' : 'Expense bill attached!'
      );
    } catch {
      showToast(lang === 'mr' ? 'फाईल वाचता आली नाही.' : 'Could not read image.');
    }
  };

  const handleSubmitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) {
      showToast(
        lang === 'mr'
          ? 'खर्च नोंदणीसाठी कृपया प्रशासकीय लॉगिन करा.'
          : 'Please sign in as an Administrator to record expenses.'
      );
      onNavigate('admin');
      return;
    }
    if (title.trim().length < 2 || vendorName.trim().length < 2 || amount <= 0) {
      showToast(
        lang === 'mr'
          ? 'कृपया खर्चाचा तपशील, व्यापारी नाव आणि रक्कम भरा.'
          : 'Please complete title, vendor name, and amount.'
      );
      return;
    }

    setIsSaving(true);
    try {
      const voucherNo = generateUniqueVoucherNumber(expenses, mandalConfig.festivalYear);
      const chosenPurpose =
        expensePurpose.trim() || donationPurposes[0] || 'Ganesh Utsav';
      await onAddExpense(
        {
          voucherNumber: voucherNo,
          title: title.trim(),
          category,
          donationPurpose: chosenPurpose,
          amount: Math.round(amount),
          vendorName: vendorName.trim(),
          paymentMode,
          status: initialStatus,
          proofId: '',
          recordedBy: mandalConfig.treasurerName,
          expenseDate: expenseDate.trim() || `०२ सप्टेंबर ${mandalConfig.festivalYear || '२०२६'}`,
        },
        billFile
      );
      setTitle('');
      setVendorName('');
      setBillFile(null);
      setSubView('dashboard');
      showToast(
        lang === 'mr'
          ? `${formatDonationPurposeLabel(chosenPurpose, lang)} साठी खर्च व्हाउचर #${voucherNo} नोंदवले गेले!`
          : `Expense voucher #${voucherNo} recorded under ${formatDonationPurposeLabel(chosenPurpose, lang)}!`
      );
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : lang === 'mr'
          ? 'खर्च व्हाउचर नोंदवताना त्रुटी आली.'
          : 'Failed to record expense voucher.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleExportExpensesCsv = () => {
    const headers = [
      'VoucherNumber',
      'DonateFor',
      'Title',
      'Department',
      'VendorName',
      'PaymentMode',
      'Status',
      'AmountINR',
      'ExpenseDate',
      'RecordedBy',
    ];
    const rows = scopedExpenses.map((e) =>
      [
        `"${e.voucherNumber}"`,
        `"${formatDonationPurposeLabel(e.donationPurpose || 'Ganesh Utsav', lang).replace(/"/g, '""')}"`,
        `"${e.title.replace(/"/g, '""')}"`,
        e.category,
        `"${e.vendorName.replace(/"/g, '""')}"`,
        e.paymentMode,
        e.status === 'approved' ? 'approved_unpaid' : e.status,
        e.amount,
        `"${e.expenseDate}"`,
        `"${e.recordedBy.replace(/"/g, '""')}"`,
      ].join(',')
    );
    const yearSlug =
      selectedYear && selectedYear !== 'ALL' ? selectedYear : 'AllYears';
    const purposeSlug =
      selectedPurpose && selectedPurpose !== 'ALL'
        ? `_${selectedPurpose.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '')}`
        : '';
    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ASVMM_${yearSlug}${purposeSlug}_Expense_Vouchers.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast(
      lang === 'mr'
        ? 'उत्सव खर्च व्हाउचर CSV फाईल डाउनलोड झाली!'
        : 'Expense vouchers CSV downloaded!'
    );
  };

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-6">
      {/* Header & Mode Switcher */}
      <div className="bg-white rounded-2xl p-6 border border-[#efe8dc] shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="text-xs font-bold text-[#a43700] flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[16px]">donut_small</span>
            <span>
              {lang === 'mr'
                ? 'उत्सव खर्च व देय बिले व्यवस्थापन'
                : 'Festival Expense & Payable Management'}
            </span>
          </div>
          <h2 className="text-2xl font-extrabold text-[#171c23]">
            {lang === 'mr'
              ? 'अदा केलेला खर्च, मंजूर देय बिले आणि उपलब्ध निधी'
              : 'Paid Expenses, Approved Unpaid Bills & Available Balance'}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExpensesCsv}
            className="px-3.5 py-2 rounded-xl bg-[#f8f5ee] hover:bg-[#ffdbcf] border border-[#e4d8c5] text-xs font-bold text-[#802a00] flex items-center gap-1 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]">download</span>
            <span>{lang === 'mr' ? 'खर्च CSV' : 'Export CSV'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              downloadFinancialReportPdf(
                {
                  totalVerifiedMonetary: stats.totalVerifiedMonetary,
                  totalCashCollected: stats.totalCashCollected,
                  totalVerifiedUpi: stats.totalVerifiedUpi,
                  pendingUpiAmount: scopedQueueMetrics.pendingUpiAmount,
                  pendingUpiCount: scopedQueueMetrics.pendingUpiCount,
                  outstandingPledgesAmount: scopedQueueMetrics.outstandingPledgesAmount,
                  outstandingPledgesCount: scopedQueueMetrics.outstandingPledgesCount,
                  totalPaidExpenses: stats.totalPaid,
                  totalApprovedUnpaidExpenses: stats.totalApprovedUnpaid,
                  totalPendingApprovalExpenses: stats.totalPendingApproval,
                  availableMonetaryBalance: stats.availableMonetaryBalance,
                  netUnencumberedBalance: stats.netUnencumberedBalance,
                  inKindCount: stats.inKindCount,
                  inKindEstimatedTotal: stats.inKindEstimatedTotal,
                },
                scopedDonations,
                scopedExpenses,
                mandalConfig,
                lang
              );
              showToast(
                lang === 'mr'
                  ? 'आर्थिक व खर्च अहवाल PDF डाउनलोड झाला!'
                  : 'Financial & Expense Audit PDF downloaded!'
              );
            }}
            className="px-3.5 py-2 rounded-xl bg-[#a43700] hover:bg-[#802a00] text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]">picture_as_pdf</span>
            <span>{lang === 'mr' ? 'अहवाल PDF' : 'Report PDF'}</span>
          </button>

          <div className="flex items-center gap-1.5 p-1 bg-[#f8f5ee] rounded-xl border border-[#e4d8c5]">
            <button
              type="button"
              onClick={() => setSubView('dashboard')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                subView === 'dashboard'
                  ? 'bg-[#e65100] text-white'
                  : 'text-[#5a4138] hover:text-[#171c23]'
              }`}
            >
              {lang === 'mr' ? 'खर्च गोषवारा' : 'Expense Overview'}
            </button>
            <button
              type="button"
              onClick={() => setSubView('add_form')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors flex items-center gap-1 cursor-pointer ${
                subView === 'add_form'
                  ? 'bg-[#e65100] text-white'
                  : 'text-[#5a4138] hover:text-[#171c23]'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">add</span>
              <span>{lang === 'mr' ? 'नवीन खर्च जोडा' : 'Add Expense'}</span>
            </button>
          </div>
        </div>
      </div>

      {subView === 'dashboard' ? (
        <div className="space-y-6">
          {/* 4-Card Financial Expense & Balance Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#ba1a1a] text-white rounded-2xl p-5 shadow-sm space-y-1">
              <div className="text-xs font-bold text-[#ffdad6]">
                {lang === 'mr'
                  ? '१. एकूण अदा केलेला खर्च'
                  : '1. Total Paid Expenses'}
              </div>
              <div className="text-3xl font-extrabold tabular-nums">
                {formatINR(stats.totalPaid, lang)}
              </div>
              <div className="text-[11px] text-[#ffdad6]">
                {lang === 'mr'
                  ? `${stats.paidCount} अदा केलेली व्हाउचर (उपलब्ध शिल्लकमधून वजा)`
                  : `${stats.paidCount} paid vouchers (deducted from available cash)`}
              </div>
            </div>

            <div className="bg-amber-50 rounded-2xl p-5 border-2 border-amber-500/50 shadow-xs space-y-1">
              <div className="text-xs font-bold text-amber-950">
                {lang === 'mr'
                  ? '२. मंजूर पण अद्याप देय खर्च'
                  : '2. Approved But Unpaid Expenses'}
              </div>
              <div className="text-3xl font-extrabold tabular-nums text-amber-800">
                {formatINR(stats.totalApprovedUnpaid, lang)}
              </div>
              <div className="text-[11px] text-amber-900 font-semibold">
                {lang === 'mr'
                  ? `${stats.approvedUnpaidCount} मंजूर बिले (व्यापाऱ्यांना अदा करणे बाकी)`
                  : `${stats.approvedUnpaidCount} approved vendor bills awaiting payout`}
              </div>
            </div>

            <div className="bg-emerald-50 rounded-2xl p-5 border-2 border-emerald-600/40 shadow-xs space-y-1">
              <div className="text-xs font-bold text-emerald-950">
                {lang === 'mr'
                  ? '३. उपलब्ध रोख व बँक शिल्लक'
                  : '3. Available Monetary Balance'}
              </div>
              <div className="text-3xl font-extrabold tabular-nums text-emerald-800">
                {formatINR(stats.availableMonetaryBalance, lang)}
              </div>
              <div className="text-[11px] text-emerald-900 font-semibold">
                {lang === 'mr'
                  ? `देय बिले वजा जाता निव्वळ: ${formatINR(
                      stats.netUnencumberedBalance,
                      lang
                    )}`
                  : `Net after unpaid bills: ${formatINR(
                      stats.netUnencumberedBalance,
                      lang
                    )}`}
              </div>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-[#efe8dc] shadow-xs space-y-1">
              <div className="text-xs font-bold text-[#5a4138]">
                {lang === 'mr'
                  ? '४. समिती मंजुरी प्रलंबित'
                  : '4. Pending Committee Approval'}
              </div>
              <div className="text-3xl font-extrabold tabular-nums text-[#5a4138]">
                {formatINR(stats.totalPendingApproval, lang)}
              </div>
              <div className="text-[11px] text-[#5a4138]">
                {lang === 'mr'
                  ? `${stats.pendingApprovalCount} कच्ची व्हाउचर तपासणीसाठी प्रलंबित`
                  : `${stats.pendingApprovalCount} draft vouchers awaiting review`}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left 5 Columns: Departmental Breakdown */}
            <div className="lg:col-span-5 bg-white rounded-2xl p-6 border border-[#efe8dc] shadow-xs space-y-5">
              <div>
                <h3 className="text-base font-extrabold text-[#171c23]">
                  {lang === 'mr'
                    ? 'विभागनिहाय खर्च वाटप'
                    : 'Departmental Expense Breakdown'}
                </h3>
                <p className="text-xs text-[#5a4138]">
                  {lang === 'mr'
                    ? 'प्रत्येक उत्सव खात्यातील अदा आणि देय खर्चाची टक्केवारी'
                    : 'Percentage of committed festival expenditure by department'}
                </p>
              </div>

              <div className="space-y-4">
                {stats.byCategory.map((cat) => (
                  <div key={cat.id} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="flex items-center gap-2 text-[#171c23]">
                        <span className="material-symbols-outlined text-[16px] text-[#a43700]">
                          {cat.icon}
                        </span>
                        <span>{lang === 'mr' ? cat.labelMr : cat.labelEn}</span>
                      </span>
                      <span className="tabular-nums text-[#171c23]">
                        {formatINR(cat.sum, lang)} ({cat.pct}%)
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-[#f2efe9] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${cat.color}`}
                        style={{ width: `${Math.max(4, cat.pct)}%` }}
                      />
                    </div>
                    {(cat.catPaid > 0 || cat.catUnpaid > 0) && (
                      <div className="text-[11px] text-[#5a4138] flex justify-between">
                        <span>
                          {lang === 'mr' ? 'अदा:' : 'Paid:'} {formatINR(cat.catPaid, lang)}
                        </span>
                        {cat.catUnpaid > 0 && (
                          <span className="text-amber-800 font-semibold">
                            {lang === 'mr' ? 'मंजूर देय:' : 'Approved Unpaid:'}{' '}
                            {formatINR(cat.catUnpaid, lang)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Right 7 Columns: Voucher Ledger List */}
            <div className="lg:col-span-7 space-y-4">
              {/* Filter Tabs */}
              <div className="bg-white rounded-2xl p-3.5 border border-[#efe8dc] flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    {
                      id: 'all',
                      mr: `सर्व व्हाउचर (${expenses.length})`,
                      en: `All (${expenses.length})`,
                    },
                    {
                      id: 'paid',
                      mr: `अदा केलेले (${stats.paidCount})`,
                      en: `Paid (${stats.paidCount})`,
                    },
                    {
                      id: 'approved_unpaid',
                      mr: `मंजूर पण देय (${stats.approvedUnpaidCount})`,
                      en: `Approved Unpaid (${stats.approvedUnpaidCount})`,
                    },
                    {
                      id: 'pending_approval',
                      mr: `मंजुरी प्रलंबित (${stats.pendingApprovalCount})`,
                      en: `Pending (${stats.pendingApprovalCount})`,
                    },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() =>
                        setStatusFilter(
                          f.id as
                            | 'all'
                            | 'paid'
                            | 'approved_unpaid'
                            | 'pending_approval'
                        )
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                        statusFilter === f.id
                          ? 'bg-[#a43700] text-white'
                          : 'bg-[#f8f5ee] text-[#5a4138]'
                      }`}
                    >
                      {lang === 'mr' ? f.mr : f.en}
                    </button>
                  ))}
                </div>
              </div>

              {filteredExpenses.map((exp) => {
                const catInfo =
                  EXPENSE_CATEGORIES.find((c) => c.id === exp.category) ||
                  EXPENSE_CATEGORIES[0];
                const isPaid = exp.status === 'paid';
                const isApprovedUnpaid = (exp.status === 'approved_unpaid' || exp.status === 'approved');
                const isPendingApproval = exp.status === 'pending_approval';

                return (
                  <div
                    key={exp.id}
                    className={`bg-white rounded-2xl p-5 border shadow-2xs space-y-3 ${
                      isPaid
                        ? 'border-[#efe8dc]'
                        : isApprovedUnpaid
                        ? 'border-amber-500'
                        : 'border-dashed border-neutral-400'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-[#a43700]">
                            #{exp.voucherNumber}
                          </span>
                          <span className="text-neutral-300">•</span>
                          <span className="px-2 py-0.5 rounded-md bg-[#fff8e1] border border-[#efc982] text-[#802a00] font-bold text-[11px]">
                            {formatDonationPurposeLabel(
                              exp.donationPurpose || 'Ganesh Utsav',
                              lang
                            )}
                          </span>
                          <span className="text-neutral-300">•</span>
                          <span className="font-semibold text-[#5a4138]">
                            {lang === 'mr' ? catInfo.labelMr : catInfo.labelEn}
                          </span>
                          <span className="text-neutral-300">•</span>
                          <span className="text-[#5a4138]">{exp.expenseDate}</span>
                          <span className="text-neutral-300">•</span>
                          <span
                            className={`font-extrabold ${
                              isPaid
                                ? 'text-emerald-700'
                                : isApprovedUnpaid
                                ? 'text-amber-700'
                                : 'text-[#802a00]'
                            }`}
                          >
                            {isPaid
                              ? lang === 'mr'
                                ? '✓ रक्कम अदा केली'
                                : '✓ Paid & Settled'
                              : isApprovedUnpaid
                              ? lang === 'mr'
                                ? '⏳ मंजूर पण अद्याप देय'
                                : '⏳ Approved Unpaid'
                              : lang === 'mr'
                              ? 'मंजुरी प्रलंबित'
                              : 'Pending Approval'}
                          </span>
                        </div>

                        <h4 className="font-extrabold text-base text-[#171c23]">
                          {exp.title}
                        </h4>

                        <div className="text-xs text-[#5a4138] flex flex-wrap items-center gap-3">
                          <span>
                            {lang === 'mr' ? 'व्यापारी:' : 'Vendor:'} {exp.vendorName}
                          </span>
                          <span>•</span>
                          <span className="uppercase font-semibold">{exp.paymentMode}</span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-4 border-t sm:border-t-0 pt-3 sm:pt-0 border-[#efe8dc] shrink-0">
                        <div className="text-left sm:text-right">
                          <div className="text-xs text-[#5a4138]">
                            {isPaid
                              ? lang === 'mr'
                                ? 'अदा केलेली रक्कम'
                                : 'Paid Amount'
                              : isApprovedUnpaid
                              ? lang === 'mr'
                                ? 'मंजूर देय रक्कम'
                                : 'Approved Unpaid'
                              : lang === 'mr'
                              ? 'प्रस्तावित रक्कम'
                              : 'Proposed Amount'}
                          </div>
                          <div
                            className={`text-xl font-extrabold tabular-nums ${
                              isPaid
                                ? 'text-[#93000a]'
                                : isApprovedUnpaid
                                ? 'text-amber-800'
                                : 'text-[#5a4138]'
                            }`}
                          >
                            {formatINR(exp.amount, lang)}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {exp.proofId && isAdmin && (
                            <button
                              type="button"
                              onClick={() =>
                                onViewProof(exp.proofId, `Bill: ${exp.voucherNumber}`)
                              }
                              className="px-3 py-1.5 rounded-lg bg-[#f8f5ee] border border-[#e2d9cc] text-xs font-bold text-[#802a00] cursor-pointer"
                            >
                              {lang === 'mr' ? 'पक्के बिल पहा' : 'View Bill'}
                            </button>
                          )}

                          {isAdmin && isPendingApproval && (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateExpenseStatus(exp, 'approved_unpaid')
                              }
                              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
                            >
                              {lang === 'mr'
                                ? 'मंजूर करा (देय ठेवा)'
                                : 'Approve (Unpaid)'}
                            </button>
                          )}

                          {isAdmin && (isPendingApproval || isApprovedUnpaid) && (
                            <button
                              type="button"
                              onClick={() => onUpdateExpenseStatus(exp, 'paid')}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                            >
                              {lang === 'mr'
                                ? 'पेमेंट अदा करा'
                                : 'Mark Paid'}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        /* Add Kharch Form (`add_kharch_form/code.html`) */
        <form
          onSubmit={handleSubmitExpense}
          className="bg-white rounded-3xl p-6 md:p-8 border border-[#efe8dc] shadow-sm max-w-3xl mx-auto space-y-6"
        >
          <div className="border-b border-[#efe8dc] pb-4 flex items-center justify-between">
            <div>
              <h3 className="text-lg font-extrabold text-[#171c23]">
                {lang === 'mr'
                  ? 'नवीन उत्सव खर्च नोंदणी फॉर्म'
                  : 'Record New Festival Expense Voucher'}
              </h3>
              <p className="text-xs text-[#5a4138]">
                {lang === 'mr'
                  ? 'खर्च अदा केला असल्यास "रक्कम अदा केली" निवडा किंवा बिल मंजूर असून पेमेंट बाकी असल्यास "मंजूर पण अद्याप देय" निवडा.'
                  : 'Select whether this expense has been Paid or is Approved but Unpaid.'}
              </p>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-[#5a4138]">
                {lang === 'mr' ? 'पुढील व्हाउचर क्र.' : 'Next Voucher No.'}
              </div>
              <div className="font-mono text-sm font-extrabold text-[#a43700]">
                #{nextUniqueVoucher}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-bold text-[#5a4138]">
              {lang === 'mr'
                ? 'खर्च विभाग निवडा'
                : 'Select Expense Department'}
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {EXPENSE_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={`p-3 rounded-xl border text-left transition-all flex items-center gap-2 cursor-pointer ${
                    category === cat.id
                      ? 'bg-[#ffdbcf] border-[#e65100] text-[#802a00] font-extrabold'
                      : 'bg-[#fcfbf7] border-[#e2d9cc] text-[#171c23] font-medium'
                  }`}
                >
                  <span className="material-symbols-outlined text-[18px]">
                    {cat.icon}
                  </span>
                  <span className="text-xs truncate">
                    {lang === 'mr' ? cat.labelMr : cat.labelEn}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label
                htmlFor="kharch-donate-for-purpose"
                className="block text-xs font-bold text-[#5a4138] mb-1"
              >
                {lang === 'mr'
                  ? 'देणगीचे उद्दिष्ट / उत्सव निवडा (Donate For) *'
                  : 'Festival / Purpose (Donate For) *'}
              </label>
              <select
                id="kharch-donate-for-purpose"
                required
                value={expensePurpose}
                onChange={(e) => setExpensePurpose(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#fcfbf7] border border-[#e2d9cc] text-sm font-bold text-[#171c23] focus:outline-none focus:border-[#e65100]"
              >
                {donationPurposes.map((purpose) => (
                  <option key={purpose} value={purpose}>
                    {formatDonationPurposeLabel(purpose, lang)}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-[#5a4138] mb-1">
                {lang === 'mr'
                  ? 'खर्चाचे शीर्षक / तपशील *'
                  : 'Expense Title / Description *'}
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  lang === 'mr'
                    ? 'उदा. महाप्रसाद अन्नदान ५० किलो तूप व किराणा बिल'
                    : 'e.g., Mahaprasad Annadan 50 Kg Ghee & Grocery Bill'
                }
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[#e2d9cc] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#5a4138] mb-1">
                {lang === 'mr'
                  ? 'व्यापारी / पुरवठादार नाव *'
                  : 'Vendor / Payee Name *'}
              </label>
              <input
                type="text"
                required
                value={vendorName}
                onChange={(e) => setVendorName(e.target.value)}
                placeholder={
                  lang === 'mr'
                    ? 'उदा. श्री साई ट्रेडर्स, पुणे'
                    : 'e.g., Shree Sai Traders, Pune'
                }
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[#e2d9cc] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#5a4138] mb-1">
                {lang === 'mr' ? 'खर्च रक्कम (₹) *' : 'Expense Amount (₹) *'}
              </label>
              <input
                type="number"
                required
                min={1}
                value={amount}
                onChange={(e) => setAmount(Math.max(0, Number(e.target.value) || 0))}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[#e2d9cc] font-bold text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#5a4138] mb-1">
                {lang === 'mr' ? 'पेमेंट माध्यम' : 'Payment Mode'}
              </label>
              <select
                value={paymentMode}
                onChange={(e) =>
                  setPaymentMode(e.target.value as ExpenseRecord['paymentMode'])
                }
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[#e2d9cc] bg-white text-sm font-semibold"
              >
                <option value="upi">
                  {lang === 'mr' ? 'UPI ट्रान्सफर' : 'UPI Transfer'}
                </option>
                <option value="cash">
                  {lang === 'mr' ? 'रोख' : 'Cash'}
                </option>
                <option value="bank_transfer">
                  {lang === 'mr' ? 'NEFT / IMPS बँक ट्रान्सफर' : 'NEFT / IMPS Bank Transfer'}
                </option>
                <option value="cheque">
                  {lang === 'mr' ? 'धनादेश' : 'Bank Cheque'}
                </option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-[#5a4138] mb-1">
                {lang === 'mr'
                  ? 'पेमेंट स्थिती *'
                  : 'Expense Payment Status *'}
              </label>
              <select
                value={initialStatus}
                onChange={(e) =>
                  setInitialStatus(
                    e.target.value as 'paid' | 'approved_unpaid' | 'pending_approval'
                  )
                }
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[#e2d9cc] bg-white text-sm font-semibold"
              >
                <option value="paid">
                  {lang === 'mr'
                    ? '✓ रक्कम अदा केली (उपलब्ध शिल्लकमधून वजा करा)'
                    : '✓ Paid (Deduct from Available Cash Balance)'}
                </option>
                <option value="approved_unpaid">
                  {lang === 'mr'
                    ? '⏳ समिती मंजूर पण अद्याप देय'
                    : '⏳ Approved But Unpaid (Awaiting Vendor Payout)'}
                </option>
                <option value="pending_approval">
                  {lang === 'mr'
                    ? 'मंजुरी प्रलंबित'
                    : 'Pending Committee Approval'}
                </option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-[#5a4138] mb-1">
                {lang === 'mr' ? 'बिल दिनांक' : 'Expense Date'}
              </label>
              <input
                type="text"
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[#e2d9cc] text-sm"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-bold text-[#5a4138]">
              {lang === 'mr'
                ? 'पक्के बिल / पावती फोटो अपलोड करा (ऐच्छिक)'
                : 'Upload Vendor Bill / Invoice Photo'}
            </label>
            <label className="flex flex-col items-center justify-center p-4 rounded-xl border-2 border-dashed border-[#e65100]/40 bg-[#fcfbf7] cursor-pointer">
              <input
                type="file"
                accept="image/*"
                onChange={handleBillUpload}
                className="hidden"
              />
              {billFile ? (
                <div className="flex items-center gap-3">
                  <img
                    src={billFile.dataUrl}
                    alt="Bill preview"
                    className="w-14 h-14 object-cover rounded-lg border"
                  />
                  <span className="text-xs font-bold text-emerald-700">
                    ✓ {billFile.fileName}
                  </span>
                </div>
              ) : (
                <span className="text-xs font-bold text-[#802a00] flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[18px]">
                    add_a_photo
                  </span>
                  <span>
                    {lang === 'mr' ? 'पक्के बिल फोटो जोडा' : 'Attach Bill Image'}
                  </span>
                </span>
              )}
            </label>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setSubView('dashboard')}
              className="min-h-[44px] px-5 py-2.5 rounded-full bg-[#f2efe9] text-xs font-bold text-[#171c23] cursor-pointer"
            >
              {lang === 'mr' ? 'रद्द करा' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="min-h-[44px] px-6 py-2.5 rounded-full bg-[#e65100] hover:bg-[#bf360c] text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {isSaving && (
                <span className="material-symbols-outlined animate-spin text-[16px]">
                  progress_activity
                </span>
              )}
              <span>
                {isSaving
                  ? lang === 'mr'
                    ? 'जतन होत आहे...'
                    : 'Saving...'
                  : lang === 'mr'
                  ? 'खर्च व्हाउचर जतन करा'
                  : 'Save Expense Voucher'}
              </span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
