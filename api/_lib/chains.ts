// Pure catalogue: which coins we know how to run, and which networks we can validate addresses for. No imports.
// What customers actually see is this catalogue intersected with the `assets.enabled` switch (admin page) and, for networks,
// Quidax's own list (see crypto.ts). Nothing here makes a coin available by itself.
const EVM = /^0x[0-9a-fA-F]{40}$/;
export const CHAINS: Record<string, { label: string; re: RegExp; confirmations: number }> = {
  bitcoin: { label: 'Bitcoin', re: /^(bc1[0-9a-z]{25,62}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/, confirmations: 2 },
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
// Quidax's name for each network.
export const NETWORK: Record<string, string> = { bitcoin: 'bitcoin', tron: 'trc20', ethereum: 'erc20', bsc: 'bep20', polygon: 'polygon', solana: 'solana' };
export const CATALOG: Record<string, Cap> = {
  USDT: { name: 'Tether USD', tradable: true, receivable: true, sendable: true, fallbackChains: ['tron', 'ethereum', 'bsc', 'polygon', 'solana'] },
  USDC: { name: 'USD Coin', tradable: true, receivable: true, sendable: true, fallbackChains: ['ethereum', 'bsc', 'polygon', 'solana'] },
  BTC: { name: 'Bitcoin', tradable: true, receivable: true, sendable: true, fallbackChains: ['bitcoin'] },
};
export const validAddress = (chain: string, addr: string) => !!CHAINS[chain]?.re.test(addr);

