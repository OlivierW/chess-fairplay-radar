// Shared helpers for Fair-Play Radar Pro (Cloudflare Pages Functions).
// Bindings: DB (D1). Secrets/vars: STRIPE_SECRET_KEY, STRIPE_PRICE_ID (optional; defaults to the live Pro price), STRIPE_WEBHOOK_SECRET,
// RESEND_API_KEY, MAIL_FROM (e.g. "Fair-Play Radar <alerts@chess-fairplay-radar.com>"), SITE_URL.
export const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[A-Za-z]{2,}$/;
export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: {'content-type': 'application/json', 'cache-control': 'no-store', ...headers}});
const DAY = 864e5;

export async function schema(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS users (email TEXT PRIMARY KEY, created_at TEXT NOT NULL,
      stripe_customer TEXT, sub_status TEXT, period_end INTEGER, chess_username TEXT)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS login_tokens (hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires INTEGER NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires INTEGER NOT NULL)`),
  ]);
}

export function randomToken() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return [...b].map(x => x.toString(16).padStart(2, '0')).join('');
}
export async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join('');
}

export function cookie(req, name) {
  const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? m[1] : null;
}
export const sessionCookie = (token, maxAge) =>
  `fpr_s=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

// Returns {email, pro, period_end, sub_status} for the signed-in user, or null.
export async function currentUser(req, env) {
  const t = cookie(req, 'fpr_s');
  if (!t || !env.DB) return null;
  await schema(env.DB);
  const s = await env.DB.prepare('SELECT email, expires FROM sessions WHERE hash = ?').bind(await sha256(t)).first();
  if (!s || s.expires < Date.now()) return null;
  const u = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(s.email).first();
  if (!u) return null;
  const pro = ['active', 'trialing', 'past_due'].includes(u.sub_status) && (!u.period_end || u.period_end * 1000 > Date.now() - 3 * DAY);
  return {...u, pro};
}

export async function stripe(env, path, params, method = 'POST') {
  const body = params ? new URLSearchParams(params).toString() : undefined;
  const r = await fetch('https://api.stripe.com/v1/' + path, {method,
    headers: {authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'content-type': 'application/x-www-form-urlencoded',
      'stripe-version': '2026-04-22.dahlia'}, body});   // first version with Managed Payments
  const d = await r.json();
  if (!r.ok) throw new Error(d.error?.message || 'Stripe error ' + r.status);
  return d;
}

export async function sendMail(env, to, subject, text) {
  const r = await fetch('https://api.resend.com/emails', {method: 'POST',
    headers: {authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json'},
    body: JSON.stringify({from: env.MAIL_FROM, to: [to], subject, text})});
  if (!r.ok) throw new Error('mail ' + r.status);
}

export const site = env => (env.SITE_URL || 'https://chess-fairplay-radar.com').replace(/\/$/, '');

// Live price of the "Fair-Play Radar Pro" product ($4/month, tax code txcd_10103000) in the O.T.W. Industries account.
export const PRO_PRICE = 'price_1Uli9UCMvLhjCbVhv99Jm9Te';
