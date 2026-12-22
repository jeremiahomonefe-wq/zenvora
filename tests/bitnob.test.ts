import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { bitnob, verifyBitnobWebhook } from '../api/_lib/bitnob.ts';
import { formatUnits, parseUnits } from '../api/_lib/money.ts';

const order = { base: 'NGN', quote: 'USDT', side: 'sell' as const, quantity: '5000.00', price: '1520.5', quoteId: 'q1', reference: 'ZV-T-abc' };
const mk = (res: { status: number; body?: unknown } | Error, seen?: (i: any) => void) => bitnob({ clientId: 'cid', secret: 'sec', now: () => 1_700_000_000_000,
  f: (async (u: string, i: any) => { seen?.({ u, i }); if (res instanceof Error) throw res; return new Response(JSON.stringify(res.body ?? {}), { status: res.status }); }) as unknown as typeof fetch });
const ok = (status: string) => ({ status: 201, body: { success: true, data: { order: { id: 'ord-1', status } } } });

test('requests are signed exactly as Bitnob documents (CLIENT_ID:TIMESTAMP:NONCE:BODY, HMAC-SHA256)', async () => {
  let seen: any;
  await mk(ok('filled'), (s) => (seen = s)).placeOrder(order);
  const h = seen.i.headers;
  assert.equal(h['X-Auth-Client'], 'cid'); assert.equal(h['X-Auth-Timestamp'], '1700000000'); assert.match(h['X-Auth-Nonce'], /^[0-9a-f]{32}$/);
  const expected = createHmac('sha256', 'sec').update(`cid:1700000000:${h['X-Auth-Nonce']}:${seen.i.body}`).digest('hex');
  assert.equal(h['X-Auth-Signature'], expected);
  assert.equal(seen.u, 'https://api.bitnob.com/api/trading/orders');
});
test('order outcomes', async () => {
  assert.equal((await mk(ok('filled')).placeOrder(order)).outcome, 'filled');
  assert.equal((await mk(ok('pending')).placeOrder(order)).outcome, 'pending');
  assert.equal((await mk(ok('failed')).placeOrder(order)).outcome, 'failed_order');
  assert.equal((await mk(ok('cancelled')).placeOrder(order)).outcome, 'failed_order');
});
test('clear refusals (no order created) are "rejected"; everything doubtful is "unknown", never a refund', async () => {
  for (const s of [400, 402, 404, 422]) assert.equal((await mk({ status: s, body: { detail: 'Insufficient balance' } }).placeOrder(order)).outcome, 'rejected', String(s));
  for (const s of [500, 503, 429, 408, 504]) assert.equal((await mk({ status: s }).placeOrder(order)).outcome, 'unknown', String(s));
  assert.equal((await mk({ status: 409 }).placeOrder(order)).outcome, 'unknown');
  assert.equal((await mk({ status: 422, body: { detail: 'quote already consumed' } }).placeOrder(order)).outcome, 'unknown'); // an order probably exists
  assert.equal((await mk(new Error('ECONNRESET')).placeOrder(order)).outcome, 'unknown');
  assert.equal((await mk({ status: 200, body: { success: true } }).placeOrder(order)).outcome, 'unknown');                  // 2xx without an order is not trusted
});
test('quotes need every field we rely on', async () => {
  const q = await mk({ status: 200, body: { data: { id: 'q1', price: '1520.5', expires_at: '2026-12-18T10:00:10Z', receive_quantity: '3.287', receive_currency: 'USDT' } } }).createQuote({ base: 'NGN', quote: 'USDT', side: 'sell', quantity: '5000.00' });
  assert.equal(q.receiveQuantity, '3.287');
  await assert.rejects(mk({ status: 200, body: { data: { id: 'q1' } } }).createQuote({ base: 'NGN', quote: 'USDT', side: 'sell', quantity: '1' }), /quote_unavailable/);
});
test('webhook: HMAC-SHA512 over the raw body', () => {
  const raw = '{"event":"trade.completed","event_id":"e1","data":{"reference":"ZV-T-abc"}}';
  const sig = createHmac('sha512', 'whsec').update(raw).digest('hex');
  assert.ok(verifyBitnobWebhook('whsec', raw, sig));
  assert.ok(verifyBitnobWebhook('whsec', raw, sig.toUpperCase()));
  assert.ok(!verifyBitnobWebhook('whsec', raw.replace('abc', 'xyz'), sig));
  assert.ok(!verifyBitnobWebhook('other', raw, sig));
  assert.ok(!verifyBitnobWebhook('whsec', raw, undefined));
  assert.ok(!verifyBitnobWebhook('whsec', raw, 'abcd'));
});
test('crypto amounts use exact integer units and floor extra digits', () => {
  assert.equal(parseUnits('3.287', 6), 3287000n);
  assert.equal(parseUnits('0.00010000', 8), 10000n);
  assert.equal(parseUnits('1.23456789', 6), 1234567n);                 // floors: never credit more than quoted
  assert.equal(formatUnits(3287000n, 6), '3.287000'); assert.equal(formatUnits(5n, 6), '0.000005'); assert.equal(formatUnits(500000n, 2), '5000.00');
  assert.throws(() => parseUnits('-1', 6), /invalid_amount/); assert.throws(() => parseUnits('1e3', 6), /invalid_amount/);
});
