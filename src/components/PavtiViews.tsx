import React, { useState, useMemo } from 'react';
import {
  Language,
  MandalConfig,
  PublicDonation,
  DonationSubmission,
  AppTab,
  parseDonationPurposes,
  formatDonationPurposeLabel,
} from '../types';
import {
  formatINR,
  amountToWords,
  generateQrMatrix,
  generateUniquePavtiNumber,
  getFestivalYearAscii,
  getTodayDateInputValue,
  formatDonationDateDisplay,
  formatPavtiNumberForLang,
  formatDigitsForLang,
} from '../utils/helpers';
import {
  downloadOfficialPavtiPdf,
  downloadBlankPavtiPdf,
} from '../utils/pdfGenerator';

interface DigitalPavtiProps {
  lang: Language;
  mandalConfig: MandalConfig;
  verifiedDonations: PublicDonation[];
  submissions?: DonationSubmission[];
  selectedPavti: PublicDonation | null;
  isAdmin?: boolean;
  isGlobalFilterActive?: boolean;
  activeFilterSummary?: string;
  onResetGlobalFilters?: () => void;
  onSelectPavti: (pavti: PublicDonation) => void;
  onEditReceipt?: (target: { pavti?: PublicDonation; submission?: DonationSubmission }) => void;
  onShareWhatsApp?: (pavti: PublicDonation) => void;
  onNavigate: (tab: AppTab) => void;
  showToast: (msg: string) => void;
}

/**
 * Recreates `digital_pavti` Stitch screen (`digital_pavti/code.html`):
 * - Verified Digital Pavti with scalloped border, 100% Devotee Choice itemized Seva breakdown,
 *   real downloadable binary `.pdf` Pavti file, print-ready A4 layout, and WhatsApp text copy.
 */
export const DigitalPavtiView: React.FC<DigitalPavtiProps> = ({
  lang,
  mandalConfig,
  verifiedDonations,
  submissions = [],
  selectedPavti,
  isAdmin = false,
  isGlobalFilterActive = false,
  activeFilterSummary = '',
  onResetGlobalFilters,
  onSelectPavti,
  onEditReceipt,
  onShareWhatsApp,
  onNavigate,
  showToast,
}) => {
  const phoneByPavti = useMemo(() => {
    const map = new Map<string, string>();
    for (const sub of submissions) {
      const cleanPhone = (sub.phone || '').trim();
      if (sub.pavtiNumber && cleanPhone && !cleanPhone.startsWith('N/A')) {
        map.set(sub.pavtiNumber, cleanPhone);
      }
    }
    return map;
  }, [submissions]);

  const resolvePavtiPhone = (item: PublicDonation | null): string => {
    if (!item) return '';
    const direct = (item.phone || '').trim();
    if (direct && !direct.startsWith('N/A')) return direct;
    return phoneByPavti.get(item.pavtiNumber) || '';
  };

  const activePavti = selectedPavti || verifiedDonations[0] || null;
  const activePavtiPhone = resolvePavtiPhone(activePavti);

  const qrMatrix = useMemo(() => {
    const payload = activePavti
      ? `ASVMM-VERIFIED|PAVTI:${activePavti.pavtiNumber}|DONOR:${activePavti.donorName}|AMT:${activePavti.amount}`
      : 'ASVMM-VERIFIED';
    return generateQrMatrix(payload, 21);
  }, [activePavti]);

  const handleDownloadPdf = () => {
    if (!activePavti) return;
    downloadOfficialPavtiPdf(
      { ...activePavti, phone: activePavtiPhone || activePavti.phone },
      mandalConfig,
      lang
    );
    const displayNo = formatPavtiNumberForLang(activePavti.pavtiNumber, lang);
    showToast(
      lang === 'mr'
        ? `अधिकृत डिजिटल पावती #${displayNo}.pdf डाउनलोड झाली!`
        : `Official Digital Pavti #${displayNo}.pdf downloaded!`
    );
  };

  const handlePrint = () => {
    window.print();
  };

  const handleShareWhatsAppText = async () => {
    if (!activePavti) return;
    const formattedDate = formatDonationDateDisplay(activePavti.donationDate, lang);
    const formattedNo = formatPavtiNumberForLang(activePavti.pavtiNumber, lang);
    const formattedYear = formatDigitsForLang(mandalConfig.festivalYear, lang);
    const text =
      lang === 'mr'
        ? `🙏 *${mandalConfig.mandalNameMr}* (${formattedYear})\n` +
          `✅ *अधिकृत प्रमाणित डिजिटल पावती*\n` +
          `पावती क्र.: #${formattedNo}\n` +
          (formattedDate ? `दिनांक: ${formattedDate}\n` : '') +
          `देणगीदार: ${activePavti.donorName}\n` +
          (activePavti.amount > 0
            ? `प्रमाणित रक्कम: ${formatINR(activePavti.amount, 'mr')} (${amountToWords(
                activePavti.amount,
                'mr'
              )})\n`
            : '') +
          (activePavti.inKindItemName
            ? `वस्तू देणगी: ${activePavti.inKindItemName} (${activePavti.inKindQuantity})\n`
            : '') +
          `पडताळणी: ${activePavti.verifiedBy}\n|| गणपती बाप्पा मोरया ||`
        : `🙏 *${mandalConfig.mandalNameEn}* (${formattedYear})\n` +
          `✅ *Official Verified Digital Pavti*\n` +
          `Receipt No: #${formattedNo}\n` +
          (formattedDate ? `Date: ${formattedDate}\n` : '') +
          `Donor: ${activePavti.donorName}\n` +
          `Verified Amount: ${formatINR(activePavti.amount, 'en')}\n` +
          `Verified By: ${activePavti.verifiedBy}`;

    try {
      await navigator.clipboard.writeText(text);
      showToast(
        lang === 'mr'
          ? 'व्हॉट्सॲप शेअरिंगसाठी पावती तपशील कॉपी केला गेला!'
          : 'Verified Pavti summary copied for WhatsApp sharing!'
      );
    } catch {
      showToast(lang === 'mr' ? 'पावती तयार आहे' : 'Pavti ready');
    }
  };

  if (!activePavti) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12 text-center space-y-4">
        <div className="bg-white rounded-3xl p-8 border border-[#efe8dc] space-y-3">
          <span className="material-symbols-outlined text-[42px] text-[#a43700]">
            receipt_long
          </span>
          <h2 className="text-xl font-extrabold text-[#171c23]">
            {isGlobalFilterActive
              ? lang === 'mr'
                ? `निवडलेल्या फिल्टरसाठी (${activeFilterSummary}) कोणतीही प्रमाणित पावती उपलब्ध नाही`
                : `No Verified Receipts for ${activeFilterSummary}`
              : lang === 'mr'
              ? 'अद्याप कोणतीही प्रमाणित डिजिटल पावती उपलब्ध नाही'
              : 'No Verified Digital Pavti Selected'}
          </h2>
          <p className="text-xs text-[#5a4138]">
            {isGlobalFilterActive
              ? lang === 'mr'
                ? 'सर्व वर्षे व सर्व उत्सवांच्या पावत्या पाहण्यासाठी ग्लोबल फिल्टर रीसेट करा किंवा डॅशबोर्डवर फिल्टर बदला.'
                : 'Reset the Global Filter to view receipts across all years and festivals, or update filters on the Dashboard.'
              : lang === 'mr'
              ? 'खजिनदारांनी बँक स्टेटमेंट किंवा रोख पडताळणी केल्यानंतरच अधिकृत डिजिटल पावती तयार होते.'
              : 'An official Digital Pavti is generated only after Treasurer bank/cash verification.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {isGlobalFilterActive && onResetGlobalFilters && (
              <button
                type="button"
                onClick={onResetGlobalFilters}
                className="px-5 py-2.5 rounded-full bg-[#fff8e1] hover:bg-[#ffefc2] border border-[#efc982] text-[#802a00] text-xs font-extrabold cursor-pointer"
              >
                {lang === 'mr' ? 'ग्लोबल फिल्टर रीसेट करा' : 'Reset Global Filters'}
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('donate')}
              className="px-5 py-2.5 rounded-full bg-[#e65100] text-white text-xs font-bold cursor-pointer"
            >
              {lang === 'mr' ? 'नवीन देणगी नोंदवा' : 'Make a Donation'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isInKindOnly = activePavti.donationType === 'in_kind';

  return (
    <div className="max-w-6xl mx-auto px-4 py-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left 4 Columns (no-print): Selector of Verified Pavtis */}
        <div className="no-print lg:col-span-4 space-y-4">
          <div className="bg-white rounded-2xl p-4 border border-[#efe8dc] shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-[#171c23]">
                {lang === 'mr'
                  ? 'प्रमाणित डिजिटल पावत्या'
                  : 'Verified Digital Pavtis'}
              </h3>
              <span className="text-xs font-bold text-emerald-700">
                {formatDigitsForLang(verifiedDonations.length, lang)}{' '}
                {lang === 'mr' ? 'पावत्या' : 'Receipts'}
              </span>
            </div>

            <div className="space-y-2 max-h-[480px] overflow-y-auto pr-1">
              {verifiedDonations.map((item) => {
                const isSelected = item.id === activePavti.id;
                const itemPhone = resolvePavtiPhone(item);
                const formattedItemNo = formatPavtiNumberForLang(item.pavtiNumber, lang);
                return (
                  <div
                    key={item.id}
                    onClick={() => onSelectPavti(item)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectPavti(item);
                      }
                    }}
                    className={`w-full text-left p-3 rounded-xl border transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-[#fff8e1] border-[#e65100] shadow-2xs'
                        : 'bg-[#fcfbf7] border-[#e4d8c5] hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#5a4138]">
                      <span className="truncate">#{formattedItemNo}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-emerald-700 font-bold">
                          {lang === 'mr' ? '✓ प्रमाणित' : '✓ VERIFIED'}
                        </span>
                        {isAdmin && onEditReceipt && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onEditReceipt({ pavti: item });
                            }}
                            title={lang === 'mr' ? 'पावती संपादित करा' : 'Edit Receipt'}
                            aria-label={
                              lang === 'mr'
                                ? `पावती #${formattedItemNo} संपादित करा`
                                : `Edit Receipt #${formattedItemNo}`
                            }
                            className="p-1 rounded-md bg-[#fff0d6] hover:bg-[#ffe0a8] text-[#802a00] border border-[#efc982] cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[13px] block">
                              edit
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="font-bold text-xs text-[#171c23] truncate mt-0.5">
                      {item.donorName}
                    </div>
                    {itemPhone && (
                      <div className="text-[11px] font-mono text-[#5a4138] mt-0.5">
                        {lang === 'mr' ? 'मोबाईल क्र.: ' : 'Mobile: '}
                        {formatDigitsForLang(itemPhone, lang)}
                      </div>
                    )}
                    <div className="flex items-center justify-between mt-1">
                      <span className="text-[11px] text-[#5a4138]">
                        {item.paymentMode === 'upi_qr'
                          ? lang === 'mr'
                            ? 'यूपीआय क्यूआर'
                            : 'UPI QR'
                          : item.paymentMode === 'cash'
                          ? lang === 'mr'
                            ? 'रोख'
                            : 'Cash'
                          : item.paymentMode === 'cheque'
                          ? lang === 'mr'
                            ? 'धनादेश'
                            : 'Cheque'
                          : lang === 'mr'
                          ? 'वस्तू दान'
                          : 'In-Kind'}
                      </span>
                      <span className="text-xs font-extrabold text-[#a43700] tabular-nums">
                        {item.donationType === 'in_kind'
                          ? item.inKindQuantity
                          : formatINR(item.amount, lang)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Action Buttons: Admin Edit, Real PDF Download, Print, WhatsApp Share */}
          <div className="bg-white rounded-2xl p-4 border border-[#efe8dc] space-y-2.5">
            {isAdmin && onEditReceipt && (
              <button
                type="button"
                onClick={() => onEditReceipt({ pavti: activePavti })}
                className="w-full py-2.5 rounded-xl bg-[#fff0d6] hover:bg-[#ffe4b5] border border-[#efc982] text-[#802a00] font-extrabold text-xs flex items-center justify-center gap-2 shadow-2xs cursor-pointer transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]">edit_note</span>
                <span>
                  {lang === 'mr'
                    ? 'पावती संपादित करा (प्रशासक)'
                    : 'Edit Receipt Details (Admin)'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={handleDownloadPdf}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-[#a43700] to-[#e65100] text-white font-extrabold text-xs flex items-center justify-center gap-2 shadow-sm cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">
                picture_as_pdf
              </span>
              <span>
                {lang === 'mr'
                  ? `पावती पीडीएफ डाउनलोड करा (#${formatPavtiNumberForLang(activePavti.pavtiNumber, lang)})`
                  : `Download Official PDF (Pavti_${formatPavtiNumberForLang(activePavti.pavtiNumber, lang)}.pdf)`}
              </span>
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="w-full py-2.5 rounded-xl bg-[#f8f5ee] hover:bg-[#ffdbcf] border border-[#e4d8c5] text-[#802a00] font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">print</span>
              <span>
                {lang === 'mr'
                  ? 'पावती थेट प्रिंट करा'
                  : 'Print Official Pavti'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (onShareWhatsApp) {
                  onShareWhatsApp({
                    ...activePavti,
                    phone: activePavtiPhone || activePavti.phone,
                  });
                } else {
                  void handleShareWhatsAppText();
                }
              }}
              className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-colors"
            >
              <span className="material-symbols-outlined text-[18px]">share</span>
              <span>
                {lang === 'mr'
                  ? 'व्हॉट्सॲपवर पावती शेअर करा'
                  : 'Share Pavti on WhatsApp'}
              </span>
            </button>
          </div>
        </div>

        {/* Right 8 Columns: Official Scalloped Digital Pavti Certificate */}
        <div className="lg:col-span-8">
          <div className="bg-white rounded-3xl overflow-hidden border-2 border-[#e4d8c5] shadow-xl">
            {/* Top Scalloped Edge */}
            <div className="scallop-top" />

            {/* Ceremonial Saffron Header */}
            <div className="bg-gradient-to-b from-[#a43700] to-[#c94600] text-white p-6 md:p-8 text-center space-y-2 border-b-4 border-[#feb300]">
              <div className="text-xs font-bold text-[#ffdeac] tracking-widest">
                {lang === 'mr'
                  ? `|| श्री गणेशाय नमः || • ${formatDonationPurposeLabel(
                      activePavti.donationPurpose || 'Ganesh Utsav',
                      'mr'
                    )} ${formatDigitsForLang(mandalConfig.festivalYear, 'mr')}`
                  : `|| Shri Ganeshaya Namah || • ${formatDonationPurposeLabel(
                      activePavti.donationPurpose || 'Ganesh Utsav',
                      'en'
                    )} ${formatDigitsForLang(mandalConfig.festivalYear, 'en')}`}
              </div>
              <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight flex items-center justify-center gap-2.5">
                <img
                  src="/ganesha-line-art-gold.png"
                  alt=""
                  className="h-12 w-12 object-contain drop-shadow-sm shrink-0 text-[#feb300]"
                />
                <span>
                  {lang === 'mr' ? mandalConfig.mandalNameMr : mandalConfig.mandalNameEn}
                </span>
              </h1>
              <p className="text-xs text-[#ffdbcf]">
                {lang === 'mr' ? mandalConfig.addressMr : mandalConfig.addressEn} •{' '}
                {lang === 'mr' ? 'नोंदणी क्र.:' : 'Reg. No.:'}{' '}
                {formatDigitsForLang(mandalConfig.regNumber, lang)}
              </p>

              <div className="pt-2 flex items-center justify-center gap-3 text-xs font-extrabold text-[#ffdeac]">
                <span className="flex items-center gap-1">
                  <span className="material-symbols-outlined text-[16px] text-[#feb300]">
                    verified
                  </span>
                  <span>
                    {lang === 'mr'
                      ? 'अधिकृत प्रमाणित डिजिटल पावती'
                      : 'OFFICIAL VERIFIED DIGITAL PAVTI'}
                  </span>
                </span>
              </div>
            </div>

            {/* Receipt Body */}
            <div className="p-6 md:p-8 space-y-6 bg-[#fcfbf7]">
              {/* Top Meta Row */}
              <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#e4d8c5]">
                <div>
                  <span className="text-xs text-[#5a4138] block">
                    {lang === 'mr' ? 'अद्वितीय पावती क्रमांक' : 'Unique Receipt No.'}
                  </span>
                  <span className="font-mono text-base font-extrabold text-[#a43700]">
                    #{formatPavtiNumberForLang(activePavti.pavtiNumber, lang)}
                  </span>
                </div>

                {activePavti.donationDate && (
                  <div>
                    <span className="text-xs text-[#5a4138] block">
                      {lang === 'mr' ? 'दिनांक / तारीख' : 'Date'}
                    </span>
                    <span className="font-mono text-sm font-extrabold text-[#171c23]">
                      {formatDonationDateDisplay(activePavti.donationDate, lang)}
                    </span>
                  </div>
                )}

                <div className="text-right">
                  <span className="text-xs text-[#5a4138] block">
                    {lang === 'mr' ? 'पेमेंट माध्यम व स्थिती' : 'Payment Mode & Status'}
                  </span>
                  <span className="text-xs font-extrabold text-emerald-700">
                    {activePavti.paymentMode === 'upi_qr'
                      ? lang === 'mr'
                        ? '✓ यूपीआय क्यूआर (बँक स्टेटमेंट प्रमाणित)'
                        : '✓ UPI QR (Bank Statement Verified)'
                      : activePavti.paymentMode === 'cash'
                      ? lang === 'mr'
                        ? '✓ रोख जमा (काउंटर प्रमाणित)'
                        : '✓ Counter Cash Verified'
                      : activePavti.paymentMode === 'cheque'
                      ? lang === 'mr'
                        ? '✓ धनादेश प्रमाणित'
                        : '✓ Cheque Verified'
                      : lang === 'mr'
                      ? '✓ वस्तू / जिन्नस सेवा प्रमाणित'
                      : '✓ In-Kind Seva Verified'}
                  </span>
                </div>
              </div>

              {/* Donor Citation */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-[#efe8dc]">
                <div className="space-y-1">
                  <span className="text-xs font-bold text-[#5a4138]">
                    {lang === 'mr'
                      ? 'देणगीदाराचे नाव'
                      : 'Received with Gratitude From'}
                  </span>
                  <div className="text-lg font-extrabold text-[#171c23]">
                    {activePavti.donorName}
                  </div>
                  <div className="text-xs text-[#5a4138]">{activePavti.address}</div>
                  {activePavtiPhone && (
                    <div className="text-xs font-mono font-bold text-[#5a4138]">
                      {lang === 'mr' ? 'मोबाईल क्र.: ' : 'Mobile No.: '}
                      {formatDigitsForLang(activePavtiPhone, lang)}
                    </div>
                  )}
                  <div className="text-xs font-bold text-[#a43700]">
                    {lang === 'mr' ? 'देणगीचे उद्दिष्ट / उत्सव: ' : 'Donation Purpose / Festival: '}
                    {formatDonationPurposeLabel(
                      activePavti.donationPurpose || 'Ganesh Utsav',
                      lang
                    )}
                  </div>
                </div>

                {activePavti.miravnukSubType && (
                  <div className="space-y-1 md:text-right">
                    <div className="text-xs text-emerald-700 font-semibold">
                      🎺 {activePavti.miravnukSubType}
                    </div>
                  </div>
                )}
              </div>

              {/* 100% Devotee Choice Itemized Seva Table */}
              {!isInKindOnly && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-extrabold text-[#802a00] uppercase tracking-wider">
                      {lang === 'mr'
                        ? '१००% भक्तांची पसंती — स्वतंत्र सेवा निधी वाटप'
                        : '100% Devotee Choice — Strict Seva Allocation'}
                    </h4>
                    <span className="text-[11px] font-semibold text-emerald-700">
                      {lang === 'mr'
                        ? '✓ इतर कोणत्याही खर्चात वर्ग नाही'
                        : '✓ Ring-fenced to chosen Seva'}
                    </span>
                  </div>

                  <div className="bg-white rounded-2xl border border-[#e4d8c5] divide-y divide-[#efe8dc]">
                    {[
                      {
                        labelMr: '१. श्रींची पूजा व आरती',
                        labelEn: '1. Pooja & Daily Aarti',
                        val: activePavti.allocPooja,
                      },
                      {
                        labelMr: '२. महाप्रसाद व अन्नदान',
                        labelEn: '2. Mahaprasad & Annadan',
                        val: activePavti.allocPrasad,
                      },
                      {
                        labelMr: '३. सांस्कृतिक व सामाजिक स्पर्धा',
                        labelEn: '3. Cultural & Social Events',
                        val: activePavti.allocCultural,
                      },
                      {
                        labelMr: '४. मंडप व विद्युत रोषणाई',
                        labelEn: '4. Mandap & Decorative Lighting',
                        val: activePavti.allocMandap,
                      },
                      {
                        labelMr: `५. मिरवणूक सोहळा${
                          activePavti.miravnukSubType
                            ? ` (${activePavti.miravnukSubType})`
                            : ''
                        }`,
                        labelEn: `5. Miravnuk Procession${
                          activePavti.miravnukSubType
                            ? ` (${activePavti.miravnukSubType})`
                            : ''
                        }`,
                        val: activePavti.allocMiravnuk,
                      },
                    ].map((row) => (
                      <div
                        key={row.labelEn}
                        className="px-4 py-2.5 flex items-center justify-between text-xs"
                      >
                        <span
                          className={
                            row.val > 0
                              ? 'font-bold text-[#171c23]'
                              : 'text-[#5a4138]/70'
                          }
                        >
                          {lang === 'mr' ? row.labelMr : row.labelEn}
                        </span>
                        <span
                          className={`tabular-nums font-bold ${
                            row.val > 0 ? 'text-[#171c23]' : 'text-[#5a4138]/60'
                          }`}
                        >
                          {formatINR(row.val, lang)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* In-Kind Item Box (if applicable) */}
              {activePavti.inKindItemName && (
                <div className="p-4 rounded-2xl bg-purple-50 border border-purple-200 space-y-1">
                  <div className="text-xs font-bold text-purple-900">
                    {lang === 'mr'
                      ? '🎁 वस्तू / जिन्नस स्वरूप देणगी (रोख शिल्लकमध्ये समाविष्ट नाही)'
                      : '🎁 In-Kind Material Contribution (Strictly Excluded from Cash Balance)'}
                  </div>
                  <div className="text-base font-extrabold text-[#171c23]">
                    {activePavti.inKindItemName} —{' '}
                    <span className="text-purple-800">{activePavti.inKindQuantity}</span>
                  </div>
                  {activePavti.inKindEstimatedValue > 0 && (
                    <div className="text-xs text-[#5a4138]">
                      {lang === 'mr' ? 'अंदाजित बाजारमूल्य:' : 'Estimated Value:'}{' '}
                      {formatINR(activePavti.inKindEstimatedValue, lang)}
                    </div>
                  )}
                </div>
              )}

              {/* Grand Total Box + Verification QR + Authorised Treasurer Seal */}
              <div className="p-5 rounded-2xl bg-[#fff8e1] border-2 border-[#feb300] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-xs font-bold text-[#802a00]">
                    {isInKindOnly
                      ? lang === 'mr'
                        ? 'एकूण समर्पित वस्तू देणगी'
                        : 'Total In-Kind Contribution'
                      : lang === 'mr'
                      ? 'एकूण प्रमाणित वर्गणी रक्कम'
                      : 'Total Verified Donation Received'}
                  </div>
                  <div className="text-3xl font-extrabold text-[#a43700] tabular-nums">
                    {isInKindOnly
                      ? activePavti.inKindQuantity
                      : formatINR(activePavti.amount, lang)}
                  </div>
                  {!isInKindOnly && (
                    <div className="text-xs font-bold text-[#5a4138]">
                      {amountToWords(activePavti.amount, lang)}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-4">
                  <svg
                    viewBox={`0 0 ${qrMatrix.length} ${qrMatrix.length}`}
                    className="w-16 h-16 bg-white p-1.5 rounded-xl border border-[#e2d9cc] shrink-0"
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

                  <div className="text-right space-y-1">
                    <div className="inline-block px-2.5 py-0.5 rounded border border-emerald-600 text-[10px] font-extrabold text-emerald-800 uppercase">
                      {lang === 'mr' ? 'डिजिटल स्वाक्षरी प्रमाणित' : 'DIGITAL SEAL VERIFIED'}
                    </div>
                    <div className="text-xs font-bold text-[#171c23]">
                      {activePavti.verifiedBy}
                    </div>
                    <div className="text-[11px] text-[#5a4138]">
                      {lang === 'mr'
                        ? 'अधिकृत खजिनदार स्वाक्षरी'
                        : 'Authorized Treasurer'}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Scalloped Edge */}
            <div className="scallop-bottom" />
          </div>
        </div>
      </div>
    </div>
  );
};

const COUNTER_MIRAVNUK_SUB_OPTIONS = [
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

const COUNTER_QUICK_AMOUNT_PRESETS = [
  { total: 501, pooja: 101, prasad: 150, cultural: 50, mandap: 100, miravnuk: 100 },
  { total: 1101, pooja: 251, prasad: 350, cultural: 100, mandap: 200, miravnuk: 200 },
  { total: 2101, pooja: 501, prasad: 600, cultural: 200, mandap: 400, miravnuk: 400 },
  { total: 5001, pooja: 1101, prasad: 1500, cultural: 400, mandap: 1000, miravnuk: 1000 },
];

interface BlankAndCounterProps {
  lang: Language;
  mandalConfig: MandalConfig;
  verifiedDonations: PublicDonation[];
  submissions: DonationSubmission[];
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
  isAdmin: boolean;
  onSaveMandalConfig?: (config: MandalConfig) => Promise<void>;
  onAdminRecordCounterDonation: (
    data: Omit<DonationSubmission, 'id' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onSubmitOfflineDonation?: (
    submission: Omit<DonationSubmission, 'id' | 'createdAt' | 'updatedAt'>
  ) => Promise<DonationSubmission>;
  onNavigate: (tab: AppTab) => void;
  showToast: (msg: string) => void;
}

/**
 * Recreates `blank_pavti` Stitch screen (`blank_pavti/code.html`):
 * 1. Printable Blank Pavti Form + Real Downloadable PDF Blank Pavti (`downloadBlankPavtiPdf`)
 * 2. Cash / In-Kind Receipt Form with "Cash Handed to Member" (`सदस्याला रोख रक्कम दिली`)
 *    and "Pay Later" (`नंतर पैसे द्या`) checkbox.
 */
export const BlankAndCounterPavtiView: React.FC<BlankAndCounterProps> = ({
  lang,
  mandalConfig,
  verifiedDonations,
  submissions,
  initialSeva,
  onSevaAllocationChange,
  initialPurpose,
  isAdmin,
  onSaveMandalConfig,
  onAdminRecordCounterDonation,
  onSubmitOfflineDonation,
  onNavigate,
  showToast,
}) => {
  const [mode, setMode] = useState<'counter_entry' | 'blank_printable'>('counter_entry');

  // Counter form state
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

  React.useEffect(() => {
    if (initialPurpose && donationPurposes.includes(initialPurpose)) {
      setDonationPurpose(initialPurpose);
    }
  }, [initialPurpose, donationPurposes]);

  React.useEffect(() => {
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
  const [donationType, setDonationType] = useState<'monetary' | 'in_kind' | 'combined'>(
    'monetary'
  );
  const [paymentMode, setPaymentMode] = useState<'cash' | 'cheque' | 'in_kind'>('cash');
  const [receiptPaymentOption, setReceiptPaymentOption] = useState<
    '' | 'cash_handed' | 'pay_later'
  >('');
  const [cashHandedToMember, setCashHandedToMember] = useState('');
  const [dueDate, setDueDate] = useState('');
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
    initialSeva?.miravnukSubType || COUNTER_MIRAVNUK_SUB_OPTIONS[0].id
  );
  const [inKindItemName, setInKindItemName] = useState('');
  const [inKindQuantity, setInKindQuantity] = useState('');
  const [inKindEstimatedValue, setInKindEstimatedValue] = useState<number>(0);
  const [inKindCategory, setInKindCategory] = useState<
    'none' | 'grains' | 'flowers' | 'pooja_silver' | 'other'
  >('grains');
  const [chequeRef, setChequeRef] = useState('');
  const [isSaving, setIsSaving] = useState(false);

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

  React.useEffect(() => {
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

  const payLater = receiptPaymentOption === 'pay_later';

  const cashCollectors = useMemo(
    () =>
      (mandalConfig.cashCollectors || '')
        .split(/[,，;\n]+/)
        .map((name) => name.trim())
        .filter(Boolean),
    [mandalConfig.cashCollectors]
  );

  const yearAscii = getFestivalYearAscii(mandalConfig.festivalYear);
  const nextUniquePavtiNumber = useMemo(
    () =>
      generateUniquePavtiNumber(
        verifiedDonations,
        submissions,
        mandalConfig.festivalYear
      ),
    [verifiedDonations, submissions, mandalConfig.festivalYear]
  );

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
  };

  const applyCounterPreset = (preset: (typeof COUNTER_QUICK_AMOUNT_PRESETS)[0]) => {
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
  };

  const handleSaveCounterEntry = async (e: React.FormEvent) => {
    e.preventDefault();

    if (donorName.trim().length < 2 || address.trim().length < 2) {
      showToast(
        lang === 'mr'
          ? 'कृपया देणगीदाराचे नाव आणि पत्ता प्रविष्ट करा.'
          : 'Please enter donor name and address.'
      );
      return;
    }

    if (!donationDate.trim()) {
      showToast(
        lang === 'mr'
          ? 'कृपया देणगीचा दिनांक / तारीख निवडा.'
          : 'Please select the donation date.'
      );
      return;
    }

    if (donationType !== 'monetary' && inKindItemName.trim().length < 2) {
      showToast(
        lang === 'mr'
          ? 'कृपया समर्पित केलेल्या वस्तूचे / धान्याचे नाव व परिमाण लिहा.'
          : 'Please specify the in-kind item name and quantity.'
      );
      return;
    }

    if (!receiptPaymentOption) {
      showToast(
        lang === 'mr'
          ? 'कृपया एक पर्याय निवडा: सदस्याला रोख रक्कम दिली किंवा नंतर पैसे द्या.'
          : 'Please select a payment option: Cash Handed to Member or Pay Later.'
      );
      return;
    }

    if (
      receiptPaymentOption === 'cash_handed' &&
      cashCollectors.length > 0 &&
      !cashHandedToMember.trim()
    ) {
      showToast(
        lang === 'mr'
          ? 'कृपया सदस्याला रोख रक्कम दिली यामध्ये सदस्य निवडा.'
          : 'Please select a member in Cash Handed to Member.'
      );
      return;
    }

    if (receiptPaymentOption === 'pay_later' && !dueDate.trim()) {
      showToast(
        lang === 'mr'
          ? 'कृपया नियोजित पेमेंट तारीख निवडा.'
          : 'Please select a Planned Payment Date.'
      );
      return;
    }

    const customAllocSum =
      allocPooja + allocPrasad + allocCultural + allocMandap + allocMiravnuk;

    if (donationType !== 'in_kind' && (amount <= 0 || customAllocSum <= 0)) {
      showToast(
        lang === 'mr'
          ? 'कृपया रोख / धनादेश रक्कम (₹) प्रविष्ट करा (किमान ₹१).'
          : 'Please enter a valid Monetary Amount (at least ₹1).'
      );
      return;
    }

    setIsSaving(true);
    try {
      const uniquePavtiNo = generateUniquePavtiNumber(
        verifiedDonations,
        submissions,
        mandalConfig.festivalYear
      );
      // Strictly ensure pure in-kind donations have monetary amount = 0 so they never inflate cash balance
      const finalMonetaryAmount =
        donationType === 'in_kind'
          ? 0
          : Math.max(1, customAllocSum > 0 ? customAllocSum : Math.round(amount));
      const effectiveAllocPooja =
        donationType === 'in_kind'
          ? 0
          : customAllocSum > 0
          ? allocPooja
          : finalMonetaryAmount;

      const selectedMember =
        receiptPaymentOption === 'cash_handed' ? cashHandedToMember.trim() : '';

      if (payLater && onSubmitOfflineDonation) {
        const refNumber = `REQ-${yearAscii}-${String(Date.now()).slice(-6)}`;
        await onSubmitOfflineDonation({
          pavtiNumber: refNumber,
          donorName: donorName.trim(),
          address: address.trim(),
          phone: phone.trim() || 'N/A-PLEDGE',
          gotra: gotra.trim(),
          donationPurpose: donationPurpose.trim() || donationPurposes[0] || 'Ganesh Utsav',
          donationDate: donationDate.trim(),
          publicDisplayConsent: true,
          donationType,
          paymentMode: 'pledge',
          amount: finalMonetaryAmount,
          allocPooja: effectiveAllocPooja,
          allocPrasad: donationType === 'in_kind' || customAllocSum <= 0 ? 0 : allocPrasad,
          allocCultural: donationType === 'in_kind' || customAllocSum <= 0 ? 0 : allocCultural,
          allocMandap: donationType === 'in_kind' || customAllocSum <= 0 ? 0 : allocMandap,
          allocMiravnuk: donationType === 'in_kind' || customAllocSum <= 0 ? 0 : allocMiravnuk,
          miravnukSubType:
            donationType !== 'in_kind' && allocMiravnuk > 0 ? miravnukSubType : '',
          inKindItemName: donationType === 'monetary' ? '' : inKindItemName.trim(),
          inKindQuantity: donationType === 'monetary' ? '' : inKindQuantity.trim(),
          inKindEstimatedValue:
            donationType === 'monetary'
              ? 0
              : Math.max(0, Math.round(inKindEstimatedValue)),
          inKindCategory: donationType === 'monetary' ? 'none' : inKindCategory,
          utrReference: 'PAY-LATER',
          proofId: '',
          trackingTokenHash: '',
          status: 'pledged_pending',
          dueDate: dueDate || '',
          adminNote: dueDate ? `Pay Later (${dueDate})` : 'Pay Later',
          verifiedBy: '',
        });

        setDonorName('');
        setAddress('');
        setPhone('');
        setGotra('');
        setDonationDate(getTodayDateInputValue());
        setReceiptPaymentOption('');
        setCashHandedToMember('');
        setDueDate('');
        setInKindItemName('');
        setInKindQuantity('');
        onNavigate('submitted');
        return;
      }

      if (!isAdmin) {
        if (onSubmitOfflineDonation) {
          const refNumber = `REQ-${yearAscii}-${String(Date.now()).slice(-6)}`;
          await onSubmitOfflineDonation({
            pavtiNumber: refNumber,
            donorName: donorName.trim(),
            address: address.trim(),
            phone: phone.trim() || 'N/A-COUNTER',
            gotra: gotra.trim(),
            donationPurpose: donationPurpose.trim() || donationPurposes[0] || 'Ganesh Utsav',
            donationDate: donationDate.trim(),
            publicDisplayConsent: true,
            donationType,
            paymentMode: donationType === 'in_kind' ? 'in_kind' : paymentMode,
            amount: finalMonetaryAmount,
            allocPooja: effectiveAllocPooja,
            allocPrasad: donationType === 'in_kind' || customAllocSum <= 0 ? 0 : allocPrasad,
            allocCultural: donationType === 'in_kind' || customAllocSum <= 0 ? 0 : allocCultural,
            allocMandap: donationType === 'in_kind' || customAllocSum <= 0 ? 0 : allocMandap,
            allocMiravnuk: donationType === 'in_kind' || customAllocSum <= 0 ? 0 : allocMiravnuk,
            miravnukSubType:
              donationType !== 'in_kind' && allocMiravnuk > 0 ? miravnukSubType : '',
            inKindItemName: donationType === 'monetary' ? '' : inKindItemName.trim(),
            inKindQuantity: donationType === 'monetary' ? '' : inKindQuantity.trim(),
            inKindEstimatedValue:
              donationType === 'monetary'
                ? 0
                : Math.max(0, Math.round(inKindEstimatedValue)),
            inKindCategory: donationType === 'monetary' ? 'none' : inKindCategory,
            utrReference:
              paymentMode === 'cheque'
                ? chequeRef.trim() || 'CHEQUE-COUNTER'
                : selectedMember
                ? `Cash handed to ${selectedMember}`
                : 'CASH-HANDED',
            proofId: '',
            trackingTokenHash: '',
            status: 'pending_verification',
            dueDate: '',
            adminNote: selectedMember
              ? `Cash handed to ${selectedMember}`
              : donationType === 'in_kind'
              ? 'In-Kind donation submitted'
              : 'Cash donation submitted',
            verifiedBy: selectedMember,
          });

          setDonorName('');
          setAddress('');
          setPhone('');
          setGotra('');
          setDonationDate(getTodayDateInputValue());
          setReceiptPaymentOption('');
          setCashHandedToMember('');
          setDueDate('');
          setInKindItemName('');
          setInKindQuantity('');
          onNavigate('submitted');
          return;
        }

        showToast(
          lang === 'mr'
            ? 'रोख किंवा वस्तू पावती नोंदवण्यासाठी कृपया खजिनदार लॉगिन करा.'
            : 'Please sign in as an Administrator to record counter Cash/In-Kind donations.'
        );
        onNavigate('admin');
        return;
      }

      await onAdminRecordCounterDonation({
        pavtiNumber: uniquePavtiNo,
        donorName: donorName.trim(),
        address: address.trim(),
        phone: phone.trim() || 'N/A-COUNTER',
        gotra: gotra.trim(),
        donationPurpose: donationPurpose.trim() || donationPurposes[0] || 'Ganesh Utsav',
        donationDate: donationDate.trim(),
        publicDisplayConsent: true,
        donationType,
        paymentMode: donationType === 'in_kind' ? 'in_kind' : paymentMode,
        amount: finalMonetaryAmount,
        allocPooja: effectiveAllocPooja,
        allocPrasad: donationType === 'in_kind' || customAllocSum <= 0 ? 0 : allocPrasad,
        allocCultural: donationType === 'in_kind' || customAllocSum <= 0 ? 0 : allocCultural,
        allocMandap: donationType === 'in_kind' || customAllocSum <= 0 ? 0 : allocMandap,
        allocMiravnuk: donationType === 'in_kind' || customAllocSum <= 0 ? 0 : allocMiravnuk,
        miravnukSubType:
          donationType !== 'in_kind' && allocMiravnuk > 0 ? miravnukSubType : '',
        inKindItemName: donationType === 'monetary' ? '' : inKindItemName.trim(),
        inKindQuantity: donationType === 'monetary' ? '' : inKindQuantity.trim(),
        inKindEstimatedValue:
          donationType === 'monetary'
            ? 0
            : Math.max(0, Math.round(inKindEstimatedValue)),
        inKindCategory: donationType === 'monetary' ? 'none' : inKindCategory,
        utrReference:
          paymentMode === 'cheque'
            ? chequeRef.trim() || 'CHEQUE-COUNTER'
            : selectedMember
            ? `Cash handed to ${selectedMember}`
            : 'COUNTER-VERIFIED',
        proofId: '',
        trackingTokenHash: '',
        status: 'verified',
        dueDate: '',
        adminNote:
          donationType === 'in_kind'
            ? lang === 'mr'
              ? 'प्रत्यक्ष मंडळ काउंटरवर वस्तू/जिन्नस स्वीकारली (रोख शिल्लकमध्ये समाविष्ट नाही)'
              : 'In-kind item received at Mandal counter (excluded from cash balance)'
            : selectedMember
            ? `Cash handed to ${selectedMember}`
            : lang === 'mr'
            ? 'प्रत्यक्ष मंडळ काउंटरवर रोख स्वीकारले व पावती जारी केली'
            : 'Cash received at Mandal counter and official receipt issued',
        verifiedBy: selectedMember || mandalConfig.treasurerName,
      });

      setDonorName('');
      setAddress('');
      setPhone('');
      setGotra('');
      setDonationDate(getTodayDateInputValue());
      setReceiptPaymentOption('');
      setCashHandedToMember('');
      setDueDate('');
      setInKindItemName('');
      setInKindQuantity('');
      showToast(
        lang === 'mr'
          ? `अद्वितीय पावती #${uniquePavtiNo} प्रमाणित होऊन व्यवहार सारांशात जोडली गेली!`
          : `Unique Counter Pavti #${uniquePavtiNo} recorded and published to Transaction Summary!`
      );
      onNavigate('digital_pavti');
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : lang === 'mr'
          ? 'काउंटर पावती नोंदवताना त्रुटी आली.'
          : 'Failed to record counter Pavti.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-6">
      {/* Top Mode Switcher */}
      <div className="no-print bg-white rounded-2xl p-4 border border-[#efe8dc] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-extrabold text-[#171c23]">
            {lang === 'mr'
              ? 'रोख / वस्तू पावती व ऑफलाईन कोरी पावती'
              : 'Cash / In-Kind Receipt & Printable Blank Pavti'}
          </h2>
          <p className="text-xs text-[#5a4138]">
            {lang === 'mr'
              ? 'रोख देणग्या रोख संकलनात जोडल्या जातात; वस्तू देणग्या स्वतंत्र भांडार यादीत राहतात (रोख शिल्लक वाढवत नाहीत).'
              : 'Cash donations add to Cash Collected; In-Kind items are tracked separately without increasing Cash Balance.'}
          </p>
        </div>

        <div className="flex items-center gap-2 bg-[#f8f5ee] p-1 rounded-xl border border-[#e4d8c5]">
          <button
            type="button"
            onClick={() => setMode('counter_entry')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              mode === 'counter_entry'
                ? 'bg-[#e65100] text-white'
                : 'text-[#5a4138] hover:text-[#171c23]'
            }`}
          >
            {lang === 'mr'
              ? '१. रोख / वस्तू पावती नोंदणी'
              : '1. Cash / In-Kind Receipt Entry'}
          </button>
          <button
            type="button"
            onClick={() => setMode('blank_printable')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              mode === 'blank_printable'
                ? 'bg-[#e65100] text-white'
                : 'text-[#5a4138] hover:text-[#171c23]'
            }`}
          >
            {lang === 'mr' ? '२. कोरी पावती' : '2. Printable Blank Pavti'}
          </button>
        </div>
      </div>

      {mode === 'counter_entry' ? (
        <div className="bg-white rounded-3xl p-6 md:p-8 border border-[#efe8dc] shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#efe8dc]">
            <div>
              <div className="text-xs font-bold text-[#a43700] flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[16px]">
                  point_of_sale
                </span>
                <span>
                  {lang === 'mr'
                    ? 'प्रत्यक्ष रोख व वस्तू देणगी पावती नोंदणी'
                    : 'Direct Cash & In-Kind Donation Receipt Entry'}
                </span>
              </div>
              <h3 className="text-xl font-extrabold text-[#171c23] mt-0.5">
                {lang === 'mr'
                  ? 'रोख, धनादेश किंवा वस्तू / धान्य पावती'
                  : 'Record Cash, Cheque, or In-Kind Material Donation'}
              </h3>
            </div>

            <div className="flex items-center gap-3">
              <div className="text-right bg-[#fcfbf7] px-3.5 py-2 rounded-xl border border-[#e4d8c5]">
                <div className="text-[10px] font-bold text-[#5a4138]">
                  {lang === 'mr' ? 'पुढील अद्वितीय पावती क्र.' : 'Next Unique Pavti No.'}
                </div>
                <div className="font-mono text-xs font-extrabold text-[#a43700]">
                  #{nextUniquePavtiNumber}
                </div>
              </div>

              {!isAdmin && (
                <button
                  type="button"
                  onClick={() => onNavigate('admin')}
                  className="px-4 py-2 rounded-xl bg-[#fff8e1] border border-[#feb300] text-[#802a00] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">lock</span>
                  <span>
                    {lang === 'mr'
                      ? 'प्रशासकीय लॉगिन करा'
                      : 'Sign In as Admin'}
                  </span>
                </button>
              )}
            </div>
          </div>

          <form onSubmit={handleSaveCounterEntry} className="space-y-5">
            {/* Donation Nature Selector */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                {
                  id: 'monetary',
                  titleMr: 'प्रत्यक्ष रोख / धनादेश',
                  titleEn: 'Cash / Cheque Only',
                  subMr: 'रोख संकलन व उपलब्ध शिल्लक वाढते',
                  subEn: 'Adds to Cash Collected & Balance',
                  icon: 'payments',
                },
                {
                  id: 'in_kind',
                  titleMr: 'केवळ वस्तू / धान्य दान',
                  titleEn: 'In-Kind Material Only',
                  subMr: 'तांदूळ, तूप, फुले (रोख शिल्लक वाढत नाही)',
                  subEn: 'Grains, Ghee, Flowers (₹0 Cash Impact)',
                  icon: 'inventory_2',
                },
                {
                  id: 'combined',
                  titleMr: 'रोख + वस्तू संयुक्त',
                  titleEn: 'Combined Cash + In-Kind',
                  subMr: 'रोख रक्कम + स्वतंत्र वस्तू दान',
                  subEn: 'Cash amount + separate In-Kind item',
                  icon: 'redeem',
                },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    const nextType = opt.id as 'monetary' | 'in_kind' | 'combined';
                    setDonationType(nextType);
                    if (nextType === 'in_kind') {
                      setPaymentMode('in_kind');
                    } else if (paymentMode === 'in_kind') {
                      setPaymentMode('cash');
                    }
                  }}
                  className={`p-4 rounded-2xl border text-left transition-all cursor-pointer ${
                    donationType === opt.id
                      ? 'bg-[#fff8e1] border-2 border-[#e65100]'
                      : 'bg-[#fcfbf7] border-[#e2d9cc]'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-sm text-[#171c23]">
                    <span className="material-symbols-outlined text-[#a43700]">
                      {opt.icon}
                    </span>
                    <span>{lang === 'mr' ? opt.titleMr : opt.titleEn}</span>
                  </div>
                  <p className="text-[11px] text-[#5a4138] mt-1">
                    {lang === 'mr' ? opt.subMr : opt.subEn}
                  </p>
                </button>
              ))}
            </div>

            {/* Donor Info */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-[#5a4138] mb-1">
                  {lang === 'mr' ? 'देणगीदाराचे नाव *' : 'Donor Name *'}
                </label>
                <input
                  type="text"
                  required
                  value={donorName}
                  onChange={(e) => setDonorName(e.target.value)}
                  placeholder={
                    lang === 'mr'
                      ? 'उदा. श्री. राजेश पाटील व परिवार'
                      : 'e.g., Shri Rajesh Patil & Family'
                  }
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[#e2d9cc] text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#5a4138] mb-1">
                  {lang === 'mr' ? 'पत्ता / सोसायटी *' : 'Address *'}
                </label>
                <input
                  type="text"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder={
                    lang === 'mr'
                      ? 'उदा. सराफ कट्टा, शिवाजी चौक'
                      : 'e.g., Saraf Katta, Shivaji Chowk'
                  }
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[#e2d9cc] text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#5a4138] mb-1">
                  {lang === 'mr' ? 'मोबाईल क्रमांक' : 'Mobile Number'}
                </label>
                <input
                  type="tel"
                  inputMode="numeric"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98200 12345"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[#e2d9cc] text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="counter-donation-date"
                  className="block text-xs font-bold text-[#5a4138] mb-1"
                >
                  {lang === 'mr' ? 'दिनांक / तारीख *' : 'Donation Date / तारीख *'}
                </label>
                <input
                  id="counter-donation-date"
                  type="date"
                  required
                  value={donationDate}
                  aria-label={lang === 'mr' ? 'देणगी दिनांक / तारीख' : 'Donation Date'}
                  onChange={(e) => setDonationDate(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#fcfbf7] border border-[#e2d9cc] text-sm font-medium focus:outline-none focus:border-[#e65100]"
                />
              </div>

              <div className="sm:col-span-2">
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="counter-donate-for-purpose"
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
                        ? '+ उद्दिष्ट जोडा / हटवा'
                        : '+ Add / Delete Purpose'}
                    </button>
                  )}
                </div>
                <select
                  id="counter-donate-for-purpose"
                  required
                  value={donationPurpose}
                  aria-label={lang === 'mr' ? 'देणगीचे उद्दिष्ट' : 'Donate For'}
                  onChange={(e) => setDonationPurpose(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#fcfbf7] border border-[#e2d9cc] text-sm font-bold text-[#171c23]"
                >
                  {donationPurposes.map((purpose) => (
                    <option key={purpose} value={purpose}>
                      {formatDonationPurposeLabel(purpose, lang)}
                    </option>
                  ))}
                </select>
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

            {/* Single-Selection Radio Buttons: Cash Handed to Member vs. Pay Later */}
            <div className="p-4 rounded-2xl bg-[#fff8e1]/70 border border-[#efc982] space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-[#802a00]">
                  {lang === 'mr' ? 'पेमेंट पर्याय निवडा *' : 'Select Payment Option *'}
                </span>
                <span className="text-[11px] font-bold text-[#a43700]">
                  {lang === 'mr' ? '* एक पर्याय निवडणे अनिवार्य' : '* Mandatory selection'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                {/* Option 1: Cash Handed to Member */}
                <div
                  className={`p-3.5 rounded-xl border transition-all space-y-3 ${
                    receiptPaymentOption === 'cash_handed'
                      ? 'bg-white border-2 border-[#e65100] shadow-2xs'
                      : 'bg-white/80 border-[#e2d9cc]'
                  }`}
                >
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="radio"
                      name="receiptPaymentOption"
                      value="cash_handed"
                      checked={receiptPaymentOption === 'cash_handed'}
                      onChange={() => {
                        setReceiptPaymentOption('cash_handed');
                        setDueDate('');
                      }}
                      className="w-4 h-4 accent-[#e65100] cursor-pointer"
                    />
                    <span className="text-sm font-extrabold text-[#171c23]">
                      {lang === 'mr'
                        ? 'सदस्याला रोख रक्कम दिली'
                        : 'Cash Handed to Member'}
                    </span>
                  </label>

                  {receiptPaymentOption === 'cash_handed' && (
                    <div>
                      <label
                        htmlFor="cash-handed-to-member"
                        className="block text-xs font-bold text-[#5a4138] mb-1"
                      >
                        {lang === 'mr' ? 'सदस्याला रोख रक्कम दिली *' : 'Cash Handed to Member *'}
                      </label>
                      {cashCollectors.length > 0 ? (
                        <select
                          id="cash-handed-to-member"
                          required
                          value={cashHandedToMember}
                          onChange={(e) => setCashHandedToMember(e.target.value)}
                          className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#fcfbf7] border border-[#e2d9cc] text-sm font-semibold"
                        >
                          <option value="">
                            {lang === 'mr' ? 'सदस्य निवडा' : 'Select Member'}
                          </option>
                          {cashCollectors.map((collector) => (
                            <option key={collector} value={collector}>
                              {collector}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id="cash-handed-to-member"
                          type="text"
                          required
                          value={cashHandedToMember}
                          onChange={(e) => setCashHandedToMember(e.target.value)}
                          placeholder={
                            lang === 'mr'
                              ? 'उदा. सागर जाधव'
                              : 'e.g., Sagar Jadhav'
                          }
                          className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#fcfbf7] border border-[#e2d9cc] text-sm"
                        />
                      )}
                    </div>
                  )}
                </div>

                {/* Option 2: Pay Later and Planned Payment Date */}
                <div
                  className={`p-3.5 rounded-xl border transition-all space-y-3 ${
                    receiptPaymentOption === 'pay_later'
                      ? 'bg-white border-2 border-[#e65100] shadow-2xs'
                      : 'bg-white/80 border-[#e2d9cc]'
                  }`}
                >
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="radio"
                      name="receiptPaymentOption"
                      value="pay_later"
                      checked={receiptPaymentOption === 'pay_later'}
                      onChange={() => {
                        setReceiptPaymentOption('pay_later');
                        setCashHandedToMember('');
                      }}
                      className="w-4 h-4 accent-[#e65100] cursor-pointer"
                    />
                    <span className="text-sm font-extrabold text-[#171c23]">
                      {lang === 'mr' ? 'नंतर पैसे द्या' : 'Pay Later'}
                    </span>
                  </label>

                  {receiptPaymentOption === 'pay_later' && (
                    <div>
                      <label
                        htmlFor="planned-payment-date"
                        className="block text-xs font-bold text-[#5a4138] mb-1"
                      >
                        {lang === 'mr'
                          ? 'नियोजित पेमेंट तारीख *'
                          : 'Planned Payment Date *'}
                      </label>
                      <input
                        id="planned-payment-date"
                        type="date"
                        required
                        value={dueDate}
                        onChange={(e) => setDueDate(e.target.value)}
                        className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#fcfbf7] border border-[#e2d9cc] text-sm"
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Monetary & Synchronized 100% Devotee Choice 5-Category Seva Allocation Section */}
            {donationType !== 'in_kind' && (
              <div className="bg-white rounded-2xl p-5 sm:p-6 border border-[#efe8dc] shadow-xs space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#efe8dc] pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-[#a43700]">tune</span>
                      <h2 className="text-base font-extrabold text-[#171c23]">
                        {lang === 'mr'
                          ? '१००% आपल्या पसंतीचे सेवा निधी वर्गीकरण'
                          : '100% Devotee Choice Custom Seva Allocation'}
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
                    {COUNTER_QUICK_AMOUNT_PRESETS.map((preset) => (
                      <button
                        key={preset.total}
                        type="button"
                        onClick={() => applyCounterPreset(preset)}
                        className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                          amount === preset.total
                            ? 'bg-[#e65100] text-white shadow-2xs'
                            : 'bg-[#f8f5ee] hover:bg-[#ffdbcf] text-[#802a00]'
                        }`}
                      >
                        ₹{preset.total}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-[#f8f5ee] border border-[#e4d8c5] space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label
                        htmlFor="counter-monetary-amount"
                        className="block text-xs font-bold text-[#5a4138] mb-1"
                      >
                        {lang === 'mr' ? 'रोख / धनादेश रक्कम (₹) *' : 'Monetary Amount (₹) *'}
                      </label>
                      <input
                        id="counter-monetary-amount"
                        type="number"
                        min={1}
                        required
                        value={amount}
                        onChange={(e) => handleMonetaryTotalChange(Number(e.target.value) || 0)}
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-[#e2d9cc] font-bold text-sm tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-[#5a4138] mb-1">
                        {lang === 'mr' ? 'स्वीकृती माध्यम' : 'Payment Mode'}
                      </label>
                      <select
                        value={paymentMode}
                        onChange={(e) =>
                          setPaymentMode(e.target.value as 'cash' | 'cheque')
                        }
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-[#e2d9cc] text-sm font-semibold"
                      >
                        <option value="cash">
                          {lang === 'mr' ? 'रोख' : 'Counter Cash'}
                        </option>
                      </select>
                    </div>

                    {paymentMode === 'cheque' && (
                      <div>
                        <label className="block text-xs font-bold text-[#5a4138] mb-1">
                          {lang === 'mr' ? 'धनादेश क्र. व बँक' : 'Cheque No. & Bank'}
                        </label>
                        <input
                          type="text"
                          value={chequeRef}
                          onChange={(e) => setChequeRef(e.target.value)}
                          placeholder={lang === 'mr' ? 'उदा. SBI धनादेश #441209' : 'e.g., SBI Chq #441209'}
                          className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-[#e2d9cc] text-sm"
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* Detailed 5-Category Seva Cards (Synchronized with Vargani Dya View) */}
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

                  {/* 5. Visarjan Miravnuk + Sub-Selection Radio Cards */}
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

                    {allocMiravnuk > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-[#ffb300]/30">
                        {COUNTER_MIRAVNUK_SUB_OPTIONS.map((sub) => {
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
            )}

            {/* In-Kind Section */}
            {donationType !== 'monetary' && (
              <div className="p-4 rounded-2xl bg-purple-50/70 border border-purple-200 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2 text-xs font-bold text-purple-900">
                  {lang === 'mr'
                    ? 'सूचना: वस्तू / जिन्नस देणग्यांचे मूल्य केवळ भांडार मोजणीसाठी असते; त्यामुळे उपलब्ध रोख शिल्लक वाढत नाही.'
                    : 'Note: In-kind estimated value is recorded for inventory transparency only and never increases available cash balance.'}
                </div>
                <div>
                  <label className="block text-xs font-bold text-purple-950 mb-1">
                    {lang === 'mr'
                      ? 'वस्तू / धान्याचे नाव *'
                      : 'In-Kind Item Description *'}
                  </label>
                  <input
                    type="text"
                    value={inKindItemName}
                    onChange={(e) => setInKindItemName(e.target.value)}
                    placeholder={
                      lang === 'mr'
                        ? 'उदा. महाप्रसादासाठी बासमती तांदूळ व साजूक तूप'
                        : 'e.g., Basmati Rice & Pure Ghee for Mahaprasad'
                    }
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-purple-200 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-purple-950 mb-1">
                    {lang === 'mr'
                      ? 'परिमाण / वजन / संख्या *'
                      : 'Quantity / Weight *'}
                  </label>
                  <input
                    type="text"
                    value={inKindQuantity}
                    onChange={(e) => setInKindQuantity(e.target.value)}
                    placeholder={
                      lang === 'mr'
                        ? 'उदा. ५० किलो तांदूळ + १० किलो तूप'
                        : 'e.g., 50 Kg Rice + 10 Kg Ghee'
                    }
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-purple-200 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-purple-950 mb-1">
                    {lang === 'mr' ? 'वस्तू श्रेणी' : 'Item Category'}
                  </label>
                  <select
                    value={inKindCategory}
                    onChange={(e) =>
                      setInKindCategory(
                        e.target.value as
                          | 'grains'
                          | 'flowers'
                          | 'pooja_silver'
                          | 'other'
                      )
                    }
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-purple-200 text-sm font-semibold"
                  >
                    <option value="grains">
                      {lang === 'mr'
                        ? 'अन्नधान्य व किराणा'
                        : 'Grains & Grocery'}
                    </option>
                    <option value="flowers">
                      {lang === 'mr'
                        ? 'पुष्पहार व फुले'
                        : 'Flowers & Floral Decor'}
                    </option>
                    <option value="pooja_silver">
                      {lang === 'mr'
                        ? 'पूजा साहित्य / चांदी अलंकार'
                        : 'Pooja Items & Silver Ornaments'}
                    </option>
                    <option value="other">
                      {lang === 'mr' ? 'इतर वस्तू सेवा' : 'Other Material Seva'}
                    </option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-purple-950 mb-1">
                    {lang === 'mr'
                      ? 'अंदाजित बाजारमूल्य ₹ (रोख शिल्लकमध्ये धरले जात नाही)'
                      : 'Estimated Value ₹ (Not added to cash)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={inKindEstimatedValue}
                    onChange={(e) =>
                      setInKindEstimatedValue(Math.max(0, Number(e.target.value) || 0))
                    }
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-purple-200 text-sm"
                  />
                </div>
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={isSaving}
                className="min-h-[46px] px-6 py-3 rounded-full bg-gradient-to-r from-[#a43700] to-[#e65100] text-white font-extrabold text-sm shadow-md flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <span
                  className={`material-symbols-outlined text-[18px] ${
                    isSaving ? 'animate-spin' : ''
                  }`}
                >
                  {isSaving ? 'progress_activity' : 'verified'}
                </span>
                <span>
                  {isSaving
                    ? lang === 'mr'
                      ? 'नोंद होत आहे...'
                      : 'Recording...'
                    : payLater
                    ? lang === 'mr'
                      ? 'नंतर पैसे द्या नोंद जतन करा'
                      : 'Save Pay Later Record'
                    : isAdmin
                    ? lang === 'mr'
                      ? `प्रमाणित काउंटर पावती (#${nextUniquePavtiNumber}) जारी करा`
                      : `Issue Verified Counter Pavti (#${nextUniquePavtiNumber})`
                    : lang === 'mr'
                    ? 'रोख / वस्तू पावती नोंद सादर करा'
                    : 'Submit Cash / In-Kind Receipt Entry'}
                </span>
              </button>
            </div>
          </form>
        </div>
      ) : (
        /* 2. Blank Printable Pavti Form (`blank_pavti/code.html`) */
        <div className="space-y-4">
          <div className="no-print flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-[#efe8dc]">
            <p className="text-xs text-[#5a4138]">
              {lang === 'mr'
                ? 'घरोघरी वर्गणी संकलनासाठी किंवा ऑफलाईन नोंदीसाठी ही कोरी पावती PDF डाउनलोड करा किंवा प्रिंट करा.'
                : 'Download this Blank Pavti PDF or print directly on A4 for field collection volunteers.'}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await downloadBlankPavtiPdf(mandalConfig, lang);
                    showToast(lang === 'mr' ? 'कोरी पावती PDF डाउनलोडची विनंती केली आहे.' : 'Blank Pavti PDF download requested.');
                  } catch {
                    showToast(lang === 'mr' ? 'PDF तयार करता आला नाही. पुन्हा प्रयत्न करा.' : 'PDF could not be generated. Please retry.');
                  }
                }}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#e65100] hover:bg-[#bf360c] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">
                  picture_as_pdf
                </span>
                <span>
                  {lang === 'mr'
                    ? 'कोरी पावती PDF डाउनलोड करा'
                    : 'Download Blank Pavti PDF'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#a43700] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">print</span>
                <span>
                  {lang === 'mr' ? 'कोरी पावती प्रिंट करा' : 'Print Blank Pavti'}
                </span>
              </button>
            </div>
          </div>

          <div className="bg-white rounded-3xl p-6 sm:p-8 border-2 border-[#171c23] shadow-sm space-y-6">
            <div className="text-center border-b-2 border-[#171c23] pb-4 space-y-1">
              <div className="text-xs font-bold">
                {lang === 'mr'
                  ? `|| श्री गणेशाय नमः || • सार्वजनिक गणेशोत्सव ${mandalConfig.festivalYear}`
                  : `|| Shri Ganeshaya Namah || • Sarvajanik Ganeshotsav ${mandalConfig.festivalYear}`}
              </div>
              <h2 className="text-xl sm:text-2xl font-extrabold flex items-center justify-center gap-2">
                <img
                  src="/ganesha-line-art.png"
                  alt=""
                  className="h-10 w-10 object-contain shrink-0"
                />
                <span>
                  {lang === 'mr' ? mandalConfig.mandalNameMr : mandalConfig.mandalNameEn}
                </span>
              </h2>
              <p className="text-xs">
                {lang === 'mr' ? mandalConfig.addressMr : mandalConfig.addressEn} |{' '}
                {lang === 'mr' ? 'नोंदणी क्र.:' : 'Reg. No.:'} {mandalConfig.regNumber}
              </p>
            </div>

            <div className="flex flex-wrap justify-between gap-2 text-sm font-bold">
              <span>
                {lang === 'mr'
                  ? `पावती क्र.: ASVMM-${yearAscii}-___________`
                  : `Receipt No.: ASVMM-${yearAscii}-___________`}
              </span>
              <span>
                {lang === 'mr'
                  ? `दिनांक: ____ / ____ / ${mandalConfig.festivalYear}`
                  : `Date: ____ / ____ / ${yearAscii}`}
              </span>
            </div>

            <div className="space-y-4 text-xs sm:text-sm font-medium leading-loose">
              <div className="border-b border-dashed border-neutral-400 pb-1">
                {lang === 'mr'
                  ? 'श्री./श्रीमती (देणगीदाराचे नाव): _____________________________________________________'
                  : 'Received From (Donor Name): _____________________________________________________'}
              </div>
              <div className="border-b border-dashed border-neutral-400 pb-1">
                {lang === 'mr'
                  ? 'पत्ता / सोसायटी / सदनिका क्र.: ___________________________________________________'
                  : 'Address / Wing / Flat No.: ______________________________________________________'}
              </div>
              <div className="border-b border-dashed border-neutral-400 pb-1">
                {lang === 'mr'
                  ? 'मोबाईल क्र.: ____________________________________________________________'
                  : 'Mobile No.: _____________________________________________________________________'}
              </div>
              <div className="border-b border-dashed border-neutral-400 pb-1">
                {lang === 'mr'
                  ? 'अक्षरी रक्कम: _________________________________________________'
                  : 'Amount in Words: ________________________________________________________________'}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-2 text-xs font-bold">
              {(lang === 'mr'
                ? [
                    '१. श्रींची पूजा व आरती: ₹_______',
                    '२. महाप्रसाद अन्नदान: ₹_______',
                    '३. सांस्कृतिक स्पर्धा: ₹_______',
                    '४. मंडप व रोषणाई: ₹_______',
                    '५. मिरवणूक सोहळा: ₹_______',
                  ]
                : [
                    '1. Pooja & Aarti: ₹_______',
                    '2. Mahaprasad: ₹_______',
                    '3. Cultural Events: ₹_______',
                    '4. Mandap & Lights: ₹_______',
                    '5. Miravnuk Seva: ₹_______',
                  ]
              ).map((box) => (
                <div
                  key={box}
                  className="p-2.5 border border-neutral-400 rounded-lg"
                >
                  {box}
                </div>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-6 border-t-2 border-[#171c23]">
              <div className="text-base sm:text-lg font-extrabold border-2 border-[#171c23] px-4 py-2 rounded-xl">
                {lang === 'mr'
                  ? 'एकूण रुपये (₹): ___________________ /-'
                  : 'Total Amount (₹): ___________________ /-'}
              </div>
              <div className="text-left sm:text-right text-xs font-bold space-y-6">
                <div>
                  {lang === 'mr'
                    ? 'पेमेंट माध्यम: [ ] रोख   [ ] UPI   [ ] धनादेश   [ ] वस्तू दान'
                    : 'Mode: [ ] Cash   [ ] UPI   [ ] Cheque   [ ] In-Kind'}
                </div>
                <div>
                  {lang === 'mr'
                    ? 'स्वीकारणाऱ्याची स्वाक्षरी व मंडळ शिक्का'
                    : 'Authorized Treasurer Signature & Mandal Seal'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
