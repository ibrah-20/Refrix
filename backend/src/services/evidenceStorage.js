const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const logger = require('../utils/logger');

const LOCAL_BASE_DIR = path.resolve(__dirname, '../../uploads/payment-evidence');
const DEFAULT_BUCKET = process.env.SUPABASE_EVIDENCE_BUCKET || 'payment-evidence';

function getSupabaseStorageConfig() {
  const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';
  const forcedMode = process.env.EVIDENCE_STORAGE_MODE || '';
  if (forcedMode === 'local') return null;
  if (!url || !serviceKey || serviceKey.includes('your_supabase')) return null;
  return { url, serviceKey, bucket: DEFAULT_BUCKET };
}

function sanitizeSegment(seg) {
  return String(seg || '').replace(/[^a-zA-Z0-9_-]/g, '');
}

function buildObjectKey(userId, paymentId, ext) {
  const u = sanitizeSegment(userId) || 'user';
  const p = sanitizeSegment(paymentId) || crypto.randomUUID();
  const cleanExt = ['png', 'jpg', 'webp'].includes(ext) ? ext : 'png';
  return `${u}/${p}/${crypto.randomUUID()}.${cleanExt}`;
}

function resolveSafeLocalPath(objectKey) {
  const resolved = path.resolve(LOCAL_BASE_DIR, objectKey);
  if (!resolved.startsWith(LOCAL_BASE_DIR + path.sep)) {
    throw new Error('INVALID_STORAGE_PATH');
  }
  return resolved;
}

async function ensureSupabaseBucket(cfg) {
  try {
    await axios.post(
      `${cfg.url}/storage/v1/bucket`,
      {
        id: cfg.bucket,
        name: cfg.bucket,
        public: false,
        file_size_limit: 5242880,
        allowed_mime_types: ['image/png', 'image/jpeg', 'image/webp'],
      },
      {
        headers: {
          apikey: cfg.serviceKey,
          Authorization: `Bearer ${cfg.serviceKey}`,
          'Content-Type': 'application/json',
        },
        timeout: 8000,
      }
    );
  } catch (err) {
    // 409 already exists is fine
    if (err.response?.status !== 409) {
      throw err;
    }
  }
}

async function uploadEvidence({ userId, paymentId, buffer, mimeType, ext }) {
  const key = buildObjectKey(userId, paymentId, ext);
  const supa = getSupabaseStorageConfig();

  if (supa) {
    const endpoint = `${supa.url}/storage/v1/object/${supa.bucket}/${key}`;
    const headers = {
      apikey: supa.serviceKey,
      Authorization: `Bearer ${supa.serviceKey}`,
      'Content-Type': mimeType,
      'x-upsert': 'false',
    };
    try {
      await axios.post(endpoint, buffer, { headers, timeout: 15000, maxBodyLength: 6 * 1024 * 1024 });
      return { provider: 'supabase', path: key };
    } catch (err) {
      const msg = String(err.response?.data?.message || err.response?.data?.error || err.message || '');
      if (err.response?.status === 404 || /bucket not found/i.test(msg)) {
        await ensureSupabaseBucket(supa);
        await axios.post(endpoint, buffer, { headers, timeout: 15000, maxBodyLength: 6 * 1024 * 1024 });
        return { provider: 'supabase', path: key };
      }
      logger.error(`Supabase evidence upload error: ${msg}`);
      throw new Error('Failed to store payment evidence in secure storage.');
    }
  }

  const dest = resolveSafeLocalPath(key);
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  await fs.promises.writeFile(dest, buffer, { mode: 0o600 });
  return { provider: 'local', path: key };
}

async function readEvidence({ provider, path: objectKey }) {
  if (provider === 'supabase') {
    const supa = getSupabaseStorageConfig();
    if (!supa) throw new Error('Supabase Storage is not configured.');
    const endpoint = `${supa.url}/storage/v1/object/authenticated/${supa.bucket}/${objectKey}`;
    const res = await axios.get(endpoint, {
      responseType: 'arraybuffer',
      headers: {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
      },
      timeout: 15000,
    });
    return Buffer.from(res.data);
  }

  const localPath = resolveSafeLocalPath(objectKey);
  return fs.promises.readFile(localPath);
}

async function deleteEvidence({ provider, path: objectKey }) {
  try {
    if (provider === 'supabase') {
      const supa = getSupabaseStorageConfig();
      if (!supa) return;
      await axios.delete(`${supa.url}/storage/v1/object/${supa.bucket}`, {
        data: { prefixes: [objectKey] },
        headers: {
          apikey: supa.serviceKey,
          Authorization: `Bearer ${supa.serviceKey}`,
        },
        timeout: 8000,
      });
      return;
    }
    const localPath = resolveSafeLocalPath(objectKey);
    await fs.promises.unlink(localPath);
  } catch (err) {
    logger.warn(`Best-effort evidence cleanup failed for ${objectKey}: ${err.message}`);
  }
}

module.exports = {
  uploadEvidence,
  readEvidence,
  deleteEvidence,
  buildObjectKey,
  resolveSafeLocalPath,
};
