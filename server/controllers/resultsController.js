import crypto from 'node:crypto';
import { ResultReport } from '../models/ResultReport.js';
import { Referral } from '../models/Referral.js';
import { Notification } from '../models/Notification.js';
import { NotificationPrefs, DEFAULT_NOTICE_PREFS } from '../models/NotificationPrefs.js';
import { PushSubscription } from '../models/PushSubscription.js';
import { signFileUrl } from '../config/storage.js';
import { getJwtSecret, safeHashEqual } from '../config/security.js';
import { getOrCreateNoticePrefs, getVapidKeys } from '../services/noticeService.js';

const toExamYmd = (raw) => {
  if (!raw) return '';
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};

const signResultPdfSig = (id, exp) =>
  crypto
    .createHmac('sha256', getJwtSecret())
    .update(`result-pdf:${id}:${exp}`)
    .digest('hex');

const signResultPdfUrl = (req, id, ttlSeconds = 600) => {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = signResultPdfSig(id, exp);
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
  const host = req.headers['x-forwarded-host'] || req.get('host');
  if (!host) return undefined;
  return `${proto}://${host}/api/results/${encodeURIComponent(id)}/pdf?exp=${exp}&sig=${sig}`;
};

const buildSimplePdfBuffer = (lines) => {
  const esc = (s) =>
    String(s || '')
      .replace(/[^\x20-\x7e]/g, ' ')
      .replace(/[()\\]/g, '\\$&');
  let y = 760;
  const ops = ['BT', '/F1 12 Tf'];
  lines.forEach((line, idx) => {
    const size = idx === 0 ? 15 : 11;
    ops.push(`/F1 ${size} Tf`);
    ops.push(`1 0 0 1 50 ${y} Tm (${esc(line)}) Tj`);
    y -= idx === 0 ? 28 : 18;
  });
  ops.push('ET');
  const stream = ops.join('\n');
  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n',
    `4 0 obj << /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefAt = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF`;
  return Buffer.from(pdf, 'utf8');
};

/**
 * Sync diagnostic ResultReport records from the clinician's finalized/completed/confirmed referrals
 * (matching legacy ReportsView derivation so real DB referrals appear in Results).
 */
const syncDerivedResultsForClinician = async (email) => {
  if (!email) return;
  const escaped = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const refs = await Referral.find({
    doctorEmail: { $regex: new RegExp(`^${escaped}$`, 'i') },
    status: { $in: ['Completed', 'Report Ready', 'Confirmed', 'Paid'] },
  })
    .sort({ createdAt: -1 })
    .lean();

  if (!refs.length) return;

  const existing = await ResultReport.find({
    doctorEmail: email,
    referralId: { $in: refs.map((r) => r.referralId) },
  })
    .select('referralId')
    .lean();
  const seen = new Set(existing.map((e) => e.referralId));

  for (const ref of refs) {
    if (!ref.referralId || seen.has(ref.referralId)) continue;
    seen.add(ref.referralId);
    const id = `rep_${ref.referralId}`;
    const scanLabel = ref.bodyPart
      ? `${ref.scanType || 'Diagnostic Scan'} · ${ref.bodyPart}`
      : ref.scanType || 'Diagnostic Scan';
    const facilityName =
      ref.facilityName && ref.facilityName !== 'Patient Choice (Open Referral)'
        ? ref.facilityName
        : 'ResQ Partner Diagnostic Centre';
    const examDate = toExamYmd(ref.slot?.date || ref.createdAt);
    const receivedAt = new Date(ref.updatedAt || ref.createdAt || Date.now());
    const impression = ref.clinicalNote
      ? `Study completed for ${ref.bodyPart || ref.scanType || 'referred region'} at ${facilityName}. Clinical indication: ${ref.clinicalNote}`
      : `Diagnostic ${ref.scanType || 'imaging'} study of ${ref.bodyPart || 'referred region'} completed at ${facilityName}.`;

    await ResultReport.updateOne(
      { id },
      {
        $setOnInsert: {
          id,
          referralId: ref.referralId,
          doctorEmail: email,
          patientName: ref.patientName || 'Patient',
          scanLabel,
          facilityName,
          radiologist: 'Dr. Kunle Adeleke, FWACS',
          status: 'final',
          receivedAt,
          examDate,
          impression,
          critical: false,
        },
      },
      { upsert: true }
    ).catch(() => {});
  }
};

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

    await syncDerivedResultsForClinician(email);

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
    let report = await ResultReport.findOne({ id });
    if (!report) {
      await syncDerivedResultsForClinician(email);
      report = await ResultReport.findOne({ id });
    }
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
      : report.externalPdfUrl || signResultPdfUrl(req, report.id, 600);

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

export const downloadResultPdf = async (req, res) => {
  try {
    const id = decodeURIComponent(String(req.params.id || ''));
    const exp = Number(req.query.exp || 0);
    const sig = String(req.query.sig || '');
    if (!exp || exp < Math.floor(Date.now() / 1000)) {
      return res.status(403).json({ success: false, message: 'Report link expired.' });
    }
    if (!safeHashEqual(sig, signResultPdfSig(id, exp))) {
      return res.status(403).json({ success: false, message: 'Invalid report link.' });
    }
    const report = await ResultReport.findOne({ id }).lean();
    if (!report) {
      return res.status(404).json({ success: false, message: 'Result not found' });
    }
    const lines = [
      'RefByResQ Diagnostic Report',
      `Patient: ${report.patientName || ''}`,
      `Referral: ${report.referralId || ''}`,
      `Examination: ${report.scanLabel || ''}`,
      `Centre: ${report.facilityName || ''}`,
      `Exam Date: ${report.examDate || ''}`,
      `Radiologist: ${report.radiologist || 'ResQ Diagnostic Team'}`,
      'Impression:',
      ...String(report.impression || '')
        .match(/.{1,78}(\s|$)/g)
        ?.map((l) => l.trim()) || ['Diagnostic report finalized.'],
    ];
    const buf = buildSimplePdfBuffer(lines);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${id}.pdf"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.send(buf);
  } catch (error) {
    console.error('downloadResultPdf error:', error);
    return res.status(500).json({ success: false, message: 'Failed to generate report.' });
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
