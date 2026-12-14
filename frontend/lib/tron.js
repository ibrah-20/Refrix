const BASE58_RE = /^[123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz]{34}$/;
const TXID_RE = /^[0-9a-fA-F]{64}$/;

export function isValidTronAddressFormat(address) {
  if (typeof address !== 'string') return false;
  const trimmed = address.trim();
  return trimmed.startsWith('T') && BASE58_RE.test(trimmed);
}

export function isValidTronTxId(txHash) {
  if (typeof txHash !== 'string') return false;
  const trimmed = txHash.trim().replace(/^0x/i, '');
  return TXID_RE.test(trimmed);
}

export function tronScanTxUrl(txHash) {
  if (!txHash) return null;
  const clean = String(txHash).trim().replace(/^0x/i, '').toLowerCase();
  return `https://tronscan.org/#/transaction/${clean}`;
}
