// /api/* → the referral server, for when this app is deployed as its own Vercel project.
// The browser only ever talks to this app's own domain, so the content security policy stays 'self' and the
// referral server needs no CORS change. Set REFERRAL_API_URL (server-side, not VITE_) to the referral server's
// origin, e.g. https://resq-health-referral-system.vercel.app. Deployed inside the referral-system repo instead,
// that repo's own api/index.js (the Express server) takes this file's place.
const UPSTREAM = (process.env.REFERRAL_API_URL || '').replace(/\/+$/, '');
const TIMEOUT_MS = 25_000;
// Headers the browser sends that the referral server needs; everything else (cookies, hop-by-hop) stays here.
const PASS_REQUEST = ['authorization', 'content-type', 'accept', 'accept-language', 'x-request-id'];
const PASS_RESPONSE = ['content-type', 'content-disposition', 'retry-after', 'x-request-id'];

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 12 * 1024 * 1024) throw Object.assign(new Error('too large'), { status: 413 });
    chunks.push(chunk);
  }
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

export default async function handler(req, res) {
  if (!UPSTREAM || !/^https:\/\//.test(UPSTREAM)) {
    return send(res, 503, { success: false, message: 'The ResQ server is not connected yet.' });
  }
  // req.url keeps the original path (/api/referrals?search=…); only /api/ paths are forwarded.
  const url = new URL(req.url || '/', 'http://local');
  if (!url.pathname.startsWith('/api/')) return send(res, 404, { success: false, message: 'Not found' });

  const headers = {};
  for (const h of PASS_REQUEST) if (req.headers[h]) headers[h] = req.headers[h];
  const ip = req.headers['x-forwarded-for'];
  if (ip) headers['x-forwarded-for'] = String(ip);

  let body;
  try {
    body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
  } catch (e) {
    return send(res, e.status || 400, { success: false, message: e.status === 413 ? 'That file is too large.' : 'Could not read the request.' });
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const upstream = await fetch(UPSTREAM + url.pathname + url.search, { method: req.method, headers, body, redirect: 'manual', signal: ctrl.signal });
    res.statusCode = upstream.status;
    for (const h of PASS_RESPONSE) {
      const v = upstream.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.end(Buffer.from(await upstream.arrayBuffer()));
  } catch (e) {
    send(res, ctrl.signal.aborted ? 504 : 502, { success: false, message: 'The ResQ server did not answer. Try again in a moment.' });
  } finally {
    clearTimeout(timer);
  }
}
