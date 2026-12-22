import test from 'node:test';
import assert from 'node:assert/strict';
import { validAddress } from '../api/_lib/chains.ts';
test('address formats per network', () => {
  assert.ok(validAddress('tron', 'TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL'));
  assert.ok(!validAddress('tron', '0x5c7325c343ce6c8b2a68fa012820e4ba81792b4a'));            // an Ethereum address on Tron = lost funds
  assert.ok(validAddress('ethereum', '0x5c7325c343ce6c8b2a68fa012820e4ba81792b4a'));
  assert.ok(!validAddress('ethereum', 'TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL'));
  assert.ok(validAddress('solana', '6AtXPbFNrvg6ZiG4g1j3p8Z7mkpqjtdT2jC5siQC5dqM'));
  assert.ok(!validAddress('bitcoin', 'x'));
});

import { CATALOG, CHAINS, parseChains } from '../api/_lib/chains.ts';
test('catalogue: every fallback network can be validated, and BTC is not offered for transfers yet', () => {
  for (const [code, cap] of Object.entries(CATALOG)) for (const c of cap.fallbackChains) assert.ok(CHAINS[c], `${code} on ${c}`);
  assert.equal(CATALOG.BTC.receivable, false); assert.equal(CATALOG.BTC.sendable, false); assert.equal(CATALOG.BTC.tradable, true);
  assert.ok(!CATALOG.USDC.fallbackChains.includes('tron'));                       // USDC is not on Tron
});
test('all EVM networks share one address format, so the app must warn about the network', () => {
  const a = '0x5c7325c343ce6c8b2a68fa012820e4ba81792b4a';
  for (const c of ['ethereum', 'bsc', 'polygon', 'arbitrum', 'base', 'optimism', 'avalanche']) assert.ok(validAddress(c, a), c);
  assert.ok(!validAddress('solana', a)); assert.ok(!validAddress('tron', a));
});
test('Bitnob chain lists are parsed in either shape, and junk gives nothing', () => {
  assert.deepEqual(parseChains({ data: { usdt: [{ name: 'Tron (TRC20)', code: 'tron' }, { code: 'Solana' }], usdc: [{ code: 'bsc' }] } }), { USDT: ['tron', 'solana'], USDC: ['bsc'] });
  assert.deepEqual(parseChains({ usdt: ['tron', 'ethereum'] }), { USDT: ['tron', 'ethereum'] });
  assert.deepEqual(parseChains(null), {}); assert.deepEqual(parseChains({ data: [1, 2] }), {}); assert.deepEqual(parseChains('x'), {});
});
