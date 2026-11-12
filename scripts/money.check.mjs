import test from 'node:test';
import assert from 'node:assert/strict';
import { toPaise, validAllocations } from '../src/utils/money.ts';

test('money rejects sub-paise, non-finite, negative, out-of-range and coerced input', () => {
  for (const value of [0.001, 0, -1, NaN, Infinity, 'Infinity', '1e2', '1.001', 'invalid', true, null, {}, 10_000_001]) {
    assert.equal(toPaise(value), null, String(value));
  }
  assert.equal(toPaise('1.01'), 101);
  assert.equal(toPaise(10_000_000), 1_000_000_000);
});

test('allocations compare integer paise and reject negative or mismatched components', () => {
  assert.equal(validAllocations('1.30', ['1.10', '0.20', 0, 0, 0]), true);
  assert.equal(validAllocations(100, [101, -1, 0, 0, 0]), false);
  assert.equal(validAllocations(100, [99, 0, 0, 0, 0]), false);
  assert.equal(validAllocations(100, [100, 'invalid', 0, 0, 0]), false);
});
