import { ResultReport } from '../models/ResultReport.js';
import { Notification } from '../models/Notification.js';
import { NotificationPrefs, DEFAULT_NOTICE_PREFS } from '../models/NotificationPrefs.js';
import { PushSubscription } from '../models/PushSubscription.js';
import { signFileUrl } from '../config/storage.js';
import { getOrCreateNoticePrefs, getVapidKeys } from '../services/noticeService.js';

const formatResult = (r) => ({
  id: r.id,
  referralId: r.referralId,
  patientName: r.patientName,
  scanLabel: r.scanLabel,
  facilityName: r.facilityName,
  ...(r.radiologist ? { radiologist: r.radiologist } : {}),
  status: 'final',
  receivedAt: (r.receivedAt || r.createdAt || new Date()).toISOString(),
  ...(r.examDate ? { examDate: r.examDate } : {}),
  impression: r.impression || '',
  critical: Boolean(r.critical),
  ...(r.criticalNote ? { criticalNote: r.criticalNote } : {}),
  ...(r.readAt ? { readAt: new Date(r.readAt).toISOString() } : {}),
  ...(r.reviewedAt ? { reviewedAt: new Date(r.reviewedAt).toISOString() } : {}),
  ...(r.acknowledgedAt ? { acknowledgedAt: new Date(r.acknowledgedAt).toISOString() } : {}),
  ...(r.acknowledgeNote ? { acknowledgeNote: r.acknowledgeNote } : {}),
  ...(r.sharedAt ? { sharedAt: new Date(r.sharedAt).toISOString() } : {}),
});

/* ───────────────────── Results ───────────────────── */

export const listResults = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const filterParam = String(req.query.filter || 'all');

    const all = await ResultReport.find({ doctorEmail: email })
      .sort({ receivedAt: -1 })
      .lean();

    const unread = all.filter((r) => !r.reviewedAt).length;
    const unacknowledgedCritical = all.filter((r) => r.critical && !r.acknowledgedAt).length;

    const filtered = all.filter((r) => {
      if (filterParam === 'unread') return !r.reviewedAt;
      if (filterParam === 'critical') return Boolean(r.critical);
      return true;
    });

    return res.status(200).json({
      success: true,
      results: filtered.map(formatResult),
      unread,
      unacknowledgedCritical,
    });
  } catch (error) {
    console.error('listResults error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load results.' });
  }
};

export const getResultById = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const id = decodeURIComponent(String(req.params.id || ''));
    const report = await ResultReport.findOne({ id });
    if (!report) {
      return res.status(404).json({ success: false, message: 'Result not found' });
    }
    if (report.doctorEmail.toLowerCase().trim() !== email) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const now = new Date();
    if (!report.readAt) report.readAt = now;
    report.auditOpens.push({ at: now, by: email });
    await report.save();

    const pdfUrl = report.fileId
      ? signFileUrl(report.fileId, { ttlSeconds: 600 })
      : report.externalPdfUrl || undefined;

    return res.status(200).json({
      success: true,
      result: formatResult(report.toObject()),
      ...(pdfUrl ? { pdfUrl } : {}),
    });
  } catch (error) {
    console.error('getResultById error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load result.' });
  }
};

export const reviewResult = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const id = decodeURIComponent(String(req.params.id || ''));
    const report = await ResultReport.findOne({ id });
    if (!report) {
      return res.status(404).json({ success: false, message: 'Result not found' });
    }
    if (report.doctorEmail.toLowerCase().trim() !== email) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }
    if (report.critical && !report.acknowledgedAt) {
      return res.status(409).json({
        success: false,
        message: 'Acknowledge the urgent finding first.',
      });
    }
    report.reviewedAt = report.reviewedAt || new Date();
    await report.save();

    return res.status(200).json({
      success: true,
      result: formatResult(report.toObject()),
    });
  } catch (error) {
    console.error('reviewResult error:', error);
    return res.status(500).json({ success: false, message: 'Failed to mark result reviewed.' });
  }
};

export const acknowledgeResult = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const id = decodeURIComponent(String(req.params.id || ''));
    const report = await ResultReport.findOne({ id });
    if (!report) {
      return res.status(404).json({ success: false, message: 'Result not found' });
    }
    if (report.doctorEmail.toLowerCase().trim() !== email) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }
    if (!report.critical) {
      return res.status(409).json({
        success: false,
        message: 'Only urgent results need acknowledging.',
      });
    }

    const note = String(req.body?.note || '').trim();
    if (note.length < 5) {
      return res.status(400).json({ success: false, message: 'Say what you will do.' });
    }

    report.acknowledgedAt = new Date();
    report.acknowledgeNote = note.slice(0, 500);
    await report.save();

    return res.status(200).json({
      success: true,
      result: formatResult(report.toObject()),
    });
  } catch (error) {
    console.error('acknowledgeResult error:', error);
    return res.status(500).json({ success: false, message: 'Failed to acknowledge result.' });
  }
};

/* ───────────────────── Notifications ───────────────────── */

export const listNotifications = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const before = req.query.before ? new Date(String(req.query.before)) : null;
    const query = {
      doctorEmail: email,
      ...(before && !Number.isNaN(before.getTime()) ? { at: { $lt: before } } : {}),
    };

    const docs = await Notification.find(query).sort({ at: -1 }).limit(31).lean();
    const hasMore = docs.length > 30;
    const items = docs.slice(0, 30).map((n) => ({
      id: n.id,
      kind: n.kind,
      at: new Date(n.at || n.createdAt).toISOString(),
      title: n.title,
      ...(n.body ? { body: n.body } : {}),
      ...(n.path ? { path: n.path } : {}),
      read: Boolean(n.read),
    }));
    const unread = await Notification.countDocuments({ doctorEmail: email, read: false });

    return res.status(200).json({ success: true, items, unread, hasMore });
  } catch (error) {
    console.error('listNotifications error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load notifications.' });
  }
};

export const markNotificationsRead = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const ids = req.body?.ids;
    if (ids === 'all') {
      await Notification.updateMany({ doctorEmail: email, read: false }, { $set: { read: true } });
    } else if (Array.isArray(ids) && ids.length > 0) {
      await Notification.updateMany(
        { doctorEmail: email, id: { $in: ids.map(String) } },
        { $set: { read: true } }
      );
    }
    const unread = await Notification.countDocuments({ doctorEmail: email, read: false });
    return res.status(200).json({ success: true, unread });
  } catch (error) {
    console.error('markNotificationsRead error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update notifications.' });
  }
};

export const getNotificationPrefs = async (req, res) => {
  try {
    const prefs = await getOrCreateNoticePrefs(req.user?.email);
    return res.status(200).json({ success: true, prefs });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to load preferences.' });
  }
};

export const updateNotificationPrefs = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const incoming = req.body && typeof req.body === 'object' ? req.body : {};
    const sanitized = {};
    for (const kind of Object.keys(DEFAULT_NOTICE_PREFS)) {
      const row = incoming[kind] || DEFAULT_NOTICE_PREFS[kind];
      sanitized[kind] = {
        push: kind === 'critical_result' ? true : Boolean(row?.push),
        sms: kind === 'critical_result' ? true : Boolean(row?.sms),
        email: Boolean(row?.email),
      };
    }

    await NotificationPrefs.findOneAndUpdate(
      { doctorEmail: email },
      { $set: { prefs: sanitized } },
      { upsert: true, new: true }
    );

    return res.status(200).json({ success: true, prefs: sanitized });
  } catch (error) {
    console.error('updateNotificationPrefs error:', error);
    return res.status(400).json({ success: false, message: 'Could not save preferences.' });
  }
};

/* ───────────────────── Web Push ───────────────────── */

export const getPushPublicKey = async (req, res) => {
  const { publicKey } = getVapidKeys();
  return res.status(200).json({ success: true, publicKey });
};

export const subscribePush = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const { endpoint, keys, device } = req.body || {};
    if (!endpoint || !keys?.p256dh || !keys?.auth) {
      return res.status(400).json({ success: false, message: 'Incomplete push subscription.' });
    }
    await PushSubscription.findOneAndUpdate(
      { endpoint: String(endpoint) },
      {
        $set: {
          doctorEmail: email,
          keys: { p256dh: String(keys.p256dh), auth: String(keys.auth) },
          device: String(device || 'This device').slice(0, 80),
        },
      },
      { upsert: true }
    );
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('subscribePush error:', error);
    return res.status(500).json({ success: false, message: 'Failed to save push subscription.' });
  }
};

export const unsubscribePush = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const endpoint = String(req.body?.endpoint || '').trim();
    if (endpoint) {
      await PushSubscription.deleteOne({ doctorEmail: email, endpoint }).catch(() => {});
    }
    return res.status(200).json({ success: true });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to unsubscribe.' });
  }
};
