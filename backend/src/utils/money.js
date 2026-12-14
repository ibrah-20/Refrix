/**
 * Exact decimal money helpers. USDT has 6 decimals; amounts are handled as
 * BigInt micro-units (1 USDT = 1_000_000). No floating point for money.
 */
const MICRO = 1000000n;
const AMOUNT_RE = /^\d{1,12}(\.\d{1,6})?$/;

/** Parse a decimal string/number into BigInt micro-units. Throws on invalid input. */
function parseUsdt(value) {
  const s = typeof value === 'number' ? String(value) : value;
  if (typeof s !== 'string' || !AMOUNT_RE.test(s.trim())) {
    throw new Error('INVALID_AMOUNT');
  }
  const [whole, frac = ''] = s.trim().split('.');
  return BigInt(whole) * MICRO + BigInt(frac.padEnd(6, '0'));
}

/** BigInt micro-units -> fixed 6-decimal string, e.g. '4.000000'. Supports negatives. */
function toUsdtString(micro) {
  const neg = micro < 0n;
  const abs = neg ? -micro : micro;
  const s = `${abs / MICRO}.${String(abs % MICRO).padStart(6, '0')}`;
  return neg ? `-${s}` : s;
}

/** Human display: at least 2 decimals, trailing zeros beyond that trimmed. '2.500000' -> '2.50'. */
function formatUsdt(value) {
  if (value === null || value === undefined) return null;
  const micro = typeof value === 'bigint' ? value : parseUsdt(String(value));
  let s = toUsdtString(micro);
  s = s.replace(/0+$/, '');
  const [w, f = ''] = s.split('.');
  return `${w}.${f.padEnd(2, '0')}`;
}

/**
 * Approximate KES (whole shillings) for a USDT amount at a given KES-per-USDT rate.
 * DISPLAY ONLY. Never feed this back into balances.
 */
function usdtToKesApprox(usdtValue, kesPerUsdt) {
  if (usdtValue === null || usdtValue === undefined || kesPerUsdt === null || kesPerUsdt === undefined) return null;
  const micro = typeof usdtValue === 'bigint' ? usdtValue : parseUsdt(String(usdtValue));
  const rateMicro = parseUsdt(String(kesPerUsdt));
  const kesMicro = (micro * rateMicro) / MICRO; // micro-KES
  const rounded = (kesMicro + MICRO / 2n) / MICRO; // round half up to whole KES
  return Number(rounded);
}

module.exports = { parseUsdt, toUsdtString, formatUsdt, usdtToKesApprox, MICRO };
