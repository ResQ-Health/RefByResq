// Links that come from data (patient links, centre websites) are only rendered if they are
// plain https (http on localhost for development). Blocks javascript:, data:, and the like.

export function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol === 'https:') return url.toString();
    if (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) return url.toString();
    return null;
  } catch {
    return null;
  }
}

/** Only https URLs, same-origin /api/files/ paths, blob: from this page, or data: PNG/JPEG are shown as images. */
export function safeImage(u: string | undefined): string | null {
  if (!u) return null;
  if (u.startsWith('blob:') || /^data:image\/(png|jpeg);base64,/.test(u)) return u;
  if (/^\/api\/files\/[A-Za-z0-9_/?=&%.-]+$/.test(u)) return u;
  return safeExternalUrl(u);
}
