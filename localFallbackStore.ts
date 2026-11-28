import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { normalizePavtiPrefix } from './src/utils/helpers.js';

interface StoredDoc {
  id: string;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

interface StoredAdminUser {
  id: string;
  username: string;
  email: string;
  password_salt: string;
  password_hash: string;
  created_at: string;
  updated_at: string;
}

interface StoredAdminSession {
  token_hash: string;
  user_id: string;
  expires_at: string;
  created_at: string;
}

interface StoredProofMeta {
  proof_id: string;
  purpose: string;
  storage_path: string;
  file_name: string;
  mime_type: string;
  sha256_hash: string;
  created_at: string;
}

interface FallbackStoreData {
  documents: Record<string, Record<string, StoredDoc>>;
  adminUsers: StoredAdminUser[];
  adminSessions: StoredAdminSession[];
  proofs: Record<string, StoredProofMeta>;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_FILE = path.join(DATA_DIR, 'local-store.json');
const PROOFS_DIR = path.join(DATA_DIR, 'proofs');

const DEFAULT_ACTOR_UID = 'ynXkw20n8wdlXG8QjttHw8Mw05q2';
const DEFAULT_ACTOR_EMAIL = 'jadhavsagar281@gmail.com';
const DEFAULT_ADDRESS = 'साईनाथनगर रोड क्रमांक ३';
const DEFAULT_MIRAVNUK = 'पारंपारिक ढोल-ताशा व ध्वज पथक';

type SeedReceiptTuple = [
  seq: number,
  donorName: string,
  amount: number,
  donationDate: string,
  cashHolder: string,
  phone?: string
];

// Real counter cash receipts previously entered from the mandal's receipt sheets
const SEED_RECEIPTS: SeedReceiptTuple[] = [
  // Batch 1 (image_70079169.png — Cash Holder: सागर जाधव)
  [1015, 'संजीवनी क्लिनीक', 201, '2026-09-11', 'सागर जाधव', '1234567890'],
  [1016, 'श्रेया ब्युटी पार्लर', 100, '2026-09-11', 'सागर जाधव', '1234567890'],
  [1017, 'साईकृपा मोबाईल', 100, '2026-09-16', 'सागर जाधव', '1234567890'],
  [1018, 'हेल्पलाईन मेडिकल', 1500, '2026-09-14', 'सागर जाधव', '1234567890'],
  [1019, 'महादेव ज्वेलर्स', 500, '2026-09-16', 'सागर जाधव', '1234567890'],
  [1020, 'प्रकाश ज्वेलर्स', 551, '2026-09-11', 'सागर जाधव', '1234567890'],
  [1021, 'बारामती आग्रो', 100, '2026-09-11', 'सागर जाधव', '1234567890'],
  [1022, 'बालाजी ट्रेडर्स', 300, '2026-09-16', 'सागर जाधव', '1234567890'],
  [1023, 'हॉट चिप्स', 50, '2026-09-11', 'सागर जाधव', '1234567890'],
  [1024, 'मधुकर उफाळ', 3500, '2026-09-17', 'सागर जाधव', '1234567890'],
  [1025, 'विनय राजगुरू', 1000, '2026-09-17', 'सागर जाधव', '1234567890'],
  [1026, 'आशुतोष शिंदे', 2000, '2026-09-17', 'सागर जाधव', '1234567890'],
  [1027, 'भंडारी चहा', 100, '2026-09-14', 'सागर जाधव', '1234567890'],
  [1028, 'देशमुख मामा', 500, '2026-09-14', 'सागर जाधव', '1234567890'],
  [1029, 'रवी वाकचे', 3000, '2026-09-24', 'सागर जाधव', '1234567890'],
  [1030, 'पवित्र केटर्स', 2100, '2026-09-24', 'सागर जाधव', '1234567890'],
  [1031, 'संदिप काळे', 1000, '2026-09-24', 'सागर जाधव', '1234567890'],
  [1032, 'नारायणभाऊ गलंडे', 5000, '2026-09-17', 'सागर जाधव', '1234567890'],
  [1033, 'ववन धुमाळ', 3000, '2026-09-19', 'सागर जाधव', '1234567890'],
  [1034, 'पोपट शेलोंडे', 300, '2026-09-19', 'सागर जाधव', '1234567890'],
  [1035, 'संदीप जऱ्हाड', 1500, '2026-09-20', 'सागर जाधव', '1234567890'],
  [1036, 'जयसिंग होले', 1000, '2026-09-24', 'सागर जाधव', '1234567890'],
  [1037, 'न्यु भोसवाळ स्टील', 1000, '2026-09-24', 'सागर जाधव', '1234567890'],

  // Batch 2 (image_16d989e1.png rows 1–31 excluding विष्णु जाधव)
  [1038, 'स्वामी', 500, '2026-09-24', 'सागर जाधव'],
  [1039, 'ओम साई टेलर', 301, '2026-09-24', 'सागर जाधव'],
  [1040, 'जयानंद रेस्टोरंट', 500, '2026-09-24', 'सागर जाधव'],
  [1041, 'टी हाऊस', 150, '2026-09-24', 'सागर जाधव'],
  [1042, 'साई शादी कारखाना / ababa Electronics', 101, '2026-09-24', 'सागर जाधव'],
  [1043, 'Bottle Story Bar', 501, '2026-09-24', 'सागर जाधव'],
  [1044, 'राधा पान शॉप', 101, '2026-09-24', 'सागर जाधव'],
  [1045, 'कुणाल फर्निशिंग', 201, '2026-09-24', 'सागर जाधव'],
  [1046, 'एवन कटिंग', 101, '2026-09-24', 'सागर जाधव'],
  [1047, 'शिवशक्ती रेस्टोरंट', 1001, '2026-09-24', 'सागर जाधव'],
  [1048, 'गोपाळ मेडिकल', 200, '2026-09-24', 'सागर जाधव'],
  [1049, 'अभिनंदन चहा', 300, '2026-09-24', 'सागर जाधव'],
  [1050, 'माताजी सुपर मार्केट', 301, '2026-09-24', 'सागर जाधव'],
  [1051, 'वैष्णवी वडेवाले', 201, '2026-09-24', 'सागर जाधव'],
  [1052, 'शांताराम वाकचे', 3000, '2026-09-24', 'सागर जाधव'],
  [1053, 'म्हस्कु शेळके', 3500, '2026-09-24', 'सागर जाधव'],
  [1054, 'राजेंद्र काका हिरेमठ', 2000, '2026-09-24', 'सागर जाधव'],
  [1055, 'विनायक जाधव', 2000, '2026-09-24', 'सागर जाधव'],
  [1056, 'विश्वनाथ रेंभळे', 2000, '2026-09-24', 'सागर जाधव'],
  [1057, 'तुलसी मेडिकल', 151, '2026-09-24', 'सागर जाधव'],
  [1058, 'न्यु सागर वाईन्स', 700, '2026-09-24', 'सागर जाधव'],
  [1059, 'निक्कु नमकिन', 101, '2026-09-24', 'सागर जाधव'],
  [1060, 'उल्हास ऑटो', 200, '2026-09-24', 'सागर जाधव'],
  [1061, 'समाधान हॉटेल', 350, '2026-09-24', 'सागर जाधव'],
  [1062, 'राज बॅटरी', 150, '2026-09-24', 'सागर जाधव'],
  [1063, 'साळवी पेट्रोल पंप', 501, '2026-09-24', 'सागर जाधव'],
  [1064, 'शिवशक्ती इलेक्ट्रीक्स', 701, '2026-09-24', 'सागर जाधव'],
  [1065, 'ओम सुपर मार्केट', 800, '2026-09-24', 'सागर जाधव'],
  [1066, 'बालाजी हार्डवेअर', 1000, '2026-09-24', 'सागर जाधव'],
  [1067, 'चंदन स्वीट होम', 750, '2026-09-25', 'अरुण शेळके'],

  // Batch 3 (image_ecd4f95a.png — 59 rows, Cash Holder: अरुण शेळके, Date: 2026-09-24)
  [1068, 'धनुश्री मेडिकल', 300, '2026-09-24', 'अरुण शेळके'],
  [1069, 'डॉ. शिवाजी भिंगारे', 500, '2026-09-24', 'अरुण शेळके'],
  [1070, 'एकनाथ कांबळे', 100, '2026-09-24', 'अरुण शेळके'],
  [1071, 'डेली फ्रेश', 100, '2026-09-24', 'अरुण शेळके'],
  [1072, 'तिरुपती फ्रुट', 250, '2026-09-24', 'अरुण शेळके'],
  [1073, 'प्रकाश काळे मामा', 3000, '2026-09-24', 'अरुण शेळके'],
  [1074, 'पुजा फुटवेअर', 251, '2026-09-24', 'अरुण शेळके'],
  [1075, 'प्रकाश ट्रेडर्स', 1500, '2026-09-24', 'अरुण शेळके'],
  [1076, 'हरियाणा जिलेबी', 201, '2026-09-24', 'अरुण शेळके'],
  [1077, 'कुकुडकू चिकन', 400, '2026-09-24', 'अरुण शेळके'],
  [1078, 'साई पॅथॉलॉजी', 200, '2026-09-24', 'अरुण शेळके'],
  [1079, 'जगदंबा मटण', 300, '2026-09-24', 'अरुण शेळके'],
  [1080, 'नवनाथ हेअर सलुन', 100, '2026-09-24', 'अरुण शेळके'],
  [1081, 'S.K मोबाईल', 200, '2026-09-24', 'अरुण शेळके'],
  [1082, 'साई ऑप्टीकल', 101, '2026-09-24', 'अरुण शेळके'],
  [1083, 'दुबे पराग', 1111, '2026-09-24', 'अरुण शेळके'],
  [1084, 'साळुंखे मामा', 500, '2026-09-24', 'अरुण शेळके'],
  [1085, 'यम्मी हॉटेल', 151, '2026-09-24', 'अरुण शेळके'],
  [1086, 'मातेश्वरी स्टील', 300, '2026-09-24', 'अरुण शेळके'],
  [1087, 'नवसह्याद्री फार्म (बायोमती चिकन)', 200, '2026-09-24', 'अरुण शेळके'],
  [1088, 'खंडु भाजीवाल', 101, '2026-09-24', 'अरुण शेळके'],
  [1089, 'काशिनाथ बेकरी', 250, '2026-09-24', 'अरुण शेळके'],
  [1090, 'सज्जन केटर्स', 201, '2026-09-24', 'अरुण शेळके'],
  [1091, 'धर झेरॉक्स', 201, '2026-09-24', 'अरुण शेळके'],
  [1092, 'न्यु बालाजी ट्रेडर्स', 500, '2026-09-24', 'अरुण शेळके'],
  [1093, 'दत्ता माने', 100, '2026-09-24', 'अरुण शेळके'],
  [1094, 'अविनाश पान शॉप', 201, '2026-09-24', 'अरुण शेळके'],
  [1095, 'रुपश्री कलेक्शन', 201, '2026-09-24', 'अरुण शेळके'],
  [1096, 'दर्शन स्टील', 151, '2026-09-24', 'अरुण शेळके'],
  [1097, 'गणेश स्टील / न्यु चामुंडा फॅशन', 100, '2026-09-24', 'अरुण शेळके'],
  [1098, 'मि. Barbar', 201, '2026-09-24', 'अरुण शेळके'],
  [1099, 'ओम ब्युटी', 151, '2026-09-24', 'अरुण शेळके'],
  [1100, 'गणेश फुटवेअर', 200, '2026-09-24', 'अरुण शेळके'],
  [1101, 'हेअर स्टुडिओ', 500, '2026-09-24', 'अरुण शेळके'],
  [1102, 'शिव मोबाईल', 201, '2026-09-24', 'अरुण शेळके'],
  [1103, 'अंजली कलेक्शन', 800, '2026-09-24', 'अरुण शेळके'],
  [1104, 'जयदिप स्टील', 201, '2026-09-24', 'अरुण शेळके'],
  [1105, 'अभिनंदन चहा', 201, '2026-09-24', 'अरुण शेळके'],
  [1106, 'भैरवनाथ ट्रेडर्स', 201, '2026-09-24', 'अरुण शेळके'],
  [1107, 'मलिक ऑटो', 200, '2026-09-24', 'अरुण शेळके'],
  [1108, 'मेडिकल हेल्थ', 101, '2026-09-24', 'अरुण शेळके'],
  [1109, 'टिप टॉप मोबाईल', 600, '2026-09-24', 'अरुण शेळके'],
  [1110, 'सुभेदार बिर्याणी', 501, '2026-09-24', 'अरुण शेळके'],
  [1111, 'शिवम हॉटेल', 500, '2026-09-24', 'अरुण शेळके'],
  [1112, 'पुनम सुपर मार्केट', 151, '2026-09-24', 'अरुण शेळके'],
  [1113, 'सुपर बेकरी', 601, '2026-09-24', 'अरुण शेळके'],
  [1114, 'fast fit clothing', 100, '2026-09-24', 'अरुण शेळके'],
  [1115, 'मन्सुरी ऑटो', 100, '2026-09-24', 'अरुण शेळके'],
  [1116, 'न्यु इंडिया शादी', 101, '2026-09-24', 'अरुण शेळके'],
  [1117, 'सुमन सुपर मार्केट', 301, '2026-09-24', 'अरुण शेळके'],
  [1118, 'सिरवी बंधु मिठाई', 1501, '2026-09-24', 'अरुण शेळके'],
  [1119, 'आशापुरी ज्वेलर्स', 601, '2026-09-24', 'अरुण शेळके'],
  [1120, 'क्रॉऊन बेकरी', 100, '2026-09-24', 'अरुण शेळके'],
  [1121, 'कृष्णा डोसा', 100, '2026-09-24', 'अरुण शेळके'],
  [1122, 'महालक्ष्मी शेक', 101, '2026-09-24', 'अरुण शेळके'],
  [1123, 'रॉयल कच्ची दाबेली', 100, '2026-09-24', 'अरुण शेळके'],
  [1124, 'भवानी क्लोथ', 201, '2026-09-24', 'अरुण शेळके'],
  [1125, 'सावरिया पानीपुरी', 601, '2026-09-24', 'अरुण शेळके'],
  [1126, 'D.K आयुर्वेदिक', 101, '2026-09-24', 'अरुण शेळके'],
];

function buildInitialStore(): FallbackStoreData {
  const now = new Date().toISOString();
  const documents: Record<string, Record<string, StoredDoc>> = {
    mandalConfig: {
      main: {
        id: 'main',
        data: {
          mandalNameMr: 'अखिल साईनाथनगर विकास मित्र मंडळ',
          mandalNameEn: 'Akhil Sainathnager Vikas Mitra Mandal',
          regNumber: 'PUNE/ASVMM/2026/01',
          addressMr: 'साईनाथनगर, वडगाव शेरी, पुणे - ४११०१४',
          addressEn: 'Sainathnagar, Wadgaon Sheri, Pune - 411014',
          festivalYear: '२०२६',
          upiId: 'asvmm.pune@sbi',
          treasurerName: 'श्री. सागर जाधव (अधिकृत खजिनदार)',
          helplinePhone: '9822012345',
          cashCollectors: 'सागर जाधव, अरुण शेळके, रविंद्र डफळ',
          donationPurposes:
            'Ganesh Utsav, Granthraj Dnyaneshwari Parayan, Tulsi Vivah, Kakda Aarti',
          updatedBy: DEFAULT_ACTOR_UID,
          updatedAt: now,
        },
        created_at: now,
        updated_at: now,
      },
    },
    queueMetrics: {
      main: {
        id: 'main',
        data: {
          pendingUpiAmount: 0,
          pendingUpiCount: 0,
          outstandingPledgesAmount: 0,
          outstandingPledgesCount: 0,
          updatedAt: now,
        },
        created_at: now,
        updated_at: now,
      },
    },
    receiptCounters: {
      '2026': {
        id: '2026',
        data: {
          year: '2026',
          lastSeq: 1126,
          updatedBy: DEFAULT_ACTOR_UID,
          updatedAt: now,
        },
        created_at: now,
        updated_at: now,
      },
    },
    donationSubmissions: {},
    publicDonations: {},
    auditLogs: {},
    expenses: {},
    feedback: {},
    verifiedUtrs: {},
    donationTracking: {},
    paymentProofs: {},
  };

  for (const [seq, donorName, clean, donationDate, cashHolder, phoneRaw] of SEED_RECEIPTS) {
    const pavtiNumber = `ASVMM-2026-${String(seq).padStart(4, '0')}`;
    const subId = `counter_seed_${seq}`;
    const pubId = `pub_${subId}`;
    const phone = phoneRaw || 'N/A-COUNTER';
    const allocPooja = Math.round(clean * 0.25);
    const allocPrasad = Math.round(clean * 0.35);
    const allocCultural = Math.round(clean * 0.1);
    const allocMandap = Math.round(clean * 0.15);
    const allocMiravnuk = Math.max(
      0,
      clean - (allocPooja + allocPrasad + allocCultural + allocMandap)
    );
    const utrReference = `Cash handed to ${cashHolder}`;
    const adminNote = `[TREASURER_VERIFIED:MODE=cash:AMT=${clean}] Cash handed to ${cashHolder}`;
    const ts = new Date(Date.UTC(2026, 8, 24, 10, 0, seq - 1000)).toISOString();

    documents.donationSubmissions[subId] = {
      id: subId,
      data: {
        pavtiNumber,
        donorName,
        address: DEFAULT_ADDRESS,
        phone,
        gotra: '',
        donationPurpose: 'Ganesh Utsav',
        donationDate,
        publicDisplayConsent: true,
        donationType: 'monetary',
        paymentMode: 'cash',
        status: 'verified',
        amount: clean,
        allocPooja,
        allocPrasad,
        allocCultural,
        allocMandap,
        allocMiravnuk,
        miravnukSubType: DEFAULT_MIRAVNUK,
        inKindItemName: '',
        inKindQuantity: '',
        inKindEstimatedValue: 0,
        inKindCategory: 'none',
        utrReference,
        adminNote,
        verifiedBy: cashHolder,
        createdAt: ts,
        updatedAt: ts,
      },
      created_at: ts,
      updated_at: ts,
    };

    documents.publicDonations[pubId] = {
      id: pubId,
      data: {
        id: pubId,
        pavtiNumber,
        donorName,
        address: DEFAULT_ADDRESS,
        phone,
        gotra: '',
        donationPurpose: 'Ganesh Utsav',
        donationDate,
        publicDisplayConsent: true,
        donationType: 'monetary',
        paymentMode: 'cash',
        amount: clean,
        allocPooja,
        allocPrasad,
        allocCultural,
        allocMandap,
        allocMiravnuk,
        miravnukSubType: DEFAULT_MIRAVNUK,
        inKindItemName: '',
        inKindQuantity: '',
        inKindEstimatedValue: 0,
        inKindCategory: 'none',
        verifiedBy: cashHolder,
        createdAt: ts,
      },
      created_at: ts,
      updated_at: ts,
    };

    const auditId = `srv_${pavtiNumber}`;
    documents.auditLogs[auditId] = {
      id: auditId,
      data: {
        id: auditId,
        submissionId: subId,
        pavtiNumber,
        donorName,
        amount: clean,
        utrReference,
        action: 'RECORD_COUNTER_PAVTI',
        previousStatus: 'counter_new',
        newStatus: 'verified',
        reason: adminNote,
        actorUid: DEFAULT_ACTOR_UID,
        actorEmail: DEFAULT_ACTOR_EMAIL,
        actorName: cashHolder,
        createdAt: ts,
      },
      created_at: ts,
      updated_at: ts,
    };
  }

  const adminUsers: StoredAdminUser[] = [];
  const password = process.env.ADMIN_INITIAL_PASSWORD;
  if (password && password.length >= 8) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    adminUsers.push({
      id: process.env.ADMIN_ID || DEFAULT_ACTOR_UID,
      username: 'mandaladmin',
      email: (process.env.ADMIN_EMAIL || DEFAULT_ACTOR_EMAIL).trim().toLowerCase(),
      password_salt: salt,
      password_hash: hash,
      created_at: now,
      updated_at: now,
    });
  }

  return {
    documents,
    adminUsers,
    adminSessions: [],
    proofs: {},
  };
}

let storeCache: FallbackStoreData | null = null;

function ensureLoaded(): FallbackStoreData {
  if (storeCache) return storeCache;
  try {
    if (fs.existsSync(STORE_FILE)) {
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as FallbackStoreData;
      if (parsed && typeof parsed === 'object' && parsed.documents) {
        storeCache = {
          documents: parsed.documents || {},
          adminUsers: Array.isArray(parsed.adminUsers) ? parsed.adminUsers : [],
          adminSessions: Array.isArray(parsed.adminSessions) ? parsed.adminSessions : [],
          proofs: parsed.proofs || {},
        };
        ensureAdminUserSeeded(storeCache);
        return storeCache;
      }
    }
  } catch (err) {
    console.warn('Failed to load local fallback store; rebuilding initial store:', err);
  }
  storeCache = buildInitialStore();
  persistStore();
  return storeCache;
}

function ensureAdminUserSeeded(store: FallbackStoreData) {
  const password = process.env.ADMIN_INITIAL_PASSWORD;
  if (store.adminUsers.length === 0 && password && password.length >= 8) {
    const now = new Date().toISOString();
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    store.adminUsers.push({
      id: process.env.ADMIN_ID || DEFAULT_ACTOR_UID,
      username: 'mandaladmin',
      email: (process.env.ADMIN_EMAIL || DEFAULT_ACTOR_EMAIL).trim().toLowerCase(),
      password_salt: salt,
      password_hash: hash,
      created_at: now,
      updated_at: now,
    });
    persistStore();
  }
}

function persistStore() {
  if (!storeCache) return;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmpFile = `${STORE_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(storeCache), 'utf8');
    fs.renameSync(tmpFile, STORE_FILE);
  } catch (err) {
    console.error('Failed to persist local fallback store:', err);
  }
}

function getCollectionMap(store: FallbackStoreData, collection: string): Record<string, StoredDoc> {
  if (!store.documents[collection]) {
    store.documents[collection] = {};
  }
  return store.documents[collection];
}

export const localFallbackStore = {
  verifySessionToken(token: string) {
    if (!token) return null;
    const store = ensureLoaded();
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const nowMs = Date.now();
    const session = store.adminSessions.find(
      (s) => s.token_hash === hash && new Date(s.expires_at).getTime() > nowMs
    );
    if (!session) return null;
    const user = store.adminUsers.find((u) => u.id === session.user_id);
    if (!user) return null;
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      created_at: session.created_at,
    };
  },

  loginAdmin(rawUsername: string, password: string) {
    const store = ensureLoaded();
    const username = rawUsername.trim().toLowerCase();
    const configuredEmail = String(process.env.ADMIN_EMAIL || DEFAULT_ACTOR_EMAIL)
      .trim()
      .toLowerCase();
    const configuredAdminId = String(process.env.ADMIN_ID || DEFAULT_ACTOR_UID).trim();

    let user = store.adminUsers.find(
      (u) => u.username.toLowerCase() === username || u.email.toLowerCase() === username
    );

    if (!user && (username === 'mandaladmin' || username === configuredEmail)) {
      if (store.adminUsers.length === 0) {
        if (password.length < 8) {
          return {
            status: 400 as const,
            body: {
              code: 'auth/weak-password',
              error: 'Initial administrator password must be at least 8 characters long.',
            },
          };
        }
        const now = new Date().toISOString();
        const salt = crypto.randomBytes(16).toString('hex');
        const hash = crypto.scryptSync(password, salt, 64).toString('hex');
        user = {
          id: configuredAdminId,
          username: 'mandaladmin',
          email: configuredEmail,
          password_salt: salt,
          password_hash: hash,
          created_at: now,
          updated_at: now,
        };
        store.adminUsers.push(user);
      }
    }

    if (!user) {
      return {
        status: 401 as const,
        body: {
          code: 'auth/invalid-credential',
          error: 'Invalid administrator credentials.',
        },
      };
    }

    const actual = crypto.scryptSync(password, user.password_salt, 64);
    const expected = Buffer.from(user.password_hash, 'hex');
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
      return {
        status: 401 as const,
        body: {
          code: 'auth/invalid-credential',
          error: 'Invalid administrator credentials.',
        },
      };
    }

    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 60 * 60 * 1000).toISOString();
    store.adminSessions = store.adminSessions.filter(
      (s) => new Date(s.expires_at).getTime() > now.getTime()
    );
    store.adminSessions.push({
      token_hash: tokenHash,
      user_id: user.id,
      expires_at: expiresAt,
      created_at: now.toISOString(),
    });
    persistStore();

    return {
      status: 200 as const,
      body: {
        token,
        user: {
          uid: user.id,
          email: user.email,
          displayName: 'Mandal Administrator',
          authTime: Math.floor(now.getTime() / 1000),
        },
      },
    };
  },

  logoutSession(token: string) {
    if (!token) return;
    const store = ensureLoaded();
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    store.adminSessions = store.adminSessions.filter((s) => s.token_hash !== hash);
    persistStore();
  },

  updateAdminPassword(userId: string, password: string) {
    const store = ensureLoaded();
    const user = store.adminUsers.find((u) => u.id === userId);
    if (!user) return;
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    user.password_salt = salt;
    user.password_hash = hash;
    user.updated_at = new Date().toISOString();
    persistStore();
  },

  listDocuments(collection: string): Array<{ id: string; data: Record<string, unknown>; created_at: string; updated_at: string }> {
    const store = ensureLoaded();
    const col = getCollectionMap(store, collection);
    return Object.values(col).sort(
      (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
    );
  },

  getDocumentRow(collection: string, id: string): StoredDoc | null {
    const store = ensureLoaded();
    const col = getCollectionMap(store, collection);
    return col[id] || null;
  },

  putDocument(
    collection: string,
    id: string,
    data: Record<string, unknown>,
    merge: boolean,
    isAdmin: boolean
  ): { ok: true } | { ok: false; status: number; error: string } {
    const store = ensureLoaded();
    const col = getCollectionMap(store, collection);
    const now = new Date().toISOString();
    const existing = col[id];

    if (!isAdmin) {
      if (merge) return { ok: false, status: 403, error: 'Public updates are forbidden' };
      if (existing) return { ok: false, status: 409, error: 'Document already exists' };
      col[id] = { id, data: { ...data }, created_at: now, updated_at: now };
    } else {
      col[id] = {
        id,
        data: existing && merge ? { ...existing.data, ...data } : { ...data },
        created_at: existing?.created_at || now,
        updated_at: now,
      };
    }
    persistStore();
    return { ok: true };
  },

  batchDocuments(
    operations: Array<{
      type?: string;
      collection: string;
      id: string;
      data?: Record<string, unknown>;
      merge?: boolean;
    }>,
    isAdmin: boolean
  ): { ok: true } | { ok: false; status: number; error: string } {
    const store = ensureLoaded();
    const now = new Date().toISOString();

    // Pre-validate public conflicts before mutating
    if (!isAdmin) {
      for (const op of operations) {
        const col = getCollectionMap(store, op.collection);
        if (col[op.id]) {
          return { ok: false, status: 409, error: 'Document already exists' };
        }
      }
    }

    for (const op of operations) {
      const col = getCollectionMap(store, op.collection);
      if (op.type === 'delete') {
        delete col[op.id];
      } else {
        const existing = col[op.id];
        col[op.id] = {
          id: op.id,
          data:
            existing && Boolean(op.merge)
              ? { ...existing.data, ...(op.data || {}) }
              : { ...(op.data || {}) },
          created_at: existing?.created_at || now,
          updated_at: now,
        };
      }
    }
    persistStore();
    return { ok: true };
  },

  uploadWriteOnce(input: {
    proofId: string;
    purpose: string;
    storagePath: string;
    fileName: string;
    mimeType: string;
    sha256Hash: string;
    buffer: Buffer;
  }) {
    const store = ensureLoaded();
    if (store.proofs[input.proofId]) {
      return { status: 'conflict' as const, error: 'Write-once proof already exists.' };
    }
    try {
      fs.mkdirSync(PROOFS_DIR, { recursive: true });
      const safeFile = input.proofId.replace(/[^a-zA-Z0-9._-]/g, '_');
      fs.writeFileSync(path.join(PROOFS_DIR, safeFile), input.buffer);
      store.proofs[input.proofId] = {
        proof_id: input.proofId,
        purpose: input.purpose,
        storage_path: input.storagePath,
        file_name: input.fileName,
        mime_type: input.mimeType,
        sha256_hash: input.sha256Hash,
        created_at: new Date().toISOString(),
      };
      persistStore();
      return {
        status: 'stored' as const,
        generation: String(Date.now()),
        md5Hash: crypto.createHash('md5').update(input.buffer).digest('base64'),
        sizeBytes: input.buffer.length,
      };
    } catch (error) {
      return {
        status: 'failed' as const,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },

  downloadProof(proofId: string) {
    const store = ensureLoaded();
    const meta = store.proofs[proofId];
    if (!meta) return { found: false as const };
    const safeFile = proofId.replace(/[^a-zA-Z0-9._-]/g, '_');
    const filePath = path.join(PROOFS_DIR, safeFile);
    if (!fs.existsSync(filePath)) return { found: false as const };
    return {
      found: true as const,
      buffer: fs.readFileSync(filePath),
      mimeType: meta.mime_type,
      fileName: meta.file_name,
      storagePath: meta.storage_path,
      sha256Hash: meta.sha256_hash,
    };
  },

  getVerifiedUtrLock(key: string) {
    const row = this.getDocumentRow('verifiedUtrs', key);
    if (!row) return null;
    return {
      utrKey: key,
      ...row.data,
      pavtiNumber: normalizePavtiPrefix(String(row.data?.pavtiNumber || '')),
    };
  },

  getAuthoritativeSubmission(id: string) {
    const row = this.getDocumentRow('donationSubmissions', id);
    if (!row) return null;
    return {
      id,
      ...row.data,
      pavtiNumber: normalizePavtiPrefix(String(row.data?.pavtiNumber || '')),
      updateTime: new Date(row.updated_at).toISOString(),
    };
  },

  getReceiptCounter(year: string) {
    const row = this.getDocumentRow('receiptCounters', year);
    return row
      ? {
          lastSeq: Number(row.data.lastSeq || 1000),
          updateTime: new Date(row.updated_at).toISOString(),
        }
      : null;
  },

  commitApprovalTransaction(params: any) {
    const store = ensureLoaded();
    const subs = getCollectionMap(store, 'donationSubmissions');
    const current = subs[params.submission.id];
    if (!current) {
      return { committed: false, conflictReason: 'SUBMISSION_NOT_FOUND' };
    }
    if (params.utrKey && params.utrLock) {
      const utrs = getCollectionMap(store, 'verifiedUtrs');
      if (utrs[params.utrKey]) {
        return { committed: false, conflictReason: 'CONFLICT' };
      }
      const now = new Date().toISOString();
      utrs[params.utrKey] = {
        id: params.utrKey,
        data: { ...params.utrLock },
        created_at: now,
        updated_at: now,
      };
    }

    const now = new Date().toISOString();
    current.data = {
      ...current.data,
      status: 'verified',
      pavtiNumber: params.pavtiNumber,
      paymentMode:
        params.submission.paymentMode === 'pledge' ? 'cash' : params.submission.paymentMode,
      utrReference: params.utrLock?.utrReference || params.submission.utrReference,
      adminNote: params.approvalNote,
      verifiedBy: params.publicDonation.verifiedBy,
      updatedAt: now,
    };
    current.updated_at = now;

    const counters = getCollectionMap(store, 'receiptCounters');
    counters[params.yearAscii] = {
      id: params.yearAscii,
      data: {
        year: params.yearAscii,
        lastSeq: params.nextSeq,
        updatedBy: params.actorUid,
        updatedAt: now,
      },
      created_at: counters[params.yearAscii]?.created_at || now,
      updated_at: now,
    };

    const pubs = getCollectionMap(store, 'publicDonations');
    const pubId = String(params.publicDonation.id || `pub_${params.submission.id}`);
    pubs[pubId] = {
      id: pubId,
      data: { ...params.publicDonation, createdAt: now },
      created_at: now,
      updated_at: now,
    };

    const audits = getCollectionMap(store, 'auditLogs');
    const auditId = String(params.auditLog.id);
    audits[auditId] = {
      id: auditId,
      data: { ...params.auditLog, createdAt: now },
      created_at: now,
      updated_at: now,
    };

    if (params.submission.trackingTokenHash?.length === 64) {
      const tracks = getCollectionMap(store, 'donationTracking');
      const existingTrack = tracks[params.submission.trackingTokenHash];
      tracks[params.submission.trackingTokenHash] = {
        id: params.submission.trackingTokenHash,
        data: {
          ...(existingTrack?.data || {}),
          pavtiNumber: params.pavtiNumber,
          status: 'verified',
          adminNote: params.approvalNote,
          verifiedBy: params.publicDonation.verifiedBy,
          publicDonationId: pubId,
          updatedAt: now,
        },
        created_at: existingTrack?.created_at || now,
        updated_at: now,
      };
    }

    persistStore();
    return { committed: true };
  },

  commitCounterPavtiTransaction(params: any) {
    const store = ensureLoaded();
    const now = new Date().toISOString();
    const counters = getCollectionMap(store, 'receiptCounters');
    counters[params.yearAscii] = {
      id: params.yearAscii,
      data: {
        year: params.yearAscii,
        lastSeq: params.nextSeq,
        updatedBy: params.actorUid,
        updatedAt: now,
      },
      created_at: counters[params.yearAscii]?.created_at || now,
      updated_at: now,
    };

    const subs = getCollectionMap(store, 'donationSubmissions');
    subs[params.subId] = {
      id: params.subId,
      data: { ...params.submissionRecord, createdAt: now, updatedAt: now },
      created_at: now,
      updated_at: now,
    };

    const pubs = getCollectionMap(store, 'publicDonations');
    pubs[params.pubId] = {
      id: params.pubId,
      data: { ...params.publicDonation, createdAt: now },
      created_at: now,
      updated_at: now,
    };

    const audits = getCollectionMap(store, 'auditLogs');
    const auditId = String(params.auditLog.id);
    audits[auditId] = {
      id: auditId,
      data: { ...params.auditLog, createdAt: now },
      created_at: now,
      updated_at: now,
    };

    persistStore();
    return { committed: true };
  },
};
