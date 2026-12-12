// Stripe webhook: keeps users.sub_status / period_end in step with Stripe.
// Events: checkout.session.completed, customer.subscription.created|updated|deleted.
import {json, schema, stripe} from '../../../lib/pro.js';

async function verify(req, secret) {
  const sig = req.headers.get('stripe-signature') || '', body = await req.text();
  const parts = Object.fromEntries(sig.split(',').map(kv => kv.split('=')).map(([k, ...v]) => [k, v.join('=')]));
  const t = +parts.t, v1 = sig.split(',').filter(x => x.startsWith('v1=')).map(x => x.slice(3));
  if (!t || !v1.length || Math.abs(Date.now() / 1000 - t) > 300) return null;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`));
  const hex = [...new Uint8Array(mac)].map(x => x.toString(16).padStart(2, '0')).join('');
  let ok = false; for (const s of v1) if (s.length === hex.length) { let d = 0; for (let i = 0; i < s.length; i++) d |= s.charCodeAt(i) ^ hex.charCodeAt(i); if (!d) ok = true; }
  return ok ? JSON.parse(body) : null;
}

async function applySub(env, sub, emailHint) {
  let email = emailHint || sub.metadata?.email;
  if (!email) {
    const row = await env.DB.prepare('SELECT email FROM users WHERE stripe_customer = ?').bind(sub.customer).first();
    email = row?.email;
  }
  if (!email) return;
  const end = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end ?? null;
  await env.DB.prepare(`INSERT INTO users (email, created_at, stripe_customer, sub_status, period_end) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET stripe_customer = excluded.stripe_customer, sub_status = excluded.sub_status, period_end = excluded.period_end`)
    .bind(email.toLowerCase(), new Date().toISOString(), sub.customer, sub.status, end).run();
}

export async function onRequestPost({request, env}) {
  if (!env.STRIPE_WEBHOOK_SECRET || !env.DB) return json({ok: false}, 503);
  const ev = await verify(request, env.STRIPE_WEBHOOK_SECRET);
  if (!ev) return json({ok: false, error: 'bad signature'}, 400);
  await schema(env.DB);
  const o = ev.data.object;
  if (ev.type === 'checkout.session.completed' && o.mode === 'subscription') {
    const sub = await stripe(env, 'subscriptions/' + o.subscription, null, 'GET');
    await applySub(env, sub, o.client_reference_id || o.customer_details?.email);
  } else if (ev.type.startsWith('customer.subscription.')) {
    await applySub(env, o);
  }
  return json({ok: true});
}
