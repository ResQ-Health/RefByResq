import { EMAIL_THEME, getSupportUrl, resolveAssets } from './theme.js';
import { buildResqEmail, escapeHtml } from './layout.js';

const formatGreeting = (name, fallback = 'there') => `Hi ${name || fallback}`;

export const renderOtpEmail = ({
  name = '',
  otp,
  expiresText = '10 minutes',
  purposeText,
  purpose = 'auth',
} = {}) => {
  const supportUrl = getSupportUrl();
  const safeSupport = escapeHtml(supportUrl);
  const isReset = purpose === 'reset';

  const defaultIntro = isReset
    ? `${name ? `${formatGreeting(name)}, enter` : 'Enter'} the code below to reset the password for your ResQ Health account.`
    : name
      ? `${formatGreeting(name)}, enter the code below to verify your account.`
      : 'Enter the code below to verify your email address.';

  const subject = isReset
    ? 'Reset your password · ResQ Health'
    : 'Verify your account · ResQ Health';

  const { html, attachments } = buildResqEmail({
    title: isReset ? 'Reset your password' : 'Verify your account',
    preheader: `Your ResQ verification code is ${otp}. Expires in ${expiresText}.`,
    eyebrow: 'Account security',
    headline: isReset ? 'Reset your password.' : 'One more step.',
    illustration: 'security',
    introParagraphs: [purposeText || defaultIntro],
    otpCode: String(otp || ''),
    otpNote: `Expires in <strong style="color:#141357;">${escapeHtml(expiresText)}</strong>. Please don&rsquo;t share it with anyone, ResQ will never ask for it.`,
    footerDividerHtml: `Didn&rsquo;t request this? You can safely ignore this email. If you&rsquo;re worried about your account, <a href="${safeSupport}" style="color:#1D74DC;text-decoration:underline;font-weight:600;">contact support</a>.`,
    footerReason: 'You received this email because an account action was requested with this address.',
  });

  return { subject, html, attachments };
};

export const renderPatientReferralEmail = ({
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
} = {}) => {
  const effectiveDoctor = doctorName || 'Your Doctor';
  const hasPrice = Boolean(price && Number(price) > 0);
  const formattedPrice = hasPrice ? `₦${Number(price).toLocaleString()}` : null;
  const patientPortalBase = (process.env.PATIENT_PORTAL_URL || 'https://resq-client.vercel.app').replace(/\/+$/, '');
  const effectiveReferralLink =
    referralLink && referralLink.includes('resq-client.vercel.app')
      ? referralLink
      : `${patientPortalBase}/?referralId=${referralId}`;

  const subject = `Medical Referral from ${effectiveDoctor}: ${scanType} - ${bodyPart} · ResQ Health`;
  const specialtyLine = [doctorSpecialty || 'Specialist', doctorPractice].filter(Boolean).join(' · ');

  const detailRows = [
    { label: 'Referral ID', value: referralId },
    { label: 'Referring doctor', value: effectiveDoctor },
    { label: 'Recommended scan', value: `${scanType} - ${bodyPart}` },
    { label: 'Protocol', value: contrastOption || 'Not Specified' },
    { label: 'Center', value: facilityName || 'Patient Choice (Open Referral)' },
    ...(slotDisplay ? [{ label: 'Selected slot', value: slotDisplay }] : []),
    ...(!hasPrice ? [{ label: 'Amount', value: 'Price determined by facility' }] : []),
  ];

  const { html, attachments } = buildResqEmail({
    title: hasPrice ? 'Payment required' : 'Medical scan referral',
    preheader: hasPrice
      ? `${effectiveDoctor} referred you for ${scanType} - ${bodyPart}. Complete payment of ${formattedPrice} to confirm.`
      : `${effectiveDoctor} referred you for ${scanType} - ${bodyPart} on ResQ Health.`,
    eyebrow: 'Clinical referral',
    headline: hasPrice ? 'Complete your booking.' : 'Medical scan referral.',
    illustration: hasPrice ? 'payment' : 'booking',
    introParagraphs: [
      `${formatGreeting(patientName, 'Valued Patient')}, ${effectiveDoctor} (${specialtyLine}) has referred you for a diagnostic imaging investigation on ResQ Health.`,
    ],
    amountLabel: hasPrice ? 'Amount due' : null,
    amountValue: formattedPrice,
    detailRows,
    callout: {
      title: hasPrice ? 'Slot on hold.' : 'Next step.',
      text: hasPrice
        ? `Please review your referral details and complete payment of ${formattedPrice} to finalize and confirm your appointment.`
        : 'Review your referral details, confirm your schedule, and continue to payment from your patient dashboard.',
    },
    cta: {
      label: hasPrice ? `Pay for appointment (${formattedPrice})` : 'Review booking & continue',
      url: effectiveReferralLink,
    },
    footerReason: `You received this email regarding clinical referral #${referralId} initiated by ${effectiveDoctor}.`,
  });

  return {
    subject,
    html,
    attachments,
    referralLink: effectiveReferralLink,
  };
};

export { EMAIL_THEME, getSupportUrl, resolveAssets, buildResqEmail, escapeHtml };
