const axios = require('axios');
const { parseUsdt, toUsdtString } = require('../utils/money');

const DEFAULT_USDT_TRC20_CONTRACT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const DEFAULT_PLATFORM_DEPOSIT_ADDRESS = 'TDfrDcDQ9jYhJLDM6BKqypeJohnQyRfY26';

const REQUIRED_CHECKLIST_KEYS = [
  'contractVerified',
  'networkVerified',
  'amountVerified',
  'recipientVerified',
  'statusAndConfirmationsVerified',
  'notPreviouslyCredited',
];

function isValidTronTxHash(txHash) {
  if (typeof txHash !== 'string') return { valid: false, normalized: null };
  const trimmed = txHash.trim().replace(/^0x/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(trimmed)) return { valid: false, normalized: null };
  return { valid: true, normalized: trimmed };
}

function getTronExplorerUrl(txHash) {
  const base = (process.env.TRON_EXPLORER_BASE_URL || 'https://tronscan.org/#/transaction').replace(/\/+$/, '');
  const clean = String(txHash || '').trim().toLowerCase();
  return clean ? `${base}/${clean}` : null;
}

function validateVerificationChecklist(checklist) {
  if (!checklist || typeof checklist !== 'object' || Array.isArray(checklist)) {
    return { valid: false, missing: [...REQUIRED_CHECKLIST_KEYS] };
  }
  const missing = REQUIRED_CHECKLIST_KEYS.filter((k) => checklist[k] !== true);
  return { valid: missing.length === 0, missing };
}

function hexTronToBase58Note(addr) {
  return typeof addr === 'string' ? addr.trim() : null;
}

/**
 * Optional automated TRON blockchain lookup via TronGrid API.
 * When TRON_VERIFICATION_ENABLED !== 'true', returns a clean manual-required payload
 * with the explorer URL and expected parameters so automated verification can be
 * enabled later without changing callers.
 */
async function verifyOnChainIfConfigured(
  txHash,
  { expectedContract = DEFAULT_USDT_TRC20_CONTRACT, expectedRecipient, expectedAmount, requiredConfirmations = 19 }
) {
  const { valid, normalized } = isValidTronTxHash(txHash);
  if (!valid) {
    return {
      automatedAvailable: false,
      manualRequired: true,
      error: 'Invalid TRON transaction hash format.',
      explorerUrl: null,
    };
  }

  const explorerUrl = getTronExplorerUrl(normalized);
  const enabled = process.env.TRON_VERIFICATION_ENABLED === 'true';
  const apiUrl = (process.env.TRONGRID_API_URL || 'https://api.trongrid.io').replace(/\/+$/, '');

  if (!enabled) {
    return {
      automatedAvailable: false,
      manualRequired: true,
      explorerUrl,
      message: 'Automated TRON API lookup is not enabled. Verify manually on TronScan and complete the 6-point checklist.',
      expected: {
        network: 'TRC20',
        tokenContract: expectedContract || DEFAULT_USDT_TRC20_CONTRACT,
        recipient: expectedRecipient,
        amount: expectedAmount,
        requiredConfirmations,
      },
    };
  }

  const headers = {};
  if (process.env.TRON_PROVIDER_API_KEY) {
    headers['TRON-PRO-API-KEY'] = process.env.TRON_PROVIDER_API_KEY;
  }

  try {
    const [txRes, infoRes, trc20Res] = await Promise.all([
      axios.post(`${apiUrl}/wallet/gettransactionbyid`, { value: normalized }, { headers, timeout: 10000 }),
      axios.post(`${apiUrl}/wallet/gettransactioninfobyid`, { value: normalized }, { headers, timeout: 10000 }),
      expectedRecipient
        ? axios.get(`${apiUrl}/v1/accounts/${expectedRecipient}/transactions/trc20`, {
            params: { limit: 50, contract_address: expectedContract || DEFAULT_USDT_TRC20_CONTRACT },
            headers,
            timeout: 10000,
          })
        : Promise.resolve({ data: { data: [] } }),
    ]);

    const txData = txRes.data || {};
    const infoData = infoRes.data || {};
    const trc20List = Array.isArray(trc20Res.data?.data) ? trc20Res.data.data : [];
    const matchedTransfer = trc20List.find((item) => String(item.transaction_id || '').toLowerCase() === normalized) || null;

    const contractRet = txData?.ret?.[0]?.contractRet || infoData?.receipt?.result || null;
    const statusSuccess = contractRet === 'SUCCESS';
    const observedRecipient = hexTronToBase58Note(matchedTransfer?.to);
    const observedContract = hexTronToBase58Note(matchedTransfer?.token_info?.address);
    const decimals = Number(matchedTransfer?.token_info?.decimals ?? 6);
    let observedAmount = null;
    if (matchedTransfer?.value !== undefined && decimals === 6) {
      try {
        observedAmount = toUsdtString(BigInt(matchedTransfer.value));
      } catch (_) {}
    }

    const expectedMicro = expectedAmount ? parseUsdt(String(expectedAmount)) : null;
    const observedMicro = observedAmount ? parseUsdt(observedAmount) : null;

    const checks = {
      contractVerified: !!observedContract && observedContract === (expectedContract || DEFAULT_USDT_TRC20_CONTRACT),
      networkVerified: !!matchedTransfer,
      amountVerified: expectedMicro !== null && observedMicro !== null && observedMicro === expectedMicro,
      recipientVerified: !!observedRecipient && observedRecipient === expectedRecipient,
      statusAndConfirmationsVerified: statusSuccess && !!infoData.blockNumber,
    };

    return {
      automatedAvailable: true,
      manualRequired: false,
      explorerUrl,
      verifiedAll: Object.values(checks).every(Boolean),
      checks,
      observed: {
        txHash: normalized,
        contractRet,
        blockNumber: infoData.blockNumber || null,
        tokenContract: observedContract,
        recipient: observedRecipient,
        amount: observedAmount,
        from: matchedTransfer?.from || null,
      },
    };
  } catch (err) {
    return {
      automatedAvailable: false,
      manualRequired: true,
      explorerUrl,
      error: `TRON API query failed: ${err.message}`,
    };
  }
}

module.exports = {
  DEFAULT_USDT_TRC20_CONTRACT,
  DEFAULT_PLATFORM_DEPOSIT_ADDRESS,
  REQUIRED_CHECKLIST_KEYS,
  isValidTronTxHash,
  getTronExplorerUrl,
  validateVerificationChecklist,
  verifyOnChainIfConfigured,
};
