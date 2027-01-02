import { safehaven } from './safehaven.js';
import { breet } from './breet.js';
import { env } from './env.js';

export const bank = () => safehaven({ clientId: env.SAFEHAVEN_CLIENT_ID, privateKey: env.SAFEHAVEN_PRIVATE_KEY, issuer: env.APP_ORIGIN, base: env.SAFEHAVEN_BASE_URL, account: env.SAFEHAVEN_ACCOUNT_NUMBER });
export const br = () => breet({ appId: env.BREET_APP_ID, secret: env.BREET_APP_SECRET, env: env.BREET_ENV, base: process.env.BREET_BASE_URL });
