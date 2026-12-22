import test from 'node:test';
import assert from 'node:assert/strict';
import { parseKobo, toMajor } from '../api/_lib/money.ts';
import { namesMatch } from '../api/_lib/names.ts';

test('naira strings and numbers convert to exact kobo', () => {
  assert.equal(parseKobo('1500.50'), 150050n);
  assert.equal(parseKobo(150.99), 15099n);
  assert.equal(parseKobo(245000), 24500000n);
  assert.equal(parseKobo('0.1'), 10n);
  assert.equal(parseKobo(0.1 + 0.2), 30n); // float noise cannot leak in
});
test('bad amounts are rejected, never rounded', () => {
  for (const bad of ['-5', '1e3', '1.234', '', 'abc', 1e21, NaN]) assert.throws(() => parseKobo(bad as never), /invalid_amount/);
});
test('kobo formats back to two decimals', () => {
  assert.equal(toMajor(150050n), '1500.50'); assert.equal(toMajor(5n), '0.05'); assert.equal(toMajor(10000n), '100.00');
});
test('payout account name must match the verified name', () => {
  assert.ok(namesMatch('OLADEMJI EBUKA CIROMA', 'Ebuka Ciroma Olademji'));
  assert.ok(namesMatch('EBUKA CIROMA', 'Ebuka Chukwuemeka Ciroma'));
  assert.ok(namesMatch('JOSÉ MÜLLER ADE', 'Jose Muller Ade'));          // accents
  assert.ok(!namesMatch('JOHN SMITH', 'JOHN DOE'));
  assert.ok(!namesMatch('EBUKA', 'EBUKA CIROMA'));                       // one word is never enough
  assert.ok(!namesMatch('ACME TRADING LTD', 'EBUKA CIROMA'));
});
