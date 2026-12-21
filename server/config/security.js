import crypto from 'node:crypto';

export const getJwtSecret = () => {
  const secret = (process.env.JWT_SECRET || '').trim();
  if (secret) return secret;
  if (process.env.NODE_ENV === 'test') return 'test-jwt-secret-key-at-least-32-chars';
  throw new Error('JWT_SECRET environment variable is required.');
};

export const sha256 = (value) =>
  crypto.createHash('sha256').update(String(value)).digest('hex');

export const safeHashEqual = (hashA, hashB) => {
  if (!hashA || !hashB || hashA.length !== hashB.length) return false;
  return crypto.timingSafeEqual(Buffer.from(hashA, 'utf8'), Buffer.from(hashB, 'utf8'));
};

const getEncryptionKey = () =>
  crypto.createHash('sha256').update(getJwtSecret()).digest();

export const encryptText = (plain) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
};

export const decryptText = (payload) => {
  const [ivHex, tagHex, encHex] = String(payload || '').split(':');
  if (!ivHex || !tagHex || !encHex) return '';
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(ivHex, 'hex')
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
};

export const getClinicianPortalUrl = () =>
  (
    process.env.CLINICIAN_PORTAL_URL ||
    process.env.FRONTEND_URL ||
    'http://localhost:5173'
  )
    .trim()
    .replace(/\/+$/, '');

export const getPatientPortalUrl = () =>
  (process.env.PATIENT_PORTAL_URL || 'https://resq-client.vercel.app')
    .trim()
    .replace(/\/+$/, '');

export const getCoreApiBaseUrl = () => {
  const configured = (process.env.PATIENT_API_BASE_URL || '').trim();
  const isVercel = Boolean(process.env.VERCEL);
  if (configured && !(isVercel && /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(configured))) {
    return configured.replace(/\/+$/, '');
  }
  return (
    !isVercel && process.env.NODE_ENV === 'development'
      ? 'http://localhost:5001'
      : 'https://resq-client.vercel.app'
  ).replace(/\/+$/, '');
};
