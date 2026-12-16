const { keccak256Hex } = require('./keccak256');

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const DEAD_ADDRESS = '0x000000000000000000000000000000000000dead';

function toChecksumAddress(address) {
  if (typeof address !== 'string') {
    throw new Error('Address must be a string');
  }
  const trimmed = address.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
    throw new Error('Invalid hex address format');
  }
  const lower = trimmed.slice(2).toLowerCase();
  const hash = keccak256Hex(lower);
  let out = '0x';
  for (let i = 0; i < 40; i++) {
    out += parseInt(hash[i], 16) >= 8 ? lower[i].toUpperCase() : lower[i];
  }
  return out;
}

/**
 * Validates a BNB Smart Chain (EVM / BEP20) address.
 * - Must be 42 characters starting with 0x followed by 40 hex chars.
 * - Rejects zero and dead burn addresses.
 * - Enforces EIP-55 checksum whenever mixed-case letters are used.
 * @returns {{valid: boolean, normalized: string|null, reason: string|null}}
 */
function validateBscAddress(address) {
  if (typeof address !== 'string') {
    return { valid: false, normalized: null, reason: 'Address must be a string' };
  }
  const trimmed = address.trim();
  if (!trimmed.startsWith('0x') && !trimmed.startsWith('0X')) {
    return { valid: false, normalized: null, reason: "BNB Smart Chain (BEP20) address must start with '0x'" };
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
    return { valid: false, normalized: null, reason: 'BNB Smart Chain address must be 42 characters (0x + 40 hex characters)' };
  }
  const lower = trimmed.toLowerCase();
  if (lower === ZERO_ADDRESS || lower === DEAD_ADDRESS) {
    return { valid: false, normalized: null, reason: 'Burn or zero address is not allowed' };
  }

  const checksummed = toChecksumAddress(trimmed);
  const body = trimmed.slice(2);
  const isAllLower = body === body.toLowerCase();
  const isAllUpper = body === body.toUpperCase();
  if (!isAllLower && !isAllUpper && trimmed !== checksummed) {
    return { valid: false, normalized: null, reason: 'Invalid EIP-55 address checksum' };
  }

  return { valid: true, normalized: checksummed, reason: null };
}

function isSameBscAddress(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const va = validateBscAddress(a);
  const vb = validateBscAddress(b);
  if (!va.valid || !vb.valid) return false;
  return va.normalized.toLowerCase() === vb.normalized.toLowerCase();
}

module.exports = {
  toChecksumAddress,
  validateBscAddress,
  isSameBscAddress,
  ZERO_ADDRESS,
  DEAD_ADDRESS,
};
