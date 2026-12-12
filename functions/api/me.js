// GET: who is signed in, whether they have Pro, and whether sign-in/payments are open yet.
import {json, currentUser} from '../../lib/pro.js';
export async function onRequestGet({request, env}) {
  const open = !!(env.DB && env.RESEND_API_KEY && env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_ID);
  const u = await currentUser(request, env);
  return json(u ? {open, signedIn: true, email: u.email, pro: u.pro, status: u.sub_status || null, until: u.period_end || null}
                : {open, signedIn: false});
}
