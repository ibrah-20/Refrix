/**
 * Pure-JS Keccak-256 (Ethereum / BNB Smart Chain / EIP-55 compatible).
 * Uses BigInt 64-bit lanes and Keccak 0x01 domain separation padding.
 */
const RATE_BYTES = 136; // (1600 - 2*256) / 8 = 1088 / 8
const MASK_64 = (1n << 64n) - 1n;

const RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

// Generate FIPS-202 Rho offsets and Pi permutation for 5x5 lanes (idx = x + 5*y)
const RHO = new Array(25).fill(0);
const PI = new Array(25).fill(0);
{
  let x = 1;
  let y = 0;
  for (let t = 0; t < 24; t++) {
    RHO[x + 5 * y] = ((t + 1) * (t + 2) / 2) % 64;
    const nextX = y;
    const nextY = (2 * x + 3 * y) % 5;
    x = nextX;
    y = nextY;
  }
  for (let px = 0; px < 5; px++) {
    for (let py = 0; py < 5; py++) {
      PI[px + 5 * py] = py + 5 * ((2 * px + 3 * py) % 5);
    }
  }
}

function rotl64(x, n) {
  if (n === 0) return x;
  const shift = BigInt(n);
  return ((x << shift) | (x >> (64n - shift))) & MASK_64;
}

function keccakF1600(state) {
  const C = new Array(5);
  const D = new Array(5);
  const B = new Array(25);

  for (let round = 0; round < 24; round++) {
    for (let x = 0; x < 5; x++) {
      C[x] = state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20];
    }
    for (let x = 0; x < 5; x++) {
      D[x] = C[(x + 4) % 5] ^ rotl64(C[(x + 1) % 5], 1);
    }
    for (let i = 0; i < 25; i++) {
      state[i] ^= D[i % 5];
    }

    for (let i = 0; i < 25; i++) {
      B[PI[i]] = rotl64(state[i], RHO[i]);
    }

    for (let y = 0; y < 5; y++) {
      const row = y * 5;
      const b0 = B[row];
      const b1 = B[row + 1];
      const b2 = B[row + 2];
      const b3 = B[row + 3];
      const b4 = B[row + 4];
      state[row] = b0 ^ (~b1 & b2);
      state[row + 1] = b1 ^ (~b2 & b3);
      state[row + 2] = b2 ^ (~b3 & b4);
      state[row + 3] = b3 ^ (~b4 & b0);
      state[row + 4] = b4 ^ (~b0 & b1);
    }

    state[0] ^= RC[round];
  }
}

function keccak256Buffer(input) {
  const data = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  const paddedLen = Math.ceil((data.length + 1) / RATE_BYTES) * RATE_BYTES;
  const padded = Buffer.alloc(paddedLen);
  data.copy(padded);
  padded[data.length] ^= 0x01;
  padded[paddedLen - 1] ^= 0x80;

  const state = new Array(25).fill(0n);
  const laneCount = RATE_BYTES / 8; // 17 lanes

  for (let offset = 0; offset < padded.length; offset += RATE_BYTES) {
    for (let i = 0; i < laneCount; i++) {
      state[i] ^= padded.readBigUInt64LE(offset + i * 8);
    }
    keccakF1600(state);
  }

  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i++) {
    out.writeBigUInt64LE(state[i], i * 8);
  }
  return out;
}

function keccak256Hex(input) {
  return keccak256Buffer(input).toString('hex');
}

module.exports = { keccak256Buffer, keccak256Hex };
