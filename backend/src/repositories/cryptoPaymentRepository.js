const db = require('../db');

const cryptoPaymentRepository = {
  async createSession(data, dbClient = db) {
    const {
      userId, transactionId = null, reference, network = 'BEP20', chainId = 56, depositAddress,
      expectedAmount, status = 'pending', provider = null, expiresAt,
      tokenContract = null, simulated = false, quotedKesPerUsdt = null, rateSource = null, rateQuotedAt = null,
    } = data;
    if (String(network || 'BEP20').trim().toUpperCase() !== 'BEP20' || Number(chainId) !== 56) {
      throw Object.assign(new Error('NETWORK_RETIRED'), {
        code: 'NETWORK_RETIRED',
        status: 400,
        userMessage: 'TRON (TRC20) is retired. New payment sessions must use BNB Smart Chain (BEP20, chain ID 56).',
      });
    }
    const res = await dbClient.query(
      `INSERT INTO crypto_payment_sessions
        (user_id, transaction_id, reference, network, chain_id, deposit_address, expected_amount, status, provider, expires_at,
         token_contract, simulated, quoted_kes_per_usdt, rate_source, rate_quoted_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      [userId, transactionId, reference, network, chainId, depositAddress, expectedAmount, status, provider, expiresAt,
        tokenContract, simulated, quotedKesPerUsdt, rateSource, rateQuotedAt]
    );
    return res.rows[0];
  },

  async findByReference(reference, dbClient = db) {
    const res = await dbClient.query('SELECT * FROM crypto_payment_sessions WHERE reference = $1', [reference]);
    return res.rows[0] || null;
  },

  async findByIdForUpdate(id, dbClient = db) {
    const res = await dbClient.query('SELECT * FROM crypto_payment_sessions WHERE id = $1 FOR UPDATE', [id]);
    return res.rows[0] || null;
  },

  async updateStatus(id, status, receivedAmount = null, dbClient = db) {
    const res = await dbClient.query(
      `UPDATE crypto_payment_sessions
       SET status = $2, received_amount = COALESCE($3, received_amount), updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [id, status, receivedAmount]
    );
    return res.rows[0] || null;
  },

  /** Returns null when tx_hash already exists (duplicate / replay). */
  async createTransfer(data, dbClient = db) {
    const {
      sessionId = null, txHash, fromAddress = null, toAddress = null, tokenContract = null,
      amount, confirmations = 0, blockNumber = null, rawPayload = null, matchedAt = null,
      network = 'BEP20', chainId = 56, rawAmountWei = null, tokenDecimals = 18,
    } = data;
    if (String(network || 'BEP20').trim().toUpperCase() !== 'BEP20') {
      throw Object.assign(new Error('NETWORK_RETIRED'), {
        code: 'NETWORK_RETIRED',
        status: 400,
        userMessage: 'TRON (TRC20) is retired. New crypto transfers must use BNB Smart Chain (BEP20).',
      });
    }
    const normalizedHash = String(txHash || '').trim().toLowerCase();
    const res = await dbClient.query(
      `INSERT INTO crypto_transfers
        (session_id, tx_hash, from_address, to_address, token_contract, amount, confirmations, block_number, raw_payload, matched_at, network, chain_id, raw_amount_wei, token_decimals)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT DO NOTHING RETURNING *`,
      [sessionId, normalizedHash, fromAddress, toAddress, tokenContract, amount, confirmations, blockNumber,
        rawPayload ? JSON.stringify(rawPayload) : null, matchedAt, network, chainId, rawAmountWei, tokenDecimals]
    );
    return res.rows[0] || null;
  },

  async updateTransferConfirmations(id, confirmations, dbClient = db) {
    const res = await dbClient.query(
      'UPDATE crypto_transfers SET confirmations = GREATEST(confirmations, $2) WHERE id = $1 RETURNING *',
      [id, confirmations]
    );
    return res.rows[0] || null;
  },

  /** Latest still-open session for a user (used to make initiate idempotent). */
  async findOpenSessionByUser(userId, dbClient = db) {
    const res = await dbClient.query(
      `SELECT * FROM crypto_payment_sessions
       WHERE user_id = $1 AND network = 'BEP20' AND status IN ('pending','detected','confirming') AND expires_at > NOW()
       ORDER BY created_at DESC LIMIT 1`,
      [userId]
    );
    return res.rows[0] || null;
  },

  async linkTransaction(id, transactionId, dbClient = db) {
    await dbClient.query('UPDATE crypto_payment_sessions SET transaction_id = $2 WHERE id = $1', [id, transactionId]);
  },

  async findTransferBySession(sessionId, dbClient = db) {
    const res = await dbClient.query('SELECT * FROM crypto_transfers WHERE session_id = $1 ORDER BY created_at DESC LIMIT 1', [sessionId]);
    return res.rows[0] || null;
  },

  async findTransferByTxHash(txHash, dbClient = db) {
    const res = await dbClient.query('SELECT * FROM crypto_transfers WHERE LOWER(tx_hash) = LOWER($1) LIMIT 1', [String(txHash || '').trim()]);
    return res.rows[0] || null;
  },
};

module.exports = cryptoPaymentRepository;
