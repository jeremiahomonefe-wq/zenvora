// Usage: node scripts/create-admin.mjs you@company.com super_admin   (prompts for the password)
// Prints one INSERT statement. Run it in the Supabase SQL editor. Roles: super_admin, operations, finance, compliance, support, auditor.
import argon2 from 'argon2';
import { createInterface } from 'node:readline/promises';
const [email, role = 'super_admin'] = process.argv.slice(2);
if (!email) { console.error('email required'); process.exit(1); }
const rl = createInterface({ input: process.stdin, output: process.stdout });
const pw = await rl.question('Admin password (14+ characters): '); rl.close();
if (pw.length < 14) { console.error('too short'); process.exit(1); }
const hash = await argon2.hash(pw, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
console.log(`insert into admin_users (email, password_hash, role) values ('${email.toLowerCase().replace(/'/g, "''")}', '${hash}', '${role}');`);
