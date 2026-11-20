import React, { useMemo, useState } from 'react';
import {
  AppTab,
  DonationSubmission,
  Language,
  MandalConfig,
  PublicDonation,
} from '../types';
import {
  formatINR,
  formatPavtiNumberForLang,
  formatDigitsForLang,
} from '../utils/helpers';

interface CashHandledListViewProps {
  lang: Language;
  mandalConfig: MandalConfig;
  verifiedDonations: PublicDonation[];
  submissions: DonationSubmission[];
  isAdmin: boolean;
  onSaveMandalConfig: (updated: MandalConfig) => Promise<void>;
  onSelectPavtiAndOpen: (pavti: PublicDonation) => void;
  onEditReceipt?: (target: { pavti?: PublicDonation; submission?: DonationSubmission }) => void;
  onNavigate: (tab: AppTab) => void;
  showToast: (msg: string) => void;
}

interface CollectorSummaryRow {
  name: string;
  isAuthorized: boolean;
  verifiedCount: number;
  verifiedAmount: number;
  pendingCount: number;
  pendingAmount: number;
  totalAmount: number;
}

function parseCollectors(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of (raw || '').split(/[,，;\n]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

function extractCollectorFromNote(
  note: string | undefined,
  verifiedBy: string | undefined,
  utrReference?: string
): string {
  for (const candidate of [utrReference, note]) {
    const clean = (candidate || '').trim();
    if (!clean) continue;
    const match = clean.match(/Cash handed to:?\s+([^\]]+)$/i);
    if (match && match[1]) {
      return match[1].trim();
    }
  }
  const cleanVerified = (verifiedBy || '').trim();
  if (cleanVerified) {
    return cleanVerified;
  }
  return '';
}

export const CashHandledListView: React.FC<CashHandledListViewProps> = ({
  lang,
  mandalConfig,
  verifiedDonations,
  submissions,
  isAdmin,
  onSaveMandalConfig,
  onSelectPavtiAndOpen,
  onEditReceipt,
  onNavigate,
  showToast,
}) => {
  const [newCollectorName, setNewCollectorName] = useState('');
  const [bulkCollectorsText, setBulkCollectorsText] = useState(
    () => mandalConfig.cashCollectors || ''
  );
  const [editingCollectorOriginal, setEditingCollectorOriginal] = useState<string | null>(null);
  const [editingCollectorValue, setEditingCollectorValue] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCollectorFilter, setSelectedCollectorFilter] = useState<string>('all');
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  React.useEffect(() => {
    setBulkCollectorsText(mandalConfig.cashCollectors || '');
  }, [mandalConfig.cashCollectors]);

  const authorizedCollectors = useMemo(
    () => parseCollectors(mandalConfig.cashCollectors),
    [mandalConfig.cashCollectors]
  );

  // Build map of submissionId / pavtiNumber -> collector name from submissions
  const submissionCollectorByPavti = useMemo(() => {
    const map = new Map<string, string>();
    for (const sub of submissions) {
      if (sub.paymentMode === 'cash') {
        const extracted = extractCollectorFromNote(
          sub.adminNote,
          sub.verifiedBy,
          sub.utrReference
        );
        if (extracted && sub.pavtiNumber) {
          map.set(sub.pavtiNumber, extracted);
        }
      }
    }
    return map;
  }, [submissions]);

  const cashVerifiedDonations = useMemo(
    () => verifiedDonations.filter((d) => d.paymentMode === 'cash' && d.donationType !== 'in_kind'),
    [verifiedDonations]
  );

  const cashPendingSubmissions = useMemo(
    () =>
      submissions.filter(
        (s) =>
          s.paymentMode === 'cash' &&
          (s.status === 'pending_verification' || s.status === 'clarification_requested')
      ),
    [submissions]
  );

  const collectorRows = useMemo<CollectorSummaryRow[]>(() => {
    const map = new Map<string, CollectorSummaryRow>();

    for (const name of authorizedCollectors) {
      map.set(name.toLowerCase(), {
        name,
        isAuthorized: true,
        verifiedCount: 0,
        verifiedAmount: 0,
        pendingCount: 0,
        pendingAmount: 0,
        totalAmount: 0,
      });
    }

    const resolveCollectorKey = (rawCollector: string): string => {
      const clean = rawCollector.trim();
      if (!clean) return '__unassigned__';
      const lower = clean.toLowerCase();
      if (map.has(lower)) return lower;
      for (const authName of authorizedCollectors) {
        if (
          lower.includes(authName.toLowerCase()) ||
          authName.toLowerCase().includes(lower)
        ) {
          return authName.toLowerCase();
        }
      }
      if (!map.has(lower)) {
        map.set(lower, {
          name: clean,
          isAuthorized: false,
          verifiedCount: 0,
          verifiedAmount: 0,
          pendingCount: 0,
          pendingAmount: 0,
          totalAmount: 0,
        });
      }
      return lower;
    };

    for (const donation of cashVerifiedDonations) {
      const fromSub = submissionCollectorByPavti.get(donation.pavtiNumber) || '';
      const rawName =
        fromSub ||
        donation.verifiedBy ||
        (lang === 'mr' ? 'थेट काउंटर पावती' : 'Direct Counter Entry');
      const key = resolveCollectorKey(rawName);
      const row = map.get(key);
      if (row) {
        row.verifiedCount += 1;
        row.verifiedAmount += Number(donation.amount) || 0;
        row.totalAmount = row.verifiedAmount + row.pendingAmount;
      }
    }

    for (const pending of cashPendingSubmissions) {
      const rawName =
        extractCollectorFromNote(pending.adminNote, pending.verifiedBy, pending.utrReference) ||
        (lang === 'mr' ? 'अवर्गीकृत संकलक' : 'Unassigned Collector');
      const key = resolveCollectorKey(rawName);
      const row = map.get(key);
      if (row) {
        row.pendingCount += 1;
        row.pendingAmount += Number(pending.amount) || 0;
        row.totalAmount = row.verifiedAmount + row.pendingAmount;
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (a.isAuthorized !== b.isAuthorized) return a.isAuthorized ? -1 : 1;
      return b.totalAmount - a.totalAmount;
    });
  }, [
    authorizedCollectors,
    cashVerifiedDonations,
    cashPendingSubmissions,
    submissionCollectorByPavti,
    lang,
  ]);

  const filteredCollectorRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return collectorRows;
    return collectorRows.filter((r) => r.name.toLowerCase().includes(q));
  }, [collectorRows, searchQuery]);

  const totalVerifiedCash = useMemo(
    () => cashVerifiedDonations.reduce((sum, d) => sum + (Number(d.amount) || 0), 0),
    [cashVerifiedDonations]
  );

  const totalPendingCash = useMemo(
    () => cashPendingSubmissions.reduce((sum, s) => sum + (Number(s.amount) || 0), 0),
    [cashPendingSubmissions]
  );

  const handleAddCollector = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || isSaving) return;
    setErrorMsg('');

    const cleanName = newCollectorName.replace(/,/g, ' ').trim();
    if (cleanName.length < 2) {
      setErrorMsg(
        lang === 'mr'
          ? 'कृपया संकलकाचे पूर्ण नाव प्रविष्ट करा (किमान २ अक्षरे).'
          : 'Please enter a valid collector name (at least 2 characters).'
      );
      return;
    }

    const exists = authorizedCollectors.some(
      (c) => c.toLowerCase() === cleanName.toLowerCase()
    );
    if (exists) {
      setErrorMsg(
        lang === 'mr'
          ? `"${cleanName}" हे नाव आधीपासूनच यादीत समाविष्ट आहे.`
          : `"${cleanName}" is already in the authorized cash collectors list.`
      );
      return;
    }

    const nextCollectors = [...authorizedCollectors, cleanName];
    setIsSaving(true);
    try {
      await onSaveMandalConfig({
        ...mandalConfig,
        cashCollectors: nextCollectors.join(', '),
      });
      setNewCollectorName('');
      showToast(
        lang === 'mr'
          ? `रोख संकलक "${cleanName}" यादीत यशस्वीरित्या जोडले गेले!`
          : `Added "${cleanName}" to the Cash Handled List.`
      );
    } catch {
      setErrorMsg(
        lang === 'mr'
          ? 'संकलक जोडताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.'
          : 'Could not add collector. Please try again.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleEditCollectorSave = async (originalName: string) => {
    if (!isAdmin || isSaving) return;
    setErrorMsg('');

    const cleanNewName = editingCollectorValue.replace(/[,，;\n]/g, ' ').trim();
    if (cleanNewName.length < 2) {
      setErrorMsg(
        lang === 'mr'
          ? 'कृपया संकलकाचे पूर्ण नाव प्रविष्ट करा (किमान २ अक्षरे).'
          : 'Please enter a valid collector name (at least 2 characters).'
      );
      return;
    }

    const duplicate = authorizedCollectors.some(
      (c) =>
        c.toLowerCase() !== originalName.toLowerCase() &&
        c.toLowerCase() === cleanNewName.toLowerCase()
    );
    if (duplicate) {
      setErrorMsg(
        lang === 'mr'
          ? `"${cleanNewName}" हे नाव आधीपासूनच यादीत समाविष्ट आहे.`
          : `"${cleanNewName}" is already in the authorized cash collectors list.`
      );
      return;
    }

    const nextCollectors = authorizedCollectors.map((c) =>
      c.toLowerCase() === originalName.toLowerCase() ? cleanNewName : c
    );

    setIsSaving(true);
    try {
      await onSaveMandalConfig({
        ...mandalConfig,
        cashCollectors: nextCollectors.join(', '),
      });
      if (selectedCollectorFilter.toLowerCase() === originalName.toLowerCase()) {
        setSelectedCollectorFilter(cleanNewName);
      }
      setEditingCollectorOriginal(null);
      setEditingCollectorValue('');
      showToast(
        lang === 'mr'
          ? `रोख संकलकाचे नाव "${cleanNewName}" असे अद्ययावत केले गेले!`
          : `Updated collector name to "${cleanNewName}".`
      );
    } catch {
      setErrorMsg(
        lang === 'mr'
          ? 'संकलकाचे नाव संपादित करताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.'
          : 'Could not update collector name. Please try again.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveBulkCollectors = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || isSaving) return;
    setErrorMsg('');

    const parsed = parseCollectors(bulkCollectorsText);
    setIsSaving(true);
    try {
      await onSaveMandalConfig({
        ...mandalConfig,
        cashCollectors: parsed.join(', '),
      });
      showToast(
        lang === 'mr'
          ? 'रोख संकलकांची नावे यशस्वीरित्या जतन झाली!'
          : 'Cash collectors names saved successfully!'
      );
    } catch {
      setErrorMsg(
        lang === 'mr'
          ? 'रोख संकलकांची नावे जतन करताना त्रुटी आली.'
          : 'Could not save cash collectors names.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteCollector = async (collectorName: string) => {
    if (!isAdmin || isSaving) return;
    setErrorMsg('');

    const nextCollectors = authorizedCollectors.filter(
      (c) => c.toLowerCase() !== collectorName.toLowerCase()
    );

    setIsSaving(true);
    try {
      await onSaveMandalConfig({
        ...mandalConfig,
        cashCollectors: nextCollectors.join(', '),
      });
      if (selectedCollectorFilter.toLowerCase() === collectorName.toLowerCase()) {
        setSelectedCollectorFilter('all');
      }
      showToast(
        lang === 'mr'
          ? `रोख संकलक "${collectorName}" यादीतून काढले गेले.`
          : `Removed "${collectorName}" from the Cash Handled List.`
      );
    } catch {
      setErrorMsg(
        lang === 'mr'
          ? 'संकलक काढताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.'
          : 'Could not delete collector. Please try again.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const filteredCashReceipts = useMemo(() => {
    return cashVerifiedDonations.filter((d) => {
      const collector =
        submissionCollectorByPavti.get(d.pavtiNumber) ||
        d.verifiedBy ||
        (lang === 'mr' ? 'थेट काउंटर पावती' : 'Direct Counter Entry');
      if (
        selectedCollectorFilter !== 'all' &&
        collector.toLowerCase() !== selectedCollectorFilter.toLowerCase()
      ) {
        return false;
      }
      if (!searchQuery.trim()) return true;
      const q = searchQuery.trim().toLowerCase();
      return (
        d.donorName.toLowerCase().includes(q) ||
        d.pavtiNumber.toLowerCase().includes(q) ||
        collector.toLowerCase().includes(q)
      );
    });
  }, [
    cashVerifiedDonations,
    submissionCollectorByPavti,
    selectedCollectorFilter,
    searchQuery,
    lang,
  ]);

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl p-6 border border-[#efe8dc] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-bold text-[#a43700] flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[18px]">payments</span>
            <span>
              {lang === 'mr'
                ? 'अधिकृत रोख वर्गणी संकलक व हिशोब'
                : 'Authorized Cash Collectors & Reconciliation'}
            </span>
          </div>
          <h1 className="text-2xl font-extrabold text-[#171c23]">
            {lang === 'mr'
              ? 'रोख संकलक यादी'
              : 'Cash Handled List'}
          </h1>
          <p className="text-xs sm:text-sm text-[#5a4138]">
            {lang === 'mr'
              ? 'मंडळाच्या वतीने रोख वर्गणी स्वीकारणारे अधिकृत सभासद आणि त्यांच्याकडील जमा रोख रकमेचा पारदर्शक तपशील.'
              : 'Official Mandal members authorized to receive cash donations and their transparent cash collection totals.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('blank_pavti')}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-[#a43700] hover:bg-[#8c2d00] text-white text-xs font-extrabold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            {lang === 'mr' ? 'रोख / वस्तू पावती' : 'Cash / In-Kind Receipt'}
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-4 border border-[#efe8dc]">
          <div className="text-xs font-bold text-[#5a4138]">
            {lang === 'mr' ? 'अधिकृत रोख संकलक' : 'Authorized Cash Collectors'}
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-[#171c23] mt-1">
            {formatDigitsForLang(authorizedCollectors.length, lang)}
          </div>
          <div className="text-[11px] text-[#5a4138] mt-0.5">
            {lang === 'mr' ? 'सक्रिय संकलक सभासद' : 'Active collector members'}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-[#efe8dc]">
          <div className="text-xs font-bold text-[#5a4138]">
            {lang === 'mr' ? 'प्रमाणित रोख संकलन' : 'Verified Cash Collected'}
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-[#16a34a] mt-1">
            {formatINR(totalVerifiedCash, lang)}
          </div>
          <div className="text-[11px] text-[#5a4138] mt-0.5">
            {lang === 'mr'
              ? `${formatDigitsForLang(cashVerifiedDonations.length, lang)} प्रमाणित रोख पावत्या`
              : `${cashVerifiedDonations.length} verified cash receipts`}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-[#efe8dc]">
          <div className="text-xs font-bold text-[#5a4138]">
            {lang === 'mr' ? 'प्रलंबित रोख पडताळणी' : 'Pending Cash Verification'}
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-[#d97706] mt-1">
            {formatINR(totalPendingCash, lang)}
          </div>
          <div className="text-[11px] text-[#5a4138] mt-0.5">
            {lang === 'mr'
              ? `${formatDigitsForLang(cashPendingSubmissions.length, lang)} पावत्या पडताळणीच्या प्रतीक्षेत`
              : `${cashPendingSubmissions.length} entries awaiting verification`}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-[#efe8dc]">
          <div className="text-xs font-bold text-[#5a4138]">
            {lang === 'mr' ? 'एकूण हाताळलेली रोख' : 'Total Cash Handled'}
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-[#a43700] mt-1">
            {formatINR(totalVerifiedCash + totalPendingCash, lang)}
          </div>
          <div className="text-[11px] text-[#5a4138] mt-0.5">
            {lang === 'mr' ? 'प्रमाणित + प्रलंबित एकत्रित' : 'Verified + pending combined'}
          </div>
        </div>
      </div>

      {/* Add / Manage Collectors Card */}
      <div className="bg-white rounded-2xl p-5 border border-[#efe8dc] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-[#171c23]">
              {lang === 'mr'
                ? 'नवीन अधिकृत रोख संकलक जोडा किंवा हटवा'
                : 'Add or Delete Authorized Cash Collector'}
            </h2>
            <p className="text-xs text-[#5a4138]">
              {lang === 'mr'
                ? 'येथे जोडलेली नावे तात्काळ "रोख / वस्तू पावती -> सदस्याला रोख रक्कम दिली" पर्यायामध्ये दिसतील.'
                : 'Names added here immediately appear in the "Cash Handed to Member" field on the Cash / In-Kind Receipt page.'}
            </p>
          </div>

          {!isAdmin && (
            <button
              type="button"
              onClick={() => onNavigate('admin')}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#fff8e1] border border-[#feb300] text-[#802a00] text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">lock</span>
              <span>
                {lang === 'mr'
                  ? 'जोडण्यासाठी / काढण्यासाठी प्रशासकीय लॉगिन करा'
                  : 'Admin Login Required to Add / Delete'}
              </span>
            </button>
          )}
        </div>

        {isAdmin && (
          <div className="space-y-3">
            <form onSubmit={handleAddCollector} className="flex flex-col sm:flex-row gap-3">
              <div className="flex-1">
                <label htmlFor="new-cash-collector-input" className="sr-only">
                  {lang === 'mr' ? 'संकलकाचे नाव' : 'Collector Name'}
                </label>
                <input
                  id="new-cash-collector-input"
                  type="text"
                  value={newCollectorName}
                  onChange={(e) => {
                    setNewCollectorName(e.target.value);
                    if (errorMsg) setErrorMsg('');
                  }}
                  placeholder={
                    lang === 'mr'
                      ? 'उदा. श्री. संदीप देशमुख (नवीन रोख संकलकाचे नाव लिहा)'
                      : 'e.g., Sandeep Deshmukh (Enter authorized collector full name)'
                  }
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#fcfbf7] border border-[#e2d9cc] focus:border-[#e65100] focus:outline-none text-sm font-medium"
                />
              </div>
              <button
                type="submit"
                disabled={isSaving}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#a43700] hover:bg-[#8c2d00] disabled:opacity-50 text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]">person_add</span>
                <span>
                  {isSaving
                    ? lang === 'mr'
                      ? 'जतन होत आहे...'
                      : 'Saving...'
                    : lang === 'mr'
                    ? 'संकलक जोडा'
                    : 'Add Collector'}
                </span>
              </button>
            </form>

            <form
              onSubmit={handleSaveBulkCollectors}
              className="p-3.5 rounded-xl bg-[#fcfbf7] border border-[#e2d9cc] space-y-2"
            >
              <label
                htmlFor="bulk-cash-collectors-input"
                className="block text-xs font-bold text-[#5a4138]"
              >
                {lang === 'mr'
                  ? 'रोख संकलकांची नावे (स्वल्पविरामाने वेगळी करा)'
                  : 'Cash collectors (comma-separated names)'}
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  id="bulk-cash-collectors-input"
                  type="text"
                  value={bulkCollectorsText}
                  onChange={(e) => {
                    setBulkCollectorsText(e.target.value);
                    if (errorMsg) setErrorMsg('');
                  }}
                  placeholder={
                    lang === 'mr'
                      ? 'उदा. सागर जाधव, राहुल कुलकर्णी, अमित पाटील'
                      : 'e.g., Sagar Jadhav, Rahul Kulkarni, Amit Patil'
                  }
                  className="flex-1 min-h-[42px] px-3.5 py-2 rounded-xl bg-white border border-[#e2d9cc] focus:border-[#e65100] focus:outline-none text-sm"
                />
                <button
                  type="submit"
                  disabled={isSaving}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[#55290f] hover:bg-[#3a1b08] disabled:opacity-50 text-white text-xs font-extrabold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {lang === 'mr' ? 'नावे जतन करा' : 'Save Names'}
                </button>
              </div>
            </form>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="text-xs font-bold text-[#ba1a1a] bg-[#ffdad6]/30 border border-[#ba1a1a]/30 rounded-xl px-3.5 py-2.5"
          >
            {errorMsg}
          </div>
        )}
      </div>

      {/* Collectors Table */}
      <div className="bg-white rounded-2xl border border-[#efe8dc] overflow-hidden">
        <div className="p-5 border-b border-[#efe8dc] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-[#171c23]">
              {lang === 'mr'
                ? 'रोख संकलक निहाय जमा रक्कम'
                : 'Cash Handled By Each Collector'}
            </h2>
            <p className="text-xs text-[#5a4138]">
              {lang === 'mr'
                ? 'प्रत्येक संकलकाने स्वीकारलेल्या रोख देणग्यांची प्रमाणित व प्रलंबित आकडेवारी'
                : 'Verified and pending cash amounts attributed to each collector'}
            </p>
          </div>

          <div className="relative w-full sm:w-72">
            <span className="material-symbols-outlined text-[18px] text-[#5a4138] absolute left-3 top-1/2 -translate-y-1/2">
              search
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                lang === 'mr'
                  ? 'संकलक किंवा पावती शोधा...'
                  : 'Search collector or receipt...'
              }
              className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-xl bg-[#fcfbf7] border border-[#e2d9cc] text-xs font-medium focus:outline-none focus:border-[#e65100]"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#fcfbf7] border-b border-[#efe8dc] text-[11px] font-extrabold text-[#5a4138]">
                <th className="py-3 px-4">
                  {lang === 'mr' ? 'अ.क्र.' : '#'}
                </th>
                <th className="py-3 px-4">
                  {lang === 'mr' ? 'रोख संकलकाचे नाव' : 'Collector Name'}
                </th>
                <th className="py-3 px-4">
                  {lang === 'mr' ? 'स्थिती' : 'Status'}
                </th>
                <th className="py-3 px-4 text-right">
                  {lang === 'mr' ? 'प्रमाणित पावत्या' : 'Verified Receipts'}
                </th>
                <th className="py-3 px-4 text-right">
                  {lang === 'mr' ? 'प्रमाणित रोख (₹)' : 'Verified Cash (₹)'}
                </th>
                <th className="py-3 px-4 text-right">
                  {lang === 'mr' ? 'प्रलंबित रोख (₹)' : 'Pending Cash (₹)'}
                </th>
                <th className="py-3 px-4 text-right">
                  {lang === 'mr' ? 'एकूण रोख (₹)' : 'Total Handled (₹)'}
                </th>
                <th className="py-3 px-4 text-right">
                  {lang === 'mr' ? 'कृती' : 'Action'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#efe8dc] text-sm">
              {filteredCollectorRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 px-4 text-center text-xs text-[#5a4138]">
                    {lang === 'mr'
                      ? 'कोणतेही रोख संकलक सापडले नाहीत.'
                      : 'No matching cash collectors found.'}
                  </td>
                </tr>
              ) : (
                filteredCollectorRows.map((row, idx) => {
                  const isEditingThisRow =
                    editingCollectorOriginal !== null &&
                    editingCollectorOriginal.toLowerCase() === row.name.toLowerCase();
                  return (
                    <tr
                      key={row.name}
                      className="hover:bg-[#fffaf0] transition-colors"
                    >
                      <td className="py-3.5 px-4 font-mono tabular-nums text-xs text-[#5a4138]">
                        {idx + 1}
                      </td>
                      <td className="py-3.5 px-4 font-bold text-[#171c23]">
                        {isEditingThisRow ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={editingCollectorValue}
                              onChange={(e) => setEditingCollectorValue(e.target.value)}
                              aria-label={
                                lang === 'mr' ? 'रोख संकलकाचे नाव संपादित करा' : 'Edit collector name'
                              }
                              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white border border-[#e65100] text-xs font-bold text-[#171c23] focus:outline-none"
                            />
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => void handleEditCollectorSave(row.name)}
                              className="min-h-[34px] px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              {lang === 'mr' ? 'जतन करा' : 'Save'}
                            </button>
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => {
                                setEditingCollectorOriginal(null);
                                setEditingCollectorValue('');
                              }}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-neutral-200 hover:bg-neutral-300 text-[#171c23] text-xs font-bold cursor-pointer"
                            >
                              {lang === 'mr' ? 'रद्द' : 'Cancel'}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedCollectorFilter((prev) =>
                                prev.toLowerCase() === row.name.toLowerCase() ? 'all' : row.name
                              )
                            }
                            className="text-left hover:text-[#a43700] cursor-pointer"
                          >
                            {row.name}
                          </button>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-[#5a4138]">
                        {row.isAuthorized
                          ? lang === 'mr'
                            ? 'अधिकृत संकलक'
                            : 'Authorized Collector'
                          : lang === 'mr'
                          ? 'मागील / काउंटर नोंद'
                          : 'Counter / Historical'}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs font-bold text-[#171c23]">
                        {row.verifiedCount}
                        {row.pendingCount > 0 ? ` (+${row.pendingCount})` : ''}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-bold text-[#16a34a]">
                        {formatINR(row.verifiedAmount, lang)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-bold text-[#d97706]">
                        {formatINR(row.pendingAmount, lang)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-extrabold text-[#171c23]">
                        {formatINR(row.totalAmount, lang)}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        {row.isAuthorized ? (
                          isAdmin ? (
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {!isEditingThisRow && (
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => {
                                    setEditingCollectorOriginal(row.name);
                                    setEditingCollectorValue(row.name);
                                  }}
                                  className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#fff0d6] hover:bg-[#ffe4b5] text-[#802a00] text-xs font-extrabold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-50"
                                >
                                  <span className="material-symbols-outlined text-[16px]">
                                    edit
                                  </span>
                                  <span>{lang === 'mr' ? 'संपादित करा' : 'Edit'}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => handleDeleteCollector(row.name)}
                                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#ffdad6]/50 hover:bg-[#ffdad6] text-[#ba1a1a] text-xs font-extrabold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-50"
                              >
                                <span className="material-symbols-outlined text-[16px]">
                                  delete
                                </span>
                                <span>{lang === 'mr' ? 'हटवा' : 'Delete'}</span>
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-[#5a4138]">
                              {lang === 'mr' ? 'केवळ खजिनदार' : 'Admin only'}
                            </span>
                          )
                        ) : (
                          <span className="text-xs text-[#5a4138]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Verified Cash Receipts Breakdown */}
      <div className="bg-white rounded-2xl border border-[#efe8dc] overflow-hidden">
        <div className="p-5 border-b border-[#efe8dc] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-[#171c23]">
              {lang === 'mr'
                ? 'प्रमाणित रोख वर्गणी पावत्या'
                : 'Verified Cash Donation Receipts'}
            </h2>
            <p className="text-xs text-[#5a4138]">
              {selectedCollectorFilter === 'all'
                ? lang === 'mr'
                  ? 'सर्व रोख संकलकांमार्फत जमा झालेल्या प्रमाणित पावत्या'
                  : 'All verified cash receipts across collectors'
                : lang === 'mr'
                ? `संकलक फिल्टर: ${selectedCollectorFilter}`
                : `Filtered by collector: ${selectedCollectorFilter}`}
            </p>
          </div>

          {selectedCollectorFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setSelectedCollectorFilter('all')}
              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#fcfbf7] border border-[#e2d9cc] text-xs font-bold text-[#5a4138] hover:text-[#171c23] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {lang === 'mr' ? 'सर्व पावत्या दाखवा' : 'Show All Receipts'}
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#fcfbf7] border-b border-[#efe8dc] text-[11px] font-extrabold text-[#5a4138]">
                <th className="py-3 px-4">
                  {lang === 'mr' ? 'पावती क्र.' : 'Pavti No.'}
                </th>
                <th className="py-3 px-4">
                  {lang === 'mr' ? 'देणगीदाराचे नाव' : 'Donor Name'}
                </th>
                <th className="py-3 px-4">
                  {lang === 'mr' ? 'रोख संकलक / पडताळणी' : 'Cash Handled By'}
                </th>
                <th className="py-3 px-4 text-right">
                  {lang === 'mr' ? 'रोख रक्कम (₹)' : 'Cash Amount (₹)'}
                </th>
                <th className="py-3 px-4 text-right">
                  {lang === 'mr' ? 'पावती पहा' : 'Receipt'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#efe8dc] text-sm">
              {filteredCashReceipts.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 px-4 text-center text-xs text-[#5a4138]">
                    {lang === 'mr'
                      ? 'कोणतीही प्रमाणित रोख पावती सापडली नाही.'
                      : 'No verified cash receipts found.'}
                  </td>
                </tr>
              ) : (
                filteredCashReceipts.map((donation) => {
                  const collectorName =
                    submissionCollectorByPavti.get(donation.pavtiNumber) ||
                    donation.verifiedBy ||
                    (lang === 'mr' ? 'थेट काउंटर पावती' : 'Direct Counter Entry');
                  return (
                    <tr
                      key={donation.id}
                      className="hover:bg-[#fffaf0] transition-colors"
                    >
                      <td className="py-3 px-4 font-mono tabular-nums text-xs font-bold text-[#a43700]">
                        #{formatPavtiNumberForLang(donation.pavtiNumber, lang)}
                      </td>
                      <td className="py-3 px-4 font-semibold text-[#171c23]">
                        {donation.donorName}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#5a4138]">
                        {collectorName}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-[#171c23]">
                        {formatINR(donation.amount, lang)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {isAdmin && onEditReceipt && (
                            <button
                              type="button"
                              onClick={() => onEditReceipt({ pavti: donation })}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#fcfbf7] hover:bg-[#fff0d6] border border-[#efc982] text-[#802a00] text-xs font-extrabold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[15px]">edit</span>
                              <span>{lang === 'mr' ? 'संपादित करा' : 'Edit'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onSelectPavtiAndOpen(donation)}
                            className="min-h-[34px] px-3 py-1 rounded-lg bg-[#fff0d6] hover:bg-[#ffe4b5] text-[#9c3d08] text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            {lang === 'mr' ? 'पावती पहा' : 'View Pavti'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pending Cash Submissions (Admin-only editable list if any exist) */}
      {isAdmin && cashPendingSubmissions.length > 0 && (
        <div className="bg-white rounded-2xl border border-[#efe8dc] overflow-hidden">
          <div className="p-5 border-b border-[#efe8dc]">
            <h2 className="text-base font-extrabold text-[#171c23]">
              {lang === 'mr'
                ? 'प्रलंबित रोख पावत्या (पडताळणी बाकी)'
                : 'Pending Cash Receipts (Awaiting Verification)'}
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#fcfbf7] border-b border-[#efe8dc] text-[11px] font-extrabold text-[#5a4138]">
                  <th className="py-3 px-4">{lang === 'mr' ? 'पावती क्र.' : 'Receipt No.'}</th>
                  <th className="py-3 px-4">{lang === 'mr' ? 'देणगीदाराचे नाव' : 'Donor Name'}</th>
                  <th className="py-3 px-4">{lang === 'mr' ? 'रोख संकलक' : 'Collector'}</th>
                  <th className="py-3 px-4 text-right">{lang === 'mr' ? 'रक्कम (₹)' : 'Amount (₹)'}</th>
                  <th className="py-3 px-4 text-right">{lang === 'mr' ? 'कृती' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efe8dc] text-sm">
                {cashPendingSubmissions.map((sub) => {
                  const collectorName =
                    extractCollectorFromNote(sub.adminNote, sub.verifiedBy, sub.utrReference) ||
                    (lang === 'mr' ? 'अवर्गीकृत संकलक' : 'Unassigned Collector');
                  return (
                    <tr key={sub.id} className="hover:bg-[#fffaf0] transition-colors">
                      <td className="py-3 px-4 font-mono tabular-nums text-xs font-bold text-[#a43700]">
                        #{formatPavtiNumberForLang(sub.pavtiNumber, lang)}
                      </td>
                      <td className="py-3 px-4 font-semibold text-[#171c23]">{sub.donorName}</td>
                      <td className="py-3 px-4 text-xs text-[#5a4138]">{collectorName}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-[#d97706]">
                        {formatINR(sub.amount, lang)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {onEditReceipt && (
                          <button
                            type="button"
                            onClick={() => onEditReceipt({ submission: sub })}
                            className="min-h-[34px] px-3 py-1 rounded-lg bg-[#fff0d6] hover:bg-[#ffe4b5] border border-[#efc982] text-[#802a00] text-xs font-extrabold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[15px]">edit</span>
                            <span>{lang === 'mr' ? 'संपादित करा' : 'Edit'}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
