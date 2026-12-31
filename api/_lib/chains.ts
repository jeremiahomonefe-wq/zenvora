// Pure catalogue: networks we can validate addresses for, and what Breet lets us send. No imports.
// Which coins exist comes from Breet (admin "Load coins"), and each stays hidden until switched on.
const EVM = /^0x[0-9a-fA-F]{40}$/;
export const CHAINS: Record<string, { label: string; re: RegExp; confirmations: number }> = {
  bitcoin: { label: 'Bitcoin', re: /^(bc1[0-9a-z]{25,62}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/, confirmations: 2 },
  tron: { label: 'Tron (TRC-20)', re: /^T[1-9A-HJ-NP-Za-km-z]{33}$/, confirmations: 19 },
  ethereum: { label: 'Ethereum (ERC-20)', re: EVM, confirmations: 15 },
  bsc: { label: 'BNB Smart Chain (BEP-20)', re: EVM, confirmations: 15 },
  polygon: { label: 'Polygon', re: EVM, confirmations: 128 },
  base: { label: 'Base', re: EVM, confirmations: 15 },
  solana: { label: 'Solana', re: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/, confirmations: 1 },
  ton: { label: 'TON', re: /^[EU]Q[0-9A-Za-z_-]{46}$/, confirmations: 1 },
  litecoin: { label: 'Litecoin', re: /^(ltc1[0-9a-z]{25,62}|[LM3][1-9A-HJ-NP-Za-km-z]{25,34})$/, confirmations: 6 },
  dogecoin: { label: 'Dogecoin', re: /^[DA9][1-9A-HJ-NP-Za-km-z]{25,34}$/, confirmations: 40 },
  bitcoincash: { label: 'Bitcoin Cash', re: /^((bitcoincash:)?[qp][0-9a-z]{41}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/, confirmations: 6 },
};

// Breet names networks in words. Unknown ones keep a readable slug: they can receive, never send.
const WORDS: [string, RegExp][] = [['bitcoincash', /bitcoin.?cash|\bbch\b/i], ['bitcoin', /^(bitcoin|btc)$/i], ['litecoin', /litecoin|\bltc\b/i], ['dogecoin', /doge/i], ['tron', /tron|trc/i],
  ['ethereum', /^(ethereum|eth)\b|erc/i], ['bsc', /bsc|bnb|binance|bep/i], ['polygon', /polygon|matic/i], ['base', /^base\b/i], ['solana', /^sol/i], ['ton', /^(ton\b|the open network)/i]];
export const chainOf = (network: string) => WORDS.find(([, re]) => re.test(network))?.[0] ?? network.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 16);

// Breet's documented withdrawal support. Network codes are empty for the Bitcoin family.
export const NETWORK: Record<string, string> = { bitcoin: '', litecoin: '', dogecoin: '', bitcoincash: '', tron: 'TRC20', ethereum: 'ERC20', bsc: 'BSC', solana: 'SOL', ton: 'TON', base: 'BASE', polygon: 'POLYGON' };
export const SEND: Record<string, string[]> = {
  USDT: ['tron', 'ethereum', 'bsc', 'solana', 'ton'], USDC: ['ethereum', 'bsc', 'solana', 'base', 'polygon'],
  BTC: ['bitcoin'], LTC: ['litecoin'], DOGE: ['dogecoin'], BCH: ['bitcoincash'],
};
export const SENDABLE = Object.keys(SEND) as [string, ...string[]];

const NAMES: Record<string, string> = { USDT: 'Tether USD', USDC: 'USD Coin', BTC: 'Bitcoin', ETH: 'Ethereum', BNB: 'BNB', SOL: 'Solana', TRX: 'Tron', TON: 'Toncoin', LTC: 'Litecoin', DOGE: 'Dogecoin', BCH: 'Bitcoin Cash', XRP: 'XRP', ADA: 'Cardano', POL: 'Polygon', MATIC: 'Polygon', SHIB: 'Shiba Inu', DAI: 'Dai', AVAX: 'Avalanche', LINK: 'Chainlink' };
export type Cap = { name: string; tradable: boolean; receivable: boolean; sendable: boolean };
export const isCoinCode = (c: string) => /^[A-Z0-9]{2,10}$/.test(c) && c !== 'NGN';
// Any coin can be held, traded and received once it is in the database and switched on.
export const CATALOG: Record<string, Cap> = new Proxy({} as Record<string, Cap>, {
  get: (_t, c) => (typeof c === 'string' && isCoinCode(c) ? { name: NAMES[c] ?? c, tradable: true, receivable: true, sendable: c in SEND } : undefined),
});
export const validAddress = (chain: string, addr: string) => !!CHAINS[chain]?.re.test(addr);
