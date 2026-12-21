import crypto from 'node:crypto';
import webpush from 'web-push';
import { Notification } from '../models/Notification.js';
import { NotificationPrefs, DEFAULT_NOTICE_PREFS } from '../models/NotificationPrefs.js';
import { PushSubscription } from '../models/PushSubscription.js';
import { Commission } from '../models/Commission.js';

let vapidKeys = null;
let vapidConfigured = false;

export const getVapidKeys = () => {
  if (vapidKeys) return vapidKeys;
  const pub = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const priv = (process.env.VAPID_PRIVATE_KEY || '').trim();
  if (pub && priv) {
    vapidKeys = { publicKey: pub, privateKey: priv };
  } else {
    vapidKeys = webpush.generateVAPIDKeys();
  }
  if (!vapidConfigured) {
    try {
      webpush.setVapidDetails(
        process.env.VAPID_SUBJECT || 'mailto:support@resqhealth.africa',
        vapidKeys.publicKey,
        vapidKeys.privateKey
      );
      vapidConfigured = true;
    } catch (err) {
      console.warn('VAPID config warning:', err.message);
    }
  }
  return vapidKeys;
};

export const getOrCreateNoticePrefs = async (doctorEmail) => {
  const email = String(doctorEmail || '').toLowerCase().trim();
  const doc = await NotificationPrefs.findOne({ doctorEmail: email }).lean().catch(() => null);
  const merged = { ...structuredClone(DEFAULT_NOTICE_PREFS), ...(doc?.prefs || {}) };
  merged.critical_result = {
    push: true,
    sms: true,
    email: Boolean(merged.critical_result?.email ?? true),
  };
  return merged;
};

export const createNotice = async ({ doctorEmail, kind, title, body = '', path = '' }) => {
  const email = String(doctorEmail || '').toLowerCase().trim();
  if (!email || !title) return null;

  const id = `not_${crypto.randomBytes(6).toString('hex')}`;
  const doc = await Notification.create({
    id,
    doctorEmail: email,
    kind: kind || 'system',
    at: new Date(),
    title,
    body,
    path,
    read: false,
  }).catch(() => null);

  try {
    const prefs = await getOrCreateNoticePrefs(email);
    const shouldPush =
      kind === 'critical_result' ||
      Boolean(prefs?.[kind]?.push);
    if (shouldPush) {
      const subs = await PushSubscription.find({ doctorEmail: email }).lean();
      if (subs.length > 0) {
        getVapidKeys();
        // Lock-screen payload never includes patient names or clinical findings
        const payload = JSON.stringify({ kind: kind || 'system', path: path || '/notifications' });
        await Promise.all(
          subs.map(async (sub) => {
            try {
              await webpush.sendNotification(
                { endpoint: sub.endpoint, keys: sub.keys },
                payload
              );
            } catch (pushErr) {
              if (pushErr?.statusCode === 404 || pushErr?.statusCode === 410) {
                await PushSubscription.deleteOne({ _id: sub._id }).catch(() => {});
              }
            }
          })
        );
      }
    }
  } catch (err) {
    console.warn('Push dispatch warning:', err.message);
  }

  return doc;
};

export const recordCommissionForPaidReferral = async (referral) => {
  if (!referral || !referral.referralId || !referral.doctorEmail) return null;
  const scanAmount = Number(referral.facilityPrice) || 0;
  if (scanAmount <= 0) return null;

  const rate = Number(process.env.CLINICIAN_COMMISSION_RATE || 10);
  const amount = Math.round((scanAmount * rate) / 100);
  if (amount <= 0) return null;

  try {
    const existing = await Commission.findOne({ referralId: referral.referralId });
    if (existing) return existing;
    const scan = [referral.scanType, referral.bodyPart].filter(Boolean).join(' · ');
    return await Commission.create({
      id: `cm_${crypto.randomBytes(6).toString('hex')}`,
      doctorEmail: String(referral.doctorEmail).toLowerCase().trim(),
      referralId: referral.referralId,
      patientName: referral.patientName || 'Patient',
      scan,
      centre: referral.facilityName || 'Diagnostic Centre',
      scanAmount,
      amount,
      status: referral.status === 'Completed' || referral.status === 'Report Ready' ? 'available' : 'pending',
    });
  } catch (err) {
    console.warn('Commission record warning:', err.message);
    return null;
  }
};
