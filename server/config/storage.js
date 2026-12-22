import crypto from 'node:crypto';
import { v2 as cloudinary } from 'cloudinary';
import { StoredFile } from '../models/StoredFile.js';
import { getJwtSecret, safeHashEqual } from './security.js';

let cloudinaryReady = false;
const ensureCloudinary = () => {
  if (cloudinaryReady) return true;
  const cloud_name = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const api_key = (process.env.CLOUDINARY_API_KEY || '').trim();
  const api_secret = (process.env.CLOUDINARY_API_SECRET || '').trim();
  if (!cloud_name || !api_key || !api_secret) return false;
  cloudinary.config({ cloud_name, api_key, api_secret, secure: true });
  cloudinaryReady = true;
  return true;
};

/**
 * Inspects file magic bytes to prevent renamed/spoofed uploads.
 */
export const sniffBufferMime = (buf) => {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null;
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) {
    return 'application/pdf';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
};

export const signFileUrl = (fileId, { ttlSeconds = 600, basePath = '/api/files' } = {}) => {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`${fileId}:${exp}`)
    .digest('hex');
  return `${basePath}/${encodeURIComponent(fileId)}?exp=${exp}&sig=${sig}`;
};

export const verifyFileSignature = (fileId, exp, sig) => {
  const expNum = Number(exp);
  if (!Number.isFinite(expNum) || expNum < Math.floor(Date.now() / 1000)) return false;
  const expected = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`${fileId}:${expNum}`)
    .digest('hex');
  return safeHashEqual(expected, String(sig || ''));
};

export const savePrivateFile = async ({
  ownerEmail,
  kind,
  filename,
  mime,
  buffer,
  isPublic = false,
}) => {
  const prefix =
    kind === 'attachment'
      ? 'att'
      : kind === 'licence'
        ? 'lic'
        : kind === 'signature'
          ? 'sig'
          : kind === 'photo'
            ? 'pht'
            : 'fil';
  const fileId = `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
  await StoredFile.create({
    fileId,
    ownerEmail: String(ownerEmail || '').toLowerCase().trim(),
    kind,
    filename: String(filename || 'file').slice(0, 160),
    mime,
    size: buffer.length,
    data: buffer,
    isPublic,
  });
  return { fileId, size: buffer.length, mime };
};

export const uploadImagePublicly = async ({
  ownerEmail,
  kind,
  filename,
  mime,
  buffer,
}) => {
  if (ensureCloudinary()) {
    try {
      const result = await new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            folder: `resq/clinicians/${kind}`,
            resource_type: 'image',
            overwrite: true,
          },
          (err, res) => (err ? reject(err) : resolve(res))
        );
        stream.end(buffer);
      });
      if (result?.secure_url) {
        return { url: result.secure_url, fileId: result.public_id || '' };
      }
    } catch (err) {
      console.warn(`Cloudinary upload fallback for ${kind}:`, err.message);
    }
  }
  const saved = await savePrivateFile({
    ownerEmail,
    kind,
    filename,
    mime,
    buffer,
    isPublic: true,
  });
  return {
    url: `/api/files/public/${encodeURIComponent(saved.fileId)}`,
    fileId: saved.fileId,
  };
};
