import { Commission } from '../models/Commission.js';
import { Payout } from '../models/Payout.js';
import { BankAccount } from '../models/BankAccount.js';
import { Referral } from '../models/Referral.js';
import { AuthOtp } from '../models/AuthOtp.js';
import { User } from '../models/User.js';
import { getRedisClient } from '../config/redis.js';
import { encryptText } from '../config/security.js';
import { sendOtpEmail, sendPlainNotificationEmail } from '../config/mailer.js';
import { isTwilioVerifyConfigured, sendTwilioPhoneOtp, checkTwilioPhoneOtp } from '../config/twilio.js';
import { recordCommissionForPaidReferral } from '../services/noticeService.js';
import {
  generateNumericOtp,
  normalizePhoneNumber,
  storeOtp,
  verifyStoredOtp,
} from './authController.js';

const FALLBACK_BANKS = [
  { code: '044', name: 'Access Bank' },
  { code: '023', name: 'Citibank Nigeria' },
  { code: '050', name: 'Ecobank Nigeria' },
  { code: '070', name: 'Fidelity Bank' },
  { code: '011', name: 'First Bank of Nigeria' },
  { code: '214', name: 'First City Monument Bank' },
  { code: '058', name: 'Guaranty Trust Bank' },
  { code: '030', name: 'Heritage Bank' },
  { code: '301', name: 'Jaiz Bank' },
  { code: '082', name: 'Keystone Bank' },
  { code: '50211', name: 'Kuda Bank' },
  { code: '999992', name: 'OPay' },
  { code: '999991', name: 'PalmPay' },
  { code: '076', name: 'Polaris Bank' },
  { code: '101', name: 'Providus Bank' },
  { code: '221', name: 'Stanbic IBTC Bank' },
  { code: '068', name: 'Standard Chartered Bank' },
  { code: '232', name: 'Sterling Bank' },
  { code: '032', name: 'Union Bank of Nigeria' },
  { code: '033', name: 'United Bank For Africa' },
  { code: '215', name: 'Unity Bank' },
  { code: '035', name: 'Wema Bank' },
  { code: '057', name: 'Zenith Bank' },
];

let banksCache = { at: 0, banks: [] };
const resolveLimits = new Map(); // email -> { count, resetAt }

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_COOLDOWN_MS = 30 * 1000;
const OTP_MAX_RESENDS = 3;
const OTP_MAX_ATTEMPTS = 5;

const maskPhone = (p) => {
  const s = String(p || '');
  if (s.length <= 4) return s;
  return `${s.slice(0, 4)} ••• ••• ${s.slice(-4)}`;
};

const maskEmail = (e) => {
  const [local, domain] = String(e || '').split('@');
  if (!local || !domain) return e;
  return `${local[0]}•••@${domain}`;
};

const fetchBanksList = async () => {
  if (Date.now() - banksCache.at < 12 * 60 * 60 * 1000 && banksCache.banks.length > 0) {
    return banksCache.banks;
  }

  const redis = getRedisClient();
  if (redis && redis.status === 'ready') {
    try {
      const raw = await redis.get('resq:paystack:banks');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          banksCache = { at: Date.now(), banks: parsed };
          return parsed;
        }
      }
    } catch (_) {}
  }

  const secret = (process.env.PAYSTACK_SECRET_KEY || '').trim();
  if (secret) {
    try {
      const res = await fetch('https://api.paystack.co/bank?country=nigeria&perPage=100', {
        headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.status === true && Array.isArray(json.data) && json.data.length > 0) {
        const seen = new Set();
        const banks = json.data
          .filter((b) => b.active !== false && b.code && b.name && !seen.has(b.code) && seen.add(b.code))
          .map((b) => ({ code: String(b.code), name: String(b.name) }))
          .sort((a, b) => a.name.localeCompare(b.name));
        banksCache = { at: Date.now(), banks };
        if (redis && redis.status === 'ready') {
          await redis.setex('resq:paystack:banks', 43200, JSON.stringify(banks)).catch(() => {});
        }
        return banks;
      }
    } catch (err) {
      console.warn('Paystack banks fetch warning:', err.message);
    }
  }

  return FALLBACK_BANKS;
};

const resolveWithPaystack = async (bankCode, accountNumber) => {
  const secret = (process.env.PAYSTACK_SECRET_KEY || '').trim();
  if (!secret) {
    return { ok: false, status: 502, message: 'Bank verification is not configured.' };
  }
  const res = await fetch(
    `https://api.paystack.co/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`,
    {
      headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(7000),
    }
  );
  const json = await res.json().catch(() => null);
  if (res.ok && json?.status === true && json.data?.account_name) {
    return { ok: true, accountName: String(json.data.account_name).trim() };
  }
  if (res.status >= 400 && res.status < 500) {
    return {
      ok: false,
      status: 422,
      message: 'We could not find that account. Check the number and the bank.',
    };
  }
  return { ok: false, status: 502, message: 'Could not reach bank verification right now.' };
};

/* ───────────────────── Earnings ───────────────────── */

export const getEarnings = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const paidRefs = await Referral.find({
      doctorEmail: email,
      paymentStatus: 'Paid',
      facilityPrice: { $gt: 0 },
    }).lean();

    for (const r of paidRefs) {
      await recordCommissionForPaidReferral(r);
    }

    const itemsDocs = await Commission.find({ doctorEmail: email }).sort({ createdAt: -1 }).lean();
    const payoutDocs = await Payout.find({ doctorEmail: email }).sort({ scheduledFor: -1 }).lean();

    const items = itemsDocs.map((c) => ({
      id: c.id,
      referralId: c.referralId,
      patientName: c.patientName,
      scan: c.scan,
      centre: c.centre,
      scanAmount: c.scanAmount,
      amount: c.amount,
      status: c.status,
      createdAt: (c.createdAt || new Date()).toISOString(),
      ...(c.paidAt ? { paidAt: new Date(c.paidAt).toISOString() } : {}),
      ...(c.payoutId ? { payoutId: c.payoutId } : {}),
    }));

    const payouts = payoutDocs.map((p) => ({
      id: p.id,
      amount: p.amount,
      status: p.status,
      scheduledFor: new Date(p.scheduledFor).toISOString(),
      ...(p.paidAt ? { paidAt: new Date(p.paidAt).toISOString() } : {}),
      bankName: p.bankName,
      last4: p.last4,
      ...(p.reference ? { reference: p.reference } : {}),
      items: p.items || 0,
      ...(p.failureReason ? { failureReason: p.failureReason } : {}),
    }));

    const sum = (st) => items.filter((c) => c.status === st).reduce((n, c) => n + c.amount, 0);
    const now = new Date();
    const monthPrefix = now.toISOString().slice(0, 7);
    const paidThisMonth = items
      .filter((c) => c.status === 'paid' && (c.paidAt || '').startsWith(monthPrefix))
      .reduce((n, c) => n + c.amount, 0);

    // Next Friday
    const next = new Date(now);
    next.setDate(next.getDate() + ((5 - next.getDay() + 7) % 7 || 7));

    const rate = Number(process.env.CLINICIAN_COMMISSION_RATE || 10);
    return res.status(200).json({
      success: true,
      summary: {
        ratePercent: Number.isFinite(rate) && rate > 0 ? rate : null,
        pending: sum('pending'),
        available: sum('available'),
        paidThisMonth,
        paidTotal: sum('paid'),
        nextPayoutOn: next.toISOString().slice(0, 10),
        minimumPayout: Number(process.env.CLINICIAN_MIN_PAYOUT || 5000),
      },
      items,
      payouts,
    });
  } catch (error) {
    console.error('getEarnings error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load earnings.' });
  }
};

/* ───────────────────── Payouts & Bank Account ───────────────────── */

export const getBanks = async (req, res) => {
  try {
    const banks = await fetchBanksList();
    return res.status(200).json({ success: true, banks });
  } catch (error) {
    return res.status(502).json({ success: false, message: 'Could not load banks.' });
  }
};

export const resolveBankAccount = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const { bankCode, accountNumber } = req.body || {};
    if (!bankCode || !/^\d{10}$/.test(String(accountNumber || ''))) {
      return res.status(400).json({
        success: false,
        message: 'Bank code and 10-digit account number are required.',
      });
    }

    const now = Date.now();
    const rl = resolveLimits.get(email) || { count: 0, resetAt: now + 60 * 60 * 1000 };
    if (rl.resetAt <= now) {
      rl.count = 0;
      rl.resetAt = now + 60 * 60 * 1000;
    }
    if (rl.count >= 15) {
      return res.status(429).json({
        success: false,
        message: 'Too many account checks. Please try again in an hour.',
      });
    }
    rl.count += 1;
    resolveLimits.set(email, rl);

    const out = await resolveWithPaystack(String(bankCode), String(accountNumber));
    if (!out.ok) {
      return res.status(out.status).json({ success: false, message: out.message });
    }
    return res.status(200).json({ success: true, accountName: out.accountName });
  } catch (error) {
    console.error('resolveBankAccount error:', error);
    return res.status(502).json({ success: false, message: 'Could not verify bank account.' });
  }
};

export const sendBankCode = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const isResend = Boolean(req.body?.isResend);
    const user = await User.findOne({ email });
    if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

    const phone = normalizePhoneNumber(user.phoneNumber || user.phone_number || '');
    const existingOtp = await AuthOtp.findOne({ email, purpose: 'bank' }).catch(() => null);
    const now = Date.now();

    if (existingOtp?.lockUntil && existingOtp.lockUntil.getTime() > now) {
      return res.status(429).json({
        success: false,
        error: 'locked',
        until: existingOtp.lockUntil.getTime(),
        message: 'Too many wrong codes. Try again later.',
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
        message: 'No more codes for now. Try again in an hour.',
      });
    }

    const code = generateNumericOtp();
    await storeOtp(email, code, 'bank', { isResend });
    await sendOtpEmail(email, code, {
      name: user.fullname || user.full_name || '',
      purpose: 'auth',
      purposeText: 'Enter this 6-digit code to confirm saving your payout bank account.',
    });

    const sentTargets = [maskEmail(email)];
    if (phone && isTwilioVerifyConfigured()) {
      try {
        await sendTwilioPhoneOtp(phone);
        sentTargets.unshift(maskPhone(phone));
      } catch (err) {
        console.warn('Bank phone OTP send notice:', err.message);
      }
    }

    const nextResends = isResend ? (existingOtp?.resends || 0) + 1 : 0;
    return res.status(200).json({
      success: true,
      sentTo: sentTargets.join(' and '),
      resendAt: now + OTP_COOLDOWN_MS,
      resendsLeft: Math.max(0, OTP_MAX_RESENDS - nextResends),
    });
  } catch (error) {
    console.error('sendBankCode error:', error);
    return res.status(500).json({ success: false, message: 'Could not send verification code.' });
  }
};

export const getBankAccount = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const doc = await BankAccount.findOne({ doctorEmail: email }).lean();
    if (!doc) {
      return res.status(200).json({ success: true, account: null });
    }
    return res.status(200).json({
      success: true,
      account: {
        bankCode: doc.bankCode,
        bankName: doc.bankName,
        accountName: doc.accountName,
        last4: doc.last4,
        updatedAt: (doc.updatedAt || new Date()).toISOString(),
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to load bank account.' });
  }
};

export const saveBankAccount = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const { bankCode, accountNumber, code } = req.body || {};
    if (!bankCode || !/^\d{10}$/.test(String(accountNumber || '')) || !/^\d{6}$/.test(String(code || ''))) {
      return res.status(400).json({
        success: false,
        message: 'Check the bank, account number, and 6-digit code.',
      });
    }

    const user = await User.findOne({ email });
    if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

    const phone = normalizePhoneNumber(user.phoneNumber || user.phone_number || '');
    let codeValid = false;

    const emailCheck = await verifyStoredOtp(email, String(code), 'bank');
    if (emailCheck.ok) {
      codeValid = true;
    } else if (phone && isTwilioVerifyConfigured()) {
      const twCheck = await checkTwilioPhoneOtp(phone, String(code)).catch(() => ({ valid: false }));
      if (twCheck.valid) {
        codeValid = true;
        await AuthOtp.deleteOne({ email, purpose: 'bank' }).catch(() => {});
      }
    }

    if (!codeValid) {
      if (emailCheck.error === 'locked') {
        return res.status(429).json({
          success: false,
          error: 'locked',
          message: 'Too many wrong codes. Ask for a new one.',
        });
      }
      return res.status(400).json({
        success: false,
        error: emailCheck.error || 'wrong',
        left: emailCheck.left,
        message: emailCheck.error === 'expired' ? 'Ask for a new code.' : 'That code is not right.',
      });
    }

    const banks = await fetchBanksList();
    const bank = banks.find((b) => b.code === String(bankCode));
    if (!bank) {
      return res.status(400).json({ success: false, message: 'Choose a valid bank.' });
    }

    const resolved = await resolveWithPaystack(String(bankCode), String(accountNumber));
    if (!resolved.ok) {
      return res.status(resolved.status === 502 ? 422 : resolved.status).json({
        success: false,
        message: resolved.message,
      });
    }

    const encrypted = encryptText(accountNumber);
    const last4 = String(accountNumber).slice(-4);
    const doc = await BankAccount.findOneAndUpdate(
      { doctorEmail: email },
      {
        $set: {
          bankCode: bank.code,
          bankName: bank.name,
          accountName: resolved.accountName,
          accountNumberEncrypted: encrypted,
          last4,
        },
      },
      { upsert: true, new: true }
    ).lean();

    void sendPlainNotificationEmail({
      toEmail: email,
      subject: 'Your payout bank account was updated · ResQ Health',
      title: 'Payout bank account updated',
      paragraphs: [
        `Your commission payout account was updated to ${bank.name} (···· ${last4}, ${resolved.accountName}).`,
        'If you did not make this change, please contact ResQ support immediately.',
      ],
    });

    return res.status(200).json({
      success: true,
      account: {
        bankCode: doc.bankCode,
        bankName: doc.bankName,
        accountName: doc.accountName,
        last4: doc.last4,
        updatedAt: (doc.updatedAt || new Date()).toISOString(),
      },
    });
  } catch (error) {
    console.error('saveBankAccount error:', error);
    return res.status(500).json({ success: false, message: 'Failed to save bank account.' });
  }
};
