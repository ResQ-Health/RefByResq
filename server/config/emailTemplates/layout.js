import { EMAIL_THEME, getSupportUrl, resolveAssets } from './theme.js';

export const escapeHtml = (value) => {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

/**
 * Master ResQ Email Kit (Direction 03) HTML shell.
 * Composes optional blocks in an Outlook/Gmail/Zoho/mobile-safe table layout
 * identical to the Patient & Provider platform templates.
 */
export const buildResqEmail = ({
  title = EMAIL_THEME.brandName,
  preheader = '',
  eyebrow = EMAIL_THEME.brandName,
  headline = EMAIL_THEME.tagline,
  illustration = 'booking',
  introParagraphs = [],
  otpCode = null,
  otpNote = null,
  amountLabel = null,
  amountValue = null,
  detailRows = [],
  callout = null,
  customBodyHtml = null,
  cta = null,
  footerDividerHtml = null,
  footerReason = 'You received this email because of activity on your ResQ Health account.',
} = {}) => {
  const { colors, fonts, bottomBar, brandName, tagline } = EMAIL_THEME;
  const supportUrl = getSupportUrl();
  const year = new Date().getFullYear();
  const { logoSrc, illusSrc, attachments } = resolveAssets(illustration);

  const introHtml =
    introParagraphs.length > 0
      ? `<tr><td class="px" bgcolor="${colors.cardBg}" style="background-color:${colors.cardBg};padding:32px 40px 0;">${introParagraphs
          .map(
            (p, idx) =>
              `<p style="margin:${idx === 0 ? '0' : '14px 0 0'};font-family:${fonts.body};font-size:16px;line-height:26px;font-weight:500;color:${colors.bodyText};max-width:440px;">${escapeHtml(p)}</p>`
          )
          .join('')}</td></tr>`
      : '';

  const otpHtml = otpCode
    ? `<tr><td class="px" align="center" bgcolor="${colors.cardBg}" style="background-color:${colors.cardBg};padding:28px 40px 0;"><p class="code" style="margin:0;font-family:${fonts.mono};font-size:50px;line-height:58px;font-weight:700;letter-spacing:14px;color:${colors.navy};">${escapeHtml(otpCode)}</p>${
        otpNote
          ? `<p style="margin:10px 0 0;font-family:${fonts.body};font-size:15px;line-height:24px;font-weight:500;color:${colors.bodyText};">${otpNote}</p>`
          : ''
      }</td></tr>`
    : '';

  const amountHtml = amountValue
    ? `<tr><td class="px" align="center" bgcolor="${colors.cardBg}" style="background-color:${colors.cardBg};padding:28px 40px 0;"><p style="margin:0 0 6px;font-family:${fonts.body};font-size:12px;line-height:16px;font-weight:600;letter-spacing:1.5px;text-transform:uppercase;color:${colors.mutedText};">${escapeHtml(amountLabel || 'Amount')}</p><p class="amount" style="margin:0;font-family:${fonts.display};font-size:48px;line-height:56px;font-weight:700;letter-spacing:-0.5px;color:${colors.navy};">${escapeHtml(amountValue)}</p></td></tr>`
    : '';

  const validRows = (detailRows || []).filter(
    (row) => row && row.label && row.value !== undefined && row.value !== null && String(row.value).trim() !== ''
  );
  const detailsHtml =
    validRows.length > 0
      ? `<tr><td class="px" bgcolor="${colors.cardBg}" style="background-color:${colors.cardBg};padding:28px 40px 0;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td bgcolor="${colors.detailCardBg}" style="background-color:${colors.detailCardBg};border-radius:12px;padding:6px 24px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${validRows
          .map((row, idx) => {
            const border = idx === 0 ? '' : `border-top:1px solid ${colors.border};`;
            return `<tr><td class="il" width="38%" valign="top" style="${border}padding:14px 12px 14px 0;font-family:${fonts.body};font-size:13px;line-height:20px;font-weight:500;color:${colors.mutedText};">${escapeHtml(row.label)}</td><td valign="top" style="${border}padding:14px 0;font-family:${fonts.body};font-size:15px;line-height:20px;font-weight:600;color:${colors.navy};">${escapeHtml(row.value)}</td></tr>`;
          })
          .join('')}</table></td></tr></table></td></tr>`
      : '';

  const calloutHtml = callout
    ? `<tr><td class="px" bgcolor="${colors.cardBg}" style="background-color:${colors.cardBg};padding:24px 40px 0;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td bgcolor="${colors.calloutBg}" style="background-color:${colors.calloutBg};border-left:4px solid ${colors.calloutBorder};border-radius:8px;padding:16px 20px;font-family:${fonts.body};font-size:14px;line-height:22px;font-weight:500;color:${colors.bodyText};">${
        callout.title ? `<strong style="color:${colors.navy};">${escapeHtml(callout.title)}</strong> ` : ''
      }${escapeHtml(callout.text)}</td></tr></table></td></tr>`
    : '';

  const customHtml = customBodyHtml
    ? `<tr><td class="px" bgcolor="${colors.cardBg}" style="background-color:${colors.cardBg};padding:24px 40px 0;"><div style="font-family:${fonts.body};font-size:15px;line-height:24px;font-weight:500;color:${colors.bodyText};">${customBodyHtml}</div></td></tr>`
    : '';

  const ctaHtml =
    cta && cta.label && cta.url
      ? `<tr><td class="px" bgcolor="${colors.cardBg}" style="background-color:${colors.cardBg};padding:28px 40px 0;"><table role="presentation" cellspacing="0" cellpadding="0" border="0" class="btn-table"><tr><td align="center" bgcolor="${colors.buttonBg}" style="background-color:${colors.buttonBg};border-radius:8px;"><a href="${escapeHtml(cta.url)}" style="display:inline-block;padding:16px 32px;font-family:${fonts.body};font-size:16px;line-height:20px;font-weight:600;color:${colors.buttonText};text-decoration:none;border-radius:8px;">${escapeHtml(cta.label)}</a></td></tr></table></td></tr>`
      : '';

  const dividerHtml = footerDividerHtml
    ? `<tr><td class="px" bgcolor="${colors.cardBg}" style="background-color:${colors.cardBg};padding:30px 40px 0;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="border-top:1px solid ${colors.border};padding-top:22px;"><p style="margin:0;font-family:${fonts.body};font-size:14px;line-height:22px;font-weight:500;color:${colors.bodyText};">${footerDividerHtml}</p></td></tr></table></td></tr>`
    : '';

  const barHtml = bottomBar
    .map(
      (seg) =>
        `<td height="6" width="${seg.width}" bgcolor="${seg.color}" style="height:6px;font-size:0;line-height:0;">&nbsp;</td>`
    )
    .join('');

  const html = `<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(title)} &middot; ${escapeHtml(brandName)}</title>
<!--[if mso]>
<noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript>
<style>table,td,div,p,a,h1{font-family:Arial,Helvetica,sans-serif !important;}</style>
<![endif]-->
<link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@500;600;700&display=swap" rel="stylesheet">
<style>
  :root { color-scheme: light only; supported-color-schemes: light; }
  body { margin:0; padding:0; width:100%; -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
  table { border-collapse:collapse; mso-table-lspace:0; mso-table-rspace:0; }
  img { border:0; outline:none; text-decoration:none; -ms-interpolation-mode:bicubic; display:block; }
  a { color:${colors.link}; }
  @media only screen and (max-width:620px) {
    .container { width:100% !important; }
    .px { padding-left:24px !important; padding-right:24px !important; }
    .px-hero { padding-left:12px !important; padding-right:12px !important; }
    .hero-pad { padding:28px 22px !important; }
    .illus, .illus img { width:96px !important; height:96px !important; }
    .illus-cell { width:96px !important; }
    .headline { font-size:34px !important; line-height:40px !important; max-width:none !important; }
    .code { font-size:38px !important; letter-spacing:8px !important; }
    .amount { font-size:40px !important; line-height:48px !important; }
    .btn-table { width:100% !important; }
    .il { width:42% !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:${colors.canvasBg};">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${escapeHtml(preheader || headline)}&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${colors.canvasBg}" style="background-color:${colors.canvasBg};">
<tr><td align="center" style="padding:32px 12px 0;">
<!--[if mso]><table role="presentation" width="600" align="center" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" class="container" style="width:600px;max-width:600px;">
<tr><td class="px" bgcolor="${colors.cardBg}" style="background-color:${colors.cardBg};padding:36px 40px 24px;"><img src="${escapeHtml(logoSrc)}" width="180" height="63" alt="${escapeHtml(brandName)}" style="display:block;width:180px;height:auto;"></td></tr>
<tr><td class="px-hero" bgcolor="${colors.cardBg}" style="background-color:${colors.cardBg};padding:0 24px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>
<td class="hero-pad" bgcolor="${colors.heroBg}" style="background-color:${colors.heroBg};border-radius:12px;padding:44px 32px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>
<td valign="middle">
<p style="margin:0 0 12px;font-family:${fonts.body};font-size:12px;line-height:16px;font-weight:600;letter-spacing:2px;text-transform:uppercase;color:${colors.navy};">${escapeHtml(eyebrow)}</p>
<h1 class="headline" style="margin:0;font-family:${fonts.display};font-size:44px;line-height:50px;font-weight:700;letter-spacing:-0.5px;color:${colors.navy};max-width:300px;">${escapeHtml(headline)}</h1>
</td>
<td class="illus-cell" width="160" valign="middle" align="right" style="width:160px;padding-left:12px;">
<img class="illus" src="${escapeHtml(illusSrc)}" width="160" height="160" alt="" role="presentation" style="display:block;width:160px;height:160px;">
</td></tr></table></td></tr></table></td></tr>
${introHtml}
${otpHtml}
${amountHtml}
${detailsHtml}
${calloutHtml}
${customHtml}
${ctaHtml}
${dividerHtml}
<tr><td bgcolor="${colors.cardBg}" style="background-color:${colors.cardBg};font-size:0;line-height:0;height:40px;">&nbsp;</td></tr>
<tr><td class="px" bgcolor="${colors.canvasBg}" style="background-color:${colors.canvasBg};padding:30px 40px 34px;border-top:1px solid ${colors.border};">
<p style="margin:0 0 6px;font-family:${fonts.display};font-size:20px;line-height:26px;font-weight:700;color:${colors.navy};">${escapeHtml(tagline)}</p>
<p style="margin:0;font-family:${fonts.body};font-size:12px;line-height:20px;font-weight:500;color:${colors.mutedText};">${escapeHtml(brandName)} &nbsp;&middot;&nbsp; <a href="${escapeHtml(supportUrl)}" style="color:${colors.link};text-decoration:underline;">Help &amp; Support</a><br>&copy; ${year} ${escapeHtml(brandName)}. ${escapeHtml(footerReason)}</p>
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
<tr><td style="font-size:0;line-height:0;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>${barHtml}</tr></table></td></tr>
</table>
</body>
</html>`;

  return { html, attachments };
};
