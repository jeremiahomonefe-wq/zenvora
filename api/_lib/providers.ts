import { anchor } from './anchor.js';
import { quidax } from './quidax.js';
import { env } from './env.js';

export const bank = () => anchor({ key: env.ANCHOR_API_KEY, base: env.ANCHOR_BASE_URL });
export const qx = () => quidax({ key: env.QUIDAX_API_KEY, base: process.env.QUIDAX_BASE_URL });
