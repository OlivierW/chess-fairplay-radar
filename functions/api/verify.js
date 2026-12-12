// GET ?t=token: signs the user in (30-day session cookie) and returns to the site.
import {schema, sha256, randomToken, sessionCookie, site} from '../../lib/pro.js';
export async function onRequestGet({request, env}) {
  const t = new URL(request.url).searchParams.get('t') || '';
  const back = (q) => Response.redirect(`${site(env)}/?${q}#account`, 302);
  if (!env.DB || !/^[0-9a-f]{64}$/.test(t)) return back('signin=bad');
  await schema(env.DB);
  const h = await sha256(t);
  const row = await env.DB.prepare('DELETE FROM login_tokens WHERE hash = ? RETURNING email, expires').bind(h).first();
  if (!row || row.expires < Date.now()) return back('signin=expired');
  const now = new Date().toISOString(), s = randomToken();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO users (email, created_at) VALUES (?, ?) ON CONFLICT(email) DO NOTHING').bind(row.email, now),
    env.DB.prepare('INSERT INTO sessions (hash, email, expires) VALUES (?, ?, ?)').bind(await sha256(s), row.email, Date.now() + 30 * 864e5),
  ]);
  return new Response(null, {status: 302, headers: {location: `${site(env)}/?signin=ok#account`, 'set-cookie': sessionCookie(s, 30 * 86400)}});
}
