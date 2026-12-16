const db = require('../db');
const { parseUsdt, toUsdtString } = require('../utils/money');

/**
 * USDT ledger-based accounting (authoritative). Legacy KES rows are excluded
 * (rail NOT IN ('usdt_trc20', 'usdt_bep20') / currency <> 'USDT') but never modified.
 * company revenue = USDT registration fees collected - USDT referral commissions paid.
 */
async function getUsdtCompanyAccounting(dbClient = db) {
  const [coll, comm, wd] = await Promise.all([
    dbClient.query(`SELECT COUNT(*) AS count, COALESCE(SUM(amount),0) AS total,
                           COUNT(*) FILTER (WHERE description ILIKE '%SIMULATED%') AS simulated_count
                    FROM transactions WHERE type='registration' AND status='completed' AND rail IN ('usdt_trc20', 'usdt_bep20')`),
    dbClient.query(`SELECT COALESCE(SUM(amount),0) AS total FROM wallet_transactions
                    WHERE type='referral_reward' AND currency='USDT' AND status='completed'`),
    dbClient.query(`SELECT COALESCE(SUM(source_company_amount),0) AS total FROM withdrawals
                    WHERE currency='USDT' AND status IN ('pending','approved','processing','paid','processed')`),
  ]);
  const collected = parseUsdt(String(coll.rows[0].total));
  const commissions = parseUsdt(String(comm.rows[0].total));
  const withdrawn = parseUsdt(String(wd.rows[0].total));
  const generated = collected > commissions ? collected - commissions : 0n;
  const balance = generated > withdrawn ? generated - withdrawn : 0n;
  return {
    registrationsCount: parseInt(coll.rows[0].count, 10),
    simulatedRegistrations: parseInt(coll.rows[0].simulated_count, 10),
    collected: toUsdtString(collected),
    commissionsPaid: toUsdtString(commissions),
    companyRevenueGenerated: toUsdtString(generated),
    companyRevenueWithdrawn: toUsdtString(withdrawn),
    companyRevenueBalance: toUsdtString(balance),
    companyRevenueBalanceMicro: balance,
  };
}

module.exports = { getUsdtCompanyAccounting };
