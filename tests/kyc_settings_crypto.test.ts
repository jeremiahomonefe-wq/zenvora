import test from 'node:test';
import assert from 'node:assert/strict';
import { dojah } from '../api/_lib/dojah.ts';
import { SETTINGS, validateSetting } from '../api/_lib/settings.ts';
import { bitnob } from '../api/_lib/bitnob.ts';

const dj = (res: { status: number; body?: unknown } | Error, seen?: (u: string, i: any) => void) => dojah({ secret: 'sk', appId: 'app', minConfidence: 85,
  f: (async (u: string, i: any) => { seen?.(u, i); if (res instanceof Error) throw res; return new Response(JSON.stringify(res.body ?? {}), { status: res.status }); }) as unknown as typeof fetch });
const person = { bvn: '22222222222', firstName: 'John', lastName: 'Musa', dob: '1997-05-16' };
const entity = (fn: number, ln: number, extra: object = {}) => ({ status: 200, body: { entity: { bvn: { status: true }, first_name: { status: fn >= 85, confidence_value: fn }, last_name: { status: ln >= 85, confidence_value: ln }, ...extra } } });

test('dojah: sends the raw secret (no Bearer) and AppId', async () => {
  let h: any, url = ''; await dj(entity(100, 100), (u, i) => { h = i.headers; url = u; }).validateBvn(person);
  assert.equal(h.Authorization, 'sk'); assert.equal(h.AppId, 'app'); assert.match(url, /\/api\/v1\/kyc\/bvn\?bvn=22222222222&first_name=John&last_name=Musa&dob=1997-05-16/);
});
test('dojah: matches need BOTH names above the threshold', async () => {
  assert.equal((await dj(entity(100, 100)).validateBvn(person)).outcome, 'match');
  assert.equal((await dj(entity(100, 60)).validateBvn(person)).outcome, 'mismatch');
  assert.equal((await dj(entity(70, 100)).validateBvn(person)).outcome, 'mismatch');
  assert.equal((await dj(entity(100, 100, { date_of_birth: { status: false } })).validateBvn(person)).outcome, 'mismatch');
  assert.deepEqual(await dj(entity(100, 100, { date_of_birth: { status: true } })).validateBvn(person), { outcome: 'match', dobChecked: true });
});
test('dojah: outcomes for not found, operator problems and outages', async () => {
  assert.equal((await dj({ status: 400, body: { error: 'BVN not found' } }).validateBvn(person)).outcome, 'not_found');
  assert.equal((await dj({ status: 404 }).validateBvn(person)).outcome, 'not_found');
  assert.equal((await dj({ status: 401 }).validateBvn(person)).outcome, 'config');
  assert.equal((await dj({ status: 402 }).validateBvn(person)).outcome, 'config');
  for (const s of [424, 429, 500, 503]) assert.equal((await dj({ status: s }).validateBvn(person)).outcome, 'unavailable', String(s));
  assert.equal((await dj(new Error('net')).validateBvn(person)).outcome, 'unavailable');
  assert.equal((await dj({ status: 200, body: {} }).validateBvn(person)).outcome, 'unavailable');   // 200 without an entity is not a match
});

test('admin settings: values are validated server-side and by role', () => {
  assert.deepEqual(validateSetting('trade.fee_bps', 150, 'finance'), { ok: true, value: 150 });
  assert.equal((validateSetting('trade.fee_bps', 1001, 'finance') as any).ok, false);          // above the cap
  assert.equal((validateSetting('trade.fee_bps', -1, 'finance') as any).ok, false);
  assert.equal((validateSetting('trade.fee_bps', 1.5, 'finance') as any).ok, false);            // integers only
  assert.equal((validateSetting('trade.fee_bps', '100' as never, 'finance') as any).ok, false); // numbers only
  assert.equal((validateSetting('withdrawal.daily_limit_kobo', 1, 'finance') as any).reason, 'forbidden'); // limits are super_admin only
  assert.equal((validateSetting('withdrawal.daily_limit_kobo', 1, 'support') as any).reason, 'forbidden');
  assert.equal((validateSetting('payout.provider', 1, 'super_admin') as any).reason, 'unknown_setting');   // anything off the list is locked
  assert.equal((validateSetting('pin.max_attempts', 2, 'super_admin') as any).ok, false);       // cannot weaken PIN lock below 3
  assert.ok(SETTINGS.every((d) => d.min <= d.max && d.roles.length > 0));
});

const bn = (res: { status: number; body?: unknown } | Error) => bitnob({ clientId: 'c', secret: 's',
  f: (async () => { if (res instanceof Error) throw res; return new Response(JSON.stringify(res.body ?? {}), { status: res.status }); }) as unknown as typeof fetch });
const w = { to: 'TXyz', amount: '5000000', currency: 'USDT', chain: 'tron', reference: 'ZV-CW-1' };
const st = (status: string, http = 201) => ({ status: http, body: { data: { status } } });
test('crypto withdrawal outcomes (also used as the status check on retry)', async () => {
  assert.equal((await bn(st('pending')).withdraw(w)).outcome, 'pending');
  assert.equal((await bn(st('completed')).withdraw(w)).outcome, 'completed');
  assert.equal((await bn(st('failed')).withdraw(w)).outcome, 'failed');
  assert.equal((await bn(st('completed', 409)).withdraw(w)).outcome, 'completed');          // duplicate reference returns the original
  assert.equal((await bn({ status: 409 }).withdraw(w)).outcome, 'unknown');                  // unreadable: never guess
  for (const s of [400, 402, 422]) assert.equal((await bn({ status: s, body: { detail: 'x' } }).withdraw(w)).outcome, 'rejected', String(s));
  for (const s of [401, 429, 500, 503]) assert.equal((await bn({ status: s }).withdraw(w)).outcome, 'unknown', String(s));
  assert.equal((await bn(new Error('timeout')).withdraw(w)).outcome, 'unknown');
  assert.equal((await bn({ status: 200, body: { data: {} } }).withdraw(w)).outcome, 'unknown');
});
test('deposit address creation needs an address in the answer', async () => {
  assert.equal((await bn({ status: 200, body: { data: { address: 'TAbc' } } }).createAddress({ chain: 'tron', reference: 'r' })).address, 'TAbc');
  await assert.rejects(bn({ status: 200, body: { data: {} } }).createAddress({ chain: 'tron', reference: 'r' }), /address_unavailable/);
  await assert.rejects(bn({ status: 500 }).createAddress({ chain: 'tron', reference: 'r' }), /address_unavailable/);
});

const sf = (res: { status: number; body?: unknown } | Error, seen?: (u: string, i: any) => void) => dojah({ secret: 'sk', appId: 'app', f: (async (u: string, i: any) => { seen?.(u, i); if (res instanceof Error) throw res; return new Response(JSON.stringify(res.body ?? {}), { status: res.status }); }) as unknown as typeof fetch });
const selfieOk = (conf: number, match = true, first = 'JOHN', last = 'MUSA') => ({ status: 200, body: { entity: { bvn: '2*****41123', first_name: first, last_name: last, selfie_verification: { confidence_value: conf, match } } } });
const pic = { bvn: '22222222222', selfieBase64: '/9j/4AAQ', threshold: 90 };
test('selfie: request shape and the name comes from the BVN record', async () => {
  let seen: any; const r = await sf(selfieOk(99.8), (u, i) => (seen = { u, i })).verifyBvnSelfie(pic);
  assert.equal(seen.u, 'https://api.dojah.io/api/v1/kyc/bvn/verify'); assert.equal(seen.i.method, 'POST'); assert.equal(seen.i.headers.Authorization, 'sk');
  assert.deepEqual(JSON.parse(seen.i.body), { bvn: '22222222222', selfie_image: '/9j/4AAQ', threshold: 90 });
  assert.deepEqual(r, { outcome: 'match', firstName: 'JOHN', lastName: 'MUSA', confidence: 99.8 });
});
test('selfie: a weak or flagged match never verifies', async () => {
  assert.equal((await sf(selfieOk(60, false)).verifyBvnSelfie(pic)).outcome, 'no_match');
  assert.equal((await sf(selfieOk(85, true)).verifyBvnSelfie(pic)).outcome, 'no_match');          // Dojah said match, but below OUR threshold
  assert.equal((await sf(selfieOk(99, false)).verifyBvnSelfie(pic)).outcome, 'no_match');         // above threshold but Dojah says no
  assert.equal((await sf(selfieOk(99, true, '', 'MUSA')).verifyBvnSelfie(pic)).outcome, 'no_match'); // no name on the record: cannot verify
});
test('selfie: error outcomes', async () => {
  assert.equal((await sf({ status: 404 }).verifyBvnSelfie(pic)).outcome, 'not_found');
  assert.equal((await sf({ status: 400, body: { error: 'BVN not found' } }).verifyBvnSelfie(pic)).outcome, 'not_found');
  assert.equal((await sf({ status: 400, body: { error: 'image malformed' } }).verifyBvnSelfie(pic)).outcome, 'bad_image');
  for (const s of [401, 402]) assert.equal((await sf({ status: s }).verifyBvnSelfie(pic)).outcome, 'config');
  for (const s of [424, 429, 500, 503]) assert.equal((await sf({ status: s }).verifyBvnSelfie(pic)).outcome, 'unavailable');
  assert.equal((await sf(new Error('timeout')).verifyBvnSelfie(pic)).outcome, 'unavailable');
  assert.equal((await sf({ status: 200, body: { entity: {} } }).verifyBvnSelfie(pic)).outcome, 'unavailable');   // 200 without a result is not a pass
});
