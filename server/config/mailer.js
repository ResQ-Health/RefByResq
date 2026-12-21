import nodemailer from 'nodemailer';
import {
  renderOtpEmail,
  renderPatientReferralEmail,
  buildResqEmail,
  escapeHtml,
} from './emailTemplates/index.js';

let transporter = null;

const resolveMailerConfig = () => {
  const user = (process.env.SMTP_USER || process.env.EMAIL_USER || '').trim();
  const pass = (process.env.SMTP_PASS || process.env.EMAIL_PASSWORD || '').trim();
  const fromEmail = (process.env.EMAIL_FROM || user || '').trim();
  const host = (process.env.SMTP_HOST || '').trim();
  const port = parseInt(String(process.env.SMTP_PORT || '').trim(), 10) || 587;
  const secure = process.env.SMTP_SECURE
    ? String(process.env.SMTP_SECURE).trim() === 'true'
    : port === 465;

  return { user, pass, fromEmail, host, port, secure };
};

export const initMailer = () => {
  const { user, pass, host, port, secure } = resolveMailerConfig();

  if (!user || !pass) {
    console.warn('⚠️ SMTP/EMAIL credentials missing. Emails will be logged to console.');
    return null;
  }

  transporter = nodemailer.createTransport(
    host
      ? {
          host,
          port,
          secure,
          auth: { user, pass },
        }
      : {
          service: 'gmail',
          auth: { user, pass },
        }
  );

  return transporter;
};

export const sendOtpEmail = async (toEmail, code, options = {}) => {
  const { fromEmail } = resolveMailerConfig();
  if (!transporter) {
    initMailer();
  }

  const {
    name = '',
    expiresText = '10 minutes',
    purpose = 'auth',
    purposeText,
  } = options || {};

  const { subject, html, attachments } = renderOtpEmail({
    name,
    otp: code,
    expiresText,
    purpose,
    purposeText,
  });

  if (!transporter) {
    console.log(`[LOCAL DEV EMAIL] To: ${toEmail} | Verification Code: ${code}`);
    return { success: true, local: true };
  }

  try {
    const info = await transporter.sendMail({
      from: `"ResQ Healthcare" <${fromEmail}>`,
      to: toEmail,
      subject,
      html,
      ...(Array.isArray(attachments) && attachments.length > 0 ? { attachments } : {}),
    });
    console.log(`✓ Verification email sent to ${toEmail} (ID: ${info.messageId})`);
    return { success: true, info };
  } catch (error) {
    console.warn(`Could not send email (${error.message}). Code is: ${code}`);
    return { success: false, error: error.message };
  }
};

export const sendPatientReferralEmail = async ({
  toEmail,
  patientName,
  doctorName,
  doctorSpecialty,
  doctorPractice,
  referralId,
  scanType,
  bodyPart,
  contrastOption,
  facilityName,
  slotDisplay,
  price,
  referralLink,
}) => {
  const { fromEmail } = resolveMailerConfig();
  if (!transporter) {
    initMailer();
  }

  const { subject, html, attachments, referralLink: effectiveReferralLink } =
    renderPatientReferralEmail({
      patientName,
      doctorName,
      doctorSpecialty,
      doctorPractice,
      referralId,
      scanType,
      bodyPart,
      contrastOption,
      facilityName,
      slotDisplay,
      price,
      referralLink,
    });

  if (!transporter) {
    console.log(`[LOCAL DEV EMAIL] Referral email to: ${toEmail} | Link: ${effectiveReferralLink}`);
    return { success: true, local: true };
  }

  try {
    const info = await transporter.sendMail({
      from: `"ResQ Healthcare" <${fromEmail}>`,
      to: toEmail,
      subject,
      html,
      ...(Array.isArray(attachments) && attachments.length > 0 ? { attachments } : {}),
    });
    console.log(`✓ Patient referral email sent to ${toEmail} (ID: ${info.messageId})`);
    return { success: true, info };
  } catch (error) {
    console.warn(
      `Could not send patient referral email (${error.message}). Link: ${effectiveReferralLink}`
    );
    return { success: false, error: error.message };
  }
};

export const sendPlainNotificationEmail = async ({ toEmail, subject, title, paragraphs = [], cta }) => {
  if (!toEmail) return { success: false, skipped: true };
  const { fromEmail } = resolveMailerConfig();
  if (!transporter) initMailer();

  const { html, attachments } = buildResqEmail({
    title: title || subject,
    preheader: paragraphs[0] || subject,
    eyebrow: 'ResQ Health update',
    headline: title || subject,
    illustration: 'security',
    introParagraphs: paragraphs.map((p) => escapeHtml(p)),
    ...(cta ? { cta } : {}),
    footerReason: 'You received this email regarding your ResQ Health account.',
  });

  if (!transporter) {
    console.log(`[LOCAL DEV EMAIL] To: ${toEmail} | Subject: ${subject}`);
    return { success: true, local: true };
  }

  try {
    const info = await transporter.sendMail({
      from: `"ResQ Healthcare" <${fromEmail}>`,
      to: toEmail,
      subject,
      html,
      ...(Array.isArray(attachments) && attachments.length > 0 ? { attachments } : {}),
    });
    return { success: true, info };
  } catch (error) {
    console.warn(`Could not send notification email (${error.message})`);
    return { success: false, error: error.message };
  }
};
