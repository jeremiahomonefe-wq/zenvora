import test from 'node:test';
import assert from 'node:assert';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { clientAssertion, safehaven, toKobo, toNaira } from '../api/_lib/safehaven.ts';
import { breet, verifyBreetWebhook } from '../api/_lib/breet.ts';

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
let n = 0;
// a fresh client id each time, so one test's cached token never leaks into another
const sh = (handler: (url: string, body: any) => unknown) => safehaven({ clientId: `c${n++}`, privateKey: pem, issuer: 'https://app', base: 'https://x', account: '0111111111',
  f: (async (u: any, o: any) => (String(u).endsWith('/oauth2/token') ? reply(200, { access_token: 't', ibs_client_id: 'ibs', expires_in: 600 }) : handler(String(u), o?.body && JSON.parse(o.body)))) as typeof fetch });
const pay = { reference: 'r1', kobo: 150050n, reason: 'x', bank: '000014', account: '0123456789' };

test('client assertion is a valid RS256 token, even with \\n written out', () => {
  const jwt = clientAssertion({ clientId: 'abc', privateKey: pem.replace(/\n/g, '\\n'), issuer: 'https://app', base: 'https://x' }, 1000);
  const [h, b, s] = jwt.split('.');
  assert.ok(createVerify('RSA-SHA256').update(`${h}.${b}`).verify(publicKey, Buffer.from(s, 'base64url')));
  assert.deepEqual(JSON.parse(Buffer.from(b, 'base64url').toString()), { iss: 'https://app', sub: 'abc', aud: 'https://x', iat: 970, exp: 1300 });
});
test('kobo and naira convert exactly', () => {
  assert.equal(toNaira(150050n), 1500.5);
  assert.equal(toKobo(1500.5), 150050);
  assert.equal(toKobo(0.29), 29);
  assert.ok(Number.isNaN(toKobo(undefined)));
});
test('transfer: sent in naira with our reference; timeout and 5xx are unknown', async () => {
  let body: any;
  const ok = sh((u, b) => { if (u.endsWith('name-enquiry')) return reply(200, { data: { sessionId: 's', accountName: 'A' } }); body = b; return reply(202, { statusCode: 202 }); });
  assert.equal((await ok.disburse(pay)).outcome, 'processing');
  assert.equal(body.amount, 1500.5); assert.equal(body.paymentReference, 'r1'); assert.equal(body.debitAccountNumber, '0111111111');
  for (const bad of [() => Promise.reject(new Error('timeout')), () => reply(502, {})]) {
    const a = sh((u) => (u.endsWith('name-enquiry') ? reply(200, { data: { sessionId: 's' } }) : bad()));
    assert.equal((await a.disburse(pay)).outcome, 'unknown');
  }
});
test('transfer: a refusal is believed only if no such transfer exists', async () => {
  const route = (status: unknown) => sh((u) => (u.endsWith('name-enquiry') ? reply(200, { data: { sessionId: 's' } }) : u.endsWith('/status') ? status : reply(200, { statusCode: 400, message: 'no' })));
  assert.equal((await route(reply(404, { statusCode: 404 })).disburse(pay)).outcome, 'rejected');
  assert.equal((await route(reply(200, { data: { status: 'Processing', amount: 1500.5 } })).disburse(pay)).outcome, 'processing');
});
test('breet: secret check and a refused withdrawal that already exists', async () => {
  assert.ok(verifyBreetWebhook('abc', 'abc')); assert.ok(!verifyBreetWebhook('abc', 'abd')); assert.ok(!verifyBreetWebhook('', ''));
  const b = breet({ appId: 'a', secret: 's', env: 'sandbox', f: (async (u: unknown) => (String(u).includes('/payments/withdrawal/') ? reply(200, { data: { id: '1', status: 'processing' } }) : reply(400, {}))) as typeof fetch });
  assert.equal((await b.withdraw({ token: 'USDT', network: 'TRC20', amount: '1', to: 'a', reference: 'r', pin: '1' })).outcome, 'pending');
});
