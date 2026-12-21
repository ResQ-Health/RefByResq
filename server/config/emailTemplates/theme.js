const DEFAULT_PUBLIC_ASSET_BASE = 'https://resq-client.vercel.app/email-assets/';

/**
 * Central brand & visual tokens for ResQ Email Kit (Direction 03 · "The Friendly Healthcare").
 * Kept in sync with the patient/provider platform email kit.
 */
export const EMAIL_THEME = {
  brandName: 'ResQ Health',
  tagline: 'Here for your health.',
  colors: {
    canvasBg: '#F3F5FA',
    cardBg: '#FFFFFF',
    heroBg: '#E8F5FB',
    detailCardBg: '#F3F5FA',
    calloutBg: '#E8F5FB',
    calloutBorder: '#24A0E3',
    navy: '#181962',
    bodyText: '#4A4B6A',
    mutedText: '#5D5F7E',
    border: '#E3E6F0',
    link: '#1C79D7',
    buttonBg: '#181962',
    buttonText: '#FFFFFF',
  },
  fonts: {
    display: "Coolvetica,'Helvetica Neue',Helvetica,Arial,sans-serif",
    body: "Montserrat,'Helvetica Neue',Helvetica,Arial,sans-serif",
    mono: "'Courier New',Courier,monospace",
  },
  bottomBar: [
    { width: '14%', color: '#742FC0' },
    { width: '14%', color: '#B44FD5' },
    { width: '14%', color: '#F998FF' },
    { width: '16%', color: '#1C79D7' },
    { width: '14%', color: '#24A0E3' },
    { width: '14%', color: '#42A8F7' },
    { width: '14%', color: '#59EBE9' },
  ],
  illustrations: {
    booking: { file: 'booking.png', publicName: 'hero-booking@2x.png' },
    security: { file: 'security.png', publicName: 'hero-verification@2x.png' },
    payment: { file: 'payment.png', publicName: 'hero-payment@2x.png' },
    report: { file: 'report.png', publicName: 'hero-report@2x.png' },
  },
  logo: {
    file: 'logo.png',
    publicName: 'resq-logo@2x.png',
  },
};

export const getSupportUrl = () => {
  const explicit = (process.env.SUPPORT_URL || '').trim();
  if (explicit) return explicit;
  const base = (
    process.env.PATIENT_PORTAL_URL ||
    process.env.FRONTEND_URL ||
    'https://resqhealth.africa'
  )
    .trim()
    .replace(/\/+$/, '');
  return `${base}/support`;
};

/**
 * Resolve logo & illustration sources as public HTTPS URLs so images render
 * directly across all email clients without appearing as file attachments.
 */
export const resolveAssets = (illustrationKey = 'booking') => {
  const illus = EMAIL_THEME.illustrations[illustrationKey] || EMAIL_THEME.illustrations.booking;
  const assetBase = (process.env.EMAIL_ASSET_BASE_URL || DEFAULT_PUBLIC_ASSET_BASE).trim();
  const normalizedBase = assetBase.endsWith('/') ? assetBase : `${assetBase}/`;

  return {
    logoSrc: `${normalizedBase}${EMAIL_THEME.logo.publicName}`,
    illusSrc: `${normalizedBase}${illus.publicName}`,
    attachments: [],
  };
};
