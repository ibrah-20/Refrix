// Offline checks for Part 2 building blocks (no DB needed). Run: node src/scripts/testCryptoBuildingBlocks.js
const assert = require('assert');
const crypto = require('crypto');
const { validateTronAddress } = require('../utils/tronAddress');
const { DEMO_DEPOSIT_ADDRESS, verifyWebhookSignature, createPaymentSession, checkPaymentStatus } = require('../services/usdtTrc20');

(async () => {
  // Widely published TRON address (USDT TRC20 contract address, public on-chain)
  const real = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
  assert.ok(validateTronAddress(real).valid, 'real address should validate');
  const mutated = real.slice(0, -1) + (real.endsWith('t') ? 'u' : 't');
  assert.strictEqual(validateTronAddress(mutated).valid, false);
  assert.strictEqual(validateTronAddress('0x' + 'a'.repeat(40)).valid, false);
  assert.strictEqual(validateTronAddress(null).valid, false);
  assert.ok(validateTronAddress(DEMO_DEPOSIT_ADDRESS).valid, 'demo address must be well-formed');

  process.env.PAYMENTS_MODE = 'demo';
  const q = { usdtAmount: '4.000000' };
  const s = await createPaymentSession({ reference: 'r1', expectedAmount: q.usdtAmount, expiresAt: new Date() });
  assert.strictEqual(s.simulated, true);
  assert.strictEqual((await checkPaymentStatus({ reference: 'r1', createdAt: new Date(), expectedAmount: '1.000000' })).status, 'pending');
  const done = await checkPaymentStatus({ reference: 'r1', createdAt: new Date(Date.now() - 20000), expectedAmount: '1.000000' });
  assert.strictEqual(done.status, 'completed'); assert.ok(done.simulated);

  process.env.PAYMENTS_MODE = 'production';
  await assert.rejects(createPaymentSession({ reference: 'r', expectedAmount: '1', expiresAt: new Date() }), /not configured/);

  process.env.CRYPTO_WEBHOOK_SECRET = 'test-secret';
  const body = Buffer.from('{"a":1}');
  const sig = crypto.createHmac('sha256', 'test-secret').update(body).digest('hex');
  assert.ok(verifyWebhookSignature(body, sig));
  assert.strictEqual(verifyWebhookSignature(body, sig.slice(0, -1) + (sig.endsWith('0') ? '1' : '0')), false);
  assert.strictEqual(verifyWebhookSignature(Buffer.from('{"a":2}'), sig), false);
  assert.strictEqual(verifyWebhookSignature(body, 'zz'), false);
  console.log('All crypto building-block checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
