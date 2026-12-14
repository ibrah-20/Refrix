/**
 * Normalize an origin/base URL by trimming whitespace and stripping trailing slashes.
 * Prevents CORS mismatches and double-slash links in emails.
 */
function normalizeOrigin(url) {
  if (!url || typeof url !== 'string') return '';
  return url.trim().replace(/\/+$/, '');
}

/**
 * Resolve the canonical frontend base URL for CORS and transactional email links.
 */
function getAppUrl() {
  const configured = normalizeOrigin(process.env.FRONTEND_URL || process.env.NEXT_PUBLIC_APP_URL || '');
  if (configured) return configured;
  return process.env.NODE_ENV === 'production' ? 'https://refrix.com' : 'http://localhost:3000';
}

/**
 * Warn on startup if running in production without FRONTEND_URL explicitly configured.
 */
function warnIfMissingProductionFrontendUrl(logger) {
  if (process.env.NODE_ENV === 'production' && !normalizeOrigin(process.env.FRONTEND_URL || '')) {
    logger.warn(
      '[CONFIG] FRONTEND_URL is not set in production. CORS and email links are falling back to https://refrix.com — set FRONTEND_URL to your Vercel domain.'
    );
  }
}

module.exports = {
  normalizeOrigin,
  getAppUrl,
  warnIfMissingProductionFrontendUrl,
};
