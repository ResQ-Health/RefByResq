// Profile photo: checked from the file's first bytes (not its name), cropped to a centred square,
// scaled to 512 px and re-encoded as JPEG in the browser. Re-encoding drops location and camera data.
export type PhotoProblem = 'type' | 'size' | 'read';
export const PHOTO_MAX_BYTES = 15 * 1024 * 1024; // before shrinking; phones take big photos

async function sniff(file: Blob): Promise<'image/jpeg' | 'image/png' | 'image/webp' | null> {
  const b = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

export async function preparePhoto(file: File, size = 512): Promise<{ blob: Blob; url: string } | { problem: PhotoProblem }> {
  if (file.size > PHOTO_MAX_BYTES) return { problem: 'size' };
  if (!(await sniff(file))) return { problem: 'type' };
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
    const side = Math.min(bmp.width, bmp.height);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = Math.min(size, side);
    const ctx = canvas.getContext('2d');
    if (!ctx) return { problem: 'read' };
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.86));
    if (!blob) return { problem: 'read' };
    return { blob, url: URL.createObjectURL(blob) };
  } catch {
    return { problem: 'read' };
  }
}

export const PHOTO_PROBLEM: Record<PhotoProblem, string> = {
  type: 'Use a JPG, PNG or WebP photo.',
  size: 'That photo is too large. Use one under 15 MB.',
  read: 'We could not read that photo. Try another.',
};

/** Only show photos from our own server or a data URL made here. */
export function safePhotoUrl(u: unknown): string | undefined {
  if (typeof u !== 'string' || !u) return undefined;
  if (u.startsWith('data:image/') || u.startsWith('blob:')) return u;
  try {
    const url = new URL(u, window.location.origin);
    return url.protocol === 'https:' || url.origin === window.location.origin ? url.href : undefined;
  } catch { return undefined; }
}
