import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { AuthOtp } from '../models/AuthOtp.js';
import { AuthHandoff } from '../models/AuthHandoff.js';
import { DeviceSession } from '../models/DeviceSession.js';
import { getRedisClient } from '../config/redis.js';
import { getFirebaseAdmin } from '../config/firebaseAdmin.js';
import { sendOtpEmail } from '../config/mailer.js';
import {
  getClinicianPortalUrl,
  getJwtSecret,
  safeHashEqual,
  sha256,
} from '../config/security.js';
import { signFileUrl } from '../config/storage.js';
import {
  isTwilioVerifyConfigured,
  sendTwilioPhoneOtp,
  checkTwilioPhoneOtp,
} from '../config/twilio.js';

const memoryOtpCache = new Map();

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_COOLDOWN_MS = 30 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_MAX_RESENDS = 3;
const OTP_LOCK_FIRST_MS = 5 * 60 * 1000;
const OTP_LOCK_REPEAT_MS = 15 * 60 * 1000;
const PW_MAX_ATTEMPTS = 5;
const PW_LOCK_MS = 15 * 60 * 1000;
const HANDOFF_TTL_MS = 60 * 1000;

const parseDeviceName = (ua = '') => {
  const s = String(ua || '');
  const browser = /edg/i.test(s)
    ? 'Edge'
    : /chrome|crios/i.test(s)
      ? 'Chrome'
      : /safari/i.test(s) && !/chrome/i.test(s)
        ? 'Safari'
        : /firefox|fxios/i.test(s)
          ? 'Firefox'
          : 'Browser';
  const os = /android/i.test(s)
    ? 'Android'
    : /iphone|ipad|ipod/i.test(s)
      ? 'iPhone'
      : /mac/i.test(s)
        ? 'Mac'
        : /windows/i.test(s)
          ? 'Windows'
          : /linux/i.test(s)
            ? 'Linux'
            : '';
  return os ? `${browser} on ${os}` : browser;
};

export const signClinicianToken = (user, sessionId = null) =>
  jwt.sign(
    {
      userId: user.id || user._id,
      id: user._id,
      email: user.email,
      role: 'clinician',
      user_type: user.user_type || 'Clinician',
      ...(sessionId ? { sid: sessionId } : {}),
    },
    getJwtSecret(),
    { expiresIn: '7d' }
  );

export const createSessionAndToken = async (req, user) => {
  const sid = `ses_${crypto.randomBytes(8).toString('hex')}`;
  try {
    await DeviceSession.create({
      id: sid,
      doctorEmail: String(user.email || '').toLowerCase().trim(),
      device: parseDeviceName(req?.headers?.['user-agent']),
      approxLocation: String(req?.headers?.['x-vercel-ip-city'] || '').trim(),
      lastSeenAt: new Date(),
    });
  } catch (err) {
    console.warn('Session creation warning:', err.message);
  }
  return signClinicianToken(user, sid);
};

// Helper: Generate cryptographically random 6-digit numeric OTP
export const generateNumericOtp = () => {
  return String(crypto.randomInt(100000, 1000000));
};

export const normalizePhoneNumber = (value) => {
  if (typeof value !== 'string') return null;
  let raw = value.trim().replace(/[\s\-()]/g, '');
  if (!raw) return null;
  if (raw.startsWith('00')) raw = `+${raw.slice(2)}`;
  if (!raw.startsWith('+')) {
    if (raw.startsWith('0') && raw.length >= 10) {
      raw = `+234${raw.slice(1)}`;
    } else if (raw.startsWith('234') && raw.length >= 13) {
      raw = `+${raw}`;
    }
  }
  return /^\+[1-9]\d{6,14}$/.test(raw) ? raw : null;
};

export const findClinicianByPhone = (normalizedPhone) =>
  User.findOne({
    $or: [
      { phone_number: normalizedPhone },
      { phoneNumber: normalizedPhone },
      { 'contact_details.phone_number': normalizedPhone },
    ],
  });

// Helper: Store OTP (durable MongoDB + Redis + memory fallback)
export const storeOtp = async (email, code, purpose = 'auth', { isResend = false } = {}) => {
  const normalized = email.toLowerCase().trim();
  const codeHash = sha256(code);
  const now = Date.now();
  const expiresAt = new Date(now + OTP_TTL_MS);
  const resendAt = new Date(now + OTP_COOLDOWN_MS);

  try {
    const existing = await AuthOtp.findOne({ email: normalized, purpose });
    if (existing) {
      existing.codeHash = codeHash;
      existing.expiresAt = expiresAt;
      existing.resendAt = resendAt;
      existing.resends = isResend ? (existing.resends || 0) + 1 : 0;
      if (!isResend) existing.attempts = 0;
      await existing.save();
    } else {
      await AuthOtp.create({
        email: normalized,
        purpose,
        codeHash,
        attempts: 0,
        resends: isResend ? 1 : 0,
        resendAt,
        expiresAt,
      });
    }
  } catch (e) {
    console.warn('MongoDB OTP store warning:', e.message);
  }

  const redis = getRedisClient();
  if (redis && redis.status === 'ready') {
    try {
      await redis.setex(`resq:otp:${purpose}:${normalized}`, 600, codeHash);
    } catch (e) {
      console.warn('Redis error saving OTP, using Mongo/memory fallback:', e.message);
    }
  }
  memoryOtpCache.set(`${purpose}:${normalized}`, { codeHash, expiresAt: now + OTP_TTL_MS });
};

// Helper: Verify & consume OTP with brute-force protection
export const verifyStoredOtp = async (email, rawCode, purpose = 'auth') => {
  const normalized = email.toLowerCase().trim();
  const submittedHash = sha256(String(rawCode || '').trim());
  const now = new Date();

  const record = await AuthOtp.findOne({ email: normalized, purpose }).catch(() => null);
  if (record) {
    if (record.lockUntil && record.lockUntil > now) {
      return { error: 'locked', until: record.lockUntil.getTime() };
    }
    if (!record.codeHash || !record.expiresAt || record.expiresAt <= now) {
      return { error: 'expired' };
    }
    if (safeHashEqual(record.codeHash, submittedHash)) {
      await AuthOtp.deleteOne({ _id: record._id }).catch(() => {});
      memoryOtpCache.delete(`${purpose}:${normalized}`);
      const redis = getRedisClient();
      if (redis && redis.status === 'ready') {
        await redis.del(`resq:otp:${purpose}:${normalized}`).catch(() => {});
      }
      return { ok: true };
    }

    record.attempts = (record.attempts || 0) + 1;
    if (record.attempts >= OTP_MAX_ATTEMPTS) {
      const lockMs = record.lockCount > 0 ? OTP_LOCK_REPEAT_MS : OTP_LOCK_FIRST_MS;
      record.lockUntil = new Date(Date.now() + lockMs);
      record.lockCount = (record.lockCount || 0) + 1;
      record.attempts = 0;
      record.codeHash = null;
      await record.save().catch(() => {});
      return { error: 'locked', until: record.lockUntil.getTime(), repeat: lockMs === OTP_LOCK_REPEAT_MS };
    }
    await record.save().catch(() => {});
    return { error: 'wrong', left: OTP_MAX_ATTEMPTS - record.attempts };
  }

  // Fallback for Redis / memory-only environments
  const redis = getRedisClient();
  let fallbackHash = null;
  if (redis && redis.status === 'ready') {
    fallbackHash = await redis.get(`resq:otp:${purpose}:${normalized}`).catch(() => null);
  }
  if (!fallbackHash) {
    const cached = memoryOtpCache.get(`${purpose}:${normalized}`);
    if (cached && cached.expiresAt > Date.now()) fallbackHash = cached.codeHash;
  }
  if (!fallbackHash) return { error: 'expired' };
  if (!safeHashEqual(fallbackHash, submittedHash)) return { error: 'wrong', left: 1 };
  memoryOtpCache.delete(`${purpose}:${normalized}`);
  if (redis && redis.status === 'ready') {
    await redis.del(`resq:otp:${purpose}:${normalized}`).catch(() => {});
  }
  return { ok: true };
};

// Helper: Invalidate OTP
const invalidateOtp = async (email, purpose = 'auth') => {
  const normalized = email.toLowerCase().trim();
  await AuthOtp.deleteOne({ email: normalized, purpose }).catch(() => {});
  const redis = getRedisClient();
  if (redis && redis.status === 'ready') {
    await redis.del(`resq:otp:${purpose}:${normalized}`).catch(() => {});
  }
  memoryOtpCache.delete(`${purpose}:${normalized}`);
};

// Helper: Format consistent Clinician user payload
export const formatUserResponse = (user) => {
  if (!user) return null;
  const status = user.practiceStatus || user.practice_status || 'Online';
  const photoUrl = user.photoUrl || user.profile_picture?.url || '';
  const signatureUrl = user.signatureFileId
    ? signFileUrl(user.signatureFileId, { ttlSeconds: 3600 })
    : user.signatureUrl || '';
  return {
    id: user.id || user._id,
    email: user.email,
    user_type: user.user_type || 'Clinician',
    fullname: user.fullname || user.full_name || '',
    full_name: user.full_name || user.fullname || '',
    specialty: user.specialty || 'Consultant Specialist',
    licenseNumber: user.licenseNumber || user.license_number || '',
    license_number: user.license_number || user.licenseNumber || '',
    phoneNumber: user.phoneNumber || user.phone_number || '',
    phone_number: user.phone_number || user.phoneNumber || '',
    practiceName: user.practiceName || user.practice_name || 'ResQ Medical Center',
    practice_name: user.practice_name || user.practiceName || 'ResQ Medical Center',
    practiceAddress: user.practiceAddress || user.practice_address || '',
    practice_address: user.practice_address || user.practiceAddress || '',
    practiceStatus: status,
    practice_status: status,
    isVerified: Boolean(user.isVerified || user.email_verified),
    email_verified: Boolean(user.email_verified || user.isVerified),
    authProvider: user.authProvider || 'local',
    photoUrl: photoUrl || undefined,
    licenceStatus: user.licenceStatus || 'none',
    licenceNote: user.licenceNote || undefined,
    licenceIssuingBody: user.licenceIssuingBody || user.metadata?.licenseIssuingBody || undefined,
    signatureUrl: signatureUrl || undefined,
    termsAcceptedVersion: user.termsAcceptedVersion || undefined,
  };
};

// 1. Register
export const register = async (req, res) => {
  try {
    const {
      fullname,
      email,
      licenseNumber,
      phoneNumber,
      specialty,
      practiceName,
      practiceAddress,
      password,
    } = req.body;

    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required' });
    }

    const normalizedEmail = email.toLowerCase().trim();

    // Check if user already exists
    let user = await User.findOne({ email: normalizedEmail });
    if (user) {
      // STRICT CHECK: Portal is strictly for Clinicians
      if (user.user_type && user.user_type !== 'Clinician') {
        return res.status(403).json({
          success: false,
          message: `Access denied. This portal is exclusively for Clinicians. An account with this email is already registered as a ${user.user_type}.`,
        });
      }

      if (user.isVerified || user.email_verified) {
        return res.status(400).json({
          success: false,
          message: 'An account with this email is already registered as a Clinician. Please sign in.',
        });
      }
    }

    let hashedPassword = '';
    if (password) {
      hashedPassword = await bcrypt.hash(password, 10);
    }

    const effectiveUserType = 'Clinician';
    const nameParts = (fullname || '').trim().split(' ');
    const firstName = nameParts[0] || '';
    const lastName = nameParts.slice(1).join(' ') || '';

    // Save or update user
    if (!user) {
      user = new User({
        id: 'usr_' + Math.random().toString(36).substring(2, 10),
        user_type: effectiveUserType,
        email: normalizedEmail,
        password: hashedPassword,
        fullname: fullname || '',
        full_name: fullname || '',
        licenseNumber: licenseNumber || '',
        license_number: licenseNumber || '',
        phoneNumber: phoneNumber || '',
        phone_number: phoneNumber || '',
        specialty: specialty || 'General Practitioner',
        practiceName: practiceName || '',
        practice_name: practiceName || '',
        practiceAddress: practiceAddress || '',
        practice_address: practiceAddress || '',
        isVerified: false,
        email_verified: false,
        authProvider: 'local',
        personal_details: {
          first_name: firstName,
          last_name: lastName,
          gender: '',
          date_of_birth: '',
        },
        contact_details: {
          email_address: normalizedEmail,
          phone_number: phoneNumber || '',
        },
        location_details: {
          address: practiceAddress || '',
          city: 'Lagos',
          state: 'Lagos',
        },
      });
      await user.save();
    } else {
      user.user_type = 'Clinician';
      user.fullname = fullname || user.fullname || user.full_name;
      user.full_name = fullname || user.full_name || user.fullname;
      user.licenseNumber = licenseNumber || user.licenseNumber || user.license_number;
      user.license_number = licenseNumber || user.license_number || user.licenseNumber;
      user.phoneNumber = phoneNumber || user.phoneNumber || user.phone_number;
      user.phone_number = phoneNumber || user.phone_number || user.phoneNumber;
      user.specialty = specialty || user.specialty;
      user.practiceName = practiceName || user.practiceName || user.practice_name;
      user.practice_name = practiceName || user.practice_name || user.practiceName;
      user.practiceAddress = practiceAddress || user.practiceAddress || user.practice_address;
      user.practice_address = practiceAddress || user.practice_address || user.practiceAddress;
      if (hashedPassword) user.password = hashedPassword;
      await user.save();
    }

    // Generate and dispatch 6-digit OTP
    const otpCode = generateNumericOtp();
    await storeOtp(normalizedEmail, otpCode);
    await sendOtpEmail(normalizedEmail, otpCode, {
      name: fullname || user?.full_name || '',
      purpose: 'auth',
    });

    res.status(200).json({
      success: true,
      message: 'Verification code sent to your email',
      email: normalizedEmail,
    });
  } catch (error) {
    console.error('Registration controller error:', error);
    res.status(500).json({ success: false, message: error.message || 'Registration failed' });
  }
};

// 2. Verify Code
export const verifyCode = async (req, res) => {
  try {
    const { email, code } = req.body;

    if (!email || !code) {
      return res.status(400).json({ success: false, message: 'Email and code are required' });
    }

    const normalizedEmail = email.toLowerCase().trim();

    // Check user_type if user exists
    let user = await User.findOne({ email: normalizedEmail });
    if (user && user.user_type && user.user_type !== 'Clinician') {
      return res.status(403).json({
        success: false,
        message: `Access denied. This portal is exclusively for Clinicians. Your account is registered as a ${user.user_type}.`,
      });
    }

    const check = await verifyStoredOtp(normalizedEmail, code, 'auth');
    if (check.error === 'locked') {
      return res.status(429).json({
        success: false,
        error: 'locked',
        until: check.until,
        message: 'Too many wrong codes. Please try again later.',
      });
    }
    if (!check.ok) {
      return res.status(400).json({
        success: false,
        error: check.error,
        left: check.left,
        message: "Couldn't verify your email. Click below to resend the link.",
      });
    }

    // Update user status
    if (user) {
      user.user_type = 'Clinician';
      user.isVerified = true;
      user.email_verified = true;
      await user.save();
    } else {
      user = await User.create({
        id: 'usr_' + Math.random().toString(36).substring(2, 10),
        email: normalizedEmail,
        user_type: 'Clinician',
        isVerified: true,
        email_verified: true,
      });
    }

    await invalidateOtp(normalizedEmail, 'auth');

    const token = await createSessionAndToken(req, user);

    res.status(200).json({
      success: true,
      message: 'Email verified successfully',
      token,
      user: formatUserResponse(user),
    });
  } catch (error) {
    console.error('Verify code controller error:', error);
    res.status(500).json({ success: false, message: error.message || 'Verification failed' });
  }
};

// 3. Resend Code
export const resendCode = async (req, res) => {
  try {
    const { email, purpose = 'auth' } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required' });
    }

    const safePurpose = purpose === 'reset' ? 'reset' : 'auth';
    const normalizedEmail = email.toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail });
    if (user && user.user_type && user.user_type !== 'Clinician') {
      return res.status(403).json({
        success: false,
        message: `Access denied. This portal is exclusively for Clinicians. Your account is registered as a ${user.user_type}.`,
      });
    }

    const existingOtp = await AuthOtp.findOne({ email: normalizedEmail, purpose: safePurpose }).catch(() => null);
    const now = Date.now();
    if (existingOtp?.lockUntil && existingOtp.lockUntil.getTime() > now) {
      return res.status(429).json({
        success: false,
        error: 'locked',
        until: existingOtp.lockUntil.getTime(),
        message: 'Too many attempts. Please wait before requesting a new code.',
      });
    }
    if (existingOtp?.resendAt && existingOtp.resendAt.getTime() > now) {
      return res.status(429).json({
        success: false,
        error: 'cooldown',
        until: existingOtp.resendAt.getTime(),
        message: 'Please wait before requesting another code.',
      });
    }
    if ((existingOtp?.resends || 0) >= OTP_MAX_RESENDS) {
      return res.status(429).json({
        success: false,
        error: 'resends',
        message: 'You have used all your resends. Please try again later.',
      });
    }

    const otpCode = generateNumericOtp();

    await storeOtp(normalizedEmail, otpCode, safePurpose, { isResend: true });
    if (safePurpose !== 'reset' || (user && (user.isVerified || user.email_verified))) {
      await sendOtpEmail(normalizedEmail, otpCode, {
        name: user?.full_name || user?.fullname || '',
        purpose: safePurpose,
      });
    }

    res.status(200).json({
      success: true,
      message: 'New verification code sent',
      email: normalizedEmail,
      resendAt: Date.now() + OTP_COOLDOWN_MS,
      resendsLeft: Math.max(0, OTP_MAX_RESENDS - ((existingOtp?.resends || 0) + 1)),
    });
  } catch (error) {
    console.error('Resend code controller error:', error);
    res.status(500).json({ success: false, message: error.message || 'Resend failed' });
  }
};

// 4. Login
export const login = async (req, res) => {
  try {
    const rawIdentifier = String(req.body?.identifier || req.body?.email || '').trim();
    const { password } = req.body;

    if (!rawIdentifier || !password) {
      return res.status(400).json({ success: false, message: 'Phone number or email and password are required' });
    }

    const isEmailInput = rawIdentifier.includes('@');
    const normalizedPhone = isEmailInput ? null : normalizePhoneNumber(rawIdentifier);
    if (!isEmailInput && !normalizedPhone) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address or phone number.' });
    }
    const normalizedKey = isEmailInput ? rawIdentifier.toLowerCase() : normalizedPhone;

    const now = new Date();
    const pwAttemptRec = await AuthOtp.findOne({ email: normalizedKey, purpose: 'login' }).catch(() => null);
    if (pwAttemptRec?.lockUntil && pwAttemptRec.lockUntil > now) {
      return res.status(429).json({
        success: false,
        error: 'pwlocked',
        until: pwAttemptRec.lockUntil.getTime(),
        message: 'Too many wrong password attempts. Try again later or sign in with a code.',
      });
    }

    const user = isEmailInput
      ? await User.findOne({ email: normalizedKey })
      : await findClinicianByPhone(normalizedPhone);

    if (!user) {
      return res.status(401).json({ success: false, message: 'That phone number, email or password is not right.' });
    }

    // STRICT CHECK: Portal is strictly for Clinicians
    if (user.user_type && user.user_type !== 'Clinician') {
      return res.status(403).json({
        success: false,
        message: `Access denied. This portal is exclusively for Clinicians. Your account is registered as a ${user.user_type}.`,
      });
    }

    if (!user.password) {
      return res.status(401).json({
        success: false,
        message: 'This account does not have a password yet. Sign in with a code, Google, or reset your password.',
      });
    }

    const isCorrect = await bcrypt.compare(password, user.password);
    if (!isCorrect) {
      const nextAttempts = (pwAttemptRec?.attempts || 0) + 1;
      const locked = nextAttempts >= PW_MAX_ATTEMPTS;
      const lockUntil = locked ? new Date(Date.now() + PW_LOCK_MS) : null;
      await AuthOtp.findOneAndUpdate(
        { email: normalizedKey, purpose: 'login' },
        {
          $set: {
            attempts: locked ? 0 : nextAttempts,
            lockUntil,
            expiresAt: new Date(Date.now() + PW_LOCK_MS),
          },
        },
        { upsert: true }
      ).catch(() => {});

      if (locked) {
        return res.status(429).json({
          success: false,
          error: 'pwlocked',
          until: lockUntil.getTime(),
          message: 'Too many wrong password attempts. Password sign-in is paused for 15 minutes.',
        });
      }

      return res.status(401).json({
        success: false,
        left: PW_MAX_ATTEMPTS - nextAttempts,
        message: 'That phone number, email or password is not right.',
      });
    }

    if (pwAttemptRec) {
      await AuthOtp.deleteOne({ _id: pwAttemptRec._id }).catch(() => {});
    }

    const isVerified = user.isVerified || user.email_verified;
    if (!isVerified && isEmailInput) {
      const otpCode = generateNumericOtp();
      await storeOtp(user.email, otpCode, 'auth');
      await sendOtpEmail(user.email, otpCode, {
        name: user.full_name || user.fullname || '',
        purpose: 'auth',
      });

      return res.status(200).json({
        success: true,
        requiresVerification: true,
        email: user.email,
        message: 'Please enter verification code sent to your email',
      });
    }

    const token = await createSessionAndToken(req, user);

    res.status(200).json({
      success: true,
      requiresVerification: false,
      token,
      user: formatUserResponse(user),
    });
  } catch (error) {
    console.error('Login controller error:', error);
    res.status(500).json({ success: false, message: error.message || 'Login failed' });
  }
};

// 5. Google Auth Sync (Verifies Firebase ID Token when Firebase Admin is active)
export const googleAuth = async (req, res) => {
  try {
    const { email, fullname, idToken } = req.body;

    const admin = getFirebaseAdmin();
    const firebaseApps = admin?.apps || admin?.default?.apps || [];
    let verifiedEmail = email ? email.toLowerCase().trim() : '';
    let verifiedName = fullname || '';

    if (firebaseApps.length > 0) {
      if (!idToken) {
        return res.status(401).json({ success: false, message: 'Google ID token is required.' });
      }
      const decoded = await admin.auth().verifyIdToken(idToken);
      if (!decoded?.email || decoded.email_verified === false) {
        return res.status(401).json({ success: false, message: 'Verified Google email is required.' });
      }
      if (verifiedEmail && decoded.email.toLowerCase().trim() !== verifiedEmail) {
        return res.status(401).json({ success: false, message: 'Google token email mismatch.' });
      }
      verifiedEmail = decoded.email.toLowerCase().trim();
      verifiedName = decoded.name || verifiedName;
    }

    if (!verifiedEmail) {
      return res.status(400).json({ success: false, message: 'Email is required' });
    }

    let user = await User.findOne({ email: verifiedEmail });

    // STRICT CHECK: Portal is strictly for Clinicians
    if (user && user.user_type && user.user_type !== 'Clinician') {
      return res.status(403).json({
        success: false,
        message: `Access denied. This portal is exclusively for Clinicians. Your account is registered as a ${user.user_type}.`,
      });
    }

    if (!user) {
      user = await User.create({
        id: 'usr_' + Math.random().toString(36).substring(2, 10),
        user_type: 'Clinician',
        email: verifiedEmail,
        fullname: verifiedName || 'Google Practitioner',
        full_name: verifiedName || 'Google Practitioner',
        specialty: 'Medical Specialist',
        licenseNumber: '',
        license_number: '',
        practiceName: 'ResQ Network',
        practice_name: 'ResQ Network',
        isVerified: true,
        email_verified: true,
        authProvider: 'google',
      });
    } else {
      user.isVerified = true;
      user.email_verified = true;
      user.user_type = 'Clinician';
      if (verifiedName && !user.fullname && !user.full_name) {
        user.fullname = verifiedName;
        user.full_name = verifiedName;
      }
      await user.save();
    }

    const token = await createSessionAndToken(req, user);

    res.status(200).json({
      success: true,
      token,
      user: formatUserResponse(user),
    });
  } catch (error) {
    console.error('Google auth error:', error);
    res.status(500).json({ success: false, message: error.message || 'Google authentication failed' });
  }
};

// 5b. Send Email OTP (for Clinician passwordless sign-in / sign-up or password reset)
export const sendEmailOtp = async (req, res) => {
  try {
    const { email, purpose = 'auth' } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required' });
    }

    const safePurpose = purpose === 'reset' ? 'reset' : 'auth';
    const normalizedEmail = email.toLowerCase().trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizedEmail)) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address.' });
    }

    const existingOtp = await AuthOtp.findOne({ email: normalizedEmail, purpose: safePurpose }).catch(() => null);
    const now = Date.now();
    if (existingOtp?.lockUntil && existingOtp.lockUntil.getTime() > now) {
      return res.status(429).json({
        success: false,
        error: 'locked',
        until: existingOtp.lockUntil.getTime(),
        message: 'Too many wrong codes. Please try again later.',
      });
    }

    const user = await User.findOne({ email: normalizedEmail });
    if (user && user.user_type && user.user_type !== 'Clinician') {
      return res.status(403).json({
        success: false,
        message: `Access denied. This portal is exclusively for Clinicians. Your account is registered as a ${user.user_type}.`,
      });
    }

    const otpCode = generateNumericOtp();
    await storeOtp(normalizedEmail, otpCode, safePurpose, { isResend: false });

    // On password reset, only dispatch email if an account exists (avoid enumeration)
    if (safePurpose !== 'reset' || user) {
      await sendOtpEmail(normalizedEmail, otpCode, {
        name: user?.full_name || user?.fullname || '',
        purpose: safePurpose,
      });
    }

    res.status(200).json({
      success: true,
      email: normalizedEmail,
      resendAt: Date.now() + OTP_COOLDOWN_MS,
      resendsLeft: OTP_MAX_RESENDS,
      message: 'Verification code sent.',
    });
  } catch (error) {
    console.error('sendEmailOtp error:', error);
    res.status(500).json({ success: false, message: error.message || 'Failed to send verification code.' });
  }
};

// 5c. Verify Email OTP (for Clinician passwordless sign-in / sign-up or password reset)
export const verifyEmailOtp = async (req, res) => {
  try {
    const { email, code, purpose = 'auth' } = req.body;
    if (!email || !code) {
      return res.status(400).json({ success: false, message: 'Email and verification code are required.' });
    }

    const safePurpose = purpose === 'reset' ? 'reset' : 'auth';
    const normalizedEmail = email.toLowerCase().trim();

    const user = await User.findOne({ email: normalizedEmail });
    if (user && user.user_type && user.user_type !== 'Clinician') {
      return res.status(403).json({
        success: false,
        message: `Access denied. This portal is exclusively for Clinicians. Your account is registered as a ${user.user_type}.`,
      });
    }

    const check = await verifyStoredOtp(normalizedEmail, code, safePurpose);
    if (check.error === 'locked') {
      return res.status(429).json({
        success: false,
        error: 'locked',
        until: check.until,
        repeat: check.repeat,
        message: 'Too many wrong codes. Please try again later.',
      });
    }
    if (!check.ok) {
      return res.status(400).json({
        success: false,
        error: check.error,
        left: check.left,
        message: check.error === 'expired' ? 'That code has expired. Send a new code.' : 'That code is not right.',
      });
    }

    if (safePurpose === 'reset') {
      if (!user) {
        const setupToken = jwt.sign(
          { purpose: 'clinician_setup', email: normalizedEmail },
          getJwtSecret(),
          { expiresIn: '20m' }
        );
        return res.status(200).json({
          success: true,
          needsSetup: true,
          setupToken,
          email: normalizedEmail,
        });
      }
      const resetToken = jwt.sign(
        { purpose: 'password_reset', email: normalizedEmail, userId: user.id || user._id },
        getJwtSecret(),
        { expiresIn: '10m' }
      );
      return res.status(200).json({
        success: true,
        resetToken,
        email: normalizedEmail,
      });
    }

    const hasProfileName = Boolean(user && (user.fullname || user.full_name));
    if (user && hasProfileName) {
      user.user_type = 'Clinician';
      user.isVerified = true;
      user.email_verified = true;
      await user.save();

      const token = await createSessionAndToken(req, user);
      return res.status(200).json({
        success: true,
        needsSetup: false,
        token,
        user: formatUserResponse(user),
      });
    }

    const setupToken = jwt.sign(
      { purpose: 'clinician_setup', email: normalizedEmail },
      getJwtSecret(),
      { expiresIn: '20m' }
    );
    return res.status(200).json({
      success: true,
      needsSetup: true,
      setupToken,
      email: normalizedEmail,
    });
  } catch (error) {
    console.error('verifyEmailOtp error:', error);
    res.status(500).json({ success: false, message: error.message || 'Verification failed.' });
  }
};

// 5c-2. Send Phone OTP via Twilio Verify v2 SMS (for Clinician passwordless sign-in / sign-up or reset)
export const sendPhoneOtp = async (req, res) => {
  try {
    const rawPhone = String(req.body?.phoneNumber || req.body?.destination || '').trim();
    const purpose = req.body?.purpose === 'reset' ? 'reset' : 'auth';
    const isResend = Boolean(req.body?.isResend);

    if (!rawPhone) {
      return res.status(400).json({ success: false, message: 'Phone number is required.' });
    }

    const normalizedPhone = normalizePhoneNumber(rawPhone);
    if (!normalizedPhone) {
      return res.status(400).json({ success: false, message: 'Enter a valid phone number including country code.' });
    }

    const existingOtp = await AuthOtp.findOne({ email: normalizedPhone, purpose }).catch(() => null);
    const now = Date.now();
    if (existingOtp?.lockUntil && existingOtp.lockUntil.getTime() > now) {
      return res.status(429).json({
        success: false,
        error: 'locked',
        until: existingOtp.lockUntil.getTime(),
        message: 'Too many wrong codes. Please try again later.',
      });
    }

    if (isResend && existingOtp?.resendAt && existingOtp.resendAt.getTime() > now) {
      return res.status(429).json({
        success: false,
        error: 'cooldown',
        until: existingOtp.resendAt.getTime(),
        message: 'Please wait a moment before requesting a new code.',
      });
    }

    if (isResend && (existingOtp?.resends || 0) >= OTP_MAX_RESENDS) {
      return res.status(429).json({
        success: false,
        error: 'resends',
        message: 'You have used all your resends. Please try again later.',
      });
    }

    const user = await findClinicianByPhone(normalizedPhone);
    if (user && user.user_type && user.user_type !== 'Clinician') {
      return res.status(403).json({
        success: false,
        message: `Access denied. This portal is exclusively for Clinicians. Your account is registered as a ${user.user_type}.`,
      });
    }

    const shouldSend = purpose !== 'reset' || Boolean(user);
    if (shouldSend) {
      if (!isTwilioVerifyConfigured()) {
        return res.status(503).json({
          success: false,
          message: 'Phone code delivery is unavailable right now. Please use Continue with email, Google, or Sign in with a password.',
        });
      }
      try {
        await sendTwilioPhoneOtp(normalizedPhone);
      } catch (deliveryError) {
        console.error('sendPhoneOtp Twilio error:', deliveryError.message);
        const status = deliveryError?.status === 429 ? 429 : 503;
        return res.status(status).json({
          success: false,
          message: 'Phone code delivery is unavailable right now. Please use Continue with email, Google, or Sign in with a password.',
        });
      }
    }

    const nextResends = isResend ? (existingOtp?.resends || 0) + 1 : 0;
    const resendAt = new Date(now + OTP_COOLDOWN_MS);
    await AuthOtp.findOneAndUpdate(
      { email: normalizedPhone, purpose },
      {
        $set: {
          codeHash: 'twilio_verify',
          resendAt,
          expiresAt: new Date(now + OTP_TTL_MS),
          resends: nextResends,
          ...(isResend ? {} : { attempts: 0 }),
        },
      },
      { upsert: true, new: true }
    );

    return res.status(200).json({
      success: true,
      phoneNumber: normalizedPhone,
      resendAt: resendAt.getTime(),
      resendsLeft: Math.max(0, OTP_MAX_RESENDS - nextResends),
      message: 'Verification code sent.',
    });
  } catch (error) {
    console.error('sendPhoneOtp error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Failed to send verification code.' });
  }
};

// 5c-3. Verify Phone OTP via Twilio Verify v2 SMS
export const verifyPhoneOtp = async (req, res) => {
  try {
    const rawPhone = String(req.body?.phoneNumber || req.body?.destination || '').trim();
    const rawCode = String(req.body?.code || '').trim();
    const purpose = req.body?.purpose === 'reset' ? 'reset' : 'auth';

    if (!rawPhone || !rawCode) {
      return res.status(400).json({ success: false, message: 'Phone number and verification code are required.' });
    }

    const normalizedPhone = normalizePhoneNumber(rawPhone);
    if (!normalizedPhone) {
      return res.status(400).json({ success: false, message: 'Enter a valid phone number.' });
    }

    const user = await findClinicianByPhone(normalizedPhone);
    if (user && user.user_type && user.user_type !== 'Clinician') {
      return res.status(403).json({
        success: false,
        message: `Access denied. This portal is exclusively for Clinicians. Your account is registered as a ${user.user_type}.`,
      });
    }

    const record = await AuthOtp.findOne({ email: normalizedPhone, purpose });
    const now = new Date();
    if (record?.lockUntil && record.lockUntil > now) {
      return res.status(429).json({
        success: false,
        error: 'locked',
        until: record.lockUntil.getTime(),
        message: 'Too many wrong codes. Please try again later.',
      });
    }

    if (!record || !record.codeHash || !record.expiresAt || record.expiresAt <= now) {
      return res.status(400).json({
        success: false,
        error: 'expired',
        message: 'That code has expired. Send a new code.',
      });
    }

    let twilioResult;
    try {
      twilioResult = await checkTwilioPhoneOtp(normalizedPhone, rawCode);
    } catch (verifyError) {
      console.error('verifyPhoneOtp Twilio error:', verifyError.message);
      const status = verifyError?.status === 429 ? 429 : 503;
      return res.status(status).json({
        success: false,
        message: 'Unable to verify that phone code right now. Please try again.',
      });
    }

    if (twilioResult.expired) {
      record.codeHash = null;
      await record.save().catch(() => {});
      return res.status(400).json({
        success: false,
        error: 'expired',
        message: 'That code has expired. Send a new code.',
      });
    }

    if (!twilioResult.valid) {
      record.attempts = (record.attempts || 0) + 1;
      if (record.attempts >= OTP_MAX_ATTEMPTS) {
        const lockMs = record.lockCount > 0 ? OTP_LOCK_REPEAT_MS : OTP_LOCK_FIRST_MS;
        record.lockUntil = new Date(Date.now() + lockMs);
        record.lockCount = (record.lockCount || 0) + 1;
        record.attempts = 0;
        record.codeHash = null;
        await record.save().catch(() => {});
        return res.status(429).json({
          success: false,
          error: 'locked',
          until: record.lockUntil.getTime(),
          repeat: lockMs === OTP_LOCK_REPEAT_MS,
          message: 'Too many wrong codes. Please try again later.',
        });
      }
      await record.save().catch(() => {});
      return res.status(400).json({
        success: false,
        error: 'wrong',
        left: OTP_MAX_ATTEMPTS - record.attempts,
        message: 'That code is not right.',
      });
    }

    await AuthOtp.deleteOne({ _id: record._id }).catch(() => {});

    if (purpose === 'reset') {
      if (!user) {
        const setupToken = jwt.sign(
          { purpose: 'clinician_setup', channel: 'phone', phoneNumber: normalizedPhone },
          getJwtSecret(),
          { expiresIn: '20m' }
        );
        return res.status(200).json({
          success: true,
          needsSetup: true,
          setupToken,
          phoneNumber: normalizedPhone,
        });
      }
      const resetToken = jwt.sign(
        {
          purpose: 'password_reset',
          channel: 'phone',
          phoneNumber: normalizedPhone,
          email: user.email,
          userId: user.id || user._id,
        },
        getJwtSecret(),
        { expiresIn: '10m' }
      );
      return res.status(200).json({
        success: true,
        resetToken,
        phoneNumber: normalizedPhone,
      });
    }

    const hasProfileName = Boolean(user && (user.fullname || user.full_name));
    if (user && hasProfileName) {
      user.user_type = 'Clinician';
      user.isVerified = true;
      await user.save();

      const token = await createSessionAndToken(req, user);
      return res.status(200).json({
        success: true,
        needsSetup: false,
        token,
        user: formatUserResponse(user),
      });
    }

    const setupToken = jwt.sign(
      { purpose: 'clinician_setup', channel: 'phone', phoneNumber: normalizedPhone },
      getJwtSecret(),
      { expiresIn: '20m' }
    );
    return res.status(200).json({
      success: true,
      needsSetup: true,
      setupToken,
      phoneNumber: normalizedPhone,
    });
  } catch (error) {
    console.error('verifyPhoneOtp error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Verification failed.' });
  }
};

// 5d. Complete Clinician Account Setup after verified OTP
export const completeClinicianSetup = async (req, res) => {
  try {
    const { setupToken, firstName, lastName, email, phoneNumber, licenseNumber, issuingBody, password } = req.body;
    if (!setupToken) {
      return res.status(401).json({ success: false, error: 'regexpired', message: 'Verification timed out. Please start again.' });
    }

    let decoded;
    try {
      decoded = jwt.verify(setupToken, getJwtSecret());
    } catch (_) {
      return res.status(401).json({ success: false, error: 'regexpired', message: 'Your verification timed out. Please verify again.' });
    }

    if (decoded.purpose !== 'clinician_setup' || (!decoded.email && !decoded.phoneNumber)) {
      return res.status(401).json({ success: false, error: 'regexpired', message: 'Invalid setup token.' });
    }

    const isPhoneSetup = decoded.channel === 'phone' || !decoded.email;
    const rawEmail = isPhoneSetup ? String(email || '').trim().toLowerCase() : decoded.email.toLowerCase().trim();
    if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(rawEmail)) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address.' });
    }
    const normalizedEmail = rawEmail;

    const fn = String(firstName || '').replace(/\s+/g, ' ').trim();
    const ln = String(lastName || '').replace(/\s+/g, ' ').trim();
    if (fn.length < 2 || ln.length < 2) {
      return res.status(400).json({ success: false, message: 'First name and last name are required.' });
    }

    const fullname = `${fn} ${ln}`.trim();
    let hashedPassword = '';
    if (password) {
      if (String(password).length < 8 || String(password).length > 128) {
        return res.status(400).json({ success: false, message: 'Password must be 8 to 128 characters.' });
      }
      hashedPassword = await bcrypt.hash(String(password), 10);
    }

    const verifiedPhone = isPhoneSetup ? normalizePhoneNumber(String(decoded.phoneNumber || '')) : '';
    const requestedPhone = !isPhoneSetup && phoneNumber ? normalizePhoneNumber(String(phoneNumber)) || String(phoneNumber).trim() : '';
    const cleanPhone = verifiedPhone || requestedPhone;

    const emailOwner = await User.findOne({ email: normalizedEmail });
    if (emailOwner && emailOwner.user_type && emailOwner.user_type !== 'Clinician') {
      return res.status(403).json({
        success: false,
        message: 'Access denied. This portal is exclusively for Clinicians.',
      });
    }
    if (
      isPhoneSetup &&
      emailOwner &&
      (emailOwner.fullname || emailOwner.full_name) &&
      emailOwner.phone_number !== verifiedPhone &&
      emailOwner.phoneNumber !== verifiedPhone
    ) {
      return res.status(409).json({
        success: false,
        error: 'emailTaken',
        message: 'That email address is already registered to another account.',
      });
    }

    let user = emailOwner || (verifiedPhone ? await findClinicianByPhone(verifiedPhone) : null);
    if (user && user.user_type && user.user_type !== 'Clinician') {
      return res.status(403).json({
        success: false,
        message: 'Access denied. This portal is exclusively for Clinicians.',
      });
    }

    if (cleanPhone && !isPhoneSetup) {
      const phoneOwner = await findClinicianByPhone(cleanPhone);
      if (phoneOwner && String(phoneOwner._id) !== String(user?._id || '')) {
        return res.status(409).json({
          success: false,
          error: 'phoneTaken',
          message: 'That phone number is already registered to another account.',
        });
      }
    }

    const cleanLicense = String(licenseNumber || '').trim().toUpperCase();
    const cleanBody = String(issuingBody || '').trim();

    if (!user) {
      user = await User.create({
        id: 'usr_' + Math.random().toString(36).substring(2, 10),
        user_type: 'Clinician',
        email: normalizedEmail,
        password: hashedPassword,
        fullname,
        full_name: fullname,
        phoneNumber: cleanPhone,
        phone_number: cleanPhone,
        licenseNumber: cleanLicense,
        license_number: cleanLicense,
        specialty: 'General Practitioner',
        practiceName: 'ResQ Network',
        practice_name: 'ResQ Network',
        isVerified: true,
        email_verified: !isPhoneSetup,
        authProvider: 'local',
        personal_details: {
          first_name: fn,
          last_name: ln,
          gender: '',
          date_of_birth: '',
        },
        contact_details: {
          email_address: normalizedEmail,
          phone_number: cleanPhone,
        },
        licenceIssuingBody: cleanBody,
        metadata: cleanBody ? { licenseIssuingBody: cleanBody } : {},
      });
    } else {
      user.user_type = 'Clinician';
      user.email = normalizedEmail;
      user.fullname = fullname;
      user.full_name = fullname;
      if (cleanPhone) {
        user.phoneNumber = cleanPhone;
        user.phone_number = cleanPhone;
      }
      if (cleanLicense) {
        user.licenseNumber = cleanLicense;
        user.license_number = cleanLicense;
      }
      if (cleanBody) {
        user.licenceIssuingBody = cleanBody;
        user.metadata = { ...(user.metadata || {}), licenseIssuingBody: cleanBody };
      }
      if (hashedPassword) user.password = hashedPassword;
      user.isVerified = true;
      if (!isPhoneSetup) user.email_verified = true;
      await user.save();
    }

    const token = await createSessionAndToken(req, user);
    res.status(200).json({
      success: true,
      token,
      user: formatUserResponse(user),
    });
  } catch (error) {
    console.error('completeClinicianSetup error:', error);
    res.status(500).json({ success: false, message: error.message || 'Account setup failed.' });
  }
};

// 5e. Reset Password using verified resetToken
export const resetPassword = async (req, res) => {
  try {
    const { resetToken, newPassword } = req.body;
    if (!resetToken || !newPassword) {
      return res.status(400).json({ success: false, message: 'Reset token and new password are required.' });
    }

    let decoded;
    try {
      decoded = jwt.verify(resetToken, getJwtSecret());
    } catch (_) {
      return res.status(401).json({ success: false, message: 'Reset link timed out. Please verify your code again.' });
    }

    if (decoded.purpose !== 'password_reset' || (!decoded.email && !decoded.phoneNumber)) {
      return res.status(401).json({ success: false, message: 'Invalid reset token.' });
    }

    const pw = String(newPassword);
    if (pw.length < 8 || pw.length > 128) {
      return res.status(400).json({ success: false, message: 'Password must be 8 to 128 characters.' });
    }

    const normalizedEmail = decoded.email ? decoded.email.toLowerCase().trim() : '';
    const user = normalizedEmail
      ? await User.findOne({ email: normalizedEmail })
      : await findClinicianByPhone(normalizePhoneNumber(String(decoded.phoneNumber || '')));
    if (!user || (user.user_type && user.user_type !== 'Clinician')) {
      return res.status(404).json({ success: false, message: 'Clinician account not found.' });
    }

    user.password = await bcrypt.hash(pw, 10);
    user.isVerified = true;
    if (decoded.channel !== 'phone') user.email_verified = true;
    await user.save();

    if (user.email) {
      await AuthOtp.deleteOne({ email: user.email.toLowerCase().trim(), purpose: 'login' }).catch(() => {});
    }
    if (user.phone_number || decoded.phoneNumber) {
      await AuthOtp.deleteOne({
        email: normalizePhoneNumber(user.phone_number || decoded.phoneNumber || ''),
        purpose: 'login',
      }).catch(() => {});
    }

    const token = await createSessionAndToken(req, user);
    res.status(200).json({
      success: true,
      token,
      user: formatUserResponse(user),
    });
  } catch (error) {
    console.error('resetPassword error:', error);
    res.status(500).json({ success: false, message: error.message || 'Failed to reset password.' });
  }
};

// 5f. Create short-lived, single-use cross-origin handoff code
export const createHandoffCode = async (req, res) => {
  try {
    if (!req.user?.email) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }
    if (req.user.user_type && req.user.user_type !== 'Clinician') {
      return res.status(403).json({ success: false, message: 'Clinicians only.' });
    }

    const rawCode = crypto.randomBytes(32).toString('base64url');
    const codeHash = sha256(rawCode);
    const expiresAt = new Date(Date.now() + HANDOFF_TTL_MS);

    await AuthHandoff.create({
      codeHash,
      userId: String(req.user.id || req.user._id),
      email: req.user.email.toLowerCase().trim(),
      usedAt: null,
      expiresAt,
    });

    res.status(200).json({
      success: true,
      code: rawCode,
      expiresIn: 60,
      handoffUrl: `${getClinicianPortalUrl()}/auth/handoff?code=${encodeURIComponent(rawCode)}`,
    });
  } catch (error) {
    console.error('createHandoffCode error:', error);
    res.status(500).json({ success: false, message: 'Could not start secure handoff.' });
  }
};

// 5g. Atomically exchange single-use handoff code for session JWT on target origin
export const exchangeHandoffCode = async (req, res) => {
  try {
    const rawCode = String(req.body?.code || '').trim();
    if (!rawCode) {
      return res.status(400).json({ success: false, message: 'Handoff code is required.' });
    }

    const codeHash = sha256(rawCode);
    const handoff = await AuthHandoff.findOneAndUpdate(
      {
        codeHash,
        usedAt: null,
        expiresAt: { $gt: new Date() },
      },
      { $set: { usedAt: new Date() } },
      { new: true }
    );

    if (!handoff) {
      return res.status(401).json({
        success: false,
        message: 'Sign-in link expired or already used. Please sign in again.',
      });
    }

    const user = await User.findOne({ email: handoff.email.toLowerCase().trim() });
    if (!user) {
      return res.status(404).json({ success: false, message: 'Account not found.' });
    }
    if (user.user_type && user.user_type !== 'Clinician') {
      return res.status(403).json({ success: false, message: 'Access denied. Clinicians only.' });
    }

    const token = await createSessionAndToken(req, user);
    res.status(200).json({
      success: true,
      token,
      user: formatUserResponse(user),
    });
  } catch (error) {
    console.error('exchangeHandoffCode error:', error);
    res.status(500).json({ success: false, message: 'Failed to exchange sign-in code.' });
  }
};

// 6. Get Current User Profile
export const getMe = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }
    res.status(200).json({ success: true, user: formatUserResponse(req.user) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// 7. Update Clinician Profile (Cannot change email)
export const updateProfile = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    const userId = req.user._id || req.user.id;
    const userEmail = req.user.email;

    let user = null;
    if (userId) {
      user = await User.findById(userId);
    }
    if (!user && userEmail) {
      user = await User.findOne({ email: userEmail.toLowerCase().trim() });
    }

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const {
      fullname,
      full_name,
      specialty,
      licenseNumber,
      license_number,
      phoneNumber,
      phone_number,
      practiceName,
      practice_name,
      practiceAddress,
      practice_address,
      practiceStatus,
      practice_status,
    } = req.body;

    // NOTE: Email is strictly locked and cannot be updated
    const resolvedName = fullname !== undefined ? fullname : full_name;
    if (resolvedName !== undefined) {
      user.fullname = String(resolvedName).trim();
      user.full_name = String(resolvedName).trim();
    }

    if (specialty !== undefined) {
      user.specialty = String(specialty).trim();
    }

    const resolvedLicense = licenseNumber !== undefined ? licenseNumber : license_number;
    if (resolvedLicense !== undefined) {
      user.licenseNumber = String(resolvedLicense).trim();
      user.license_number = String(resolvedLicense).trim();
    }

    const resolvedPhone = phoneNumber !== undefined ? phoneNumber : phone_number;
    if (resolvedPhone !== undefined) {
      user.phoneNumber = String(resolvedPhone).trim();
      user.phone_number = String(resolvedPhone).trim();
    }

    const resolvedPractice = practiceName !== undefined ? practiceName : practice_name;
    if (resolvedPractice !== undefined) {
      user.practiceName = String(resolvedPractice).trim();
      user.practice_name = String(resolvedPractice).trim();
    }

    const resolvedAddress = practiceAddress !== undefined ? practiceAddress : practice_address;
    if (resolvedAddress !== undefined) {
      user.practiceAddress = String(resolvedAddress).trim();
      user.practice_address = String(resolvedAddress).trim();
    }

    const resolvedStatus = practiceStatus !== undefined ? practiceStatus : practice_status;
    if (resolvedStatus !== undefined) {
      user.practiceStatus = String(resolvedStatus).trim();
      user.practice_status = String(resolvedStatus).trim();
    }

    await user.save();

    res.status(200).json({
      success: true,
      message: 'Clinician profile updated successfully',
      user: formatUserResponse(user),
    });
  } catch (error) {
    console.error('Update clinician profile error:', error);
    res.status(500).json({ success: false, message: error.message || 'Failed to update profile' });
  }
};
