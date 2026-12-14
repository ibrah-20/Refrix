const crypto = require('crypto');
const { encodeTronAddress } = require('../utils/tronAddress');

class ProviderNotConfiguredError extends Error {
  constructor(missing = []) {
    super(`USDT TRC20 provider not configured. Missing: ${missing.join(', ')}`);
    this.name = 'ProviderNotConfiguredError';
    this.code = 'PROVIDER_NOT_CONFIGURED';
    this.missing = missing;
  }
}

const DEMO_CONFIRM_MS = 15000;
// Well-formed (valid checksum) but clearly fake: body is ASCII "REFRIX-DEMO-FAKE-ADDR" truncated to 20 bytes.
const DEMO_DEPOSIT_ADDRESS = encodeTronAddress(Buffer.from('REFRIX-DEMO-FAKE-ADDR').subarray(0, 20));

const REQUIRED_ENV = ['TRON_PROVIDER', 'TRON_PROVIDER_API_KEY', 'CRYPTO_DEPOSIT_ADDRESS', 'CRYPTO_WEBHOOK_SECRET'];

function mode() {
  return process.env.PAYMENTS_MODE || 'demo';
}

function assertLiveConfigured() {
  const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
  if (missing.length) throw new ProviderNotConfiguredError(missing);
  throw new Error(`USDT TRC20 provider "${process.env.TRON_PROVIDER}" is not implemented yet`);
}

/**
 * @param {{reference: string, expectedAmount: string, expiresAt: Date}} params
 */
async function createPaymentSession({ reference, expectedAmount, expiresAt }) {
  if (mode() !== 'demo') return assertLiveConfigured();
  return {
    provider: 'demo',
    simulated: true,
    depositAddress: DEMO_DEPOSIT_ADDRESS,
    reference,
    expectedAmount,
    expiresAt,
    notice: 'SIMULATED payment. This address is fake. Do not send real funds.',
  };
}

/**
 * Demo: deterministic. Confirms DEMO_CONFIRM_MS after session creation.
 * @param {{reference: string, createdAt: Date|string, expectedAmount: string}} session
 */
async function checkPaymentStatus(session) {
  if (mode() !== 'demo') return assertLiveConfigured();
  const elapsed = Date.now() - new Date(session.createdAt).getTime();
  if (elapsed < DEMO_CONFIRM_MS) {
    return { simulated: true, status: 'pending', receivedAmount: null, txHash: null, confirmations: 0 };
  }
  const txHash = 'DEMO-SIMULATED-' + crypto.createHash('sha256').update(String(session.reference)).digest('hex').slice(0, 48);
  return {
    simulated: true,
    status: 'completed',
    receivedAmount: session.expectedAmount,
    txHash,
    confirmations: Number.parseInt(process.env.CRYPTO_CONFIRMATION_REQUIREMENT || '19', 10),
  };
}

/** HMAC-SHA256(rawBody, CRYPTO_WEBHOOK_SECRET) compared with x-webhook-signature (hex). Adapt per provider. */
function verifyWebhookSignature(rawBody, signature) {
  const secret = process.env.CRYPTO_WEBHOOK_SECRET;
  if (!secret) throw new ProviderNotConfiguredError(['CRYPTO_WEBHOOK_SECRET']);
  if (!signature || typeof signature !== 'string' || !Buffer.isBuffer(rawBody)) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  let given;
  try {
    given = Buffer.from(signature.replace(/^sha256=/, ''), 'hex');
  } catch (e) {
    return false;
  }
  if (given.length !== expected.length) return false;
  return crypto.timingSafeEqual(given, expected);
}

module.exports = {
  createPaymentSession,
  checkPaymentStatus,
  verifyWebhookSignature,
  ProviderNotConfiguredError,
  DEMO_DEPOSIT_ADDRESS,
  DEMO_CONFIRM_MS,
};
