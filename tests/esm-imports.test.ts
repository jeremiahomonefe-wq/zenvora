import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

// The backend is an ES-module project. Node refuses extensionless relative imports at runtime, which on Vercel shows up as
// FUNCTION_INVOCATION_FAILED on every route. This test fails if any relative import in api/ lacks a file extension.
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = path.join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
test('every relative import in api/ has a file extension', () => {
  const bad: string[] = [];
  for (const f of walk('api').filter((x) => x.endsWith('.ts')))
    for (const m of readFileSync(f, 'utf8').matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g))
      if (!/\.(js|ts|json|mjs)$/.test(m[1])) bad.push(`${f}: ${m[1]}`);
  assert.deepEqual(bad, []);
});
