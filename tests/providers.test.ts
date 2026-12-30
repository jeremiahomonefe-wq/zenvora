import test from 'node:test';
import assert from 'node:assert';
import { createHmac } from 'node:crypto';
import { anchor, verifyAnchorWebhook, ProviderRefusal } from '../api/_lib/anchor.ts';
import { breet, verifyBreetWebhook } from '../api/_lib/breet.ts';

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const pay = { reference: 'r1', kobo: 5000n, reason: 'x', bank: '000014', account: '0123456789', name: 'A', sourceAccountId: 's' };
const bk = (f: unknown) => breet({ appId: 'a', secret: 's', env: 'sandbox', f: f as typeof fetch });

test('anchor: a transfer timeout or 5xx is unknown, never a failure', async () => {
  for (const second of [() => Promise.reject(new Error('timeout')), () => Promise.resolve(reply(502, {}))]) {
    let n = 0;
    const a = anchor({ key: 'k', base: 'https://x', f: (async () => (n++ === 0 ? reply(200, { data: { id: 'cp' } }) : second())) as typeof fetch });
    assert.equal((await a.disburse(pay)).outcome, 'unknown');
  }
});
test('anchor: reserved account request matches the documented shape', async () => {
  let sent: any, url = '';
  const a = anchor({ key: 'k', base: 'https://x', f: (async (u, o) => { url = String(u); sent = JSON.parse(String(o!.body)); return reply(200, { data: { id: 'ra', attributes: { accountNumber: '5031000017', accountName: 'Zenvora / Bright', bank: { name: '9 Payment Service Bank' } } } }); }) as typeof fetch });
  const r = await a.createReservedAccount({ provider: 'ninepsb', firstName: 'Bright', lastName: 'John-Olorunoje', email: 'a@b.co', bvn: '22222222226' });
  assert.equal(url, 'https://x/pay/reserved-account');
  assert.deepEqual(sent, { data: { type: 'ReservedAccount', attributes: { provider: 'ninepsb', customer: { individualCustomer: { fullName: { firstName: 'Bright', lastName: 'John-Olorunoje' }, email: 'a@b.co', bvn: '22222222226' } } } } });
  assert.equal(r.number, '5031000017');
});
test('anchor: a refusal carries the bank’s reason', async () => {
  const a = anchor({ key: 'k', base: 'https://x', f: (async () => reply(400, { errors: [{ detail: 'bad bvn' }] })) as typeof fetch });
  await assert.rejects(a.createReservedAccount({ provider: 'ninepsb', firstName: 'A', lastName: 'B', email: 'a@b.co', bvn: '1' }), (e: ProviderRefusal) => e.status === 400 && e.detail === 'bad bvn');
});
test('webhook secrets and signatures', () => {
  assert.ok(verifyAnchorWebhook('t', '{}', createHmac('sha1', 't').update('{}').digest('base64')));
  assert.ok(!verifyAnchorWebhook('t', '{}', 'nope'));
  assert.ok(verifyBreetWebhook('abc', 'abc'));
  assert.ok(!verifyBreetWebhook('abc', 'abd'));
  assert.ok(!verifyBreetWebhook('', ''));
});
test('breet: a refused withdrawal that already exists is not released', async () => {
  const b = bk(async (u: unknown) => (String(u).includes('/payments/withdrawal/') ? reply(200, { data: { id: '1', status: 'processing' } }) : reply(400, { message: 'duplicate' })));
  assert.equal((await b.withdraw({ token: 'USDT', network: 'TRC20', amount: '1', to: 'a', reference: 'r', pin: '1234' })).outcome, 'pending');
});
test('breet: a withdrawal timeout is unknown', async () => {
  const b = bk(async () => { throw new Error('timeout'); });
  assert.equal((await b.withdraw({ token: 'BTC', amount: '1', to: 'a', reference: 'r', pin: '1' })).outcome, 'unknown');
});
