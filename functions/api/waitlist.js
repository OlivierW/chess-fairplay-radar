// Cloudflare Pages Function: "Get alerts" waitlist.
// Needs a D1 database bound as DB (Pages project → Settings → Bindings). The table is created on first use.
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[A-Za-z]{2,}$/;
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: {'content-type': 'application/json', 'cache-control': 'no-store'}});

async function table(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS waitlist (
    email TEXT PRIMARY KEY, chess_username TEXT, source TEXT, created_at TEXT NOT NULL)`).run();
}

export async function onRequestPost({request, env}) {
  if (!env.DB) return json({ok: false, error: 'Sign-ups are not open yet.'}, 503);
  let d;
  try { d = await request.json(); } catch { return json({ok: false, error: 'Bad request.'}, 400); }
  if (d.website) return json({ok: true});                       // honeypot: bots fill hidden fields
  const email = String(d.email || '').trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) return json({ok: false, error: 'Please enter a valid email address.'}, 400);
  await table(env.DB);
  if (d.remove) {
    await env.DB.prepare('DELETE FROM waitlist WHERE email = ?').bind(email).run();
    return json({ok: true, removed: true});
  }
  const user = String(d.username || '').trim().slice(0, 40).replace(/[^A-Za-z0-9_-]/g, '') || null;
  const source = String(d.source || '').slice(0, 20).replace(/[^a-z-]/g, '') || null;
  await env.DB.prepare(`INSERT INTO waitlist (email, chess_username, source, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET chess_username = COALESCE(excluded.chess_username, chess_username)`)
    .bind(email, user, source, new Date().toISOString()).run();
  return json({ok: true});
}

export const onRequest = () => json({ok: false, error: 'Use POST.'}, 405);
