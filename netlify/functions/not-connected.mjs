// Answers every /api call while REFERRAL_API_URL is not set (see scripts/netlify-redirects.mjs).
// The app treats 503 as "the server is not available" and shows its sign-in page.
export default async () =>
  new Response(JSON.stringify({ success: false, message: 'The ResQ server is not connected yet.' }), {
    status: 503,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
