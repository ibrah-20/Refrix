const crypto = require('crypto');

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest();
}

function base58Decode(str) {
  let num = 0n;
  for (const ch of str) {
    const idx = ALPHABET.indexOf(ch);
    if (idx === -1) return null;
    num = num * 58n + BigInt(idx);
  }
  let hex = num.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  let bytes = num === 0n ? Buffer.alloc(0) : Buffer.from(hex, 'hex');
  let zeros = 0;
  while (zeros < str.length && str[zeros] === ALPHABET[0]) zeros++;
  return Buffer.concat([Buffer.alloc(zeros), bytes]);
}

function base58Encode(buf) {
  let num = BigInt('0x' + (buf.toString('hex') || '0'));
  let out = '';
  while (num > 0n) {
    out = ALPHABET[Number(num % 58n)] + out;
    num /= 58n;
  }
  for (const b of buf) {
    if (b === 0) out = ALPHABET[0] + out;
    else break;
  }
  return out;
}

/** Build a TRON address from a 20-byte body (used for clearly-fake demo addresses/tests). */
function encodeTronAddress(body20) {
  if (!Buffer.isBuffer(body20) || body20.length !== 20) throw new Error('body must be 20 bytes');
  const payload = Buffer.concat([Buffer.from([0x41]), body20]);
  const checksum = sha256(sha256(payload)).subarray(0, 4);
  return base58Encode(Buffer.concat([payload, checksum]));
}

/** @returns {{valid: boolean, reason: string|null}} */
function validateTronAddress(address) {
  if (typeof address !== 'string') return { valid: false, reason: 'Address must be a string' };
  if (address.length !== 34) return { valid: false, reason: 'Address must be 34 characters' };
  if (address[0] !== 'T') return { valid: false, reason: "Address must start with 'T'" };
  const decoded = base58Decode(address);
  if (!decoded) return { valid: false, reason: 'Address contains invalid base58 characters' };
  if (decoded.length !== 25) return { valid: false, reason: 'Address must decode to 25 bytes' };
  if (decoded[0] !== 0x41) return { valid: false, reason: 'Invalid TRON version byte' };
  const payload = decoded.subarray(0, 21);
  const checksum = decoded.subarray(21);
  const expected = sha256(sha256(payload)).subarray(0, 4);
  if (!crypto.timingSafeEqual(checksum, expected)) return { valid: false, reason: 'Checksum mismatch' };
  return { valid: true, reason: null };
}

module.exports = { validateTronAddress, encodeTronAddress };
