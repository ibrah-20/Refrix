'use client';

export const BSC_NETWORK = 'BEP20';
export const BSC_NETWORK_NAME = 'BNB Smart Chain (BEP20)';
export const BSC_CHAIN_ID = 56;
export const BSC_USDT_CONTRACT = '0x55d398326f99059fF775485246999027B3197955';
export const DEFAULT_BSC_DEPOSIT_ADDRESS = '0xc118DF41d3091CE5080D9824A00CE93F10d7f9D9';

/** Basic client-side check for EVM / BNB Smart Chain 0x address format. */
export function isValidBscAddressFormat(address) {
  if (typeof address !== 'string') return false;
  const trimmed = address.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) return false;
  if (/^0x0{40}$/i.test(trimmed)) return false;
  if (trimmed.toLowerCase() === '0x000000000000000000000000000000000000dead') return false;
  return true;
}

/** Validate 0x + 64 hex character BNB Smart Chain transaction hash. */
export function isValidBscTxHash(txHash) {
  if (typeof txHash !== 'string') return false;
  return /^0x[0-9a-fA-F]{64}$/.test(txHash.trim());
}

export function bscScanTxUrl(txHash) {
  const clean = typeof txHash === 'string' ? txHash.trim() : '';
  return `https://bscscan.com/tx/${encodeURIComponent(clean)}`;
}

export function bscScanTokenUrl(contract = BSC_USDT_CONTRACT) {
  return `https://bscscan.com/token/${encodeURIComponent(contract)}`;
}

/** Explorer link supporting both BEP20 (BscScan) and historical TRC20 (TronScan) records. */
export function explorerTxUrl(txHash, network = BSC_NETWORK) {
  const clean = typeof txHash === 'string' ? txHash.trim() : '';
  if (!clean) return '#';
  if (String(network || '').toUpperCase() === 'TRC20' && !/^0x/i.test(clean)) {
    return `https://tronscan.org/#/transaction/${encodeURIComponent(clean)}`;
  }
  return bscScanTxUrl(clean);
}
