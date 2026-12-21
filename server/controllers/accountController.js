import bcrypt from 'bcryptjs';
import { User } from '../models/User.js';
import { AuthOtp } from '../models/AuthOtp.js';
import { DeviceSession } from '../models/DeviceSession.js';
import { StoredFile } from '../models/StoredFile.js';
import { sendOtpEmail, sendPlainNotificationEmail } from '../config/mailer.js';
import {
  isTwilioVerifyConfigured,
  sendTwilioPhoneOtp,
  checkTwilioPhoneOtp,
} from '../config/twilio.js';
import { sniffBufferMime, uploadImagePublicly } from '../config/storage.js';
import {
  findClinicianByPhone,
  formatUserResponse,
  generateNumericOtp,
  normalizePhoneNumber,
  storeOtp,
  verifyStoredOtp,
} from './authController.js';

const OTP_COOLDOWN_MS = 30 * 1000;
const OTP_MAX_RESENDS = 3;
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_LOCK_FIRST_MS = 5 * 60 * 1000;
const OTP_LOCK_REPEAT_MS = 15 * 60 * 1000;

/* ───────────────────── Device sessions ───────────────────── */

export const getSessions = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const list = await DeviceSession.find({ doctorEmail: email, revokedAt: null })
      .sort({ lastSeenAt: -1 })
      .lean();
    const sessions = list.map((s) => ({
      id: s.id,
      device: s.device || 'Browser',
      createdAt: (s.createdAt || new Date()).toISOString(),
      lastSeenAt: (s.lastSeenAt || s.updatedAt || new Date()).toISOString(),
      current: Boolean(req.sessionId && s.id === req.sessionId),
      ...(s.approxLocation ? { approxLocation: s.approxLocation } : {}),
    }));
    if (sessions.length === 0) {
      sessions.push({
        id: req.sessionId || 'ses_current',
        device: 'This browser',
        createdAt: new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
        current: true,
      });
    }
    return res.status(200).json({ success: true, sessions });
  } catch (error) {
    console.error('getSessions error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load sessions.' });
  }
};

export const deleteSession = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const id = String(req.params.id || '').trim();
    const updated = await DeviceSession.findOneAndUpdate(
      { id, doctorEmail: email, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      { new: true }
    );
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Session not found' });
    }
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('deleteSession error:', error);
    return res.status(500).json({ success: false, message: 'Failed to revoke session.' });
  }
};

export const logoutCurrentSession = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    if (req.sessionId) {
      await DeviceSession.updateOne(
        { id: req.sessionId, doctorEmail: email },
        { $set: { revokedAt: new Date() } }
      ).catch(() => {});
    }
    return res.status(200).json({ success: true });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to sign out.' });
  }
};

export const logoutOtherSessions = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const query = {
      doctorEmail: email,
      revokedAt: null,
      ...(req.sessionId ? { id: { $ne: req.sessionId } } : {}),
    };
    const result = await DeviceSession.updateMany(query, { $set: { revokedAt: new Date() } });
    return res.status(200).json({ success: true, revoked: result.modifiedCount || 0 });
  } catch (error) {
    console.error('logoutOtherSessions error:', error);
    return res.status(500).json({ success: false, message: 'Failed to sign out other devices.' });
  }
};

/* ───────────────────── Contact change (phone / email) ───────────────────── */

export const sendContactCode = async (req, res) => {
  try {
    const { channel, value, isResend = false } = req.body || {};
    if (channel !== 'phone' && channel !== 'email') {
      return res.status(400).json({ success: false, message: 'Choose phone or email.' });
    }
    const user = await User.findById(req.user?._id).catch(() => null)
      || await User.findOne({ email: String(req.user?.email || '').toLowerCase().trim() });
    if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

    let dest = '';
    if (channel === 'email') {
      dest = String(value || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(dest)) {
        return res.status(400).json({ success: false, message: 'Enter a valid email address.' });
      }
      if (dest === String(user.email || '').toLowerCase().trim()) {
        return res.status(400).json({ success: false, message: 'That is already your email.' });
      }
      const existing = await User.findOne({ email: dest });
      if (existing && String(existing._id) !== String(user._id)) {
        return res.status(409).json({
          success: false,
          error: 'emailTaken',
          message: 'Another account already uses that email.',
        });
      }
    } else {
      dest = normalizePhoneNumber(String(value || '')) || '';
      if (!dest) {
        return res.status(400).json({ success: false, message: 'Enter a valid phone number.' });
      }
      const currentPhone = user.phoneNumber || user.phone_number || '';
      if (currentPhone && normalizePhoneNumber(currentPhone) === dest) {
        return res.status(400).json({ success: false, message: 'That is already your phone number.' });
      }
      const existing = await findClinicianByPhone(dest);
      if (existing && String(existing._id) !== String(user._id)) {
        return res.status(409).json({
          success: false,
          error: 'phoneTaken',
          message: 'Another account already uses that phone number.',
        });
      }
    }

    const key = `contact:${String(user._id)}:${dest}`;
    const existingOtp = await AuthOtp.findOne({ email: key, purpose: 'contact' }).catch(() => null);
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
        message: 'Wait a moment before asking for another code.',
      });
    }
    if (isResend && (existingOtp?.resends || 0) >= OTP_MAX_RESENDS) {
      return res.status(429).json({
        success: false,
        error: 'resends',
        message: 'No more codes for now. Try again later.',
      });
    }

    if (channel === 'phone') {
      if (!isTwilioVerifyConfigured()) {
        return res.status(503).json({
          success: false,
          message: 'Text messages are not going through right now. Try again later.',
        });
      }
      try {
        await sendTwilioPhoneOtp(dest);
      } catch (err) {
        const status = err?.status === 429 ? 429 : 503;
        return res.status(status).json({
          success: false,
          message: 'Text messages are not going through right now.',
        });
      }
      const nextResends = isResend ? (existingOtp?.resends || 0) + 1 : 0;
      await AuthOtp.findOneAndUpdate(
        { email: key, purpose: 'contact' },
        {
          $set: {
            codeHash: 'twilio_verify',
            resendAt: new Date(now + OTP_COOLDOWN_MS),
            expiresAt: new Date(now + OTP_TTL_MS),
            resends: nextResends,
            ...(isResend ? {} : { attempts: 0 }),
          },
        },
        { upsert: true }
      );
    } else {
      const code = generateNumericOtp();
      await storeOtp(key, code, 'contact', { isResend: Boolean(isResend) });
      await sendOtpEmail(dest, code, {
        name: user.fullname || user.full_name || '',
        purpose: 'auth',
        purposeText: 'Enter the code below to confirm your new email address on RefByResQ.',
      });
    }

    return res.status(200).json({ success: true, cooldownMs: OTP_COOLDOWN_MS });
  } catch (error) {
    console.error('sendContactCode error:', error);
    return res.status(500).json({ success: false, message: 'Could not send verification code.' });
  }
};

export const verifyContactCode = async (req, res) => {
  try {
    const { channel, value, code } = req.body || {};
    if ((channel !== 'phone' && channel !== 'email') || !value || !code) {
      return res.status(400).json({ success: false, message: 'Channel, value, and code are required.' });
    }
    const user = await User.findById(req.user?._id).catch(() => null)
      || await User.findOne({ email: String(req.user?.email || '').toLowerCase().trim() });
    if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

    const dest =
      channel === 'email'
        ? String(value).trim().toLowerCase()
        : normalizePhoneNumber(String(value)) || '';
    if (!dest) return res.status(400).json({ success: false, message: 'Invalid contact value.' });

    const key = `contact:${String(user._id)}:${dest}`;

    if (channel === 'phone') {
      const record = await AuthOtp.findOne({ email: key, purpose: 'contact' });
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
          message: 'Ask for a new code.',
        });
      }
      let check;
      try {
        check = await checkTwilioPhoneOtp(dest, String(code).trim());
      } catch (err) {
        return res.status(503).json({ success: false, message: 'Unable to verify that code right now.' });
      }
      if (check.expired) {
        return res.status(400).json({ success: false, error: 'expired', message: 'Ask for a new code.' });
      }
      if (!check.valid) {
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
            message: 'Too many tries. Ask for a new code later.',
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
      const existing = await findClinicianByPhone(dest);
      if (existing && String(existing._id) !== String(user._id)) {
        return res.status(409).json({ success: false, error: 'phoneTaken', message: 'Another account already uses that.' });
      }
      user.phoneNumber = dest;
      user.phone_number = dest;
      user.contact_details = { ...(user.contact_details || {}), phone_number: dest };
      await user.save();
    } else {
      const check = await verifyStoredOtp(key, code, 'contact');
      if (check.error === 'locked') {
        return res.status(429).json({
          success: false,
          error: 'locked',
          until: check.until,
          message: 'Too many tries. Ask for a new code later.',
        });
      }
      if (!check.ok) {
        return res.status(400).json({
          success: false,
          error: check.error,
          left: check.left,
          message: check.error === 'expired' ? 'Ask for a new code.' : 'That code is not right.',
        });
      }
      const existing = await User.findOne({ email: dest });
      if (existing && String(existing._id) !== String(user._id)) {
        return res.status(409).json({ success: false, error: 'emailTaken', message: 'Another account already uses that.' });
      }
      const oldEmail = user.email;
      user.email = dest;
      user.email_verified = true;
      user.contact_details = { ...(user.contact_details || {}), email_address: dest };
      await user.save();
      if (oldEmail && oldEmail !== dest) {
        void sendPlainNotificationEmail({
          toEmail: oldEmail,
          subject: 'Your RefByResQ email was changed · ResQ Health',
          title: 'Email address updated',
          paragraphs: [
            `The email on your ResQ clinician account was changed to ${dest}. If this wasn't you, please contact ResQ support immediately.`,
          ],
        });
      }
    }

    return res.status(200).json({ success: true, user: formatUserResponse(user) });
  } catch (error) {
    console.error('verifyContactCode error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update contact.' });
  }
};

/* ───────────────────── Password status & change ───────────────────── */

export const getPasswordStatus = async (req, res) => {
  try {
    const user = await User.findOne({ email: String(req.user?.email || '').toLowerCase().trim() }).select('password');
    if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });
    return res.status(200).json({ success: true, hasPassword: Boolean(user.password) });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to check password status.' });
  }
};

export const setOrChangePassword = async (req, res) => {
  try {
    const { current, next } = req.body || {};
    const pw = String(next || '');
    if (pw.length < 8 || pw.length > 128) {
      return res.status(400).json({ success: false, message: 'Use at least 8 characters.' });
    }
    const user = await User.findOne({ email: String(req.user?.email || '').toLowerCase().trim() });
    if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

    if (user.password) {
      if (!current) {
        return res.status(403).json({ success: false, message: 'Your current password is not right.' });
      }
      const match = await bcrypt.compare(String(current), user.password);
      if (!match) {
        return res.status(403).json({ success: false, message: 'Your current password is not right.' });
      }
    }

    user.password = await bcrypt.hash(pw, 10);
    await user.save();
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('setOrChangePassword error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update password.' });
  }
};

/* ───────────────────── Profile photo (Phase 7) ───────────────────── */

export const uploadProfilePhoto = async (req, res) => {
  try {
    const file = req.file;
    if (!file || !file.buffer) {
      return res.status(400).json({ success: false, message: 'Choose a photo.' });
    }
    if (file.size > 5 * 1024 * 1024) {
      return res.status(413).json({ success: false, message: 'That photo is larger than 5 MB.' });
    }
    const mime = sniffBufferMime(file.buffer);
    if (!mime || !['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
      return res.status(415).json({ success: false, message: 'Use a JPEG, PNG or WebP image.' });
    }

    const user = await User.findOne({ email: String(req.user?.email || '').toLowerCase().trim() });
    if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

    if (user.photoFileId) {
      await StoredFile.deleteOne({ fileId: user.photoFileId }).catch(() => {});
    }

    const uploaded = await uploadImagePublicly({
      ownerEmail: user.email,
      kind: 'photo',
      filename: file.originalname || 'photo.jpg',
      mime,
      buffer: file.buffer,
    });

    user.photoUrl = uploaded.url;
    user.photoFileId = uploaded.fileId || '';
    user.profile_picture = { url: uploaded.url };
    await user.save();

    return res.status(200).json({ success: true, user: formatUserResponse(user) });
  } catch (error) {
    console.error('uploadProfilePhoto error:', error);
    return res.status(500).json({ success: false, message: 'Could not save photo.' });
  }
};

export const deleteProfilePhoto = async (req, res) => {
  try {
    const user = await User.findOne({ email: String(req.user?.email || '').toLowerCase().trim() });
    if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

    if (user.photoFileId) {
      await StoredFile.deleteOne({ fileId: user.photoFileId }).catch(() => {});
    }
    user.photoUrl = '';
    user.photoFileId = '';
    user.profile_picture = { url: '' };
    await user.save();

    return res.status(200).json({ success: true, user: formatUserResponse(user) });
  } catch (error) {
    console.error('deleteProfilePhoto error:', error);
    return res.status(500).json({ success: false, message: 'Could not remove photo.' });
  }
};
