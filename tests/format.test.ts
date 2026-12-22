import test from 'node:test';
import assert from 'node:assert/strict';
import { decToInt, fmt, intToDec } from '../apps/web/src/lib/format.ts';
test('amounts typed by people become exact integers, never floats', () => {
  assert.equal(decToInt('1,500.5', 2), '150050'); assert.equal(decToInt('0.1', 6), '100000'); assert.equal(decToInt('2', 2), '200');
  assert.equal(decToInt('1.005', 2), null);      // too many decimals: rejected, not rounded
  for (const bad of ['', '-1', 'abc', '1e3', '1.2.3']) assert.equal(decToInt(bad, 2), null, bad);
  assert.equal(decToInt('0.1', 2), '10'); assert.equal(decToInt('0.3', 2), '30');
});
test('minor units display correctly', () => {
  assert.equal(fmt('150050', 'NGN'), '₦1,500.50'); assert.equal(fmt('5', 'NGN'), '₦0.05'); assert.equal(fmt('123456789000', 'NGN'), '₦1,234,567,890.00');
  assert.equal(fmt('25000000', 'USDT'), '25.00 USDT'); assert.equal(fmt('3287000', 'USDT'), '3.287 USDT'); assert.equal(fmt('5', 'USDT'), '0.000005 USDT');
  assert.equal(intToDec(150, 2), '1.5'.padEnd(4, '0').slice(0, 4)); assert.equal(intToDec(0, 2), '0.00'); assert.equal(intToDec(200, 0), '200');
});
test('admin fee entry: 1.5% is 150 basis points', () => { assert.equal(decToInt('1.5', 2), '150'); assert.equal(intToDec(150, 2), '1.50'); });
