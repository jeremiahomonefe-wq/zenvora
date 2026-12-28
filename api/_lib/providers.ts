import { anchor } from './anchor.js';
import { breet } from './breet.js';
import { env } from './env.js';

export const bank = () => anchor({ key: env.ANCHOR_API_KEY, base: env.ANCHOR_BASE_URL });
export const br = () => breet({ appId: env.BREET_APP_ID, secret: env.BREET_APP_SECRET, env: env.BREET_ENV, base: process.env.BREET_BASE_URL });
