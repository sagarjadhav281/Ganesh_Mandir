import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MANDAL_CONFIG, isOfficialSettingsComplete, normalizeMandalConfig } from '../src/types.ts';

test('official settings stay incomplete until real admin values replace placeholders', () => {
  assert.equal(DEFAULT_MANDAL_CONFIG.mandalNameMr, 'अखिल साईनाथनगर विकास मित्र मंडळ');
  assert.equal(DEFAULT_MANDAL_CONFIG.mandalNameEn, 'Akhil Sainathnager Vikas Mitra Mandal');
  const migrated = normalizeMandalConfig({
    mandalNameMr: 'श्री सार्वजनिक गणेशोत्सव मंडळ',
    mandalNameEn: 'Shree Sarvajanik Ganeshotsav Mandal',
  });
  assert.equal(migrated.mandalNameMr, 'अखिल साईनाथनगर विकास मित्र मंडळ');
  assert.equal(migrated.mandalNameEn, 'Akhil Sainathnager Vikas Mitra Mandal');
  assert.equal(isOfficialSettingsComplete(DEFAULT_MANDAL_CONFIG), false);
  const withUpi = { ...DEFAULT_MANDAL_CONFIG, upiId: 'mandal@bank' };
  assert.equal(isOfficialSettingsComplete(withUpi), false);
  const complete = { ...withUpi, regNumber: 'REG-123', addressMr: 'अधिकृत पत्ता', addressEn: 'Official address' };
  assert.equal(isOfficialSettingsComplete(complete), true);
});

