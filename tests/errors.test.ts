import test from 'node:test';
import assert from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';
import { MESSAGES } from '../api/_lib/messages.ts';

// Fails if someone adds an error code without a readable message.
test('every API error code has a plain-language message', () => {
  const codes = new Set<string>();
  for (const dir of ['api', 'api/_lib', 'api/_routes']) for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
    const s = readFileSync(`${dir}/${f}`, 'utf8');
    for (const m of s.matchAll(/HttpError\([^;]*?'([a-z]+(?:_[a-z]+)*)'/g)) codes.add(m[1]);
    for (const m of s.matchAll(/(?:known = |if \()\[([^\]]*)\](?:;|\.includes\(e)/g)) for (const c of m[1].matchAll(/'([a-z_]+)'/g)) codes.add(c[1]);
  }
  assert.ok(codes.size > 60);
  assert.deepEqual([...codes].filter((c) => !MESSAGES[c]), []);
});
