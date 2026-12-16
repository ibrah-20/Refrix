// Offline checks for BNB Smart Chain (BEP20) crypto building blocks (no DB needed). Run: node src/scripts/testCryptoBuildingBlocks.js
const assert = require('assert');
const { validateBscAddress, toChecksumAddress, isSameBscAddress } = require('../utils/bscAddress');
const { keccak256Hex } = require('../utils/keccak256');
const {
  BSC_CHAIN_ID,
  BSC_NETWORK,
  BSC_USDT_DECIMALS,
  DEFAULT_BSC_USDT_CONTRACT,
  DEFAULT_BSC_RECEIVING_ADDRESS,
  isValidBscTxHash,
  usdtDecimalToWei,
  weiToUsdtDecimal,
  getExplorerUrl,
} = require('../services/bscVerification');
const { parseUsdt, toUsdtString, formatUsdt } = require('../utils/money');

(async () => {
  assert.strictEqual(BSC_CHAIN_ID, 56);
  assert.strictEqual(BSC_NETWORK, 'BEP20');
  assert.strictEqual(BSC_USDT_DECIMALS, 18);

  // Official BSC wallet & USDT BEP20 contract validation + EIP-55 checksum normalization
  assert.ok(validateBscAddress(DEFAULT_BSC_RECEIVING_ADDRESS).valid, 'official BSC receiving wallet must validate');
  assert.ok(validateBscAddress(DEFAULT_BSC_USDT_CONTRACT).valid, 'official BSC USDT contract must validate');
  assert.ok(
    isSameBscAddress(DEFAULT_BSC_RECEIVING_ADDRESS.toLowerCase(), DEFAULT_BSC_RECEIVING_ADDRESS),
    'lowercase and checksummed BSC addresses must compare equal'
  );
  assert.strictEqual(toChecksumAddress(DEFAULT_BSC_RECEIVING_ADDRESS.toLowerCase()), DEFAULT_BSC_RECEIVING_ADDRESS);

  // Retired TRON address format & malformed values must fail BEP20 validation
  assert.strictEqual(validateBscAddress('TDfrDcDQ9jYhJLDM6BKqypeJohnQyRfY26').valid, false);
  assert.strictEqual(validateBscAddress('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t').valid, false);
  assert.strictEqual(validateBscAddress('0x1234').valid, false);
  assert.strictEqual(validateBscAddress(null).valid, false);

  // keccak256 & BSC TX hash format checks
  assert.strictEqual(
    keccak256Hex('Transfer(address,address,uint256)'),
    'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
  );
  const sampleTx = '0x' + 'Ab'.repeat(32);
  assert.deepStrictEqual(isValidBscTxHash(sampleTx), { valid: true, normalized: sampleTx.toLowerCase() });
  assert.strictEqual(isValidBscTxHash('a'.repeat(64)).valid, false);

  // 18-decimal BEP20 unit conversions + micro-USDT accounting math
  assert.strictEqual(usdtDecimalToWei('4.00', 18), 4000000000000000000n);
  assert.strictEqual(weiToUsdtDecimal(4000000000000000000n, 18), '4.00');
  assert.strictEqual(toUsdtString(parseUsdt('4.00')), '4.000000');
  assert.strictEqual(formatUsdt('15.000000'), '15.00');

  // Explorer routing: active BEP20 -> BscScan; historical TRC20 record -> TronScan
  assert.strictEqual(getExplorerUrl(sampleTx, 'BEP20'), `https://bscscan.com/tx/${sampleTx.toLowerCase()}`);
  const legacyHash = 'f'.repeat(64);
  assert.strictEqual(getExplorerUrl(legacyHash, 'TRC20'), `https://tronscan.org/#/transaction/${legacyHash}`);

  console.log('All crypto building-block checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
