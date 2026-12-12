// POST {email}: emails a one-time sign-in link (valid 20 minutes). No passwords.
import {EMAIL, json, schema, randomToken, sha256, sendMail, site} from '../../lib/pro.js';
export async function onRequestPost({request, env}) {
  if (!env.DB || !env.RESEND_API_KEY) return json({ok: false, error: 'Sign-in is not open yet.'}, 503);
  let d; try { d = await request.json(); } catch { return json({ok: false, error: 'Bad request.'}, 400); }
  if (d.website) return json({ok: true});
  const email = String(d.email || '').trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) return json({ok: false, error: 'Please enter a valid email address.'}, 400);
  await schema(env.DB);
  const now = Date.now();
  await env.DB.prepare('DELETE FROM login_tokens WHERE expires < ?').bind(now).run();
  const recent = await env.DB.prepare('SELECT COUNT(*) n FROM login_tokens WHERE email = ? AND expires > ?').bind(email, now + 19 * 60e3).first();
  if (recent.n) return json({ok: true});              // one link per minute per address
  const t = randomToken();
  await env.DB.prepare('INSERT INTO login_tokens (hash, email, expires) VALUES (?, ?, ?)').bind(await sha256(t), email, now + 20 * 60e3).run();
  const link = `${site(env)}/api/verify?t=${t}`;
  try {
    await sendMail(env, email, 'Your Fair-Play Radar sign-in link',
      `Click to sign in to Fair-Play Radar:\n\n${link}\n\nThe link works once and expires in 20 minutes. If you didn't ask for it, ignore this email.\n\nFair-Play Radar is not affiliated with Chess.com.`);
  } catch { return json({ok: false, error: 'Could not send the email. Try again later.'}, 502); }
  return json({ok: true});
}
export const onRequest = () => json({ok: false, error: 'Use POST.'}, 405);
