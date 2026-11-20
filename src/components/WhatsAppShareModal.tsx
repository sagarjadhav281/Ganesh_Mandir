import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Language,
  MandalConfig,
  PublicDonation,
  formatDonationPurposeLabel,
} from '../types';
import {
  formatINR,
  amountToWords,
  formatDonationDateDisplay,
  normalizePavtiPrefix,
  formatPavtiNumberForLang,
  formatDigitsForLang,
} from '../utils/helpers';
import {
  generateOfficialPavtiPdf,
  downloadOfficialPavtiPdf,
} from '../utils/pdfGenerator';

interface WhatsAppShareModalProps {
  lang: Language;
  mandalConfig: MandalConfig;
  pavti: PublicDonation;
  initialPhone: string;
  onClose: () => void;
  showToast: (msg: string) => void;
}

/**
 * Extracts a clean WhatsApp-compatible phone number string (digits only)
 * and formats a 10-digit Indian mobile number with the `91` country code.
 */
function normalizeWhatsAppPhone(raw: string): {
  digits: string;
  waNumber: string;
  isValid: boolean;
  displayLabel: string;
} {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10) {
    return {
      digits,
      waNumber: `91${digits}`,
      isValid: true,
      displayLabel: `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`,
    };
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    const local10 = digits.slice(2);
    return {
      digits: local10,
      waNumber: digits,
      isValid: true,
      displayLabel: `+91 ${local10.slice(0, 5)} ${local10.slice(5)}`,
    };
  }
  if (digits.length >= 11 && digits.length <= 15) {
    return {
      digits,
      waNumber: digits,
      isValid: true,
      displayLabel: `+${digits}`,
    };
  }
  return {
    digits,
    waNumber: '',
    isValid: false,
    displayLabel: '',
  };
}

export const WhatsAppShareModal: React.FC<WhatsAppShareModalProps> = ({
  lang,
  mandalConfig,
  pavti,
  initialPhone,
  onClose,
  showToast,
}) => {
  const initialNormalized = useMemo(
    () => normalizeWhatsAppPhone(initialPhone),
    [initialPhone]
  );

  const [phoneInput, setPhoneInput] = useState<string>(() =>
    initialNormalized.isValid ? initialNormalized.digits : ''
  );
  const [isSharingPdf, setIsSharingPdf] = useState(false);
  const [phoneError, setPhoneError] = useState(false);
  const phoneInputRef = useRef<HTMLInputElement | null>(null);

  const displayPavtiNo = useMemo(
    () => normalizePavtiPrefix(pavti.pavtiNumber),
    [pavti.pavtiNumber]
  );
  const pdfFileName = `Pavti_${displayPavtiNo}.pdf`;

  const normalizedPhone = useMemo(
    () => normalizeWhatsAppPhone(phoneInput),
    [phoneInput]
  );

  // Auto-focus phone input when no saved mobile number is present on the receipt
  useEffect(() => {
    if (!initialNormalized.isValid && phoneInputRef.current) {
      phoneInputRef.current.focus();
    }
  }, [initialNormalized.isValid]);

  // Close modal on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const directPdfUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}?pavti=${encodeURIComponent(displayPavtiNo)}&download=pdf`;
  }, [displayPavtiNo]);

  const shareMessage = useMemo(() => {
    const formattedDate = formatDonationDateDisplay(pavti.donationDate, lang);
    const formattedNo = formatPavtiNumberForLang(displayPavtiNo, lang);
    const formattedYear = formatDigitsForLang(mandalConfig.festivalYear, lang);
    const purposeLabel = pavti.donationPurpose
      ? formatDonationPurposeLabel(pavti.donationPurpose, lang)
      : '';

    if (lang === 'mr') {
      return (
        `🙏 *${mandalConfig.mandalNameMr}* (${formattedYear})\n` +
        `✅ *अधिकृत प्रमाणित डिजिटल पावती*\n` +
        `पावती क्र.: #${formattedNo}\n` +
        (formattedDate ? `दिनांक: ${formattedDate}\n` : '') +
        `देणगीदार: ${pavti.donorName}\n` +
        (purposeLabel ? `देणगीचे उद्दिष्ट: ${purposeLabel}\n` : '') +
        (pavti.amount > 0
          ? `प्रमाणित रक्कम: ${formatINR(pavti.amount, 'mr')} (${amountToWords(
              pavti.amount,
              'mr'
            )})\n`
          : '') +
        (pavti.inKindItemName
          ? `वस्तू देणगी: ${pavti.inKindItemName}${
              pavti.inKindQuantity ? ` (${pavti.inKindQuantity})` : ''
            }\n`
          : '') +
        `पडताळणी: ${pavti.verifiedBy}\n\n` +
        `📄 *पावती पीडीएफ डाउनलोड करा:*\n${directPdfUrl}\n\n` +
        `|| गणपती बाप्पा मोरया ||`
      );
    }

    return (
      `🙏 *${mandalConfig.mandalNameEn}* (${formattedYear})\n` +
      `✅ *Official Verified Digital Pavti*\n` +
      `Receipt No: #${formattedNo}\n` +
      (formattedDate ? `Date: ${formattedDate}\n` : '') +
      `Donor: ${pavti.donorName}\n` +
      (purposeLabel ? `Donate For: ${purposeLabel}\n` : '') +
      (pavti.amount > 0
        ? `Verified Amount: ${formatINR(pavti.amount, 'en')} (${amountToWords(
            pavti.amount,
            'en'
          )})\n`
        : '') +
      (pavti.inKindItemName
        ? `In-Kind Seva: ${pavti.inKindItemName}${
            pavti.inKindQuantity ? ` (${pavti.inKindQuantity})` : ''
          }\n`
        : '') +
      `Verified By: ${pavti.verifiedBy}\n\n` +
      `📄 *Download Official Receipt PDF:*\n${directPdfUrl}`
    );
  }, [pavti, mandalConfig, lang, displayPavtiNo, directPdfUrl]);

  const whatsAppHref = useMemo(() => {
    if (!normalizedPhone.isValid) return '';
    return `https://wa.me/${normalizedPhone.waNumber}?text=${encodeURIComponent(
      shareMessage
    )}`;
  }, [normalizedPhone, shareMessage]);

  const pavtiWithResolvedPhone: PublicDonation = useMemo(
    () => ({
      ...pavti,
      phone: normalizedPhone.isValid ? normalizedPhone.digits : pavti.phone,
    }),
    [pavti, normalizedPhone]
  );

  const handleAttachAndSharePdf = async () => {
    setIsSharingPdf(true);
    try {
      const generated = generateOfficialPavtiPdf(
        pavtiWithResolvedPhone,
        mandalConfig,
        lang
      );
      if (!generated) {
        throw new Error('PDF generation unavailable');
      }

      const nav = navigator as Navigator & {
        canShare?: (data?: ShareData) => boolean;
      };

      if (
        typeof nav.share === 'function' &&
        typeof nav.canShare === 'function' &&
        nav.canShare({ files: [generated.file] })
      ) {
        await nav.share({
          files: [generated.file],
          title: `${lang === 'mr' ? 'अधिकृत पावती' : 'Official Pavti'} #${displayPavtiNo}`,
          text: shareMessage,
        });
        showToast(
          lang === 'mr'
            ? `पावती PDF (${generated.fileName}) शेअरसाठी तयार आहे!`
            : `Receipt PDF (${generated.fileName}) opened in Share Sheet!`
        );
        return;
      }

      // Clean fallback on desktop browsers without Web Share File API:
      // download the exact PDF and copy the receipt message so user can drop it directly into WhatsApp.
      downloadOfficialPavtiPdf(pavtiWithResolvedPhone, mandalConfig, lang);
      try {
        await navigator.clipboard.writeText(shareMessage);
      } catch {
        // Ignore clipboard errors
      }
      showToast(
        lang === 'mr'
          ? `${generated.fileName} सेव्ह झाली व संदेश कॉपी झाला — व्हॉट्सॲप चॅटमध्ये थेट जोडून पाठवा.`
          : `${generated.fileName} saved & summary copied — ready to attach in your WhatsApp chat.`
      );
    } catch (err) {
      // Ignore user-cancelled share dialog
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      showToast(
        lang === 'mr'
          ? 'PDF शेअर करताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.'
          : 'Could not share PDF file. Please try again.'
      );
    } finally {
      setIsSharingPdf(false);
    }
  };

  const handleCopyMessage = async () => {
    try {
      await navigator.clipboard.writeText(shareMessage);
      showToast(
        lang === 'mr'
          ? 'पावती संदेश व PDF लिंक कॉपी केली गेली!'
          : 'Receipt message & PDF link copied!'
      );
    } catch {
      showToast(lang === 'mr' ? 'कॉपी करता आले नाही' : 'Unable to copy message');
    }
  };

  return (
    <div
      onClick={onClose}
      className="no-print fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={lang === 'mr' ? 'व्हॉट्सॲपवर पावती शेअर करा' : 'Share Pavti on WhatsApp'}
        className="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl border border-[#e4d8c5] animate-in fade-in zoom-in-95 duration-150"
      >
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-emerald-700 to-emerald-600 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]">chat</span>
            </span>
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-emerald-100">
                {lang === 'mr'
                  ? 'थेट व्हॉट्सॲप पावती शेअरिंग'
                  : 'Direct WhatsApp Pavti Share'}
              </div>
              <h3 className="text-sm sm:text-base font-extrabold truncate">
                #{displayPavtiNo} • {pavti.donorName}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'mr' ? 'बंद करा' : 'Close'}
            className="p-1.5 rounded-xl hover:bg-white/15 cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 bg-[#fcfbf7] max-h-[80vh] overflow-y-auto">
          {/* Selected Receipt & PDF Summary */}
          <div className="bg-white rounded-2xl p-3.5 border border-[#e4d8c5] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-10 h-10 rounded-xl bg-[#fff8e1] border border-[#efc982] text-[#a43700] flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[22px]">
                  picture_as_pdf
                </span>
              </span>
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-[#171c23] truncate">
                  {pdfFileName}
                </div>
                <div className="text-[11px] text-[#5a4138] truncate">
                  {pavti.donationType === 'in_kind'
                    ? `${pavti.inKindItemName} (${pavti.inKindQuantity})`
                    : formatINR(pavti.amount, lang)}
                  {pavti.donationDate
                    ? ` • ${formatDonationDateDisplay(pavti.donationDate)}`
                    : ''}
                </div>
              </div>
            </div>
            <span className="text-[11px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg shrink-0">
              {lang === 'mr' ? '✓ तयार' : '✓ Ready'}
            </span>
          </div>

          {/* Recipient WhatsApp Phone Input / Auto-filled Number */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="whatsapp-recipient-phone"
                className="text-xs font-extrabold text-[#171c23]"
              >
                {initialNormalized.isValid
                  ? lang === 'mr'
                    ? 'पावतीधारकाचा व्हॉट्सॲप क्रमांक (आपोआप निवडलेला)'
                    : 'Recipient WhatsApp Number (Auto-Selected)'
                  : lang === 'mr'
                  ? '१०-अंकी व्हॉट्सॲप मोबाईल क्रमांक प्रविष्ट करा *'
                  : 'Enter 10-Digit Recipient WhatsApp Number *'}
              </label>
              <span
                className={`text-[11px] font-mono font-bold ${
                  normalizedPhone.isValid ? 'text-emerald-700' : 'text-[#a43700]'
                }`}
              >
                {normalizedPhone.isValid
                  ? normalizedPhone.displayLabel
                  : `${phoneInput.replace(/\D/g, '').length}/10`}
              </span>
            </div>

            {!initialNormalized.isValid && (
              <div className="text-[11px] font-semibold text-[#802a00] bg-[#fff8e1] border border-[#efc982] rounded-xl px-3 py-2">
                {lang === 'mr'
                  ? 'या पावतीवर मोबाईल क्रमांक नोंदवलेला नाही. थेट व्हॉट्सॲप चॅट उघडण्यासाठी कृपया देणगीदाराचा १०-अंकी क्रमांक टाका.'
                  : 'No mobile number is saved on this receipt. Enter the donor’s 10-digit WhatsApp number to open their chat directly.'}
              </div>
            )}

            <div className="flex items-center gap-2">
              <span className="min-h-[44px] px-3 rounded-xl bg-[#f3ede2] border border-[#e2d9cc] text-xs font-mono font-extrabold text-[#5a4138] flex items-center">
                +91
              </span>
              <input
                ref={phoneInputRef}
                id="whatsapp-recipient-phone"
                type="tel"
                inputMode="numeric"
                value={phoneInput}
                onChange={(e) => {
                  setPhoneInput(e.target.value);
                  setPhoneError(false);
                }}
                placeholder={lang === 'mr' ? 'उदा. 9822012345' : 'e.g., 9822012345'}
                className={`flex-1 min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white border text-sm font-mono font-bold text-[#171c23] focus:outline-none ${
                  phoneError && !normalizedPhone.isValid
                    ? 'border-[#ba1a1a] bg-[#ffdad6]/20'
                    : 'border-[#e2d9cc] focus:border-emerald-600'
                }`}
              />
            </div>

            {phoneError && !normalizedPhone.isValid && (
              <p className="text-[11px] font-bold text-[#ba1a1a]">
                {lang === 'mr'
                  ? 'कृपया वैध १०-अंकी व्हॉट्सॲप मोबाईल क्रमांक टाका.'
                  : 'Please enter a valid 10-digit WhatsApp mobile number.'}
              </p>
            )}
          </div>

          {/* WhatsApp Message Preview */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#5a4138]">
                {lang === 'mr'
                  ? 'व्हॉट्सॲप संदेश व थेट पावती PDF लिंक पूर्वावलोकन:'
                  : 'WhatsApp Message & Direct Receipt PDF Link Preview:'}
              </span>
              <button
                type="button"
                onClick={handleCopyMessage}
                className="text-[11px] font-bold text-emerald-700 hover:underline flex items-center gap-1 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[14px]">
                  content_copy
                </span>
                <span>{lang === 'mr' ? 'कॉपी करा' : 'Copy'}</span>
              </button>
            </div>
            <pre className="bg-white border border-[#e4d8c5] rounded-2xl p-3 text-[11px] text-[#171c23] whitespace-pre-wrap font-sans leading-relaxed max-h-40 overflow-y-auto">
              {shareMessage}
            </pre>
          </div>

          {/* Primary & Secondary Actions */}
          <div className="space-y-2.5 pt-1">
            {normalizedPhone.isValid ? (
              <a
                href={whatsAppHref}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  showToast(
                    lang === 'mr'
                      ? `${normalizedPhone.displayLabel} साठी व्हॉट्सॲप उघडत आहे...`
                      : `Opening WhatsApp for ${normalizedPhone.displayLabel}...`
                  );
                }}
                className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm transition-colors"
              >
                <span className="material-symbols-outlined text-[19px]">send</span>
                <span>
                  {lang === 'mr'
                    ? `व्हॉट्सॲप चॅट उघडा (${normalizedPhone.displayLabel})`
                    : `Open WhatsApp Chat (${normalizedPhone.displayLabel})`}
                </span>
              </a>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setPhoneError(true);
                  phoneInputRef.current?.focus();
                }}
                className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-emerald-600/60 hover:bg-emerald-600/75 text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[19px]">send</span>
                <span>
                  {lang === 'mr'
                    ? 'प्रथम १०-अंकी व्हॉट्सॲप क्रमांक टाका'
                    : 'Enter 10-Digit Number to Open WhatsApp'}
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={isSharingPdf}
              onClick={() => void handleAttachAndSharePdf()}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#fff8e1] hover:bg-[#ffefc2] border border-[#efc982] text-[#802a00] font-extrabold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 transition-colors"
            >
              <span className="material-symbols-outlined text-[18px]">
                {isSharingPdf ? 'progress_activity' : 'attach_file'}
              </span>
              <span>
                {isSharingPdf
                  ? lang === 'mr'
                    ? 'पावती PDF तयार होत आहे...'
                    : 'Preparing Receipt PDF...'
                  : lang === 'mr'
                  ? `थेट PDF फाईल शेअर करा (${pdfFileName})`
                  : `Attach & Share PDF File (${pdfFileName})`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
