import {json, cookie, sha256, sessionCookie} from '../../lib/pro.js';
export async function onRequestPost({request, env}) {
  const t = cookie(request, 'fpr_s');
  if (t && env.DB) await env.DB.prepare('DELETE FROM sessions WHERE hash = ?').bind(await sha256(t)).run();
  return json({ok: true}, 200, {'set-cookie': sessionCookie('', 0)});
}
