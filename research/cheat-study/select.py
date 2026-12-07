"""Pick the opponents for the multi-game cheat study from the research state.
All opponents closed for fair play + 250 random open ones in each of 4 account-age groups."""
import gzip, json, collections, random, sys
S = sys.argv[1] if len(sys.argv) > 1 else 'research-state'
L = lambda n: json.load(gzip.open(f'{S}/{n}.json.gz', 'rt'))
months, prof, stats = L('months'), L('profiles'), L('stats')
FP = 'closed:fair_play_violations'
by = collections.defaultdict(list)
for v in months.values():
    for g in v['g']: by[g['opp']].append(g)
GRP = [('<30d', 30), ('1-12m', 365), ('1-3y', 1095), ('3y+', 1e12)]
rows = []
for u, gs in by.items():
    p = prof.get(u)
    if not p or not p.get('j'): continue
    tc = collections.Counter(g['time_class'] for g in gs).most_common(1)[0][0]
    last = max(gs, key=lambda g: g['end_time'])
    age = (last['end_time'] - p['j']) / 86400
    s = (stats.get(u) or {}).get('tc', {}).get(tc)
    rows.append(dict(u=u, tc=tc, banned=p['s'] == FP, closed=p['s'].startswith('closed'),
                     grp=next(n for n, m in GRP if age <= m), age=round(age, 1),
                     r_then=last['opp_rating'], r_now=s[0] if s else None,
                     wld=s[1:4] if s else None))
random.seed(20261207)
pick = [r for r in rows if r['banned']]
for n, _ in GRP:
    pool = [r for r in rows if not r['closed'] and r['grp'] == n]
    pick += random.sample(pool, min(250, len(pool)))
random.shuffle(pick)
json.dump(pick, open('research/cheat-study/opponents.json', 'w'))
print(len(pick), 'opponents;', collections.Counter((r['grp'], r['banned']) for r in pick))
