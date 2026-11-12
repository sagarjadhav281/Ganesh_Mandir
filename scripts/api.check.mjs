import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server.ts';
import { ADMIN_IDENTITY } from '../src/utils/adminPolicy.ts';

globalThis.fetch = async () => { throw new Error('External network blocked'); };
const makeApp = (lookup = async () => null) => createApp({
  transactionAdapter: { getVerifiedUtrLock: lookup },
  tokenVerifier: async () => ({ authorized: false }),
  storageBackend: { uploadWriteOnce: async () => { throw new Error('Unexpected storage write'); } },
});

test('UPI URI rejects fractional paise, non-finite/coerced amounts and out-of-range amounts', async () => {
  const app = makeApp();
  for (const amount of [0.001, 'Infinity', true, 'invalid', -1, 10_000_001]) {
    const result = await request(app).post('/api/upi-uri').send({ upiId: 'mandal@bank', amount });
    assert.equal(result.status, 400, String(amount));
  }
  const result = await request(app).post('/api/upi-uri').send({ upiId: 'mandal@bank', amount: '1.01' });
  assert.equal(result.status, 200);
  assert.match(result.body.upiUri, /am=1\.01&/);
});

test('UTR validator allows optional donor reference up to 80 chars and requires actual numeric size metadata', async () => {
  const app = makeApp();
  const valid = { utrReference: '123456789012', amount: 101, mimeType: 'image/png', sizeBytes: 1000 };
  for (const extra of [{ utrReference: 'X'.repeat(81) }, { sizeBytes: 'invalid' }, { sizeBytes: '1000' }, { sizeBytes: 10.5 }, { amount: 0.001 }]) {
    assert.equal((await request(app).post('/api/validate-utr').send({ ...valid, ...extra })).status, 400);
  }
  assert.equal((await request(app).post('/api/validate-utr').send(valid)).status, 200);
  assert.equal((await request(app).post('/api/validate-utr').send({ ...valid, utrReference: '' })).status, 200);
});

test('approval UTR outages fail closed and duplicate UTR locks do not expose private donor names', async () => {
  const baseSub = { id: 'qa_utr_check', donorName: 'Local QA', address: 'Pune', phone: '9820000000', status: 'pending_verification', donationType: 'monetary', paymentMode: 'upi_qr', amount: 101, allocPooja: 101, allocPrasad: 0, allocCultural: 0, allocMandap: 0, allocMiravnuk: 0, inKindEstimatedValue: 0, utrReference: '123456789012' };
  const payload = { submissionId: 'qa_utr_check', bankVerification: { bankStatementConfirmed: true, verifiedAmount: 101, bankReferenceUtr: '123456789012' } };
  const unavailableApp = createApp({
    tokenVerifier: async () => ({ authorized: true, uid: ADMIN_IDENTITY.uid, email: 'qa@example.invalid' }),
    transactionAdapter: {
      getAuthoritativeSubmission: async () => baseSub,
      getVerifiedUtrLock: async () => { throw new Error('permission denied'); },
    },
  });
  const unavailable = await request(unavailableApp).post('/api/admin/approve-donation').send(payload);
  assert.equal(unavailable.status, 503);
  const duplicateApp = createApp({
    tokenVerifier: async () => ({ authorized: true, uid: ADMIN_IDENTITY.uid, email: 'qa@example.invalid' }),
    transactionAdapter: {
      getAuthoritativeSubmission: async () => baseSub,
      getVerifiedUtrLock: async () => ({ pavtiNumber: 'ASVMM-2026-1001', donorName: 'Private donor' }),
    },
  });
  const duplicate = await request(duplicateApp).post('/api/admin/approve-donation').send(payload);
  assert.equal(duplicate.status, 409);
  assert.equal(JSON.stringify(duplicate.body).includes('Private donor'), false);
});

test('unknown endpoints and malformed requests return JSON with appropriate status', async () => {
  const app = makeApp();
  const unknown = await request(app).get('/api/does-not-exist');
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.code, 'NOT_FOUND');
  const malformed = await request(app).post('/api/upi-uri').set('Content-Type', 'application/json').send('{bad-json');
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.code, 'INVALID_JSON');
});

test('proof validation inspects binary bytes and asynchronous storage failures return safe JSON', async () => {
  const app = makeApp();
  const forged = await request(app).post('/api/storage/upload').send({
    proofId: 'proof_test_01', purpose: 'upi_screenshot', mimeType: 'image/png',
    base64Data: Buffer.from('This is not a PNG image').toString('base64'),
  });
  assert.equal(forged.status, 400);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
  const unavailable = await request(app).post('/api/storage/upload').send({
    proofId: 'proof_test_01', purpose: 'upi_screenshot', mimeType: 'image/png', base64Data: png.toString('base64'),
  });
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.body.code, 'SERVICE_UNAVAILABLE');
  assert.equal(JSON.stringify(unavailable.body).includes('Unexpected storage write'), false);
});

test('trusted counter API rejects invalid precision, negative/mismatched allocations and estimated values before writes', async()=>{
  const app=createApp({tokenVerifier:async()=>({authorized:true,uid:ADMIN_IDENTITY.uid,email:'qa@example.invalid'}),transactionAdapter:{getReceiptCounter:async()=>{throw new Error('Invalid input reached the transaction layer');}}});
  const valid={donorName:'Isolated QA fixture',donationType:'monetary',paymentMode:'cash',amount:100,allocPooja:100,allocPrasad:0,allocCultural:0,allocMandap:0,allocMiravnuk:0,inKindEstimatedValue:0};
  for(const extra of [{amount:0.001},{allocPooja:-1,allocPrasad:101},{allocPooja:99},{inKindEstimatedValue:'invalid'},{amount:10_000_001}]){
    const response=await request(app).post('/api/admin/counter-pavti').send({donation:{...valid,...extra}});
    assert.equal(response.status,400);assert.equal(response.body.code,'INVALID_DONATION_AMOUNTS');
  }
  const cheque=await request(app).post('/api/admin/counter-pavti').send({donation:{...valid,paymentMode:'cheque'}});
  assert.equal(cheque.status,400);assert.equal(cheque.body.code,'CHEQUE_CLEARANCE_REQUIRED');
  const unsupported=await request(app).post('/api/admin/counter-pavti').send({donation:{...valid,paymentMode:'upi_qr'}});
  assert.equal(unsupported.status,400);assert.equal(unsupported.body.code,'UNSUPPORTED_COUNTER_MODE');
});

test('pledge settlement cannot issue a paid receipt through UPI approval',async()=>{
  const app=createApp({tokenVerifier:async()=>({authorized:true,uid:ADMIN_IDENTITY.uid,email:'qa@example.invalid'}),transactionAdapter:{
    getAuthoritativeSubmission:async()=>({id:'qa_pledge',status:'pledged_pending',donorName:'Local QA',paymentMode:'cash',amount:100,allocPooja:100,allocPrasad:0,allocCultural:0,allocMandap:0,allocMiravnuk:0,inKindEstimatedValue:0}),
    getReceiptCounter:async()=>{throw new Error('Pledge reached transaction layer');},
  }});
  const result=await request(app).post('/api/admin/approve-donation').send({submissionId:'qa_pledge'});
  assert.equal(result.status,400);assert.equal(result.body.code,'UNSUPPORTED_APPROVAL_FLOW');
});

test('isolated approval preserves paise in the atomic commit and rejects malformed bank UTRs',async()=>{
  let captured;
  const app=createApp({tokenVerifier:async()=>({authorized:true,uid:ADMIN_IDENTITY.uid,email:'qa@example.invalid'}),transactionAdapter:{
    getAuthoritativeSubmission:async()=>({id:'qa_fraction',donorName:'Local QA',address:'Local emulator',phone:'0000000000',status:'pending_verification',donationType:'monetary',paymentMode:'upi_qr',amount:1.01,allocPooja:1.01,allocPrasad:0,allocCultural:0,allocMandap:0,allocMiravnuk:0,inKindEstimatedValue:0,utrReference:'123456789012'}),
    getVerifiedUtrLock:async()=>null,getReceiptCounter:async()=>null,
    commitApprovalTransaction:async(value)=>{captured=value;return {committed:true};},
  }});
  const verification={bankStatementConfirmed:true,verifiedAmount:1.01,bankReferenceUtr:'123456789012'};
  const bad=await request(app).post('/api/admin/approve-donation').send({submissionId:'qa_fraction',bankVerification:{...verification,bankReferenceUtr:'!123456789012'}});
  assert.equal(bad.status,400);assert.equal(captured,undefined);
  const good=await request(app).post('/api/admin/approve-donation').send({submissionId:'qa_fraction',bankVerification:verification});
  assert.equal(good.status,200);assert.equal(captured.publicDonation.amount,1.01);
  assert.match(captured.approvalNote,/AMT=1\.01\]/);
});
