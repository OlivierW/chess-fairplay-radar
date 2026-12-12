// POST: opens Stripe's billing portal (cancel, change card, invoices); returns {url}.
import {json, currentUser, stripe, site} from '../../lib/pro.js';
export async function onRequestPost({request, env}) {
  const u = await currentUser(request, env);
  if (!u) return json({ok: false, error: 'Sign in first.'}, 401);
  if (!u.stripe_customer) return json({ok: false, error: 'No billing account yet.'}, 400);
  try { const s = await stripe(env, 'billing_portal/sessions', {customer: u.stripe_customer, return_url: `${site(env)}/#account`});
    return json({ok: true, url: s.url}); }
  catch (e) { return json({ok: false, error: 'Could not open billing: ' + e.message}, 502); }
}
