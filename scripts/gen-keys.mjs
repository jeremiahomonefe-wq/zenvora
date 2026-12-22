// Prints fresh secrets for .env. Run once per environment and store them in Vercel's env settings.
import { generateKeyPairSync, randomBytes } from 'node:crypto';
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const b = (n) => randomBytes(n).toString('base64');
console.log(`ACCESS_JWT_SECRET=${b(48)}`);
console.log(`CHANNEL_WRAP_KEY=${b(32)}`);
console.log(`FIELD_KEYS={"1":"${b(32)}"}`);
console.log(`FIELD_KEY_CURRENT=1`);
console.log(`BVN_INDEX_KEY=${b(32)}`);
console.log(`OTP_PEPPER=${b(32)}`);
console.log(`PIN_PEPPER=${b(32)}`);
console.log(`ADMIN_JWT_SECRET=${b(48)}`);
console.log(`CRON_SECRET=${b(24)}`);
console.log(`SERVER_SIGNING_KEY="${privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim().replace(/\n/g, '\\n')}"`);
console.log(`\n# Web app (public, safe to ship):\nVITE_SERVER_SIGNING_PUBKEY=${publicKey.export({ type: 'spki', format: 'der' }).toString('base64url')}`);
