// POST: starts a Stripe Checkout subscription for the signed-in user; returns {url}.
import {json, currentUser, stripe, site} from '../../lib/pro.js';
export async function onRequestPost({request, env}) {
  const u = await currentUser(request, env);
  if (!u) return json({ok: false, error: 'Sign in first.'}, 401);
  if (u.pro) return json({ok: false, error: 'You already have Pro.'}, 400);
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_PRICE_ID) return json({ok: false, error: 'Payments are not open yet.'}, 503);
  const p = {mode: 'subscription', 'line_items[0][price]': env.STRIPE_PRICE_ID, 'line_items[0][quantity]': '1',
    client_reference_id: u.email, success_url: `${site(env)}/?pro=thanks#account`, cancel_url: `${site(env)}/?pro=cancel#account`,
    allow_promotion_codes: 'true', 'subscription_data[metadata][email]': u.email};
  if (u.stripe_customer) p.customer = u.stripe_customer; else p.customer_email = u.email;
  try { const s = await stripe(env, 'checkout/sessions', p); return json({ok: true, url: s.url}); }
  catch (e) { return json({ok: false, error: 'Could not start checkout: ' + e.message}, 502); }
}
