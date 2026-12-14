const axios = require('axios');
const { systemSettingsRepository } = require('../repositories');
const { parseUsdt, toUsdtString, formatUsdt, usdtToKesApprox } = require('../utils/money');
const logger = require('../utils/logger');

/**
 * KES-per-USDT DISPLAY rate service. Rates are fetched server-side from a configurable provider,
 * validated, cached, and persisted (rate + source + timestamp) in system_settings.
 * The rate is used for display only. It never changes balances or recorded transactions.
 *
 * Provider config (env):
 *   FX_RATE_URL              full URL returning JSON (REQUIRED outside demo mode)
 *   FX_RATE_JSON_PATH        dot path to the number in the JSON (default "rates.KES")
 *   FX_RATE_INVERT           "true" if the provider returns USDT-per-KES instead of KES-per-USDT
 *   FX_RATE_API_KEY / FX_RATE_API_KEY_HEADER   optional auth header (e.g. "x-api-key")
 *   FX_RATE_SOURCE_LABEL     label stored/shown as the rate source (default: URL hostname)
 *   FX_RATE_MIN / FX_RATE_MAX   sanity bounds (default 1 .. 10000)
 *   FX_MAX_DEVIATION_PCT     reject a fetched rate deviating more than this % from the last stored rate (default 25)
 *   FX_CACHE_TTL_SECONDS / FX_MAX_STALE_SECONDS   fall back to system_settings values
 *   DEMO_USDT_KES_RATE       static rate, used ONLY when PAYMENTS_MODE=demo and FX_RATE_URL is unset
 */

let memory = null; // { kesPerUsdt, source, fetchedAt:Date, demo }
let inflight = null;

function resetCache() { memory = null; inflight = null; }

function extractPath(obj, path) {
  return path.split('.').reduce((acc, k) => (acc && acc[k] !== undefined ? acc[k] : undefined), obj);
}

function validateRate(raw, { min, max, previous, maxDeviationPct }) {
  const n = typeof raw === 'string' ? Number(raw) : raw;
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) throw new Error('Rate is not a positive number');
  if (n < min || n > max) throw new Error(`Rate ${n} outside sanity bounds ${min}..${max}`);
  const fixed = n.toFixed(6);
  if (previous) {
    const prev = Number(previous);
    const dev = (Math.abs(n - prev) / prev) * 100;
    if (dev > maxDeviationPct) throw new Error(`Rate deviates ${dev.toFixed(1)}% from last stored rate (limit ${maxDeviationPct}%)`);
  }
  return fixed;
}

function bounds() {
  return {
    min: Number(process.env.FX_RATE_MIN || 1),
    max: Number(process.env.FX_RATE_MAX || 10000),
    maxDeviationPct: Number(process.env.FX_MAX_DEVIATION_PCT || 25),
  };
}

async function fetchFromProvider(previous) {
  const url = process.env.FX_RATE_URL;
  const headers = {};
  if (process.env.FX_RATE_API_KEY) headers[process.env.FX_RATE_API_KEY_HEADER || 'x-api-key'] = process.env.FX_RATE_API_KEY;
  const res = await axios.get(url, { headers, timeout: 5000 });
  let raw = extractPath(res.data, process.env.FX_RATE_JSON_PATH || 'rates.KES');
  if (process.env.FX_RATE_INVERT === 'true') {
    const inv = Number(raw);
    raw = inv > 0 ? 1 / inv : NaN;
  }
  const kesPerUsdt = validateRate(raw, { ...bounds(), previous });
  let source = process.env.FX_RATE_SOURCE_LABEL;
  if (!source) { try { source = new URL(url).hostname; } catch (_) { source = 'configured-provider'; } }
  return { kesPerUsdt, source, fetchedAt: new Date(), demo: false };
}

/**
 * @returns {Promise<null | {kesPerUsdt:string, source:string, fetchedAt:string, stale:boolean, demo:boolean}>}
 * null when no usable rate exists. Callers must then show USDT only.
 */
async function getKesRate() {
  const mode = process.env.PAYMENTS_MODE || 'demo';
  let settings = null;
  try { settings = await systemSettingsRepository.getSettings(); } catch (e) { logger.warn(`FX: settings unavailable: ${e.message}`); }
  const ttl = Number(settings?.fx_cache_ttl_seconds ?? process.env.FX_CACHE_TTL_SECONDS ?? 300) * 1000;
  const maxStale = Number(settings?.fx_max_stale_seconds ?? process.env.FX_MAX_STALE_SECONDS ?? 86400) * 1000;

  if (memory && Date.now() - memory.fetchedAt.getTime() < ttl) return shape(memory, false);

  if (!process.env.FX_RATE_URL) {
    if (mode === 'demo' && process.env.DEMO_USDT_KES_RATE) {
      const r = validateRate(process.env.DEMO_USDT_KES_RATE, { ...bounds() });
      return { kesPerUsdt: r, source: 'DEMO static rate (not a market rate)', fetchedAt: new Date().toISOString(), stale: false, demo: true };
    }
    return fromStored(settings, maxStale);
  }

  if (!inflight) {
    inflight = (async () => {
      try {
        const previous = settings?.fx_rate_kes_per_usdt || null;
        const fresh = await fetchFromProvider(previous);
        memory = fresh;
        try {
          await systemSettingsRepository.updateFxRate({
            kesPerUsdt: fresh.kesPerUsdt, source: fresh.source, fetchedAt: fresh.fetchedAt,
            provider: process.env.FX_RATE_SOURCE_LABEL || 'configured', metadata: { url_host: safeHost(process.env.FX_RATE_URL) },
          });
        } catch (e) { logger.warn(`FX: could not persist rate: ${e.message}`); }
        return shape(fresh, false);
      } catch (e) {
        logger.warn(`FX: provider fetch failed: ${e.message}`);
        return fromStored(settings, maxStale);
      } finally { inflight = null; }
    })();
  }
  return inflight;
}

function safeHost(u) { try { return new URL(u).hostname; } catch (_) { return null; } }

function shape(r, stale) {
  return { kesPerUsdt: r.kesPerUsdt, source: r.source, fetchedAt: r.fetchedAt.toISOString(), stale, demo: !!r.demo };
}

function fromStored(settings, maxStaleMs) {
  if (!settings?.fx_rate_kes_per_usdt || !settings.fx_rate_fetched_at) return null;
  const age = Date.now() - new Date(settings.fx_rate_fetched_at).getTime();
  if (age > maxStaleMs) return null;
  return {
    kesPerUsdt: String(settings.fx_rate_kes_per_usdt), source: settings.fx_rate_source || 'stored',
    fetchedAt: new Date(settings.fx_rate_fetched_at).toISOString(), stale: true, demo: false,
  };
}

/** Dual-currency display object. USDT is authoritative; kesApprox is display-only and may be null. */
function describe(usdtValue, fx) {
  if (usdtValue === null || usdtValue === undefined) return null;
  return {
    usdt: formatUsdt(usdtValue),
    kesApprox: fx ? usdtToKesApprox(usdtValue, fx.kesPerUsdt) : null,
  };
}

module.exports = { getKesRate, describe, validateRate, extractPath, resetCache, toUsdtString, parseUsdt };
