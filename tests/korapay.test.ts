import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { korapay, verifyKorapayWebhook } from '../api/_lib/korapay.ts';

const mk = (res: { status: number; body?: unknown } | Error) => korapay({ secret: 'sk_test', f: (async () => { if (res instanceof Error) throw res; return new Response(JSON.stringify(res.body ?? {}), { status: res.status }); }) as unknown as typeof fetch });
const input = { reference: 'ZV-W-abc123', amountMajor: '1500.00', narration: 'x', email: 'a@b.co', name: 'A B', bank: '044', account: '0123456789' };

test('payout: only an explicit success is "accepted"', async () => {
  assert.equal((await mk({ status: 200, body: { status: true, data: { status: 'processing' } } }).disburse(input)).outcome, 'accepted');
});
test('payout: a clear 4xx refusal is "rejected" (safe to release funds)', async () => {
  const r = await mk({ status: 400, body: { status: false, message: 'Insufficient balance' } }).disburse(input);
  assert.deepEqual(r, { outcome: 'rejected', detail: 'Insufficient balance' });
});
test('payout: 5xx, gateway errors, timeouts and network failures are UNKNOWN, never failures', async () => {
  for (const s of [500, 502, 503, 504, 408, 429]) assert.equal((await mk({ status: s, body: { status: false } }).disburse(input)).outcome, 'unknown', String(s));
  assert.equal((await mk(new Error('socket hang up')).disburse(input)).outcome, 'unknown');
  const aborted = Object.assign(new Error('aborted'), { name: 'AbortError' });
  assert.equal((await mk(aborted).disburse(input)).outcome, 'unknown');
});
test('payout: a 200 without status:true is not trusted as accepted', async () => {
  assert.equal((await mk({ status: 200, body: { message: 'ok' } }).disburse(input)).outcome, 'unknown');
});
test('verify maps provider states and 404', async () => {
  assert.equal((await mk({ status: 200, body: { data: { status: 'success', amount: 1500, currency: 'NGN' } } }).verifyCharge('r')).status, 'success');
  assert.equal((await mk({ status: 200, body: { data: { status: 'pending' } } }).verifyCharge('r')).status, 'processing');
  assert.equal((await mk({ status: 200, body: { data: { status: 'failed' } } }).verifyPayout('r')).status, 'failed');
  assert.equal((await mk({ status: 404 }).verifyPayout('r')).status, 'not_found');
  await assert.rejects(mk({ status: 502 }).verifyPayout('r'), /provider_error/);   // an outage is not "not found"
});
test('webhook signature covers only the data object', () => {
  const data = { fee: 15, amount: 150.99, status: 'success', currency: 'NGN', reference: 'Z78EYMAUBQ5' };
  const sig = createHmac('sha256', 'sk_test').update(JSON.stringify(data)).digest('hex');
  assert.ok(verifyKorapayWebhook('sk_test', { event: 'transfer.success', data }, sig));
  assert.ok(!verifyKorapayWebhook('sk_test', { event: 'transfer.success', data: { ...data, amount: 999999 } }, sig)); // tampered amount
  assert.ok(!verifyKorapayWebhook('sk_other', { event: 'x', data }, sig));
  assert.ok(!verifyKorapayWebhook('sk_test', { event: 'x', data }, undefined));
  assert.ok(!verifyKorapayWebhook('sk_test', { event: 'x' }, sig));
});
