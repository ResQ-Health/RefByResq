// GET /api/geo → { country: 'NG' | null }
// Vercel adds x-vercel-ip-country (from the visitor's IP) to every request; nothing is stored or sent elsewhere.
// Used only to pick the currency shown for empty amounts. Merge note: keep the /api/geo rewrite above the /api catch-all.
export default function handler(req, res) {
  const raw = req.headers['x-vercel-ip-country'];
  const country = typeof raw === 'string' && /^[A-Z]{2}$/.test(raw) ? raw : null;
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.end(JSON.stringify({ country }));
}
