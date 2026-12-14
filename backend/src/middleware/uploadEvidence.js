const crypto = require('crypto');

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_BODY_BYTES = 5.5 * 1024 * 1024;

function detectImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mimeType: 'image/png', ext: 'png' };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: 'jpg' };
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mimeType: 'image/webp', ext: 'webp' };
  }
  return null;
}

function parseMultipartBuffer(rawBuffer, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType || '');
  if (!match) {
    const err = new Error('Missing multipart boundary.');
    err.status = 400;
    err.code = 'INVALID_MULTIPART';
    throw err;
  }

  const boundary = match[1] || match[2];
  const boundaryBuf = Buffer.from(`--${boundary}`);
  const fields = {};
  let uploadedFile = null;

  let pos = rawBuffer.indexOf(boundaryBuf);
  while (pos !== -1) {
    const afterBoundary = pos + boundaryBuf.length;
    // End marker: --boundary--
    if (rawBuffer.subarray(afterBoundary, afterBoundary + 2).toString('ascii') === '--') {
      break;
    }

    let partStart = afterBoundary;
    if (rawBuffer[partStart] === 0x0d && rawBuffer[partStart + 1] === 0x0a) {
      partStart += 2;
    } else if (rawBuffer[partStart] === 0x0a) {
      partStart += 1;
    }

    const nextBoundary = rawBuffer.indexOf(boundaryBuf, partStart);
    if (nextBoundary === -1) break;

    // Strip trailing CRLF or LF before next boundary
    let partEnd = nextBoundary;
    if (partEnd >= 2 && rawBuffer[partEnd - 2] === 0x0d && rawBuffer[partEnd - 1] === 0x0a) {
      partEnd -= 2;
    } else if (partEnd >= 1 && rawBuffer[partEnd - 1] === 0x0a) {
      partEnd -= 1;
    }

    const part = rawBuffer.subarray(partStart, partEnd);
    let headerEnd = part.indexOf(Buffer.from('\r\n\r\n'));
    let sepLen = 4;
    if (headerEnd === -1) {
      headerEnd = part.indexOf(Buffer.from('\n\n'));
      sepLen = 2;
    }
    if (headerEnd === -1) {
      pos = nextBoundary;
      continue;
    }

    const headersStr = part.subarray(0, headerEnd).toString('utf8');
    const body = part.subarray(headerEnd + sepLen);
    const dispMatch = /content-disposition:\s*form-data;\s*([^\r\n]+)/i.exec(headersStr);
    if (dispMatch) {
      const nameMatch = /\bname="([^"]+)"/i.exec(dispMatch[1]);
      const fileMatch = /\bfilename="([^"]*)"/i.exec(dispMatch[1]);
      const fieldName = nameMatch ? nameMatch[1] : null;

      if (fieldName && fileMatch) {
        if (['screenshot', 'evidence', 'file'].includes(fieldName) && body.length > 0) {
          if (body.length > MAX_FILE_BYTES) {
            const err = new Error('Screenshot must be 5 MB or smaller.');
            err.status = 400;
            err.code = 'FILE_TOO_LARGE';
            throw err;
          }
          const detected = detectImageType(body);
          if (!detected) {
            const err = new Error('Unsupported screenshot format. Upload a valid PNG, JPEG, or WebP image.');
            err.status = 400;
            err.code = 'INVALID_FILE_TYPE';
            throw err;
          }
          const sha256 = crypto.createHash('sha256').update(body).digest('hex');
          uploadedFile = {
            fieldName,
            originalName: (fileMatch[1] || `evidence.${detected.ext}`).slice(0, 120),
            buffer: Buffer.from(body),
            mimeType: detected.mimeType,
            ext: detected.ext,
            sizeBytes: body.length,
            sha256,
          };
        }
      } else if (fieldName) {
        fields[fieldName] = body.toString('utf8').trim();
      }
    }

    pos = nextBoundary;
  }

  return { fields, uploadedFile };
}

function uploadEvidenceMiddleware(req, res, next) {
  const ct = req.headers['content-type'] || '';
  if (!ct.toLowerCase().includes('multipart/form-data')) {
    return res.status(400).json({
      success: false,
      code: 'MULTIPART_REQUIRED',
      message: 'Payment evidence must be submitted as multipart/form-data with a screenshot image.',
    });
  }

  const chunks = [];
  let total = 0;
  let aborted = false;

  req.on('data', (chunk) => {
    if (aborted) return;
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      aborted = true;
      res.status(413).json({
        success: false,
        code: 'FILE_TOO_LARGE',
        message: 'Upload exceeds the 5 MB maximum file size.',
      });
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });

  req.on('end', () => {
    if (aborted) return;
    try {
      const raw = Buffer.concat(chunks);
      const { fields, uploadedFile } = parseMultipartBuffer(raw, ct);
      req.body = { ...(req.body || {}), ...fields };
      req.uploadedFile = uploadedFile;
      next();
    } catch (err) {
      res.status(err.status || 400).json({
        success: false,
        code: err.code || 'UPLOAD_PARSE_ERROR',
        message: err.message || 'Invalid payment evidence upload.',
      });
    }
  });

  req.on('error', () => {
    if (!aborted) {
      res.status(400).json({ success: false, message: 'Upload stream failed.' });
    }
  });
}

module.exports = {
  uploadEvidenceMiddleware,
  parseMultipartBuffer,
  detectImageType,
  MAX_FILE_BYTES,
};
