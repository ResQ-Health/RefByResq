import { SupportTicket } from '../models/SupportTicket.js';
import { TelemetryLog } from '../models/TelemetryLog.js';
import { sendPlainNotificationEmail } from '../config/mailer.js';

/* ───────────────────── Support Tickets ───────────────────── */

export const listTickets = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const docs = await SupportTicket.find({ doctorEmail: email })
      .sort({ createdAt: -1 })
      .lean();
    const tickets = docs.map((t) => ({
      id: t.id,
      category: t.category,
      subject: t.subject,
      status: t.status,
      createdAt: (t.createdAt || new Date()).toISOString(),
      updatedAt: (t.updatedAt || t.createdAt || new Date()).toISOString(),
      ...(t.referralId ? { referralId: t.referralId } : {}),
    }));
    return res.status(200).json({ success: true, tickets });
  } catch (error) {
    console.error('listTickets error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load support tickets.' });
  }
};

export const createTicket = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const { category, subject, message, referralId, app } = req.body || {};

    const cleanSubject = String(subject || '').trim().slice(0, 120);
    const cleanMsg = String(message || '').trim().slice(0, 2000);
    if (!cleanSubject || cleanMsg.length < 10) {
      return res.status(400).json({ success: false, message: 'Tell us a little more.' });
    }
    const validCats = ['referral', 'booking', 'payment', 'result', 'account', 'app', 'other'];
    const safeCat = validCats.includes(category) ? category : 'other';

    const count = await SupportTicket.countDocuments().catch(() => 0);
    const id = `SUP-${10232 + count + Math.floor(Math.random() * 50)}`;

    const doc = await SupportTicket.create({
      id,
      doctorEmail: email,
      category: safeCat,
      subject: cleanSubject,
      message: cleanMsg,
      referralId: referralId ? String(referralId).trim() : '',
      app: app && typeof app === 'object' ? app : {},
      status: 'open',
    });

    const supportInbox = (process.env.SUPPORT_EMAIL || process.env.EMAIL_USER || '').trim();
    if (supportInbox) {
      void sendPlainNotificationEmail({
        toEmail: supportInbox,
        subject: `[${id}] Support request from ${email}: ${cleanSubject}`,
        title: `New support ticket ${id}`,
        paragraphs: [
          `Clinician: ${req.user?.fullname || email} (${email})`,
          `Category: ${safeCat}${referralId ? ` · Referral: ${referralId}` : ''}`,
          cleanMsg,
        ],
      });
    }

    return res.status(201).json({
      success: true,
      ticket: {
        id: doc.id,
        category: doc.category,
        subject: doc.subject,
        status: doc.status,
        createdAt: doc.createdAt.toISOString(),
        updatedAt: doc.updatedAt.toISOString(),
        ...(doc.referralId ? { referralId: doc.referralId } : {}),
      },
    });
  } catch (error) {
    console.error('createTicket error:', error);
    return res.status(500).json({ success: false, message: 'Could not submit support request.' });
  }
};

/* ───────────────────── Telemetry ───────────────────── */

const scrubTelemetryText = (s) =>
  String(s || '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[token]')
    .replace(/\+?\d[\d\s-]{6,}\d/g, '[number]')
    .slice(0, 1500);

export const recordTelemetry = async (req, res) => {
  try {
    const raw = JSON.stringify(req.body || {});
    if (Buffer.byteLength(raw, 'utf8') > 64 * 1024) {
      return res.status(413).json({ success: false, message: 'Payload too large.' });
    }

    const errors = Array.isArray(req.body?.errors)
      ? req.body.errors.slice(0, 30).map((e) => ({
          at: e.at,
          message: scrubTelemetryText(e.message),
          stack: e.stack ? scrubTelemetryText(e.stack) : undefined,
          route: String(e.route || '').slice(0, 120),
          release: String(e.release || '').slice(0, 32),
          device: String(e.device || '').slice(0, 80),
        }))
      : [];

    const events = Array.isArray(req.body?.events)
      ? req.body.events.slice(0, 50).map((e) => ({
          at: e.at,
          name: String(e.name || '').slice(0, 40),
          route: String(e.route || '').slice(0, 120),
          props: e.props && typeof e.props === 'object' ? e.props : undefined,
        }))
      : [];

    if (errors.length || events.length) {
      await TelemetryLog.create({ errors, events }).catch(() => {});
    }

    return res.status(200).json({ success: true });
  } catch (error) {
    return res.status(400).json({ success: false, message: 'Invalid telemetry payload.' });
  }
};
