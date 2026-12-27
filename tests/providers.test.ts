import test from 'node:test';
import assert from 'node:assert';
import { createHmac } from 'node:crypto';
import { anchor, verifyAnchorWebhook } from '../api/_lib/anchor.ts';
import { quidax, verifyQuidaxWebhook } from '../api/_lib/quidax.ts';

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const pay = { reference: 'r1', kobo: 5000n, reason: 'x', bank: '000014', account: '0123456789', name: 'A', sourceAccountId: 's' };

test('anchor: a transfer timeout or 5xx is unknown, never a failure', async () => {
  for (const second of [() => Promise.reject(new Error('timeout')), () => Promise.resolve(reply(502, {}))]) {
    let n = 0;
    const a = anchor({ key: 'k', base: 'https://x', f: (async () => (n++ === 0 ? reply(200, { data: { id: 'cp' } }) : second())) as typeof fetch });
    assert.equal((await a.disburse(pay)).outcome, 'unknown');
  }
});
test('anchor: a clear refusal is rejected and amounts are sent in kobo', async () => {
  const sent: any[] = [];
  const a = anchor({ key: 'k', base: 'https://x', f: (async (_u, o) => { sent.push(JSON.parse(String(o!.body))); return sent.length === 1 ? reply(200, { data: { id: 'cp' } }) : reply(422, {}); }) as typeof fetch });
  assert.equal((await a.disburse(pay)).outcome, 'rejected');
  assert.equal(sent[1].data.attributes.amount, 5000);
});
test('webhook signatures', () => {
  assert.ok(verifyAnchorWebhook('t', '{}', createHmac('sha1', 't').update('{}').digest('base64')));
  assert.ok(!verifyAnchorWebhook('t', '{}', 'nope'));
  const now = Date.now(), t = String(Math.floor(now / 1000)), s = createHmac('sha256', 'k').update(`${t}.{}`).digest('hex');
  assert.ok(verifyQuidaxWebhook('k', '{}', `t=${t},s=${s}`, now));
  assert.ok(!verifyQuidaxWebhook('k', '{ }', `t=${t},s=${s}`, now));
});
test('quidax: a refused withdrawal that already exists is not released', async () => {
  const q = quidax({ key: 'k', f: (async (u: any) => (String(u).includes('/reference/') ? reply(200, { data: { id: '1', status: 'processing' } }) : reply(400, { message: 'duplicate' }))) as typeof fetch });
  assert.equal((await q.withdraw({ currency: 'USDT', amount: '1', to: 'a', reference: 'r', note: 'n' })).outcome, 'pending');
});
test('quidax: a confirm timeout is unknown', async () => {
  const q = quidax({ key: 'k', f: (async () => { throw new Error('timeout'); }) as typeof fetch });
  assert.equal((await q.confirm('q')).outcome, 'unknown');
});
