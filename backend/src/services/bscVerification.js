const axios = require('axios');
const { validateBscAddress, isSameBscAddress, toChecksumAddress } = require('../utils/bscAddress');
const { parseUsdt, toUsdtString } = require('../utils/money');
const logger = require('../utils/logger');

const BSC_CHAIN_ID = 56;
const BSC_CHAIN_ID_HEX = '0x38';
const BSC_NETWORK = 'BEP20';
const BSC_USDT_DECIMALS = 18;
const DEFAULT_BSC_USDT_CONTRACT = '0x55d398326f99059fF775485246999027B3197955';
const DEFAULT_BSC_RECEIVING_ADDRESS = '0xc118DF41d3091CE5080D9824A00CE93F10d7f9D9';
const DEFAULT_BSC_RPC_URL = 'https://bsc-dataseed.bnbchain.org';
const FALLBACK_BSC_RPC_URLS = [
  'https://bsc-dataseed1.defibit.io',
  'https://bsc-dataseed1.ninicoin.io',
];
const DEFAULT_BSC_EXPLORER_BASE_URL = 'https://bscscan.com/tx';
const DEFAULT_TRON_EXPLORER_BASE_URL = 'https://tronscan.org/#/transaction';

// keccak256("Transfer(address,address,uint256)")
const TRANSFER_EVENT_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
// decimals() selector
const DECIMALS_CALL_DATA = '0x313ce567';

const REQUIRED_CHECKLIST_KEYS = [
  'contractVerified',
  'networkVerified',
  'amountVerified',
  'recipientVerified',
  'statusAndConfirmationsVerified',
  'notPreviouslyCredited',
];

function isValidBscTxHash(txHash) {
  if (typeof txHash !== 'string') return { valid: false, normalized: null };
  const trimmed = txHash.trim();
  if (!/^0[xX][0-9a-fA-F]{64}$/.test(trimmed)) return { valid: false, normalized: null };
  return { valid: true, normalized: trimmed.toLowerCase() };
}

function getBscExplorerUrl(txHash) {
  const base = (process.env.BSC_EXPLORER_BASE_URL || DEFAULT_BSC_EXPLORER_BASE_URL).replace(/\/+$/, '');
  const clean = String(txHash || '').trim().toLowerCase();
  if (!clean) return null;
  const prefixed = clean.startsWith('0x') ? clean : `0x${clean}`;
  return `${base}/${prefixed}`;
}

function getExplorerUrl(txHash, network = BSC_NETWORK) {
  if (!txHash) return null;
  const clean = String(txHash).trim();
  if (String(network || '').toUpperCase() === 'TRC20' || !clean.startsWith('0x')) {
    const tronBase = (process.env.TRON_EXPLORER_BASE_URL || DEFAULT_TRON_EXPLORER_BASE_URL).replace(/\/+$/, '');
    return `${tronBase}/${clean.replace(/^0x/i, '').toLowerCase()}`;
  }
  return getBscExplorerUrl(clean);
}

function validateVerificationChecklist(checklist) {
  if (!checklist || typeof checklist !== 'object' || Array.isArray(checklist)) {
    return { valid: false, missing: [...REQUIRED_CHECKLIST_KEYS] };
  }
  const missing = REQUIRED_CHECKLIST_KEYS.filter((k) => checklist[k] !== true);
  return { valid: missing.length === 0, missing };
}

/**
 * Converts a USDT decimal string (up to 6 decimal places in Refrix settings/ledger)
 * to raw BEP20 base units (18 decimals by default) using exact BigInt arithmetic.
 */
function usdtDecimalToWei(decimalStr, decimals = BSC_USDT_DECIMALS) {
  const micro = parseUsdt(String(decimalStr)); // 10^6 scale
  const dec = Number(decimals);
  if (!Number.isInteger(dec) || dec < 6 || dec > 36) {
    throw new Error('INVALID_TOKEN_DECIMALS');
  }
  return micro * 10n ** BigInt(dec - 6);
}

/**
 * Formats raw BEP20 token units (e.g. 18 decimals) as a clean decimal string.
 */
function weiToUsdtDecimal(rawWei, decimals = BSC_USDT_DECIMALS) {
  const value = typeof rawWei === 'bigint' ? rawWei : BigInt(String(rawWei));
  if (value < 0n) throw new Error('NEGATIVE_WEI');
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const frac = String(value % scale).padStart(decimals, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}.00`;
}

/**
 * Converts raw BEP20 wei to a 6-decimal ledger string ONLY if exact to 6 decimals,
 * otherwise returns exact full precision string for audit logging.
 */
function weiToLedgerUsdtOrExact(rawWei, decimals = BSC_USDT_DECIMALS) {
  const value = typeof rawWei === 'bigint' ? rawWei : BigInt(String(rawWei));
  const divisor = 10n ** BigInt(decimals - 6);
  if (value % divisor === 0n) {
    return toUsdtString(value / divisor);
  }
  return weiToUsdtDecimal(value, decimals);
}

function topicToAddress(topic) {
  if (typeof topic !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(topic)) return null;
  const addrHex = '0x' + topic.slice(26);
  try {
    return toChecksumAddress(addrHex);
  } catch (_) {
    return addrHex.toLowerCase();
  }
}

function getRpcEndpoints() {
  const primary = (process.env.BSC_RPC_URL || DEFAULT_BSC_RPC_URL).trim();
  const extra = (process.env.BSC_RPC_FALLBACK_URLS || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);
  const defaults = extra.length ? extra : FALLBACK_BSC_RPC_URLS;
  return Array.from(new Set([primary, ...defaults].filter(Boolean)));
}

let customRpcTransport = null;
const contractDecimalsCache = new Map();

function setRpcTransport(fn) {
  customRpcTransport = typeof fn === 'function' ? fn : null;
}

function resetRpcTransport() {
  customRpcTransport = null;
}

function resetMetadataCache() {
  contractDecimalsCache.clear();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function defaultRpcTransport(endpoint, method, params) {
  const res = await axios.post(
    endpoint,
    { jsonrpc: '2.0', id: 1, method, params },
    {
      headers: { 'Content-Type': 'application/json' },
      timeout: parseInt(process.env.BSC_RPC_TIMEOUT_MS || '8000', 10),
    }
  );
  if (res.data && res.data.error) {
    const err = new Error(res.data.error.message || 'JSON-RPC error');
    err.rpcCode = res.data.error.code;
    throw err;
  }
  return res.data ? res.data.result : null;
}

async function rpcCall(method, params = []) {
  const endpoints = getRpcEndpoints();
  let lastError = null;

  for (const endpoint of endpoints) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (customRpcTransport) {
          return await customRpcTransport(method, params, endpoint);
        }
        return await defaultRpcTransport(endpoint, method, params);
      } catch (err) {
        lastError = err;
        const status = err.response?.status;
        const offlineOrDns = ['ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'ECONNREFUSED'].includes(err.code);
        const retryable = !offlineOrDns && (!status || status === 429 || status >= 500 || err.code === 'ECONNABORTED');
        if (!retryable || attempt === 1) break;
        await sleep(150 * (attempt + 1));
      }
    }
  }

  const outErr = new Error(`BSC RPC unavailable (${method}): ${lastError ? lastError.message : 'unknown error'}`);
  outErr.code = 'RPC_UNAVAILABLE';
  throw outErr;
}

async function verifyTokenContractDecimals(contractAddress, expectedDecimals = BSC_USDT_DECIMALS) {
  const normalized = toChecksumAddress(contractAddress);
  if (contractDecimalsCache.has(normalized)) {
    const cached = contractDecimalsCache.get(normalized);
    return { valid: cached === expectedDecimals, decimals: cached };
  }

  const result = await rpcCall('eth_call', [{ to: normalized, data: DECIMALS_CALL_DATA }, 'latest']);
  if (typeof result !== 'string' || !/^0x[0-9a-fA-F]+$/.test(result)) {
    return { valid: false, decimals: null };
  }
  const decimals = Number(BigInt(result));
  if (Number.isInteger(decimals) && decimals >= 0 && decimals <= 36) {
    contractDecimalsCache.set(normalized, decimals);
  }
  return { valid: decimals === expectedDecimals, decimals };
}

function buildResult({
  automatedAvailable = true,
  manualRequired = false,
  verifiedAll = false,
  failureCode = null,
  message = null,
  chainId = BSC_CHAIN_ID,
  confirmations = 0,
  requiredConfirmations = 15,
  checks = {},
  observed = null,
  explorerUrl = null,
}) {
  return {
    automatedAvailable,
    manualRequired,
    verifiedAll,
    failureCode,
    message,
    network: BSC_NETWORK,
    chainId,
    confirmations,
    requiredConfirmations,
    checks: {
      contractVerified: !!checks.contractVerified,
      networkVerified: !!checks.networkVerified,
      amountVerified: !!checks.amountVerified,
      recipientVerified: !!checks.recipientVerified,
      statusAndConfirmationsVerified: !!checks.statusAndConfirmationsVerified,
    },
    observed,
    explorerUrl,
  };
}

/**
 * Verifies a BNB Smart Chain (BEP20) USDT transfer directly via BSC JSON-RPC.
 * Enforces: Chain ID 56, 18 token decimals, tx receipt status 0x1, exact contract,
 * exact recipient, exact amount (in 10^18 base units), and required confirmation depth.
 */
async function verifyBscUsdtTransfer(
  txHash,
  {
    expectedContract = DEFAULT_BSC_USDT_CONTRACT,
    expectedRecipient,
    expectedAmount,
    requiredConfirmations = parseInt(process.env.BSC_CONFIRMATION_REQUIREMENT || '15', 10),
    expectedDecimals = BSC_USDT_DECIMALS,
  }
) {
  const hashCheck = isValidBscTxHash(txHash);
  if (!hashCheck.valid) {
    return buildResult({
      automatedAvailable: false,
      manualRequired: false,
      verifiedAll: false,
      failureCode: 'INVALID_TXID',
      message: 'Invalid BNB Smart Chain transaction hash. Must start with 0x followed by 64 hex characters.',
      requiredConfirmations,
    });
  }

  const normalizedHash = hashCheck.normalized;
  const explorerUrl = getBscExplorerUrl(normalizedHash);

  const contractCheck = validateBscAddress(expectedContract);
  const recipientCheck = validateBscAddress(expectedRecipient);
  if (!contractCheck.valid || !recipientCheck.valid) {
    return buildResult({
      automatedAvailable: false,
      manualRequired: true,
      verifiedAll: false,
      failureCode: 'MISCONFIGURED_TARGET',
      message: 'Invalid BSC USDT contract or receiving address configuration.',
      requiredConfirmations,
      explorerUrl,
    });
  }

  let expectedWei;
  try {
    expectedWei = usdtDecimalToWei(expectedAmount, expectedDecimals);
  } catch (_) {
    return buildResult({
      automatedAvailable: false,
      manualRequired: true,
      verifiedAll: false,
      failureCode: 'INVALID_EXPECTED_AMOUNT',
      message: 'Invalid expected USDT amount.',
      requiredConfirmations,
      explorerUrl,
    });
  }

  try {
    // 1. Confirm RPC endpoint is BNB Smart Chain Mainnet (chainId 56 / 0x38)
    const chainIdHex = await rpcCall('eth_chainId', []);
    const chainId = typeof chainIdHex === 'string' ? Number(BigInt(chainIdHex)) : null;
    if (chainId !== BSC_CHAIN_ID) {
      return buildResult({
        verifiedAll: false,
        failureCode: 'WRONG_NETWORK',
        message: `Connected RPC reported chainId ${chainId}, expected BNB Smart Chain (${BSC_CHAIN_ID}).`,
        chainId,
        requiredConfirmations,
        explorerUrl,
      });
    }

    // 2. Confirm on-chain token contract decimals === 18
    const decCheck = await verifyTokenContractDecimals(contractCheck.normalized, expectedDecimals);
    if (!decCheck.valid) {
      return buildResult({
        verifiedAll: false,
        failureCode: 'INVALID_TOKEN_DECIMALS',
        message: `Token contract decimals mismatch: expected ${expectedDecimals}, got ${decCheck.decimals}.`,
        chainId,
        requiredConfirmations,
        explorerUrl,
      });
    }

    // 3. Fetch transaction, receipt, and latest block number
    const [txObj, receipt, latestBlockHex] = await Promise.all([
      rpcCall('eth_getTransactionByHash', [normalizedHash]),
      rpcCall('eth_getTransactionReceipt', [normalizedHash]),
      rpcCall('eth_blockNumber', []),
    ]);

    if (!txObj) {
      return buildResult({
        verifiedAll: false,
        failureCode: 'TX_NOT_FOUND',
        message: 'Transaction hash was not found on BNB Smart Chain.',
        chainId,
        requiredConfirmations,
        checks: { networkVerified: true },
        explorerUrl,
      });
    }

    if (!receipt || !receipt.blockNumber) {
      return buildResult({
        verifiedAll: false,
        failureCode: 'TX_PENDING',
        message: 'Transaction is still pending confirmation on BNB Smart Chain.',
        chainId,
        confirmations: 0,
        requiredConfirmations,
        checks: { networkVerified: true },
        observed: {
          txHash: normalizedHash,
          from: txObj.from || null,
          to: txObj.to || null,
          blockNumber: null,
          confirmations: 0,
          status: 'pending',
        },
        explorerUrl,
      });
    }

    const txBlock = Number(BigInt(receipt.blockNumber));
    const latestBlock = typeof latestBlockHex === 'string' ? Number(BigInt(latestBlockHex)) : txBlock;
    const confirmations = Math.max(0, latestBlock - txBlock + 1);

    if (receipt.status !== '0x1') {
      return buildResult({
        verifiedAll: false,
        failureCode: 'TX_FAILED',
        message: 'Transaction reverted / failed on BNB Smart Chain (status != 0x1).',
        chainId,
        confirmations,
        requiredConfirmations,
        checks: { networkVerified: true, statusAndConfirmationsVerified: false },
        observed: {
          txHash: normalizedHash,
          from: receipt.from || txObj.from || null,
          to: receipt.to || txObj.to || null,
          blockNumber: txBlock,
          confirmations,
          status: 'failed',
        },
        explorerUrl,
      });
    }

    // 4. Inspect BEP20 Transfer(address,address,uint256) logs
    const logs = Array.isArray(receipt.logs) ? receipt.logs : [];
    const transferLogs = logs.filter(
      (log) =>
        Array.isArray(log.topics) &&
        log.topics.length >= 3 &&
        String(log.topics[0]).toLowerCase() === TRANSFER_EVENT_TOPIC
    );

    if (transferLogs.length === 0) {
      return buildResult({
        verifiedAll: false,
        failureCode: 'NO_TRANSFER_EVENT',
        message: 'No BEP20 token Transfer event found in this transaction.',
        chainId,
        confirmations,
        requiredConfirmations,
        checks: { networkVerified: true, statusAndConfirmationsVerified: confirmations >= requiredConfirmations },
        observed: {
          txHash: normalizedHash,
          from: receipt.from || txObj.from || null,
          to: receipt.to || txObj.to || null,
          blockNumber: txBlock,
          confirmations,
          status: 'success',
        },
        explorerUrl,
      });
    }

    // Evaluate all Transfer logs, prioritizing exact contract & recipient matches
    const parsedTransfers = transferLogs.map((log) => {
      const logContract = log.address ? String(log.address).toLowerCase() : '';
      const fromAddr = topicToAddress(log.topics[1]);
      const toAddr = topicToAddress(log.topics[2]);
      let rawWei = 0n;
      try {
        rawWei = log.data && log.data !== '0x' ? BigInt(log.data) : 0n;
      } catch (_) {
        rawWei = 0n;
      }
      return {
        contract: logContract,
        from: fromAddr,
        to: toAddr,
        rawWei,
        contractMatch: isSameBscAddress(logContract, contractCheck.normalized),
        recipientMatch: !!toAddr && isSameBscAddress(toAddr, recipientCheck.normalized),
        amountMatch: rawWei === expectedWei,
      };
    });

    const exactMatch = parsedTransfers.find((t) => t.contractMatch && t.recipientMatch && t.amountMatch);
    const bestCandidate =
      exactMatch ||
      parsedTransfers.find((t) => t.contractMatch && t.recipientMatch) ||
      parsedTransfers.find((t) => t.contractMatch) ||
      parsedTransfers.find((t) => t.recipientMatch) ||
      parsedTransfers[0];

    const confirmationsMet = confirmations >= requiredConfirmations;
    const checks = {
      contractVerified: bestCandidate.contractMatch,
      recipientVerified: bestCandidate.recipientMatch,
      amountVerified: bestCandidate.amountMatch,
      networkVerified: true,
      statusAndConfirmationsVerified: confirmationsMet,
    };

    const observed = {
      txHash: normalizedHash,
      from: bestCandidate.from,
      to: bestCandidate.to,
      tokenContract: bestCandidate.contract ? toChecksumAddress(bestCandidate.contract) : null,
      rawAmountWei: bestCandidate.rawWei.toString(),
      amountUsdt: weiToLedgerUsdtOrExact(bestCandidate.rawWei, expectedDecimals),
      decimals: expectedDecimals,
      blockNumber: txBlock,
      confirmations,
      status: 'success',
      underpaid: bestCandidate.rawWei < expectedWei,
      overpaid: bestCandidate.rawWei > expectedWei,
    };

    let failureCode = null;
    let message = 'BNB Smart Chain USDT (BEP20) transfer verified on-chain.';
    if (!bestCandidate.contractMatch) {
      failureCode = 'WRONG_TOKEN_CONTRACT';
      message = `Wrong token contract (${observed.tokenContract}). Expected BSC USDT (${contractCheck.normalized}).`;
    } else if (!bestCandidate.recipientMatch) {
      failureCode = 'WRONG_RECIPIENT';
      message = `Transfer recipient (${observed.to}) does not match expected address (${recipientCheck.normalized}).`;
    } else if (!bestCandidate.amountMatch) {
      failureCode = 'AMOUNT_MISMATCH';
      message = bestCandidate.rawWei < expectedWei
        ? `Received ${observed.amountUsdt} USDT net, which is less than the required ${expectedAmount} USDT net received. Exchanges such as Binance may deduct a withdrawal fee from the amount you enter — Refrix must receive the full ${expectedAmount} USDT net.`
        : `Received ${observed.amountUsdt} USDT net, which exceeds the required ${expectedAmount} USDT net received.`;
    } else if (!confirmationsMet) {
      failureCode = 'INSUFFICIENT_CONFIRMATIONS';
      message = `Transaction has ${confirmations}/${requiredConfirmations} BSC block confirmations.`;
    }

    return buildResult({
      automatedAvailable: true,
      manualRequired: false,
      verifiedAll: !failureCode,
      failureCode,
      message,
      chainId,
      confirmations,
      requiredConfirmations,
      checks,
      observed,
      explorerUrl,
    });
  } catch (err) {
    logger.warn(`BSC RPC verification error for ${normalizedHash}: ${err.message}`);
    return buildResult({
      automatedAvailable: false,
      manualRequired: true,
      verifiedAll: false,
      failureCode: err.code || 'RPC_UNAVAILABLE',
      message: `BSC RPC verification unavailable (${err.message}). Verify manually on BscScan.`,
      requiredConfirmations,
      explorerUrl,
    });
  }
}

module.exports = {
  BSC_CHAIN_ID,
  BSC_CHAIN_ID_HEX,
  BSC_NETWORK,
  BSC_USDT_DECIMALS,
  DEFAULT_BSC_USDT_CONTRACT,
  DEFAULT_BSC_RECEIVING_ADDRESS,
  DEFAULT_BSC_RPC_URL,
  DEFAULT_BSC_EXPLORER_BASE_URL,
  TRANSFER_EVENT_TOPIC,
  REQUIRED_CHECKLIST_KEYS,
  isValidBscTxHash,
  getBscExplorerUrl,
  getExplorerUrl,
  validateVerificationChecklist,
  usdtDecimalToWei,
  weiToUsdtDecimal,
  weiToLedgerUsdtOrExact,
  verifyTokenContractDecimals,
  verifyBscUsdtTransfer,
  rpcCall,
  setRpcTransport,
  resetRpcTransport,
  resetMetadataCache,
};
