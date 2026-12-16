// Offline tests (no DB / network). Run: node src/scripts/testUsdtFinancials.js
const assert = require('assert');
const crypto = require('crypto');
process.env.PAYMENTS_MODE = 'demo';

const { parseUsdt, toUsdtString, formatUsdt, usdtToKesApprox } = require('../utils/money');
const { validateRate, extractPath } = require('../services/exchangeRate');
const { evaluateTransfer } = require('../services/paymentSettlement');

const { toChecksumAddress } = require('../utils/bscAddress');
const { BSC_CHAIN_ID, BSC_NETWORK, DEFAULT_BSC_USDT_CONTRACT } = require('../services/bscVerification');

const CONTRACT = DEFAULT_BSC_USDT_CONTRACT; // Official Binance-Peg BSC-USD (USDT) BEP20 contract
const DEPOSIT = toChecksumAddress('0x' + '77'.repeat(20)); // synthetic test fixture
const WRONG_TOKEN = toChecksumAddress('0x' + '88'.repeat(20));
const session = { deposit_address: DEPOSIT, expected_amount: '4.000000', expires_at: new Date(Date.now() + 600000) };
const base = { txHash: '0x' + 'a'.repeat(64), network: BSC_NETWORK, chainId: BSC_CHAIN_ID, tokenContract: CONTRACT, toAddress: DEPOSIT, amount: '4.000000', confirmations: 15 };
const cfg = { contract: CONTRACT, confirmationsRequired: 15, simulated: false };

// --- money: exact decimal math ---
assert.strictEqual(toUsdtString(parseUsdt('4')), '4.000000');
assert.strictEqual(formatUsdt('2.500000'), '2.50');
assert.strictEqual(formatUsdt('1.123400'), '1.1234');
assert.strictEqual(toUsdtString(parseUsdt('0.1') + parseUsdt('0.2')), '0.300000'); // no 0.30000000000000004
assert.throws(() => parseUsdt('1.1234567'));
assert.throws(() => parseUsdt('-1'));
assert.throws(() => parseUsdt('abc'));
// fixed rewards, exact
assert.strictEqual(toUsdtString(parseUsdt('2.50') + parseUsdt('1.00')), '3.500000');
// 4.00 USDT at 130 => KES 520; 2.50 => 325; 1.00 => 130
assert.strictEqual(usdtToKesApprox('4.000000', '130'), 520);
assert.strictEqual(usdtToKesApprox('2.500000', '130.000000'), 325);
assert.strictEqual(usdtToKesApprox('12.500000', '130'), 1625);
// the KES figure never alters the USDT amount
const before = parseUsdt('4.000000'); usdtToKesApprox('4.000000', '999'); assert.strictEqual(before, parseUsdt('4.000000'));
assert.strictEqual(usdtToKesApprox('4', null), null);

// --- FX validation ---
const bounds = { min: 1, max: 10000, maxDeviationPct: 25 };
assert.strictEqual(validateRate(129.5, bounds), '129.500000');
assert.throws(() => validateRate(0, bounds));
assert.throws(() => validateRate('x', bounds));
assert.throws(() => validateRate(NaN, bounds));
assert.throws(() => validateRate(50000, bounds));
assert.throws(() => validateRate(300, { ...bounds, previous: '130' }));
assert.strictEqual(validateRate(140, { ...bounds, previous: '130' }), '140.000000');
assert.strictEqual(extractPath({ rates: { KES: 129 } }, 'rates.KES'), 129);

// --- payment verification ---
assert.strictEqual(evaluateTransfer(session, base, cfg).status, 'completed');
assert.strictEqual(evaluateTransfer(session, { ...base, confirmations: 3 }, cfg).status, 'confirming');
assert.strictEqual(evaluateTransfer(session, { ...base, amount: '3.999999' }, cfg).status, 'underpaid');
assert.strictEqual(evaluateTransfer(session, { ...base, amount: '4.000001' }, cfg).status, 'overpaid');
assert.strictEqual(evaluateTransfer(session, { ...base, tokenContract: WRONG_TOKEN }, cfg).status, 'suspicious'); // wrong token
assert.strictEqual(evaluateTransfer(session, { ...base, network: 'ERC20' }, cfg).status, 'suspicious');
assert.strictEqual(evaluateTransfer(session, { ...base, chainId: 1 }, cfg).status, 'suspicious'); // wrong chainId
assert.strictEqual(evaluateTransfer(session, { ...base, toAddress: CONTRACT }, cfg).status, 'suspicious');
assert.strictEqual(evaluateTransfer({ ...session, expires_at: new Date(Date.now() - 1000) }, base, cfg).status, 'expired');
assert.strictEqual(evaluateTransfer(session, base, { ...cfg, contract: null }).status, 'failed'); // unconfigured contract fails safe
assert.strictEqual(evaluateTransfer(session, { amount: '4.000000', confirmations: 15 }, { ...cfg, simulated: true }).status, 'completed');

console.log('All USDT financial checks passed');
