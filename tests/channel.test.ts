import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { serverHandshake, aeadOpen, aeadSeal, aadFor, wrapKey, unwrapKey } from '../api/_lib/channel-crypto.ts';
import { openChannel, secureFetch } from '../apps/web/src/lib/channel.ts';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const spki = publicKey.export({ type: 'spki', format: 'der' }).toString('base64url');

// A fake server that runs the real server code, so we test browser<->server interop.
function fakeServer(seenNonces = new Set<string>()) {
  let key: Buffer;
  const fetchImpl = async (url: string, init: any) => {
    const body = JSON.parse(init.body);
    if (url.endsWith('/channel/handshake')) {
      const h = serverHandshake(body.clientPub, pem);
      key = h.key;
      return new Response(JSON.stringify(h.response), { status: 200 });
    }
    const path = url;
    if (seenNonces.has(body.nonce)) return new Response(JSON.stringify({ error: { code: 'replay' } }), { status: 409 });
    let plain: string;
    try { plain = aeadOpen(key, body.iv, body.ct, aadFor('req', init.method, path, body.ts, body.nonce, body.sid)); }
    catch { return new Response(JSON.stringify({ error: { code: 'decrypt_failed' } }), { status: 400 }); }
    seenNonces.add(body.nonce);
    const out = aeadSeal(key, JSON.stringify({ echo: JSON.parse(plain) }), aadFor('res', init.method, path, body.ts, body.nonce, body.sid));
    return new Response(JSON.stringify(out), { status: 200 });
  };
  return fetchImpl as unknown as typeof fetch;
}

test('browser and server derive the same key and round-trip a request', async () => {
  const f = fakeServer();
  const ch = await openChannel(spki, '/api', f);
  const out = await secureFetch<{ echo: { pin: string } }>(ch, 'POST', '/api/security/pin', { pin: '4821' }, {}, f);
  assert.equal(out.echo.pin, '4821');
});

test('a handshake signed by the wrong key is rejected', async () => {
  const other = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64url');
  await assert.rejects(openChannel(other, '/api', fakeServer()), /channel_untrusted/);
});

test('a captured request cannot be replayed', async () => {
  const nonces = new Set<string>();
  let captured: any;
  const base = fakeServer(nonces);
  const spy = (async (u: string, i: any) => { if (!u.endsWith('handshake')) captured = [u, i]; return base(u, i); }) as unknown as typeof fetch;
  const ch = await openChannel(spki, '/api', spy);
  await secureFetch(ch, 'POST', '/api/auth/login', { a: 1 }, {}, spy);
  const res = await base(captured[0], captured[1]);
  assert.equal(res.status, 409);
});

test('ciphertext is bound to method and path', async () => {
  const key = randomBytes(32);
  const sealed = aeadSeal(key, 'x', aadFor('req', 'POST', '/a', 1, 'n', 's'));
  assert.throws(() => aeadOpen(key, sealed.iv, sealed.ct, aadFor('req', 'POST', '/b', 1, 'n', 's')), /decrypt_failed/);
  assert.throws(() => aeadOpen(key, sealed.iv, sealed.ct, aadFor('req', 'GET', '/a', 1, 'n', 's')), /decrypt_failed/);
});

test('session keys round-trip through at-rest wrapping and fail for another session', () => {
  const master = randomBytes(32), key = randomBytes(32);
  const blob = wrapKey(master, key, 'sid-1');
  assert.deepEqual(unwrapKey(master, blob, 'sid-1'), key);
  assert.throws(() => unwrapKey(master, blob, 'sid-2'));
});
