/* Research tab: draws data/research/latest.json (rebuilt daily by .github/workflows/research.yml). */
(() => {
const $ = id => document.getElementById(id);
const nf = v => v == null ? '—' : Math.round(+v).toLocaleString('en-US');
const p2 = v => v == null ? '—' : (+v).toFixed(2) + '%';
const p1 = v => v == null ? '—' : (+v).toFixed(1) + '%';
const x1 = v => v == null ? '—' : (+v).toFixed(1);
const D3 = 'https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js';
let R = null, H = [], loading = null;

/* ---------- sections: id, title, note, chart, data key, options ---------- */
const S = [
  {sec: 's-time', h: '1 · Over time'},
  {id: 'c-daily', h: 'Daily estimate', test: 'day_to_day', c: 'daily', k: 'daily', wide: 1,
   note: o => `Each dot is one day's share of unique opponents later closed for fair play, from a stable group of ${nf(o.panel)} players active across the whole window. Raw shares understate recent days because bans keep arriving for weeks, so each day is divided by the share of bans already visible at that game's age. The line is a 7-day average and the band is the 95% range.`,
   legend: [['var(--ink)', 'Daily estimate'], ['var(--mute)', 'Raw (bans visible so far)'], ['var(--mid)', 'Window average']]},
  {id: 'c-trend', h: 'How the estimate has moved', c: 'trend', k: '_history', wide: 1,
   note: () => 'One point per daily update: the lag-adjusted daily rate and the raw share of opponents already closed, over the rolling 8-week window.',
   legend: [['var(--ink)', 'Lag-adjusted daily rate'], ['var(--mute)', 'Share of opponents already closed']]},
  {id: 'c-weekly', h: 'Weekly view', c: 'weekly', k: 'weekly',
   note: () => 'Bars show bans visible so far; the dot is the lag-adjusted estimate. Recent weeks look low until their bans arrive.'},
  {id: 'c-lagcurve', h: 'How fast bans arrive', c: 'lagcurve', k: 'lag_curve',
   note: o => `Share of eventual bans visible N days after the game, from ${nf(o.lag_n)} games at least 40 days old.`},
  {id: 'c-lag', h: 'Time from game to ban', c: 'sbar', k: 'lag', o: {v: 'pct', n: 'accounts', u: '%'},
   note: () => 'Days from the game to the cheater\'s last login, which is roughly when the account was closed.'},
  {sec: 's-when', h: '2 · When: hour and day'},
  {id: 'c-hour', h: 'Hour of day', test: 'hour', c: 'hbar', k: 'by_hour', wide: 1,
   note: () => 'Share of games against a later-banned opponent, by the hour the game ended. Whiskers show the 95% range; the dashed line is the average.'},
  {id: 'c-day', h: 'Day of week', test: 'day', c: 'hbar', k: 'by_day'},
  {id: 'c-weekend', h: 'Weekend vs weekday', test: 'weekend', c: 'hbar', k: 'weekend'},
  {id: 'c-heat', h: 'Weekday × time block (UTC)', c: 'heat', k: 'heatmap', wide: 1,
   note: () => 'Darker cells have a higher ban rate. Single cells are small, so expect noise.'},
  {sec: 's-who', h: '3 · Who: account age, game type, rating'},
  {id: 'c-age', h: 'Opponent account age', test: 'age', c: 'hbar', k: 'by_account_age', wide: 1,
   note: () => 'Account age at the time of the game. This feeds the Radar\'s risk score directly (see below).'},
  {id: 'c-tc', h: 'Game type', test: 'tc', c: 'hbar', k: 'by_time_class'},
  {id: 'c-rated', h: 'Rated vs unrated', test: 'rated', c: 'hbar', k: 'rated', note: () => 'Cheaters play rated games; unrated numbers are small.'},
  {id: 'c-agetc', h: 'Account age × game type', c: 'agetc', k: 'age_x_tc', wide: 1,
   legend: [['var(--hi)', '≤14 days'], ['var(--ink)', '15 days–1 year'], ['var(--mute)', '1+ years']]},
  {id: 'c-opprating', h: 'Opponent rating at game time', test: 'opp_rating', c: 'hbar', k: 'by_opp_rating'},
  {id: 'c-gap', h: 'Rating gap', test: 'gap', c: 'hbar', k: 'by_gap', note: () => 'A rating that climbs fast outruns matchmaking, so cheaters show up as mismatches.'},
  {sec: 's-where', h: '4 · Where'},
  {id: 'c-country', h: 'Ban rate by opponent country', test: 'country', c: 'hbar', k: 'by_country', wide: 1,
   note: () => 'Countries with enough unique opponents, by the country on each profile (self-reported).'},
  {id: 'c-bc', h: 'Where caught cheaters come from', c: 'sbar', k: 'banned_countries', o: {v: 'share', n: 'accounts', u: '%'},
   note: () => 'Share of all banned opponents. Large player bases dominate.'},
  {id: 'c-seedc', h: 'Exposure by player country', test: 'seed_country', c: 'hbar', k: 'by_seed_country'},
  {sec: 's-impact', h: '5 · Impact on ordinary players'},
  {id: 'c-outcome', h: 'Results vs caught cheaters', test: 'outcome', c: 'outcome', k: 'outcome',
   legend: [['var(--lo)', 'Win'], ['var(--mute)', 'Draw'], ['var(--hi)', 'Loss']]},
  {id: 'c-exposure', h: 'Per-player exposure', c: 'sbar', k: 'exposure', o: {v: 'pct', n: 'players', u: '%'},
   note: () => 'Players with 20+ games, by share of their games against caught cheaters.'},
  {id: 'c-seedr', h: 'Exposure by your rating', test: 'seed_rating', c: 'hbar', k: 'by_seed_rating'},
  {id: 'c-repeat', h: 'Repeat encounters', c: 'sbar', k: 'repeat', o: {v: 'accounts', u: ''},
   note: o => `The same cheater is rarely met twice: ${p1(o.repeat_pct)} were met more than once.`},
  {sec: 's-type', h: '6 · Type of cheater and starting rating'},
  {id: 'c-behaviour', h: 'Behaviour patterns of caught cheaters', c: 'sbar', k: 'behaviour', o: {v: 'pct', n: 'accounts', u: '%'}, wide: 1,
   note: () => 'Chess.com doesn\'t publish how each account cheated. These groups come from each banned account\'s history: patterns, not confirmed methods.'},
  {id: 'c-start', h: 'Rating when they joined', test: 'start', c: 'pair', k: 'start_rating', o: {l: 'band'},
   note: o => `Rating after the first rated game: median ${nf(o.start_banned)} for cheaters vs ${nf(o.start_control)} for clean players.`,
   legend: [['var(--hi)', 'Banned'], ['var(--mute)', 'Clean (random sample)']]},
  {id: 'c-climb', h: 'Rating climb after joining', test: 'climb', c: 'pair', k: 'climb', o: {l: 'label'},
   note: o => `Median climb from first to latest rating: ${sg(o.climb_banned)} for cheaters vs ${sg(o.climb_control)} for clean players.`,
   legend: [['var(--hi)', 'Banned'], ['var(--mute)', 'Clean']]},
  {id: 'c-months', h: 'Months of play before the ban', c: 'sbar', k: 'months_active', o: {v: 'accounts', u: ''}},
];
const sg = v => v == null ? '—' : (v > 0 ? '+' : '') + Math.round(v);

/* ---------- loading ---------- */
function loadScript(src) {
  return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
}
async function getData() {
  const [r, h] = await Promise.all([
    fetch('data/research/latest.json', {cache: 'no-cache'}).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }),
    fetch('data/research/history.json', {cache: 'no-cache'}).then(r => r.ok ? r.json() : []).catch(() => []),
  ]);
  R = r; H = h; window.fprResearch = r;
  return r;
}
window.fprResearchData = () => loading ||= getData();   // shared with the Radar's risk score

async function open() {
  if ($('rBody').dataset.done) { drawAll(); return; }
  try {
    await Promise.all([window.fprResearchData(), window.d3 ? null : loadScript(D3)]);
    build(); $('rBody').dataset.done = 1; drawAll();
  } catch (e) {
    $('rTake').textContent = 'The research data could not load (' + e.message + '). Try again later.';
  }
}
window.fprOpenResearch = open;

/* ---------- page ---------- */
function build() {
  const o = R.overview, T = Object.fromEntries(R.tests.map(t => [t.key, t]));
  const fd = s => new Date(s + 'T12:00Z').toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'});
  $('rUpd').textContent = `Updated ${new Date(R.updated).toLocaleString('en-US', {dateStyle: 'medium', timeStyle: 'short'})} · games ${fd(R.window.start)} – ${fd(R.window.end)} · ${nf(o.games_n)} games, ${nf(o.opp_n)} opponents, ${nf(o.seeds)} sampled players`;
  const quiet = ['hour', 'day'].filter(k => T[k] && T[k].pv >= 0.05).length;
  $('rTake').textContent = `On a typical day about ${p2(o.adj_mean)} of the opponents ordinary players meet are cheaters who later get caught, about 1 game in ${nf(o.adj_mean ? 100 / o.adj_mean : null)}. ` +
    (o.new_vs_old ? `Opponents on accounts 14 days old or newer are closed ${x1(o.new_vs_old)}× as often as accounts over 3 years old. ` : '') +
    (quiet === 2 ? 'No hour of the day or day of the week stands out.' : quiet === 1 ? 'Only one of hour of day and day of week shows a difference, and it is weak given how many tests run here.' : 'Both hour and weekday show differences in this window.');
  const K = [
    [p2(o.adj_mean), `average daily share of opponents who are caught cheaters (lag-adjusted). Daily range ${p2(o.adj_min)}–${p2(o.adj_max)}`],
    [p2(o.opp_pct), `of ${nf(o.opp_n)} unique opponents already closed for fair play (95% range ${p2(o.opp_lo)}–${p2(o.opp_hi)})`],
    [p1(o.seeds_met_pct), `of active players (20+ games) met at least one caught cheater in 8 weeks`],
    [x1(o.new_vs_old) + '×', `ban rate of opponents ≤14 days old vs. 3+ years (${p2(o.new_rate)} vs ${p2(o.old_rate)})`],
    [x1(o.lag_median) + ' days', `median time from a game to the cheater's closure. ${p1(o.lag_within_1)} were gone within a day`],
    [p1(o.loss_vs_banned), `loss rate against caught cheaters, vs ${p1(o.loss_vs_clean)} against clean opponents`],
  ];
  $('rKpis').innerHTML = K.map(([v, l]) => `<div class="fig"><strong>${esc(v)}</strong><small>${esc(l)}</small></div>`).join('');

  let html = '', inSec = false;
  for (const s of S) {
    if (s.sec) { if (inSec) html += '</div>'; html += `<h2 id="${s.sec}" class="rsec">${esc(s.h)}</h2><div class="rgrid">`; inSec = true; continue; }
    if (s.k === '_history' && H.length < 2) continue;
    if (s.k !== '_history' && !(R[s.k] || []).length) continue;
    const t = s.test && T[s.test];
    html += `<section class="rcard${s.wide ? ' wide' : ''}" id="${s.id}-wrap"><h3>${esc(s.h)}${t ? ` <span class="pv ${t.pv < 0.05 ? 'yes' : ''}">${esc(t.verdict)} · p ${esc(t.p)}</span>` : ''}</h3>` +
      (s.note ? `<p class="note">${esc(s.note(o))}</p>` : '') +
      (s.legend ? `<div class="key">${s.legend.map(([c, l]) => `<span><i style="background:${c}"></i>${esc(l)}</span>`).join('')}</div>` : '') +
      `<div class="rc" id="${s.id}" data-i="${S.indexOf(s)}"></div></section>`;
  }
  $('rBody').innerHTML = html + '</div>';
  $('rTests').innerHTML = R.tests.map(t => `<tr><td>${esc(t.dimension)}</td><td class="n">${esc(t.p)}</td><td>${esc(t.verdict)}</td></tr>`).join('');
  const m = R.model, ex = w => `×${Math.exp(w).toFixed(2)}`, wf = w => (w > 0 ? '+' : '') + w.toFixed(2);
  const row = (l, w, a = '—', b = '—') => `<tr><td>${esc(l)}</td><td class="n">${a}</td><td class="n">${b}</td><td class="n">${wf(w)}</td><td class="n">${ex(w)}</td></tr>`;
  const head = '<div class="scroll cmp"><table class="stack"><thead><tr><th>Signal</th><th>Games in sample</th><th>Later closed</th><th>Weight (log-odds)</th><th>Effect on odds</th></tr></thead><tbody>';
  const ageRows = m.age.map(a => row('Account age at your game: ' + a.label, a.w, a.games != null ? nf(a.games) : '—', a.pct != null ? p2(a.pct) : '—')).join('');
  const tcRows = Object.entries(m.tc).map(([k, w]) => row('Game type: ' + k, w)).join('');
  if (m.version >= 2) {
    $('rModel').innerHTML = `<p class="sub">Each night the Radar's risk score is refitted on this sample: ${nf(m.n)} opponents, ${nf(m.positives)} of them closed for fair play. It's a logistic regression, so signals that go together (a new account that also climbs fast) aren't counted twice. An opponent with a 3+ year account, playing blitz, with no other signals, scores <b>${p2(m.base_pct)}</b>. Each signal below multiplies those odds. How well the model separates closed from open accounts (AUC, where 0.5 is a coin flip and 1.0 perfect): <b>${m.auc ?? '—'}</b>. The engine-check weights come from a separate study of 1,530 opponents. Only "closed for other reasons" keeps a hand-set weight.</p>` +
      head + ageRows + tcRows +
      m.acc.map(a => row(`Accuracy more than ${a.min} pts above rating norm`, a.w)).join('') +
      m.jump.map(a => row(`Rating up more than ${a.min} since your game`, a.w)).join('') +
      row('Wins 70%+ of 50+ games', m.wr70) + (m.engine ? row('Engine check: strongly engine-like (separate study)', m.engine.high) + row('Engine check: some signs (no measurable effect)', m.engine.moderate) : '') + '</tbody></table></div>';
  } else {
    $('rModel').innerHTML = `<p class="sub">The Radar's risk score starts from the lag-adjusted daily rate, <b>${p2(m.prior_pct)}</b>, and account age and game type move it by the weights below, recalculated every day.</p>` + head + ageRows + tcRows + '</tbody></table></div>';
  }
}

/* ---------- drawing ---------- */
const tip = document.createElement('div'); tip.className = 'rtip'; tip.hidden = true; document.body.appendChild(tip);
function tipOn(ev, txt) { tip.textContent = txt; tip.hidden = false;
  const w = tip.offsetWidth, x = Math.min(ev.clientX + 12, innerWidth - w - 8); tip.style.left = Math.max(4, x) + 'px'; tip.style.top = (ev.clientY - 40) + 'px'; }
const tipOff = () => { tip.hidden = true; };
function hover(sel, f) { sel.on('mousemove', (ev, r) => tipOn(ev, f(r))).on('mouseleave', tipOff); }
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
function svg(el, H, label) { el.replaceChildren(); const W = Math.max(260, el.clientWidth);
  return [d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img').attr('aria-label', label), W]; }

const C = {
  hbar(el, rows) {
    const avg = R.overview.games_pct, rh = 36, H = rows.length * rh + 22;
    const [s, W] = svg(el, H, 'Share of games against later-banned opponents, with 95% ranges');
    const x = d3.scaleLinear().domain([0, d3.max(rows, r => +r.hi) * 1.05 || 1]).range([0, W - 58]);
    const g = s.selectAll('g.r').data(rows).join('g').attr('transform', (r, i) => `translate(0,${4 + i * rh})`);
    g.append('text').attr('class', 'lbl').attr('y', 11).text(r => r.label);
    g.append('rect').attr('y', 15).attr('height', 11).attr('rx', 2).attr('width', r => x(r.pct)).attr('fill', 'var(--dk)');
    g.append('line').attr('x1', r => x(r.lo)).attr('x2', r => x(r.hi)).attr('y1', 20.5).attr('y2', 20.5).attr('stroke', 'var(--ink)');
    g.append('text').attr('x', r => x(r.hi) + 5).attr('y', 25).text(r => (+r.pct).toFixed(2) + '%');
    g.append('rect').attr('width', W).attr('height', rh).attr('fill', 'transparent');
    hover(g, r => `${r.label}: ${r.banned} of ${nf(r.games)} · 95% range ${r.lo}–${r.hi}%`);
    if (avg != null) { s.append('line').attr('x1', x(avg)).attr('x2', x(avg)).attr('y1', 0).attr('y2', H - 14).attr('stroke', 'var(--mid)').attr('stroke-dasharray', '3 3');
      s.append('text').attr('x', Math.max(30, Math.min(x(avg), W - 50))).attr('y', H - 2).attr('text-anchor', 'middle').text('avg ' + (+avg).toFixed(2) + '%'); }
  },
  sbar(el, rows, o) {
    const rh = 34, [s, W] = svg(el, rows.length * rh + 4, 'Bar chart');
    const x = d3.scaleLinear().domain([0, d3.max(rows, r => +r[o.v]) * 1.05 || 1]).range([0, W - 96]);
    const g = s.selectAll('g').data(rows).join('g').attr('transform', (r, i) => `translate(0,${i * rh})`);
    g.append('text').attr('class', 'lbl').attr('y', 11).text(r => r.label);
    g.append('rect').attr('y', 15).attr('height', 11).attr('rx', 2).attr('width', r => x(+r[o.v])).attr('fill', 'var(--dk)');
    g.append('text').attr('x', r => x(+r[o.v]) + 5).attr('y', 25).text(r => (o.u === '%' ? (+r[o.v]).toFixed(1) + '%' : nf(r[o.v])) + (o.n && o.u === '%' ? ` (${nf(r[o.n])})` : ''));
  },
  pair(el, rows, o) {
    const rh = 42, [s, W] = svg(el, rows.length * rh + 4, 'Banned vs clean accounts');
    const x = d3.scaleLinear().domain([0, d3.max(rows, r => Math.max(+r.banned, +r.clean)) * 1.05 || 1]).range([0, W - 52]);
    const g = s.selectAll('g').data(rows).join('g').attr('transform', (r, i) => `translate(0,${i * rh})`);
    g.append('text').attr('class', 'lbl').attr('y', 11).text(r => r[o.l]);
    [['banned', 'var(--hi)', 15], ['clean', 'var(--mute)', 28]].forEach(([k, c, y]) => {
      g.append('rect').attr('y', y).attr('height', 10).attr('rx', 2).attr('width', r => x(+r[k])).attr('fill', c);
      g.append('text').attr('x', r => x(+r[k]) + 5).attr('y', y + 9).text(r => (+r[k]).toFixed(1) + '%'); });
  },
  daily(el, rows) {
    const p = d3.utcParse('%Y-%m-%d'), d = rows.map(r => ({...r, t: p(r.date)})), H = 300, m = {t: 10, r: 14, b: 28, l: 40};
    const [s, W] = svg(el, H, 'Daily share of opponents later closed for fair play');
    const x = d3.scaleUtc().domain(d3.extent(d, r => r.t)).range([m.l, W - m.r]);
    const ymax = d3.max(d, r => Math.max(+r.players_pct, r.est_hi == null ? 0 : +r.est_hi));
    const y = d3.scaleLinear().domain([0, Math.min(ymax * 1.05, 6) || 1]).nice().range([H - m.b, m.t]);
    s.append('g').attr('class', 'grid').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)).tickFormat('')).call(g => g.select('.domain').remove());
    const est = d.filter(r => r.est != null), last = est[est.length - 1];
    if (last) { const x0 = x(last.t) + 2; s.append('rect').attr('x', x0).attr('y', m.t).attr('width', Math.max(0, W - m.r - x0)).attr('height', H - m.b - m.t).attr('fill', 'var(--line)').attr('opacity', .5);
      s.append('text').attr('x', (x0 + W - m.r) / 2).attr('y', m.t + 12).attr('text-anchor', 'middle').text('Too early'); }
    const cap = v => Math.min(+v, y.domain()[1]);
    s.append('path').datum(est).attr('d', d3.area().x(r => x(r.t)).y0(r => y(+r.est_lo)).y1(r => y(cap(r.est_hi)))).attr('fill', 'var(--line)');
    if (R.overview.adj_mean != null) s.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(R.overview.adj_mean)).attr('y2', y(R.overview.adj_mean)).attr('stroke', 'var(--mid)').attr('stroke-dasharray', '4 3');
    s.selectAll('circle.raw').data(d).join('circle').attr('cx', r => x(r.t)).attr('cy', r => y(cap(r.players_pct))).attr('r', 2.5).attr('fill', 'var(--mute)');
    s.selectAll('circle.est').data(est).join('circle').attr('cx', r => x(r.t)).attr('cy', r => y(cap(r.est))).attr('r', 3).attr('fill', 'var(--ink)');
    s.append('path').datum(d.filter(r => r.adj_7d != null)).attr('d', d3.line().x(r => x(r.t)).y(r => y(cap(r.adj_7d)))).attr('fill', 'none').attr('stroke', 'var(--dk)').attr('stroke-width', 2.2);
    s.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(W < 500 ? 4 : 8).tickFormat(d3.utcFormat('%b %-d')));
    s.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(v => v + '%')).call(g => g.select('.domain').remove());
    const bis = d3.bisector(r => r.t).center, guide = s.append('line').attr('stroke', 'var(--mute)').attr('y1', m.t).attr('y2', H - m.b).attr('opacity', 0);
    s.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).attr('fill', 'transparent')
      .on('mousemove', ev => { const r = d[bis(d, x.invert(d3.pointer(ev)[0]))]; guide.attr('x1', x(r.t)).attr('x2', x(r.t)).attr('opacity', 1);
        tipOn(ev, `${d3.utcFormat('%a %b %-d')(r.t)} · ${r.banned_players} of ${nf(r.players)} opponents · raw ${(+r.players_pct).toFixed(2)}%` + (r.est != null ? ` · est ${(+r.est).toFixed(2)}% (${(+r.est_lo).toFixed(2)}–${(+r.est_hi).toFixed(2)})` : ' · too early')); })
      .on('mouseleave', () => { guide.attr('opacity', 0); tipOff(); });
  },
  trend(el) {
    const p = d3.utcParse('%Y-%m-%d'), d = H.map(h => ({...h, t: p(h.date)})), Ht = 220, m = {t: 10, r: 14, b: 28, l: 40};
    const [s, W] = svg(el, Ht, 'Daily research estimate over time');
    const x = d3.scaleUtc().domain(d3.extent(d, r => r.t)).range([m.l, W - m.r]);
    const y = d3.scaleLinear().domain([0, d3.max(d, r => Math.max(+r.adj_mean || 0, +r.opp_pct || 0)) * 1.15 || 1]).nice().range([Ht - m.b, m.t]);
    s.append('g').attr('class', 'grid').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickSize(-(W - m.l - m.r)).tickFormat('')).call(g => g.select('.domain').remove());
    [['adj_mean', 'var(--ink)'], ['opp_pct', 'var(--mute)']].forEach(([k, c]) => {
      s.append('path').datum(d.filter(r => r[k] != null)).attr('d', d3.line().x(r => x(r.t)).y(r => y(+r[k]))).attr('fill', 'none').attr('stroke', c).attr('stroke-width', 2);
      hover(s.selectAll('circle.' + k).data(d.filter(r => r[k] != null)).join('circle').attr('class', k).attr('cx', r => x(r.t)).attr('cy', r => y(+r[k])).attr('r', 3.5).attr('fill', c),
        r => `${r.date}: lag-adjusted ${p2(r.adj_mean)} · already closed ${p2(r.opp_pct)} · ${nf(r.games)} games`); });
    s.append('g').attr('class', 'axis').attr('transform', `translate(0,${Ht - m.b})`).call((d.length <= 8 ? d3.axisBottom(x).tickValues(d.map(r => r.t)) : d3.axisBottom(x).ticks(W < 500 ? 3 : 6)).tickFormat(d3.utcFormat('%b %-d')));
    s.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(v => v + '%')).call(g => g.select('.domain').remove());
  },
  weekly(el, rows) {
    const Hh = 220, m = {t: 18, r: 10, b: 40, l: 40}, [s, W] = svg(el, Hh, 'Weekly share of opponents later closed, raw and estimated');
    const x = d3.scaleBand().domain(rows.map(r => r.week)).range([m.l, W - m.r]).padding(0.25);
    const y = d3.scaleLinear().domain([0, d3.max(rows, r => Math.max(+r.raw, r.est == null ? 0 : +r.est)) * 1.15 || 1]).nice().range([Hh - m.b, m.t]);
    const b = s.selectAll('rect.b').data(rows).join('rect').attr('class', 'b').attr('x', r => x(r.week)).attr('width', x.bandwidth()).attr('y', r => y(+r.raw)).attr('height', r => y(0) - y(+r.raw)).attr('rx', 2).attr('fill', 'var(--mute)').attr('opacity', .6);
    s.selectAll('circle').data(rows.filter(r => r.est != null)).join('circle').attr('cx', r => x(r.week) + x.bandwidth() / 2).attr('cy', r => y(+r.est)).attr('r', 5).attr('fill', 'var(--ink)');
    s.selectAll('text.v').data(rows).join('text').attr('x', r => x(r.week) + x.bandwidth() / 2).attr('y', r => y(r.est != null ? +r.est : +r.raw) - 8).attr('text-anchor', 'middle').text(r => (r.est != null ? +r.est : +r.raw).toFixed(1) + '%');
    s.append('g').attr('class', 'axis').attr('transform', `translate(0,${Hh - m.b})`).call(d3.axisBottom(x).tickFormat(k => d3.utcFormat('%b %-d')(d3.utcParse('%Y-%m-%d')(k)))).selectAll('text').attr('transform', W < 520 ? 'rotate(-35)' : null).style('text-anchor', W < 520 ? 'end' : 'middle');
    s.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(v => v + '%')).call(g => g.select('.domain').remove());
    hover(b, r => `${r.label}: ${r.banned_players} of ${nf(r.players)} · raw ${r.raw}% · ${r.detected_share}% of bans visible` + (r.est != null ? ` · est ${r.est}%` : ''));
  },
  lagcurve(el, rows) {
    const Hh = 200, m = {t: 10, r: 12, b: 28, l: 40}, [s, W] = svg(el, Hh, 'Cumulative share of bans visible by days after the game');
    const x = d3.scaleLinear().domain([0, d3.max(rows, r => +r.day)]).range([m.l, W - m.r]), y = d3.scaleLinear().domain([0, 100]).range([Hh - m.b, m.t]);
    s.append('g').attr('class', 'grid').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickSize(-(W - m.l - m.r)).tickFormat('')).call(g => g.select('.domain').remove());
    s.append('path').datum(rows).attr('d', d3.line().x(r => x(+r.day)).y(r => y(+r.pct))).attr('fill', 'none').attr('stroke', 'var(--dk)').attr('stroke-width', 2.2);
    [7, 14, 30].forEach(k => { const r = rows.find(z => +z.day === k); if (!r) return;
      s.append('circle').attr('cx', x(k)).attr('cy', y(+r.pct)).attr('r', 3.5).attr('fill', 'var(--dk)');
      s.append('text').attr('x', x(k) + 5).attr('y', y(+r.pct) + 14).text(`${k}d: ${r.pct}%`); });
    s.append('g').attr('class', 'axis').attr('transform', `translate(0,${Hh - m.b})`).call(d3.axisBottom(x).ticks(5).tickFormat(v => v + 'd'));
    s.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(v => v + '%')).call(g => g.select('.domain').remove());
  },
  heat(el, rows) {
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], blocks = [...new Set(rows.map(r => r.block))];
    const m = {t: 22, l: 38, r: 4}, ch = 30, [s, W] = svg(el, m.t + days.length * ch + 4, 'Heatmap of ban rate by weekday and 4-hour UTC block');
    const cw = (W - m.l - m.r) / blocks.length, c = d3.scaleLinear().domain([0, d3.max(rows, r => +r.pct) || 1]).range([0.06, 1]);
    s.selectAll('text.c').data(blocks).join('text').attr('x', (b, i) => m.l + i * cw + cw / 2).attr('y', 14).attr('text-anchor', 'middle').text(b => b);
    s.selectAll('text.r').data(days).join('text').attr('class', 'lbl').attr('y', (dd, i) => m.t + i * ch + ch / 2 + 4).text(dd => dd);
    const cell = s.selectAll('g.cell').data(rows).join('g').attr('transform', r => `translate(${m.l + blocks.indexOf(r.block) * cw},${m.t + days.indexOf(r.day) * ch})`);
    cell.append('rect').attr('width', cw - 2).attr('height', ch - 2).attr('rx', 3).attr('fill', 'var(--hi)').attr('opacity', r => c(+r.pct));
    cell.append('text').attr('x', (cw - 2) / 2).attr('y', ch / 2 + 3).attr('text-anchor', 'middle').style('fill', r => c(+r.pct) > 0.55 ? '#fff' : 'var(--ink)').text(r => (+r.pct).toFixed(1));
    hover(cell, r => `${r.day} ${r.block} UTC: ${r.banned} of ${nf(r.games)} games (${r.pct}%)`);
  },
  agetc(el, rows) {
    const tcs = [...new Set(rows.map(r => r.time_class))], ages = [...new Set(rows.map(r => r.age))], cols = ['var(--hi)', 'var(--ink)', 'var(--mute)'];
    const gh = 16 + ages.length * 13 + 8, [s, W] = svg(el, tcs.length * gh, 'Ban rate by game type and opponent account age');
    const x = d3.scaleLinear().domain([0, d3.max(rows, r => +r.pct) * 1.05 || 1]).range([0, W - 52]);
    tcs.forEach((tc, i) => { const g = s.append('g').attr('transform', `translate(0,${i * gh})`); g.append('text').attr('class', 'lbl').attr('y', 11).text(tc);
      ages.forEach((a, j) => { const r = rows.find(z => z.time_class === tc && z.age === a); if (!r) return; const yy = 16 + j * 13;
        hover(g.append('rect').datum(r).attr('y', yy).attr('height', 10).attr('rx', 2).attr('width', x(+r.pct)).attr('fill', cols[j]), r => `${tc}, ${r.age}: ${r.banned} of ${nf(r.games)} games`);
        g.append('text').attr('x', x(+r.pct) + 5).attr('y', yy + 9).text((+r.pct).toFixed(2) + '%'); }); });
  },
  outcome(el, rows) {
    const groups = ['Vs clean', 'Vs banned'], cols = {Win: 'var(--lo)', Draw: 'var(--mute)', Loss: 'var(--hi)'};
    const rh = 48, [s, W] = svg(el, groups.length * rh, 'Win, draw and loss share against clean and banned opponents'), x = d3.scaleLinear().domain([0, 100]).range([0, W]);
    groups.forEach((gn, i) => { const g = s.append('g').attr('transform', `translate(0,${i * rh})`); g.append('text').attr('class', 'lbl').attr('y', 11).text(gn); let acc = 0;
      ['Win', 'Draw', 'Loss'].forEach(k => { const r = rows.find(z => z.group === gn && z.result === k); if (!r) return; const w = x(+r.pct);
        hover(g.append('rect').datum(r).attr('x', x(acc)).attr('y', 16).attr('width', Math.max(0, w - 1)).attr('height', 20).attr('fill', cols[k]), r => `${gn}: ${k} ${r.pct}% (${nf(r.games)} games)`);
        if (+r.pct >= 9) g.append('text').attr('x', x(acc) + w / 2).attr('y', 30).attr('text-anchor', 'middle').style('fill', '#fff').style('pointer-events', 'none').text(`${k} ${(+r.pct).toFixed(1)}%`); acc += +r.pct; }); });
  },
};

function drawAll() {
  if (!R || !window.d3) return;
  for (const el of document.querySelectorAll('#rBody .rc')) {
    if (!el.offsetParent) continue;
    const s = S[+el.dataset.i];
    try { C[s.c](el, s.k === '_history' ? H : R[s.k], s.o || {}); } catch (e) { el.textContent = 'This chart could not be drawn.'; console.error(s.id, e); }
  }
}
let raf, lastW = 0; new ResizeObserver(() => { const w = document.body.clientWidth; if (w === lastW) return; lastW = w; cancelAnimationFrame(raf); raf = requestAnimationFrame(drawAll); }).observe(document.body);
})();
