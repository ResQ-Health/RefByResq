// GET /api/geo → { country: 'NG' | null }
// Netlify works out the visitor's country from their IP (context.geo); nothing is stored or sent elsewhere.
// Used only to pick the currency shown for empty amounts. Functions run before redirect rules, so this
// path is answered here and not proxied to the referral server.
export default async (_req, context) => {
  const raw = context?.geo?.country?.code;
  const country = typeof raw === 'string' && /^[A-Z]{2}$/.test(raw) ? raw : null;
  return new Response(JSON.stringify({ country }), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, max-age=3600' },
  });
};

export const config = { path: '/api/geo', method: ['GET'] };
