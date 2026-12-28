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
  assert.ok(validAddress('bitcoin', 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh'));
});

import { CATALOG, CHAINS, NETWORK } from '../api/_lib/chains.ts';
test('catalogue: every fallback network can be validated', () => {
  for (const [code, cap] of Object.entries(CATALOG)) for (const c of cap.fallbackChains) assert.ok(CHAINS[c] && c in NETWORK, `${code} on ${c}`);
  assert.deepEqual(CATALOG.BTC.fallbackChains, ['bitcoin']);
  assert.ok(!CATALOG.USDC.fallbackChains.includes('tron'));                       // USDC is not on Tron
});
test('all EVM networks share one address format, so the app must warn about the network', () => {
  const a = '0x5c7325c343ce6c8b2a68fa012820e4ba81792b4a';
  for (const c of ['ethereum', 'bsc', 'polygon', 'arbitrum', 'base', 'optimism', 'avalanche']) assert.ok(validAddress(c, a), c);
  assert.ok(!validAddress('solana', a)); assert.ok(!validAddress('tron', a));
});
