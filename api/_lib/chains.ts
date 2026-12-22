// Pure catalogue: which coins we know how to run, and which networks we can validate addresses for. No imports.
// What customers actually see is this catalogue intersected with the `assets.enabled` switch (admin page) and, for networks,
// Bitnob's own live list (see crypto.ts). Nothing here makes a coin available by itself.
const EVM = /^0x[0-9a-fA-F]{40}$/;
export const CHAINS: Record<string, { label: string; re: RegExp; confirmations: number }> = {
  tron: { label: 'Tron (TRC-20)', re: /^T[1-9A-HJ-NP-Za-km-z]{33}$/, confirmations: 19 },
  ethereum: { label: 'Ethereum (ERC-20)', re: EVM, confirmations: 15 },
  bsc: { label: 'BNB Smart Chain (BEP-20)', re: EVM, confirmations: 15 },
  polygon: { label: 'Polygon', re: EVM, confirmations: 128 },
  solana: { label: 'Solana', re: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/, confirmations: 1 },
  arbitrum: { label: 'Arbitrum', re: EVM, confirmations: 15 },
  base: { label: 'Base', re: EVM, confirmations: 15 },
  optimism: { label: 'Optimism', re: EVM, confirmations: 15 },
  avalanche: { label: 'Avalanche C-Chain', re: EVM, confirmations: 1 },
};
export type Cap = { name: string; tradable: boolean; receivable: boolean; sendable: boolean; fallbackChains: string[] };
// BTC is trade-and-hold only for now: Bitcoin deposit addresses and withdrawals are not confirmed in Bitnob's sandbox yet.
export const CATALOG: Record<string, Cap> = {
  USDT: { name: 'Tether USD', tradable: true, receivable: true, sendable: true, fallbackChains: ['tron', 'ethereum', 'bsc', 'polygon', 'solana'] },
  USDC: { name: 'USD Coin', tradable: true, receivable: true, sendable: true, fallbackChains: ['ethereum', 'bsc', 'polygon', 'solana'] },
  BTC: { name: 'Bitcoin', tradable: true, receivable: false, sendable: false, fallbackChains: [] },
};
export const validAddress = (chain: string, addr: string) => !!CHAINS[chain]?.re.test(addr);

// Bitnob's supported-chains answer: { usdt: [{name, code}], usdc: [...] } or similar. Tolerant on purpose.
export function parseChains(j: any): Record<string, string[]> {
  const out: Record<string, string[]> = {}, d = j?.data ?? j;
  if (d && typeof d === 'object' && !Array.isArray(d))
    for (const [k, v] of Object.entries(d)) if (Array.isArray(v)) out[k.toUpperCase()] = v.map((x: any) => String(typeof x === 'string' ? x : x?.code ?? x?.chain ?? '').toLowerCase()).filter(Boolean);
  return out;
}
