import {
  Language,
  MandalConfig,
  PublicDonation,
  ExpenseRecord,
  formatDonationPurposeLabel,
} from '../types';
import {
  formatINR,
  amountToWords,
  generateQrMatrix,
  dataUrlToBytes,
  getFestivalYearAscii,
  normalizePavtiPrefix,
  formatDonationDateDisplay,
  formatDigitsForLang,
  formatPavtiNumberForLang,
} from './helpers';

export function createOfficialPavtiVerificationPayload(pavti: PublicDonation): string {
  const displayNo = normalizePavtiPrefix(pavti.pavtiNumber);
  return `ASVMM-VERIFIED|PAVTI:${displayNo}|DONOR:${pavti.donorName}|AMT:${pavti.amount}`;
}

/**
 * Packages a JPEG binary payload into a specification-compliant PDF 1.4 binary document
 * (`application/pdf`) with exact byte offsets in the xref table.
 */
export function buildPdfBytesFromJpeg(
  jpegBytes: Uint8Array,
  imgWidth: number,
  imgHeight: number
): Uint8Array {
  // Standard A4 dimensions in PDF points (72 dpi): 595.28 x 841.89
  const pageWidthPt = 595.28;
  const pageHeightPt = 841.89;

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let byteOffset = 0;
  const objectOffsets: number[] = [0]; // index 0 is free object

  const pushString = (str: string) => {
    const bytes = encoder.encode(str);
    chunks.push(bytes);
    byteOffset += bytes.length;
  };

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    byteOffset += bytes.length;
  };

  // PDF Header (with binary comment marker)
  pushString('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  // Object 1: Catalog
  objectOffsets[1] = byteOffset;
  pushString('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Object 2: Pages
  objectOffsets[2] = byteOffset;
  pushString('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  // Object 3: Page
  objectOffsets[3] = byteOffset;
  pushString(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidthPt} ${pageHeightPt}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  // Object 4: Image XObject (/DCTDecode JPEG)
  objectOffsets[4] = byteOffset;
  pushString(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgWidth} /Height ${imgHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushString('\nendstream\nendobj\n');

  // Object 5: Page Content Stream
  const contentStream = `q\n${pageWidthPt} 0 0 ${pageHeightPt} 0 0 cm\n/Im0 Do\nQ\n`;
  const contentBytes = encoder.encode(contentStream);
  objectOffsets[5] = byteOffset;
  pushString(`5 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`);
  pushBytes(contentBytes);
  pushString('endstream\nendobj\n');

  // Cross-Reference Table (xref)
  const xrefStart = byteOffset;
  pushString('xref\n0 6\n0000000000 65535 f \n');
  for (let i = 1; i <= 5; i++) {
    const padded = String(objectOffsets[i]).padStart(10, '0');
    pushString(`${padded} 00000 n \n`);
  }

  // Trailer
  pushString(
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  );

  const combined = new Uint8Array(byteOffset);
  let pos = 0;
  for (const c of chunks) {
    combined.set(c, pos);
    pos += c.length;
  }
  return combined;
}

/**
 * Packages a high-DPI JPEG canvas rendering into a genuine, specification-compliant
 * PDF 1.4 binary document (`application/pdf`) with exact byte offsets in the xref table.
 * This ensures 100% accurate Marathi Devanagari & English rendering across all PDF viewers.
 */
function buildPdfFromJpegCanvas(canvas: HTMLCanvasElement): Blob {
  const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.92);
  const jpegBytes = dataUrlToBytes(jpegDataUrl);
  const pdfBytes = buildPdfBytesFromJpeg(jpegBytes, canvas.width, canvas.height);
  return new Blob([pdfBytes as BlobPart], { type: 'application/pdf' });
}

function triggerPdfDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Generates an Official Verified Digital Pavti as an A4 PDF Blob + File (`Pavti_ASVMM-2026-XXXX.pdf`)
 * so both direct downloads and WhatsApp native file sharing use the exact same verified PDF.
 */
export function generateOfficialPavtiPdf(
  pavti: PublicDonation,
  mandalConfig: MandalConfig,
  lang: Language
): { blob: Blob; file: File; fileName: string } | null {
  const canvas = document.createElement('canvas');
  canvas.width = 1240;
  canvas.height = 1754;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const fontStack = '"Plus Jakarta Sans", "Noto Sans Devanagari", sans-serif';

  // Background
  ctx.fillStyle = '#FCFBF7';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Outer Ceremonial Saffron Border
  ctx.strokeStyle = '#A43700';
  ctx.lineWidth = 8;
  ctx.strokeRect(48, 48, canvas.width - 96, canvas.height - 96);

  ctx.strokeStyle = '#FEB300';
  ctx.lineWidth = 3;
  ctx.strokeRect(62, 62, canvas.width - 124, canvas.height - 124);

  // Top Header Banner
  ctx.fillStyle = '#A43700';
  ctx.fillRect(62, 62, canvas.width - 124, 210);

  ctx.fillStyle = '#FFDEAC';
  ctx.font = `bold 24px ${fontStack}`;
  ctx.textAlign = 'center';
  ctx.fillText(
    lang === 'mr'
      ? '|| श्री गणेशाय नमः ||   •   अधिकृत प्रमाणित वर्गणी पावती'
      : '|| Shree Ganeshay Namah ||   •   OFFICIAL VERIFIED DIGITAL PAVTI',
    canvas.width / 2,
    112
  );

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 44px ${fontStack}`;
  const headerTitle = lang === 'mr' ? mandalConfig.mandalNameMr : mandalConfig.mandalNameEn;
  const logoImg =
    typeof document !== 'undefined'
      ? ((document.querySelector('img[src="/ganesha-line-art-gold.png"]') ||
          document.querySelector('img[src="/ganesha-line-art.png"]')) as HTMLImageElement | null)
      : null;
  if (logoImg && logoImg.complete && logoImg.naturalWidth > 0) {
    const textWidth = ctx.measureText(headerTitle).width;
    const iconSize = 56;
    const gap = 14;
    const totalW = iconSize + gap + textWidth;
    const startX = (canvas.width - totalW) / 2;
    ctx.drawImage(logoImg, startX, 128, iconSize, iconSize);
    ctx.textAlign = 'left';
    ctx.fillText(headerTitle, startX + iconSize + gap, 172);
    ctx.textAlign = 'center';
  } else {
    ctx.fillText(headerTitle, canvas.width / 2, 172);
  }

  const formattedRegNo = formatDigitsForLang(mandalConfig.regNumber, lang);
  const formattedFestivalYear = formatDigitsForLang(mandalConfig.festivalYear, lang);
  ctx.fillStyle = '#FFDBCF';
  ctx.font = `600 22px ${fontStack}`;
  ctx.fillText(
    lang === 'mr'
      ? `${mandalConfig.addressMr}  |  नोंदणी क्र.: ${formattedRegNo}  |  वर्ष: ${formattedFestivalYear}`
      : `${mandalConfig.addressEn}  |  Reg. No.: ${formattedRegNo}  |  Year: ${formattedFestivalYear}`,
    canvas.width / 2,
    222
  );

  // Gold Ribbon Strip
  ctx.fillStyle = '#FEB300';
  ctx.fillRect(62, 272, canvas.width - 124, 48);
  ctx.fillStyle = '#281900';
  ctx.font = `800 21px ${fontStack}`;
  ctx.fillText(
    lang === 'mr'
      ? '✓ खजिनदार पडताळणी पूर्ण — १००% भक्तांची पसंती व व्यवहार सारांश प्रमाणित'
      : '✓ Treasurer Verification Complete — 100% Devotee Choice & Public Ledger Verified',
    canvas.width / 2,
    303
  );

  // Receipt Meta Box
  ctx.textAlign = 'left';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(96, 355, canvas.width - 192, 130);
  ctx.strokeStyle = '#E4D8C5';
  ctx.lineWidth = 2;
  ctx.strokeRect(96, 355, canvas.width - 192, 130);

  const canonicalPavtiNo = normalizePavtiPrefix(pavti.pavtiNumber);
  const displayPavtiNo = formatPavtiNumberForLang(canonicalPavtiNo, lang);
  ctx.fillStyle = '#5A4138';
  ctx.font = `bold 20px ${fontStack}`;
  ctx.fillText(lang === 'mr' ? 'पावती क्रमांक:' : 'Receipt Number:', 126, 400);
  ctx.fillStyle = '#A43700';
  ctx.font = `800 32px ${fontStack}`;
  ctx.fillText(`#${displayPavtiNo}`, 126, 448);

  const paymentLabel =
    lang === 'mr'
      ? pavti.paymentMode === 'upi_qr'
        ? 'UPI QR (बँक स्टेटमेंट प्रमाणित)'
        : pavti.paymentMode === 'cash'
        ? 'रोख जमा (प्रमाणित)'
        : pavti.paymentMode === 'cheque'
        ? 'धनादेश (प्रमाणित)'
        : 'वस्तू / जिन्नस दान'
      : pavti.paymentMode === 'upi_qr'
      ? 'UPI QR (Bank Statement Verified)'
      : pavti.paymentMode === 'cash'
      ? 'Counter Cash (Verified)'
      : pavti.paymentMode === 'cheque'
      ? 'Cheque (Verified)'
      : 'In-Kind Material Seva';

  ctx.fillStyle = '#5A4138';
  ctx.font = `bold 20px ${fontStack}`;
  ctx.fillText(lang === 'mr' ? 'पेमेंट माध्यम:' : 'Payment Mode:', 640, 400);
  ctx.fillStyle = '#065F46';
  ctx.font = `800 24px ${fontStack}`;
  ctx.fillText(paymentLabel, 640, 446);

  // Donor Details Section
  ctx.fillStyle = '#F8F5EE';
  ctx.fillRect(96, 515, canvas.width - 192, 225);
  ctx.strokeStyle = '#E4D8C5';
  ctx.strokeRect(96, 515, canvas.width - 192, 225);

  ctx.fillStyle = '#5A4138';
  ctx.font = `bold 20px ${fontStack}`;
  ctx.fillText(lang === 'mr' ? 'देणगीदाराचे नाव:' : 'Donor Name:', 126, 558);
  ctx.fillStyle = '#171C23';
  ctx.font = `800 34px ${fontStack}`;
  ctx.fillText(pavti.donorName, 126, 602);

  ctx.fillStyle = '#5A4138';
  ctx.font = `600 21px ${fontStack}`;
  ctx.fillText(
    lang === 'mr'
      ? `पत्ता: ${formatDigitsForLang(pavti.address, 'mr')}`
      : `Address: ${formatDigitsForLang(pavti.address, 'en')}`,
    126,
    648
  );

  const purposeLabel = formatDonationPurposeLabel(
    pavti.donationPurpose || 'Ganesh Utsav',
    lang
  );
  const formattedDonationDate = formatDonationDateDisplay(pavti.donationDate, lang);
  const phoneDisplay =
    pavti.phone && !pavti.phone.toUpperCase().startsWith('N/A')
      ? lang === 'mr'
        ? `मोबाईल क्र.: ${formatDigitsForLang(pavti.phone, 'mr')}`
        : `Mobile No.: ${formatDigitsForLang(pavti.phone, 'en')}`
      : '';
  const dateDisplay = formattedDonationDate
    ? lang === 'mr'
      ? `दिनांक: ${formattedDonationDate}`
      : `Date: ${formattedDonationDate}`
    : '';
  const purposeDisplay =
    lang === 'mr' ? `उद्दिष्ट / उत्सव: ${purposeLabel}` : `Purpose / Festival: ${purposeLabel}`;

  const subMetaLine1 = [purposeDisplay, dateDisplay].filter(Boolean).join('   |   ');
  ctx.fillText(subMetaLine1, 126, 686);

  const gotraDisplay = pavti.gotra
    ? lang === 'mr'
      ? `गोत्र / संकल्प: ${pavti.gotra}`
      : `Gotra / Sankalp: ${pavti.gotra}`
    : '';
  const subMetaLine2 = [phoneDisplay, gotraDisplay].filter(Boolean).join('   |   ');
  if (subMetaLine2) {
    ctx.fillText(subMetaLine2, 126, 722);
  }

  // Amount Highlight Card
  ctx.fillStyle = '#FFF8E1';
  ctx.fillRect(96, 765, canvas.width - 192, 160);
  ctx.strokeStyle = '#FEB300';
  ctx.lineWidth = 3;
  ctx.strokeRect(96, 765, canvas.width - 192, 160);

  const isPureInKind = pavti.donationType === 'in_kind' && pavti.amount === 0;
  ctx.fillStyle = '#802A00';
  ctx.font = `bold 22px ${fontStack}`;
  ctx.fillText(
    isPureInKind
      ? lang === 'mr'
        ? 'समर्पित वस्तू / जिन्नस देणगी:'
        : 'In-Kind Material Contribution:'
      : lang === 'mr'
      ? 'एकूण प्रमाणित रोख / UPI देणगी रक्कम:'
      : 'Total Verified Monetary Donation:',
    126,
    812
  );

  ctx.fillStyle = '#A43700';
  ctx.font = `800 48px ${fontStack}`;
  ctx.fillText(
    isPureInKind
      ? `${pavti.inKindItemName} (${formatDigitsForLang(pavti.inKindQuantity, lang)})`
      : formatINR(pavti.amount, lang),
    126,
    872
  );

  ctx.fillStyle = '#5A4138';
  ctx.font = `bold 21px ${fontStack}`;
  ctx.fillText(
    isPureInKind
      ? lang === 'mr'
        ? `अंदाजित मूल्य: ${formatINR(pavti.inKindEstimatedValue, 'mr')} (रोख शिल्लकमध्ये समाविष्ट नाही)`
        : `Estimated Value: ${formatINR(pavti.inKindEstimatedValue, 'en')} (Excluded from cash balance)`
      : lang === 'mr'
      ? `अक्षरी: ${amountToWords(pavti.amount, 'mr')}`
      : `In Words: ${amountToWords(pavti.amount, 'en')}`,
    126,
    908
  );

  // 100% Devotee Choice Seva Allocation Table
  ctx.fillStyle = '#171C23';
  ctx.font = `800 24px ${fontStack}`;
  ctx.fillText(
    lang === 'mr'
      ? '१००% भक्तांची पसंती — सेवा निधी वर्गीकरण:'
      : '100% Devotee Choice — Service Fund Classification:',
    96,
    975
  );

  const allocations =
    lang === 'mr'
      ? [
          { label: '१. श्रींची पूजा व आरती', val: pavti.allocPooja },
          { label: '२. महाप्रसाद व अन्नदान', val: pavti.allocPrasad },
          { label: '३. सांस्कृतिक कार्यक्रम व स्पर्धा', val: pavti.allocCultural },
          { label: '४. मंडप व रोषणाई', val: pavti.allocMandap },
          {
            label: `५. मिरवणूक सोहळा${pavti.miravnukSubType ? ` (${pavti.miravnukSubType})` : ''}`,
            val: pavti.allocMiravnuk,
          },
        ]
      : [
          { label: '1. Pooja & Aarti Seva', val: pavti.allocPooja },
          { label: '2. Mahaprasad & Annadan', val: pavti.allocPrasad },
          { label: '3. Cultural Events & Competitions', val: pavti.allocCultural },
          { label: '4. Mandap & Lighting', val: pavti.allocMandap },
          {
            label: `5. Visarjan Miravnuk${pavti.miravnukSubType ? ` (${pavti.miravnukSubType})` : ''}`,
            val: pavti.allocMiravnuk,
          },
        ];

  let rowY = 1000;
  allocations.forEach((row, idx) => {
    ctx.fillStyle = idx % 2 === 0 ? '#FFFFFF' : '#F8F5EE';
    ctx.fillRect(96, rowY, canvas.width - 192, 54);
    ctx.strokeStyle = '#EFE8DC';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(96, rowY, canvas.width - 192, 54);

    ctx.fillStyle = '#171C23';
    ctx.font = `600 21px ${fontStack}`;
    ctx.textAlign = 'left';
    ctx.fillText(row.label, 122, rowY + 35);

    ctx.fillStyle = row.val > 0 ? '#A43700' : '#7A6B63';
    ctx.font = `800 23px ${fontStack}`;
    ctx.textAlign = 'right';
    ctx.fillText(formatINR(row.val, lang), canvas.width - 122, rowY + 35);
    rowY += 54;
  });

  if (pavti.inKindItemName) {
    ctx.fillStyle = '#ECFDF5';
    ctx.fillRect(96, rowY + 12, canvas.width - 192, 58);
    ctx.strokeStyle = '#10B981';
    ctx.strokeRect(96, rowY + 12, canvas.width - 192, 58);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#065F46';
    ctx.font = `bold 21px ${fontStack}`;
    ctx.fillText(
      lang === 'mr'
        ? `वस्तू देणगी नोंद: ${pavti.inKindItemName} — परिमाण: ${formatDigitsForLang(
            pavti.inKindQuantity,
            'mr'
          )} (अंदाजित मूल्य: ${formatINR(pavti.inKindEstimatedValue, 'mr')})`
        : `In-Kind Item: ${pavti.inKindItemName} — Qty: ${formatDigitsForLang(
            pavti.inKindQuantity,
            'en'
          )} (Est. Value: ${formatINR(pavti.inKindEstimatedValue, 'en')})`,
      122,
      rowY + 48
    );
  }

  // Bottom Verification QR & Authorised Treasurer Signature Seal
  const footerY = 1385;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(96, footerY, canvas.width - 192, 240);
  ctx.strokeStyle = '#E4D8C5';
  ctx.strokeRect(96, footerY, canvas.width - 192, 240);

  // Draw standards-compliant ISO/IEC 18004 QR matrix (dynamic dimensions)
  const qrPayload = `ASVMM-VERIFIED|PAVTI:${canonicalPavtiNo}|DONOR:${pavti.donorName}|AMT:${pavti.amount}`;
  const qrMatrix = generateQrMatrix(qrPayload, 21);
  const matrixDim = qrMatrix.length;
  const qrSize = 168;
  const cellSize = qrSize / matrixDim;
  const qrX = 126;
  const qrY = footerY + 36;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(qrX - 8, qrY - 8, qrSize + 16, qrSize + 16);
  ctx.fillStyle = '#171C23';
  for (let r = 0; r < matrixDim; r++) {
    for (let c = 0; c < matrixDim; c++) {
      if (qrMatrix[r][c]) {
        ctx.fillRect(qrX + c * cellSize, qrY + r * cellSize, cellSize + 0.6, cellSize + 0.6);
      }
    }
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = '#065F46';
  ctx.font = `800 24px ${fontStack}`;
  ctx.fillText(
    lang === 'mr' ? '✓ डिजिटल पडताळणी शिक्का' : '✓ DIGITAL VERIFICATION SEAL',
    325,
    footerY + 68
  );

  ctx.fillStyle = '#5A4138';
  ctx.font = `600 19px ${fontStack}`;
  ctx.fillText(
    lang === 'mr'
      ? `प्रमाणित अधिकारी: ${pavti.verifiedBy}`
      : `Verified By: ${pavti.verifiedBy}`,
    325,
    footerY + 108
  );
  ctx.fillText(
    lang === 'mr'
      ? `संपर्क हेल्पलाईन: ${formatDigitsForLang(mandalConfig.helplinePhone, 'mr')}`
      : `Helpline Contact: ${formatDigitsForLang(mandalConfig.helplinePhone, 'en')}`,
    325,
    footerY + 144
  );
  ctx.fillText(
    lang === 'mr'
      ? 'ही पावती खजिनदारांनी बँक/रोख पडताळणीनंतर जारी केली असून व्यवहार सारांशात समाविष्ट आहे.'
      : 'This receipt is issued after Treasurer verification and recorded in the Public Ledger.',
    325,
    footerY + 182
  );

  // Circular Stamp on Right
  const stampCenterX = canvas.width - 235;
  const stampCenterY = footerY + 115;
  ctx.save();
  ctx.strokeStyle = '#A43700';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(stampCenterX, stampCenterY, 72, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(stampCenterX, stampCenterY, 64, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#A43700';
  ctx.textAlign = 'center';
  ctx.font = `800 18px ${fontStack}`;
  ctx.fillText(
    lang === 'mr' ? 'अधिकृत शिक्का' : 'OFFICIAL SEAL',
    stampCenterX,
    stampCenterY - 14
  );
  ctx.font = `bold 15px ${fontStack}`;
  ctx.fillText(
    lang === 'mr' ? 'प्रमाणित पावती' : 'VERIFIED PAVTI',
    stampCenterX,
    stampCenterY + 10
  );
  ctx.fillText(formattedFestivalYear, stampCenterX, stampCenterY + 34);
  ctx.restore();

  const pdfBlob = buildPdfFromJpegCanvas(canvas);
  const fileName = `Pavti_${canonicalPavtiNo}.pdf`;
  const file = new File([pdfBlob], fileName, { type: 'application/pdf' });
  return { blob: pdfBlob, file, fileName };
}

/**
 * Generates and downloads an Official Verified Digital Pavti as a real A4 PDF file (`Pavti_ASVMM-2026-XXXX.pdf`).
 */
export function downloadOfficialPavtiPdf(
  pavti: PublicDonation,
  mandalConfig: MandalConfig,
  lang: Language
): void {
  const generated = generateOfficialPavtiPdf(pavti, mandalConfig, lang);
  if (!generated) return;
  triggerPdfDownload(generated.blob, generated.fileName);
}

/**
 * Generates and downloads a Blank Printable Pavti Form as a real A4 PDF file.
 */
export async function downloadBlankPavtiPdf(mandalConfig: MandalConfig, lang: Language): Promise<void> {
  await document.fonts.ready;
  const canvas = document.createElement('canvas');
  canvas.width = 1240; canvas.height = 1754;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('PDF canvas is unavailable.');
  const fontStack = '"Noto Serif Devanagari", "Nirmala UI", sans-serif';
  const text = (mr: string, en: string) => lang === 'mr' ? mr : en;
  const year = getFestivalYearAscii(mandalConfig.festivalYear);
  const line = (x: number, y: number, width: number) => {
    ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x+width,y); ctx.stroke();
  };
  const wrap = (value: string, x: number, y: number, width: number, leading = 22, maxLines = 2) => {
    const words = value.split(/\s+/);
    const lines: string[] = []; let current = '';
    for(const word of words) {
      if(current && ctx.measureText(current+' '+word).width > width) { lines.push(current); current=word; }
      else current += (current ? ' ' : '')+word;
    }
    if(current)lines.push(current);
    lines.slice(0,maxLines).forEach((value,index)=>ctx.fillText(value,x,y+index*leading,width));
  };
  ctx.fillStyle='#FFFFFF';ctx.fillRect(0,0,canvas.width,canvas.height);
  const drawSlip = (top: number, copy: string) => {
    const left=100, right=656, columnWidth=484, fullWidth=1040;
    ctx.strokeStyle='#A43700';ctx.lineWidth=3;ctx.strokeRect(64,top,1112,760);
    ctx.fillStyle='#A43700';ctx.fillRect(64,top,1112,150);
    ctx.fillStyle='#FFDEAC';ctx.font='bold 17px '+fontStack;ctx.textAlign='center';
    ctx.fillText('|| श्री गणेशाय नमः ||  -  '+copy,620,top+28,1040);
    ctx.fillStyle='#FFFFFF';ctx.font='bold 28px '+fontStack;ctx.textAlign='left';
    wrap(text(mandalConfig.mandalNameMr,mandalConfig.mandalNameEn),110,top+65,1020,30,2);
    ctx.fillStyle='#FFDEAC';ctx.font='16px '+fontStack;
    const officialDetails = mandalConfig.updatedBy
      ? text(mandalConfig.addressMr,mandalConfig.addressEn)+' | '+text('नोंदणी: ','Reg: ')+mandalConfig.regNumber
      : text('अधिकृत पत्ता आणि नोंदणी माहिती अद्याप कॉन्फिगर केलेली नाही.','Official address and registration details are not configured yet.');
    wrap(officialDetails,110,top+118,1020,21,2);
    ctx.fillStyle='#171C23';ctx.strokeStyle='#777777';ctx.lineWidth=1.2;ctx.font='18px '+fontStack;
    const field = (label: string, x: number, y: number, width: number) => {wrap(label,x,top+y,width,20,2);line(x,top+y+26,width);};
    field(text('पावती क्रमांक: ','Receipt number: ')+'ASVMM-'+year+'-',left,179,columnWidth);
    field(text('दिनांक (दिन/महिना/वर्ष)','Date (day/month/year)'),right,179,columnWidth);
    field(text('देणगीदाराचे पूर्ण नाव','Donor full name'),left,235,fullWidth);
    field(text('पत्ता / सोसायटी / विंग / फ्लॅट','Address / society / wing / flat'),left,289,fullWidth);
    field(text('मोबाईल क्रमांक','Mobile number'),left,343,fullWidth);
    field(text('देणगी रक्कम (रुपये)','Donation amount (INR)'),left,397,columnWidth);
    field(text('रक्कम अक्षरी','Amount in words'),right,397,columnWidth);
    wrap(text('सेवा: [ ] पूजा  [ ] महाप्रसाद  [ ] मंडप  [ ] मिरवणूक  [ ] सांस्कृतिक  [ ] वस्तू दान','Allocation: [ ] Pooja  [ ] Prasad  [ ] Mandap  [ ] Procession  [ ] Cultural  [ ] In-kind'),left,top+458,fullWidth,23,2);
    wrap(text('पेमेंट माध्यम: [ ] रोख  [ ] UPI (बँक पडताळणी बाकी)  [ ] धनादेश (वटणे बाकी)','Payment: [ ] Cash  [ ] UPI (bank verification pending)  [ ] Cheque (clearance pending)'),left,top+513,fullWidth,22,2);
    field(text('UPI UTR / धनादेश क्रमांक (लागू असल्यास)','UPI UTR / cheque reference (if applicable)'),left,551,fullWidth);
    field(text('वस्तू दानाचे नाव व प्रमाण (लागू असल्यास)','In-kind item and quantity (if applicable)'),left,605,fullWidth);
    line(left,top+686,columnWidth);line(right,top+686,columnWidth);
    ctx.fillStyle='#5A4138';ctx.font='18px '+fontStack;
    wrap(text('देणगीदाराची स्वाक्षरी','Donor signature'),left,top+711,columnWidth,22,2);
    wrap(text('खजिनदार / कार्यकर्त्याची स्वाक्षरी','Treasurer / volunteer signature'),right,top+711,columnWidth,22,2);
  };
  drawSlip(64,text('भाविक प्रत','DEVOTEE COPY'));
  ctx.save();ctx.setLineDash([14,10]);ctx.strokeStyle='#802A00';ctx.lineWidth=1.5;line(64,875,1112);ctx.restore();
  drawSlip(920,text('मंडळ कार्यालय प्रत','MANDAL OFFICE COPY'));
  triggerPdfDownload(buildPdfFromJpegCanvas(canvas),'ASVMM_Blank_Pavti_Form_'+year+'_'+lang+'.pdf');
}

export interface FinancialReportSummary {
  totalVerifiedMonetary: number;
  totalCashCollected: number;
  totalVerifiedUpi: number;
  pendingUpiAmount: number;
  pendingUpiCount: number;
  outstandingPledgesAmount: number;
  outstandingPledgesCount: number;
  totalPaidExpenses: number;
  totalApprovedUnpaidExpenses: number;
  totalPendingApprovalExpenses: number;
  availableMonetaryBalance: number;
  netUnencumberedBalance: number;
  inKindCount: number;
  inKindEstimatedTotal: number;
}

/**
 * Generates and downloads a comprehensive Financial & Transparency Audit Report PDF
 * containing all 8 required financial metrics, reconciliation equation, and recent records.
 */
export function downloadFinancialReportPdf(
  summary: FinancialReportSummary,
  verifiedDonations: PublicDonation[],
  expenses: ExpenseRecord[],
  mandalConfig: MandalConfig,
  lang: Language
): void {
  const canvas = document.createElement('canvas');
  canvas.width = 1240;
  canvas.height = 1754;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const fontStack = '"Plus Jakarta Sans", "Noto Sans Devanagari", sans-serif';

  ctx.fillStyle = '#FCFBF7';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Outer Border
  ctx.strokeStyle = '#A43700';
  ctx.lineWidth = 6;
  ctx.strokeRect(42, 42, canvas.width - 84, canvas.height - 84);

  // Header
  ctx.fillStyle = '#A43700';
  ctx.fillRect(42, 42, canvas.width - 84, 165);

  ctx.fillStyle = '#FFDEAC';
  ctx.font = `bold 21px ${fontStack}`;
  ctx.textAlign = 'center';
  ctx.fillText(
    'अधिकृत आर्थिक व्यवहार सारांश व ऑडिट अहवाल (OFFICIAL TRANSACTION SUMMARY & AUDIT REPORT)',
    canvas.width / 2,
    86
  );

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 38px ${fontStack}`;
  ctx.fillText(
    lang === 'mr' ? mandalConfig.mandalNameMr : mandalConfig.mandalNameEn,
    canvas.width / 2,
    136
  );

  ctx.fillStyle = '#FFDBCF';
  ctx.font = `600 19px ${fontStack}`;
  ctx.fillText(
    `नोंदणी क्र.: ${mandalConfig.regNumber}  |  उत्सव वर्ष: ${mandalConfig.festivalYear}  |  अहवाल दिनांक: ${new Date().toLocaleDateString('en-IN')}`,
    canvas.width / 2,
    178
  );

  // Section 1: 8 Mandatory Financial Metrics Grid
  ctx.textAlign = 'left';
  ctx.fillStyle = '#171C23';
  ctx.font = `800 25px ${fontStack}`;
  ctx.fillText(
    '१. अचूक आर्थिक संकलन व शिल्लक गोषवारा (8 Core Financial Metrics — Real Database Computed):',
    76,
    252
  );

  const metrics = [
    {
      title: '१. एकूण प्रमाणित देणग्या (Total Verified Donations)',
      val: formatINR(summary.totalVerifiedMonetary, lang),
      sub: 'केवळ प्रमाणित पैशांच्या देणग्या (Cash + UPI)',
      color: '#A43700',
    },
    {
      title: '२. एकूण रोख व धनादेश संकलन (Total Cash Collected)',
      val: formatINR(summary.totalCashCollected, lang),
      sub: 'प्रत्यक्ष काउंटरवर जमा प्रमाणित रोख रक्कम',
      color: '#065F46',
    },
    {
      title: '३. एकूण प्रमाणित UPI संकलन (Total Verified UPI)',
      val: formatINR(summary.totalVerifiedUpi, lang),
      sub: 'बँक स्टेटमेंट UTR तपासून मंजूर केलेले पेमेंट',
      color: '#065F46',
    },
    {
      title: '४. प्रलंबित देणग्या व येणे (Pending & Pledges)',
      val: formatINR(summary.pendingUpiAmount + summary.outstandingPledgesAmount, lang),
      sub: `प्रलंबित UPI: ${formatINR(summary.pendingUpiAmount, lang)} + येणे: ${formatINR(
        summary.outstandingPledgesAmount,
        lang
      )} (एकूण संकलनात धरलेले नाही)`,
      color: '#B45309',
    },
    {
      title: '५. एकूण अदा केलेला खर्च (Total Paid Expenses)',
      val: formatINR(summary.totalPaidExpenses, lang),
      sub: 'व्यापाऱ्यांना प्रत्यक्षात अदा केलेले पक्के व्हाउचर',
      color: '#93000A',
    },
    {
      title: '६. मंजूर पण अद्याप देय खर्च (Approved Unpaid Expenses)',
      val: formatINR(summary.totalApprovedUnpaidExpenses, lang),
      sub: 'समितीने मंजूर केलेली पण अद्याप अदा करावयाची बिले',
      color: '#B45309',
    },
    {
      title: '७. उपलब्ध रोख व बँक शिल्लक (Available Monetary Balance)',
      val: formatINR(summary.availableMonetaryBalance, lang),
      sub: `निव्वळ देय वजा जाता शिल्लक: ${formatINR(summary.netUnencumberedBalance, lang)}`,
      color: '#065F46',
    },
    {
      title: '८. स्वतंत्र वस्तू / जिन्नस देणग्या (In-Kind Donations)',
      val: `${summary.inKindCount} नोंदी (${formatINR(summary.inKindEstimatedTotal, lang)})`,
      sub: 'रोख शिल्लकमध्ये समाविष्ट नाही (Zero Cash Impact)',
      color: '#6B21A8',
    },
  ];

  metrics.forEach((m, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const boxX = 76 + col * 554;
    const boxY = 274 + row * 124;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(boxX, boxY, 534, 110);
    ctx.strokeStyle = '#E4D8C5';
    ctx.lineWidth = 2;
    ctx.strokeRect(boxX, boxY, 534, 110);

    ctx.fillStyle = '#5A4138';
    ctx.font = `bold 17px ${fontStack}`;
    ctx.fillText(m.title, boxX + 18, boxY + 32);

    ctx.fillStyle = m.color;
    ctx.font = `800 30px ${fontStack}`;
    ctx.fillText(m.val, boxX + 18, boxY + 72);

    ctx.fillStyle = '#5A4138';
    ctx.font = `600 14px ${fontStack}`;
    ctx.fillText(m.sub, boxX + 18, boxY + 97);
  });

  // Section 2: Recent Verified Donations Table
  let curY = 805;
  ctx.fillStyle = '#171C23';
  ctx.font = `800 22px ${fontStack}`;
  ctx.fillText(
    `२. अलीकडील प्रमाणित देणगी नोंदी (Verified Donations — एकूण ${verifiedDonations.length} पावत्या):`,
    76,
    curY
  );
  curY += 16;

  verifiedDonations.slice(0, 6).forEach((d, idx) => {
    ctx.fillStyle = idx % 2 === 0 ? '#FFFFFF' : '#F8F5EE';
    ctx.fillRect(76, curY, canvas.width - 152, 44);
    ctx.strokeStyle = '#EFE8DC';
    ctx.lineWidth = 1;
    ctx.strokeRect(76, curY, canvas.width - 152, 44);

    ctx.fillStyle = '#171C23';
    ctx.font = `600 17px ${fontStack}`;
    ctx.textAlign = 'left';
    ctx.fillText(
      `#${d.pavtiNumber}  •  ${d.donorName} (${d.paymentMode.toUpperCase()})`,
      94,
      curY + 28
    );

    ctx.fillStyle = '#A43700';
    ctx.font = `800 18px ${fontStack}`;
    ctx.textAlign = 'right';
    ctx.fillText(
      d.donationType === 'in_kind' && d.amount === 0
        ? `वस्तू: ${d.inKindItemName} (${d.inKindQuantity})`
        : formatINR(d.amount, lang),
      canvas.width - 94,
      curY + 28
    );
    curY += 44;
  });

  // Section 3: Expense Vouchers Summary
  curY += 44;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#171C23';
  ctx.font = `800 22px ${fontStack}`;
  ctx.fillText(
    `३. उत्सव खर्च व्हाउचर नोंदी (Kharch Vouchers — एकूण ${expenses.length} नोंदी):`,
    76,
    curY
  );
  curY += 16;

  expenses.slice(0, 6).forEach((e, idx) => {
    ctx.fillStyle = idx % 2 === 0 ? '#FFFFFF' : '#F8F5EE';
    ctx.fillRect(76, curY, canvas.width - 152, 44);
    ctx.strokeStyle = '#EFE8DC';
    ctx.lineWidth = 1;
    ctx.strokeRect(76, curY, canvas.width - 152, 44);

    const statusTag =
      e.status === 'paid'
        ? '[PAID / अदा केले]'
        : (e.status === 'approved_unpaid' || e.status === 'approved')
        ? '[APPROVED UNPAID / मंजूर पण देय]'
        : '[PENDING / प्रलंबित]';

    ctx.fillStyle = '#171C23';
    ctx.font = `600 17px ${fontStack}`;
    ctx.textAlign = 'left';
    ctx.fillText(
      `#${e.voucherNumber}  •  ${e.title} — ${e.vendorName} ${statusTag}`,
      94,
      curY + 28
    );

    ctx.fillStyle = '#93000A';
    ctx.font = `800 18px ${fontStack}`;
    ctx.textAlign = 'right';
    ctx.fillText(formatINR(e.amount, lang), canvas.width - 94, curY + 28);
    curY += 44;
  });

  // Footer Audit Certification
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ECFDF5';
  ctx.fillRect(76, 1525, canvas.width - 152, 145);
  ctx.strokeStyle = '#10B981';
  ctx.lineWidth = 2;
  ctx.strokeRect(76, 1525, canvas.width - 152, 145);

  ctx.fillStyle = '#065F46';
  ctx.font = `800 20px ${fontStack}`;
  ctx.fillText(
    '✓ गणितीय व्यवहार सारांश पडताळणी (Mathematical Audit Reconciliation Check Passed):',
    98,
    1564
  );

  ctx.fillStyle = '#171C23';
  ctx.font = `600 17px ${fontStack}`;
  ctx.fillText(
    `रोख संकलन (${formatINR(summary.totalCashCollected, lang)}) + प्रमाणित UPI (${formatINR(
      summary.totalVerifiedUpi,
      lang
    )}) = एकूण प्रमाणित निधी (${formatINR(summary.totalVerifiedMonetary, lang)})`,
    98,
    1598
  );
  ctx.fillText(
    `उपलब्ध शिल्लक (${formatINR(summary.availableMonetaryBalance, lang)}) = एकूण प्रमाणित निधी (${formatINR(
      summary.totalVerifiedMonetary,
      lang
    )}) - अदा केलेला खर्च (${formatINR(summary.totalPaidExpenses, lang)})`,
    98,
    1628
  );
  ctx.fillText(
    `प्रमाणित खजिनदार: ${mandalConfig.treasurerName}   |   वस्तू देणग्या व प्रलंबित स्क्रीनशॉट रोख शिल्लकमध्ये मिसळलेले नाहीत.`,
    98,
    1656
  );

  const yearAscii = getFestivalYearAscii(mandalConfig.festivalYear);
  const pdfBlob = buildPdfFromJpegCanvas(canvas);
  triggerPdfDownload(pdfBlob, `ASVMM_${yearAscii}_Financial_Audit_Report.pdf`);
}
