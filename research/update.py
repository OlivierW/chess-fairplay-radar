"""Daily Chess.com fair-play research update.

Rolling version of the Nov 2026 study: a fixed sample of seed players drawn from
Chess.com country lists, all their games in the last WINDOW_DAYS days, and every
opponent's account status (closed for fair-play violations or not).

Writes data/research/latest.json (every chart's rows + the risk-score model) and
appends one line per day to data/research/history.json.

State (cached API answers) lives in STATE_DIR between runs; it is never committed.
Usage: python research/update.py [--seeds-per-country N] [--budget-min M]
"""
import argparse, collections, datetime as dt, gzip, json, math, os, random, statistics as st
import sys, threading, time, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

from scipy.stats import chi2_contingency, mannwhitneyu

ap = argparse.ArgumentParser()
ap.add_argument("--seeds-per-country", type=int, default=14)
ap.add_argument("--budget-min", type=float, default=240, help="max minutes of API calls")
ap.add_argument("--state", default=os.environ.get("STATE_DIR", "research-state"))
ap.add_argument("--out", default="data/research")
ap.add_argument("--threads", type=int, default=1, help="parallel requests; Chess.com allows unlimited serial requests, parallel ones may be refused")
A = ap.parse_args()

BASE = "https://api.chess.com/pub/"
UA = {"User-Agent": "chess-fairplay-radar research (github.com/OlivierW/chess-fairplay-radar)"}
COUNTRIES = ["US", "IN", "RU", "BR", "DE", "FR", "GB", "ES", "IT", "PH", "TR", "ID",
             "MX", "AR", "PL", "UA", "EG", "PK", "NG", "CA", "AU", "NL", "IR", "VN",
             "CO", "BD", "KE", "ZA", "CN", "JP"]
WINDOW_DAYS = 56          # games from the last 8 weeks
H = 40                    # lag horizon (days) for the detection-lag correction
CONTROL_N = 800           # random clean accounts for starting-rating comparisons
FP = "closed:fair_play_violations"
DRAWS = {"agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"}
UTC = dt.timezone.utc
NOW = time.time()
T0 = time.monotonic()
os.makedirs(A.state, exist_ok=True)
os.makedirs(A.out, exist_ok=True)


def log(*a):
    print(f"[{(time.monotonic() - T0) / 60:5.1f}m]", *a, flush=True)


def over_budget():
    return (time.monotonic() - T0) / 60 > A.budget_min


# ---------------------------------------------------------------- API
def fetch(path):
    url = BASE + path
    for a in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as f:
                return json.load(f)
        except urllib.error.HTTPError as e:
            if e.code in (404, 410):
                return None
            if e.code in (429, 500, 502, 503, 504):
                time.sleep(3 * (a + 1)); continue
            raise
        except (urllib.error.URLError, TimeoutError, ConnectionError, json.JSONDecodeError):
            time.sleep(3 * (a + 1))
    raise RuntimeError("gave up on " + path)


def pmap(fn, items, label):
    """Run fn over items in parallel until the time budget runs out. Failures are skipped."""
    done, lock, items = [0], threading.Lock(), list(items)
    if not items:
        return

    def run(x):
        if over_budget():
            return
        try:
            fn(x)
        except Exception as e:  # keep going; the item is retried next run
            print("  skip", x, e, file=sys.stderr)
        with lock:
            done[0] += 1
            if done[0] % 2000 == 0:
                log(f"  {label}: {done[0]}/{len(items)}")

    with ThreadPoolExecutor(A.threads) as ex:
        list(ex.map(run, items))
    log(f"{label}: {done[0]}/{len(items)} done")


q = lambda u: urllib.parse.quote(u.lower())


# ---------------------------------------------------------------- state
def load(name, default):
    p = os.path.join(A.state, name + ".json.gz")
    if os.path.exists(p):
        with gzip.open(p, "rt") as f:
            return json.load(f)
    return default


def save(name, obj):
    p = os.path.join(A.state, name + ".json.gz")
    with gzip.open(p + ".tmp", "wt") as f:
        json.dump(obj, f, separators=(",", ":"))
    os.replace(p + ".tmp", p)


seeds = load("seeds", None)
months = load("months", {})      # "user|YYYY/MM" -> {"t": fetched_at, "g": [games]}
prof = load("profiles", {})      # user -> {"s","j","lo","c","t"}
lagobs = load("lagobs", {})      # game url -> [end_time, last_online]
players = load("players", {})    # user -> first/last rating record
control = load("control", [])

# ---------------------------------------------------------------- 1. seeds
if not seeds or len(seeds) < len(COUNTRIES) * A.seeds_per_country * 0.9:
    rnd, seeds = random.Random(42), []
    for c in COUNTRIES:
        names = (fetch(f"country/{c}/players") or {}).get("players", [])
        seeds += [[c, u.lower()] for u in rnd.sample(names, min(A.seeds_per_country, len(names)))]
    save("seeds", seeds)
log("seeds", len(seeds))

# ---------------------------------------------------------------- 2. games in window
today = dt.datetime.fromtimestamp(NOW, UTC).replace(hour=0, minute=0, second=0, microsecond=0)
W_END = today.timestamp()                                  # yesterday is the last full day
W_START = (today - dt.timedelta(days=WINDOW_DAYS)).timestamp()
mlist, d = [], dt.datetime.fromtimestamp(W_START, UTC).replace(day=1)
while d.timestamp() < W_END:
    mlist.append(d.strftime("%Y/%m"))
    d = (d + dt.timedelta(days=32)).replace(day=1)


def month_end(m):
    y, mo = map(int, m.split("/"))
    return dt.datetime(y + (mo == 12), mo % 12 + 1, 1, tzinfo=UTC).timestamp()


def get_month(key):
    u, m = key.split("|")
    data = fetch(f"player/{q(u)}/games/{m}") or {}
    out = []
    for g in data.get("games", []):
        if g.get("rules") != "chess" or not g.get("end_time"):
            continue
        w, b = g["white"], g["black"]
        me, opp = (w, b) if w["username"].lower() == u else (b, w)
        out.append({"id": g.get("url", ""), "seed": u, "end_time": g["end_time"],
                    "time_class": g.get("time_class"), "rated": g.get("rated"),
                    "opp": opp["username"].lower(), "opp_rating": opp.get("rating"),
                    "seed_rating": me.get("rating"), "seed_result": me.get("result"),
                    "opp_acc": (g.get("accuracies") or {}).get("white" if opp is w else "black")})
    months[key] = {"t": NOW, "g": out, "v": 2}


# refetch a month until it has been fetched at least a day after it ended
need = [f"{u}|{m}" for _, u in seeds for m in mlist
        if f"{u}|{m}" not in months or months[f"{u}|{m}"].get("v") != 2 or months[f"{u}|{m}"]["t"] < month_end(m) + 86400]
pmap(get_month, need, "seed months")
keep = {f"{u}|{m}" for _, u in seeds for m in mlist}
months = {k: v for k, v in months.items() if k in keep}
save("months", months)

country_of = {u: c for c, u in seeds}
G = []
for v in months.values():
    for g in v["g"]:
        if W_START <= g["end_time"] < W_END:
            g["seed_country"] = country_of.get(g["seed"], "")
            G.append(g)
opps = sorted({g["opp"] for g in G})
log("games", len(G), "opponents", len(opps))

# ---------------------------------------------------------------- 3. opponent status
def get_prof(u):
    p = fetch(f"player/{q(u)}")
    prof[u] = {"s": p.get("status") if p else None, "j": p.get("joined") if p else None,
               "lo": p.get("last_online") if p else None,
               "c": (p.get("country") or "").split("/")[-1] if p else "", "t": NOW}


def stale(u):
    p = prof.get(u)
    if not p:
        return True
    s = p["s"] or ""
    if s == FP:
        return False                                   # a fair-play closure is final
    if s.startswith("closed") or p["s"] is None:
        return NOW - p["t"] > 7 * 86400
    return NOW - p["t"] > 44 * 3600                    # open accounts: re-check every ~2 days


need = sorted((u for u in opps if stale(u)), key=lambda u: prof.get(u, {}).get("t", 0))
pmap(get_prof, need, "opponent profiles")
oppset = set(opps)
prof = {u: p for u, p in prof.items() if u in oppset or (p["s"] == FP and NOW - p["t"] < 200 * 86400)}
save("profiles", prof)

# ---------------------------------------------------------------- 4. detection-lag observations
for g in G:
    p = prof.get(g["opp"])
    if p and p["s"] == FP and p["lo"] and (NOW - g["end_time"]) / 86400 >= H:
        lagobs[g["id"]] = [g["end_time"], p["lo"]]
lagobs = {k: v for k, v in lagobs.items() if NOW - v[0] < 240 * 86400}
save("lagobs", lagobs)

# ---------------------------------------------------------------- 5. starting rating / climb
ban = {u for u in opps if prof.get(u, {}).get("s") == FP}
clean = [u for u in opps if prof.get(u, {}).get("s") in ("basic", "premium")]
cleanset = set(clean)
control = [u for u in control if u in cleanset]
rnd = random.Random(int(NOW // 86400))
cs = set(control)
pool = [u for u in clean if u not in cs]
control += rnd.sample(pool, max(0, min(CONTROL_N - len(control), len(pool))))
save("control", control)


def side(g, u):
    return g["white"] if g["white"]["username"].lower() == u else g["black"]


def get_player(u):
    arch = (fetch(f"player/{q(u)}/games/archives") or {}).get("archives", [])
    first = None
    for url in arch[:3]:
        gs = [g for g in (fetch(url.split("/pub/")[1]) or {}).get("games", []) if g.get("rules") == "chess"]
        for g in sorted(gs, key=lambda g: g.get("end_time", 0)):
            if g.get("rated"):
                first = {"rating": side(g, u).get("rating"), "time_class": g.get("time_class"), "end_time": g.get("end_time")}
                break
        if first:
            break
    last = None
    if arch:
        gs = [g for g in (fetch(arch[-1].split("/pub/")[1]) or {}).get("games", []) if g.get("rated")]
        if gs:
            g = max(gs, key=lambda g: g.get("end_time", 0))
            last = {"rating": side(g, u).get("rating"), "time_class": g.get("time_class"), "end_time": g.get("end_time")}
    players[u] = {"first": first, "last": last, "n_archive_months": len(arch), "t": NOW}


need = [u for u in ban if u not in players] + \
       [u for u in control if u not in players or NOW - players[u]["t"] > 30 * 86400]
pmap(get_player, need, "rating histories")
cs = set(control)
players = {u: v for u, v in players.items() if u in ban or u in cs}
save("players", players)

# ---------------------------------------------------------------- 6. current ratings + records (risk model)
STATS_N = 6000            # random open opponents; every banned one is added
stats = load("stats", {})          # user -> {"t", "tc": {time_class: [last_rating, wins, losses, draws]}}
sample = load("sample", [])
sample = [u for u in sample if u in cleanset]
pool = [u for u in clean if u not in set(sample)]
sample += random.Random(int(NOW // 86400) + 1).sample(pool, max(0, min(STATS_N - len(sample), len(pool))))
save("sample", sample)


def get_stats(u):
    d = fetch(f"player/{q(u)}/stats") or {}
    tc = {}
    for k in ("bullet", "blitz", "rapid", "daily"):
        x = d.get("chess_" + k) or {}
        r = x.get("record") or {}
        tc[k] = [(x.get("last") or {}).get("rating"), r.get("win", 0), r.get("loss", 0), r.get("draw", 0)]
    stats[u] = {"t": NOW, "tc": tc}


need = [u for u in ban if u not in stats] + [u for u in sample if u not in stats or NOW - stats[u]["t"] > 7 * 86400]
pmap(get_stats, need, "opponent stats")
ss = set(sample)
stats = {u: v for u, v in stats.items() if u in ban or u in ss}
save("stats", stats)

# ================================================================ analysis
G = [g for g in G if prof.get(g["opp"], {}).get("s")]
opps = sorted({g["opp"] for g in G})
ban = {u for u in opps if prof[u]["s"] == FP}
isb = lambda g: g["opp"] in ban
T = lambda g: dt.datetime.fromtimestamp(g["end_time"], UTC)
OUT, TESTS = {}, []


def wilson(k, n, z=1.96):
    if n == 0:
        return (0.0, 0.0, 0.0)
    p = k / n; dd = 1 + z * z / n
    c = (p + z * z / (2 * n)) / dd; h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / dd
    return (round(100 * p, 3), round(100 * max(0, c - h), 3), round(100 * (c + h), 3))


def chi2(tab):
    tab = [r for r in tab if sum(r) > 0]
    if len(tab) < 2 or any(sum(col) == 0 for col in zip(*tab)):
        return None
    return chi2_contingency(tab)[1]


def table(keyf, order=None, min_n=0, label=str):
    c = collections.defaultdict(lambda: [0, 0])
    for g in G:
        k = keyf(g)
        if k is None:
            continue
        c[k][0] += isb(g); c[k][1] += 1
    rows = []
    for k in [k for k in (order or sorted(c)) if c[k][1] >= max(min_n, 1)]:
        p, lo, hi = wilson(*c[k])
        rows.append({"label": label(k), "games": c[k][1], "banned": c[k][0], "pct": p, "lo": lo, "hi": hi})
    return rows, chi2([[r["banned"], r["games"] - r["banned"]] for r in rows])


fmtp = lambda p: "<0.001" if p < 0.001 else f"{p:.3f}" if p < 0.1 else f"{p:.2f}"


def test(name, key, p):
    if p is None:
        return
    TESTS.append({"key": key, "dimension": name, "p": fmtp(p), "pv": p,
                  "verdict": "Strong difference" if p < 0.001 else "Real difference" if p < 0.05 else "No real difference"})


nb, no = len(ban), len(opps)
gb = sum(isb(g) for g in G)
op, olo, ohi = wilson(nb, no)
gp, _, _ = wilson(gb, len(G))

# ---- detection lag (accumulated across runs: games >= H days old)
old = sorted(max(0, (lo - et) / 86400) for et, lo in lagobs.values())


def F(t):
    if not old:
        return 1.0
    t = min(t, H)
    return sum(l <= t for l in old) / len(old)


lag_bins = [("Same day (<1d)", 0, 1), ("1–3 days", 1, 3), ("3–7 days", 3, 7), ("1–2 weeks", 7, 14), ("2–4 weeks", 14, 28), ("4+ weeks", 28, 1e9)]
OUT["lag"] = [{"label": l, "pct": round(100 * sum(a <= x < b for x in old) / max(1, len(old)), 1), "accounts": sum(a <= x < b for x in old)} for l, a, b in lag_bins]
OUT["lag_curve"] = [{"day": d, "pct": round(100 * F(d), 1)} for d in range(0, H + 1)]

# ---- daily series on a stable panel (active in the first 10 and last 17 days)
first10 = W_START + 10 * 86400; last17 = W_END - 17 * 86400
PANEL = {g["seed"] for g in G if g["end_time"] < first10} & {g["seed"] for g in G if g["end_time"] >= last17}
byday = collections.defaultdict(lambda: {"g": 0, "b": 0, "opps": set(), "bopps": set()})
for g in G:
    if g["seed"] in PANEL:
        x = byday[T(g).date().isoformat()]
        x["g"] += 1; x["b"] += isb(g); x["opps"].add(g["opp"])
        if isb(g):
            x["bopps"].add(g["opp"])
daily = []
for d in sorted(byday):
    x = byday[d]
    age = (NOW - dt.datetime.fromisoformat(d).replace(tzinfo=UTC).timestamp()) / 86400 - 0.5
    f = F(age); okf = f >= 0.5
    pp, plo, phi = wilson(len(x["bopps"]), len(x["opps"]))
    daily.append({"date": d, "weekday": dt.date.fromisoformat(d).strftime("%a"), "games": x["g"], "banned_games": x["b"],
                  "players": len(x["opps"]), "banned_players": len(x["bopps"]),
                  "players_pct": pp, "players_lo": plo, "players_hi": phi, "detected_share": round(100 * f, 1),
                  "est": round(pp / f, 3) if okf else None, "est_lo": round(plo / f, 3) if okf else None,
                  "est_hi": round(phi / f, 3) if okf else None, "settled": age >= H})
for i, r in enumerate(daily):
    win = daily[max(0, i - 3): i + 4]
    k = sum(x["banned_players"] for x in win); n = sum(x["players"] for x in win)
    r["players_pct_7d"] = round(100 * k / n, 3) if n else None
    r["adj_7d"] = round(r["players_pct_7d"] / (r["detected_share"] / 100), 3) if n and r["detected_share"] >= 50 else None
OUT["daily"] = daily
adjd = [r for r in daily if r["est"] is not None]
settled = [r for r in daily if r["settled"]]
test("Day-to-day (settled days only)", "day_to_day", chi2([[r["banned_players"], r["players"] - r["banned_players"]] for r in settled]))

wk = collections.defaultdict(lambda: [0, 0, set(), set()])
for g in G:
    if g["seed"] in PANEL:
        t = T(g); monday = (t.date() - dt.timedelta(days=t.weekday())).isoformat()
        x = wk[monday]; x[0] += 1; x[1] += isb(g); x[2].add(g["opp"])
        if isb(g):
            x[3].add(g["opp"])
weekly = []
for k, v in sorted(wk.items()):
    mid = dt.datetime.fromisoformat(k).replace(tzinfo=UTC).timestamp() + 3.5 * 86400
    f = F((NOW - mid) / 86400); p_, _, _ = wilson(len(v[3]), len(v[2]))
    weekly.append({"week": k, "label": "Week of " + dt.date.fromisoformat(k).strftime("%b %-d"), "games": v[0],
                   "players": len(v[2]), "banned_players": len(v[3]), "raw": p_, "detected_share": round(100 * f, 1),
                   "est": round(p_ / f, 3) if f >= 0.5 else None})
OUT["weekly"] = weekly


# ---- when
def pt_label(h):
    p = (h - 8) % 24; f = lambda x: f"{(x % 12) or 12}{'am' if x < 12 else 'pm'}"
    return f"{f(p)}–{f((p + 2) % 24)} PT"


DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
OUT["by_hour"], p = table(lambda g: T(g).hour // 2 * 2, list(range(0, 24, 2)), label=lambda h: f"{h:02d}–{h + 2:02d} UTC · {pt_label(h)}"); test("Hour of day", "hour", p)
OUT["by_day"], p = table(lambda g: T(g).strftime("%a"), DAYS); test("Day of week", "day", p)
OUT["weekend"], p = table(lambda g: "Weekend" if T(g).weekday() >= 5 else "Weekday", ["Weekday", "Weekend"]); test("Weekend vs weekday", "weekend", p)
hm = collections.defaultdict(lambda: [0, 0])
for g in G:
    t = T(g); k = (t.strftime("%a"), t.hour // 4 * 4); hm[k][0] += isb(g); hm[k][1] += 1
OUT["heatmap"] = [{"day": dd, "block": f"{h:02d}–{h + 4:02d}", "games": hm[(dd, h)][1], "banned": hm[(dd, h)][0],
                   "pct": wilson(*hm[(dd, h)])[0]} for dd in DAYS for h in range(0, 24, 4)]

# ---- who
OUT["by_time_class"], p = table(lambda g: g["time_class"], ["bullet", "blitz", "rapid", "daily"], label=str.capitalize); test("Game type", "tc", p)
OUT["rated"], p = table(lambda g: "Rated" if g["rated"] else "Unrated", ["Rated", "Unrated"]); test("Rated vs unrated", "rated", p)
AGE = [("0–2 days", 2), ("3–7 days", 7), ("8–14 days", 14), ("15–30 days", 30), ("1–3 months", 90),
       ("3–12 months", 365), ("1–3 years", 1095), ("3+ years", 1e9)]


def agek(g):
    j = prof[g["opp"]]["j"]
    if not j:
        return None
    a = (g["end_time"] - j) / 86400
    return next(l for l, m in AGE if a <= m)


AGE_ORDER = [l for l, _ in AGE]
OUT["by_account_age"], p = table(agek, AGE_ORDER); test("Opponent account age", "age", p)
rows = OUT["by_account_age"]
ng = sum(r["games"] for r in rows if r["label"] in AGE_ORDER[:3])
new_rate = 100 * sum(r["banned"] for r in rows if r["label"] in AGE_ORDER[:3]) / ng if ng else 0
old_rate = next((r["pct"] for r in rows if r["label"] == "3+ years"), 0)
mx = collections.defaultdict(lambda: [0, 0])
for g in G:
    a = agek(g)
    if a is None or g["time_class"] == "daily":
        continue
    grp = "≤14 days" if a in AGE_ORDER[:3] else "15 days–1 year" if a in AGE_ORDER[3:6] else "1+ years"
    mx[(g["time_class"], grp)][0] += isb(g); mx[(g["time_class"], grp)][1] += 1
OUT["age_x_tc"] = [{"time_class": tc.capitalize(), "age": a, "games": mx[(tc, a)][1], "banned": mx[(tc, a)][0], "pct": wilson(*mx[(tc, a)])[0]}
                   for tc in ["bullet", "blitz", "rapid"] for a in ["≤14 days", "15 days–1 year", "1+ years"]]
BANDS = ["<400", "400–799", "800–1199", "1200–1599", "1600–1999", "2000+"]


def band(r):
    if r is None:
        return None
    return BANDS[min(5, 0 if r < 400 else (r - 400) // 400 + 1)]


OUT["by_opp_rating"], p = table(lambda g: band(g["opp_rating"]), BANDS); test("Opponent rating band", "opp_rating", p)
OUT["by_seed_rating"], p = table(lambda g: band(g["seed_rating"]), BANDS, min_n=100); test("Your rating band (exposure)", "seed_rating", p)
GAPS = ["Opp 200+ lower", "Opp 50–200 lower", "Within ±50", "Opp 50–200 higher", "Opp 200+ higher"]


def gapk(g):
    if g["opp_rating"] is None or g["seed_rating"] is None:
        return None
    d = g["opp_rating"] - g["seed_rating"]
    return GAPS[0] if d < -200 else GAPS[1] if d < -50 else GAPS[2] if d <= 50 else GAPS[3] if d <= 200 else GAPS[4]


OUT["by_gap"], p = table(gapk, GAPS); test("Rating gap", "gap", p)

# ---- impact
res = lambda g: "Win" if g["seed_result"] == "win" else "Draw" if g["seed_result"] in DRAWS else "Loss"
oc = collections.defaultdict(collections.Counter)
for g in G:
    oc["Vs banned" if isb(g) else "Vs clean"][res(g)] += 1
OUT["outcome"] = [{"group": grp, "result": r, "games": oc[grp][r], "pct": round(100 * oc[grp][r] / max(1, sum(oc[grp].values())), 1)}
                  for grp in ["Vs clean", "Vs banned"] for r in ["Win", "Draw", "Loss"]]
test("Your result vs banned opponents", "outcome", chi2([[oc[g][r] for r in ["Win", "Draw", "Loss"]] for g in ["Vs clean", "Vs banned"]]))
loss = {r["group"]: r["pct"] for r in OUT["outcome"] if r["result"] == "Loss"}

# ---- where
cc = collections.defaultdict(lambda: [0, 0])
for u in opps:
    cc[prof[u]["c"]][0] += u in ban; cc[prof[u]["c"]][1] += 1
MINC = 500 if no > 20000 else 50
OUT["by_country"] = sorted([{"label": c, "games": v[1], "banned": v[0], "pct": wilson(*v)[0], "lo": wilson(*v)[1], "hi": wilson(*v)[2]}
                            for c, v in cc.items() if c and v[1] >= MINC], key=lambda r: -r["pct"])
test("Opponent country", "country", chi2([[r["banned"], r["games"] - r["banned"]] for r in OUT["by_country"]]))
bcount = collections.Counter(prof[u]["c"] for u in ban)
OUT["banned_countries"] = [{"label": c or "?", "accounts": n, "share": round(100 * n / max(1, nb), 1)} for c, n in bcount.most_common(15)]
rows, p = table(lambda g: g["seed_country"]); rows.sort(key=lambda r: -r["pct"]); OUT["by_seed_country"] = rows
test("Where the player is from", "seed_country", p)

# ---- repeat encounters, exposure
enc = collections.Counter(g["opp"] for g in G if isb(g))
rep = collections.Counter(min(v, 4) for v in enc.values())
OUT["repeat"] = [{"label": {1: "Once", 2: "Twice", 3: "3 times", 4: "4+ times"}[k], "accounts": rep[k]} for k in [1, 2, 3, 4]]
seedg = collections.defaultdict(lambda: [0, 0])
for g in G:
    seedg[g["seed"]][0] += isb(g); seedg[g["seed"]][1] += 1
active = {s: v for s, v in seedg.items() if v[1] >= 20}
met = sum(v[0] > 0 for v in active.values())
exb = collections.Counter()
for v in active.values():
    r = 100 * v[0] / v[1]
    exb["0%" if v[0] == 0 else "0–1%" if r <= 1 else "1–2%" if r <= 2 else "2–5%" if r <= 5 else "5%+"] += 1
OUT["exposure"] = [{"label": k, "players": exb[k], "pct": round(100 * exb[k] / max(1, len(active)), 1)} for k in ["0%", "0–1%", "1–2%", "2–5%", "5%+"]]

# ---- starting rating, climb, behaviour
fb = [players[u] for u in ban if u in players and players[u]["first"] and players[u]["first"]["rating"]]
fc = [players[u] for u in control if u in players and players[u]["first"] and players[u]["first"]["rating"]]
bshare = lambda xs: {k: round(100 * sum(band(x["first"]["rating"]) == k for x in xs) / max(1, len(xs)), 1) for k in BANDS}
bb, bc = bshare(fb), bshare(fc)
OUT["start_rating"] = [{"band": k, "banned": bb[k], "clean": bc[k]} for k in BANDS]
climb = lambda v: v["last"]["rating"] - v["first"]["rating"] if v["first"] and v["last"] and v["last"]["rating"] else None
cb = [climb(v) for v in fb if climb(v) is not None]
ccl = [climb(v) for v in fc if climb(v) is not None]
if len(fb) > 4 and len(fc) > 4:
    test("Starting rating", "start", mannwhitneyu([x["first"]["rating"] for x in fb], [x["first"]["rating"] for x in fc]).pvalue)
if len(cb) > 4 and len(ccl) > 4:
    test("Rating climb after joining", "climb", mannwhitneyu(cb, ccl).pvalue)
CB = [("Dropped 200+", -1e9, -200), ("−200 to 0", -200, 0), ("0 to +200", 0, 200), ("+200 to +500", 200, 500), ("+500 to +1000", 500, 1000), ("+1000 or more", 1000, 1e9)]
pctin = lambda xs, a, b: round(100 * sum(a <= x < b for x in xs) / max(1, len(xs)), 1)
OUT["climb"] = [{"label": l, "banned": pctin(cb, a, b), "clean": pctin(ccl, a, b)} for l, a, b in CB]
ftc = collections.Counter(v["first"]["time_class"] for v in fb)
ma = collections.Counter(min(players[u]["n_archive_months"], 13) for u in ban if u in players)
OUT["months_active"] = [{"label": "1 month" if k == 1 else "13+ months" if k == 13 else f"{k} months", "accounts": ma[k]} for k in sorted(ma)]
beh = collections.Counter()
for u in ban:
    v = players.get(u)
    if not v:
        continue
    j = prof[u]["j"]
    age_last = (v["last"]["end_time"] - j) / 86400 if j and v["last"] else None
    c = climb(v)
    beh["Throwaway account (caught within 30 days)" if age_last is not None and age_last <= 30 else
        "Established account, sharp climb (+300)" if c is not None and c >= 300 else
        "Rating dropped 200+ (possible sandbagging)" if c is not None and c <= -200 else
        "Established account, gradual (occasional use)"] += 1
OUT["behaviour"] = [{"label": k, "accounts": n, "pct": round(100 * n / max(1, sum(beh.values())), 1)} for k, n in beh.most_common()]

# ---- risk-score model for the Radar
# One row per sampled opponent (all banned + a random sample of open ones), with the same
# signals the Radar computes, fitted by L2-regularised logistic regression (weighted for the
# sampling), so correlated signals (new account + rating jump) aren't counted twice.
from scipy.optimize import minimize

adj_mean = round(sum(r["banned_players"] / (r["detected_share"] / 100) for r in adjd) / max(1, sum(r["players"] for r in adjd)) * 100, 2) if adjd else op
exp_acc = lambda r: min(92, 52 + 0.015 * (r or 1200))
byopp = collections.defaultdict(list)
for g in G:
    byopp[g["opp"]].append(g)
AGE_REF, TC_REF = "3+ years", "blitz"
FEATS = [f"age:{l}" for l in AGE_ORDER if l != AGE_REF] + ["tc:bullet", "tc:rapid", "tc:daily",
         "acc:4", "acc:8", "acc:15", "jump:150", "jump:300", "wr70"]


def features(u):
    gs, p = byopp[u], prof[u]
    tcs = collections.Counter(g["time_class"] for g in gs)
    tc = tcs.most_common(1)[0][0]
    last = max((g for g in gs if g["time_class"] == tc), key=lambda g: g["end_time"])
    f = set()
    if p["j"]:
        a = (max(g["end_time"] for g in gs) - p["j"]) / 86400
        lab = next(l for l, m in AGE if a <= m)
        if lab != AGE_REF:
            f.add("age:" + lab)
    if tc != TC_REF and "tc:" + tc in FEATS:
        f.add("tc:" + tc)
    xs = [g["opp_acc"] - exp_acc(g["opp_rating"]) for g in gs if isinstance(g.get("opp_acc"), (int, float))]
    if xs:
        b = max(xs)
        f |= {"acc:15"} if b > 15 else {"acc:8"} if b > 8 else {"acc:4"} if b > 4 else set()
    s_ = stats.get(u, {}).get("tc", {}).get(tc)
    if s_ and s_[0] and last["opp_rating"]:
        d = s_[0] - last["opp_rating"]
        f |= {"jump:300"} if d > 300 else {"jump:150"} if d > 150 else set()
    if s_:
        n = s_[1] + s_[2] + s_[3]
        if n >= 50 and s_[1] / n > 0.7:
            f.add("wr70")
    return f


rows_m = [u for u in opps if u in stats and byopp[u] and (u in ban or u in ss)]
n_clean_all = sum(1 for u in opps if u not in ban)
n_clean_s = sum(1 for u in rows_m if u not in ban)
MODEL = None
if n_clean_s > 200 and sum(u in ban for u in rows_m) > 50:
    import numpy as np
    X = np.array([[1.0] + [1.0 if k in features(u) else 0.0 for k in FEATS] for u in rows_m])
    y = np.array([1.0 if u in ban else 0.0 for u in rows_m])
    # Case-control fit: all banned + a random share of open accounts. Slopes are unbiased
    # unweighted; only the intercept needs the sampling correction (+ log of the sampling rate).
    LAM = 0.5

    def nll(b):
        z = X @ b
        return float(np.sum(np.logaddexp(0, z) - y * z) + LAM * np.sum(b[1:] ** 2))

    def grad(b):
        pr = 1 / (1 + np.exp(-(X @ b)))
        g_ = X.T @ (pr - y)
        g_[1:] += 2 * LAM * b[1:]
        return g_

    fit = minimize(nll, np.zeros(X.shape[1]), jac=grad, method="L-BFGS-B")
    b = fit.x
    lo = lambda p_: math.log(p_ / (1 - p_))
    b0 = b[0] + math.log(n_clean_s / n_clean_all)                     # back to the population
    b0 += lo(max(1e-4, adj_mean / 100)) - lo(max(1e-4, op / 100)) if op else 0   # to the lag-adjusted rate
    W = dict(zip(FEATS, (round(float(v), 2) for v in b[1:])))
    pr = 1 / (1 + np.exp(-(X @ b)))
    pos, neg = pr[y == 1], pr[y == 0]
    auc = float(np.mean([(p_ > neg).mean() + 0.5 * (p_ == neg).mean() for p_ in pos])) if len(pos) and len(neg) else None
    agerow = {r["label"]: r for r in OUT["by_account_age"]}
    MODEL = {"version": 2, "intercept": round(float(b0), 3), "prior_pct": adj_mean,
             "age": [{"label": l, "max_days": m, "w": 0.0 if l == AGE_REF else W.get("age:" + l, 0.0),
                      "pct": agerow.get(l, {}).get("pct"), "games": agerow.get(l, {}).get("games")} for l, m in AGE],
             "tc": {"bullet": W["tc:bullet"], "blitz": 0.0, "rapid": W["tc:rapid"], "daily": W["tc:daily"]},
             "acc": [{"min": 4, "w": W["acc:4"]}, {"min": 8, "w": W["acc:8"]}, {"min": 15, "w": W["acc:15"]}],
             "jump": [{"min": 150, "w": W["jump:150"]}, {"min": 300, "w": W["jump:300"]}],
             "wr70": W["wr70"], "n": len(rows_m),
             # One-off study (research/engine-study): the Radar's own Stockfish check run on 1,530 opponents'
             # games, fitted alongside the signals above. "Some signs" showed no effect; "engine-like" ~x2.7.
             "engine": {"high": 0.98, "moderate": 0.0, "high_ci": [0.29, 1.91], "n": 1530, "study": "2026-12-07"},
             # One-off study (research/cheat-study): engine check on each player's last 20 games (1,523 players).
             # z = top-move match vs. rating norm. Weights are log-odds, centred so the average open player gets 0.
             # catch = share of detectable cheaters Chess.com bans (study range 0.45-1.0); used to turn ban risk into cheat risk.
             "deep": {"z": [1, 2, 3], "w": [-0.49, 0.52, 1.82, 4.19], "fit": [-0.6243, 0.1012, -0.0296, -0.113, 0.0291, -0.0149],
                      "center": 0.055, "scale": 1.144, "games": 20, "depth": 12, "min_moves": 50, "catch": 0.7, "catch_range": [0.45, 1.0],
                      "n": 1523, "study": "2026-12-07"}, "positives": int(y.sum()), "auc": round(auc, 3) if auc else None,
             "base_pct": round(100 / (1 + math.exp(-b0)), 2),
             "note": "Logistic regression on all banned opponents plus a random sample of open ones (weighted back to the population), case-control logistic regression (L2 penalty 0.5), intercept corrected for sampling. Intercept = an opponent with a 3+ year account, blitz, no signals, shifted to the lag-adjusted rate."}
    log("model", json.dumps({k: MODEL[k] for k in ("intercept", "base_pct", "n", "positives", "auc")}), json.dumps(W))
if MODEL is None:   # not enough data yet: v1 model (prior + account-age odds ratios)
    base_p = gb / max(1, len(G)); M_ = 300
    odds = lambda k, n: (k + M_ * base_p) / (n - k + M_ * (1 - base_p))
    base_odds = base_p / (1 - base_p) if 0 < base_p < 1 else 1
    clamp = lambda x: max(-1.5, min(2.5, x))
    MODEL = {"prior_pct": adj_mean,
             "age": [{"label": r["label"], "max_days": next(m for l, m in AGE if l == r["label"]), "w": round(clamp(math.log(odds(r["banned"], r["games"]) / base_odds)), 2), "pct": r["pct"], "games": r["games"]} for r in OUT["by_account_age"]],
             "tc": {r["label"].lower(): round(clamp(math.log(odds(r["banned"], r["games"]) / base_odds)), 2) for r in OUT["by_time_class"] if r["games"] >= 300}}

# ---- overview
lag_med = round(st.median(old), 1) if old else None
ov = {"opp_n": no, "opp_banned": nb, "opp_pct": op, "opp_lo": olo, "opp_hi": ohi,
      "games_n": len(G), "games_banned": gb, "games_pct": gp, "one_in": round(100 / gp) if gp else None,
      "days": len(daily), "panel": len(PANEL), "seeds": len({g["seed"] for g in G}),
      "adj_mean": adj_mean, "adj_min": min((r["est"] for r in adjd), default=None), "adj_max": max((r["est"] for r in adjd), default=None),
      "adj_last_date": adjd[-1]["date"] if adjd else None, "adj_days": len(adjd),
      "new_vs_old": round(new_rate / old_rate, 1) if old_rate else None, "new_rate": round(new_rate, 2), "old_rate": old_rate,
      "lag_n": len(old), "lag_median": lag_med, "lag_within_7": round(100 * F(7), 1), "lag_within_1": round(100 * F(1), 1),
      "loss_vs_banned": loss.get("Vs banned"), "loss_vs_clean": loss.get("Vs clean"),
      "seeds_met_pct": round(100 * met / max(1, len(active)), 1), "seeds_active": len(active),
      "start_banned": st.median(x["first"]["rating"] for x in fb) if fb else None,
      "start_control": st.median(x["first"]["rating"] for x in fc) if fc else None,
      "climb_banned": st.median(cb) if cb else None, "climb_control": st.median(ccl) if ccl else None,
      "repeat_pct": round(100 * sum(v > 1 for v in enc.values()) / max(1, len(enc)), 1),
      "first_rapid_pct": round(100 * ftc["rapid"] / max(1, len(fb)), 1),
      "profiles_checked_pct": round(100 * sum(1 for u in oppset if u in prof and NOW - prof[u]["t"] < 30 * 3600) / max(1, len(oppset)), 1)}
fmtd = lambda ts: dt.datetime.fromtimestamp(ts, UTC).date().isoformat()
latest = {"updated": dt.datetime.fromtimestamp(NOW, UTC).isoformat(timespec="minutes"),
          "window": {"start": fmtd(W_START), "end": fmtd(W_END - 1), "days": WINDOW_DAYS, "lag_horizon": H},
          "overview": ov, "tests": TESTS, "model": MODEL, **OUT}
with open(os.path.join(A.out, "latest.json"), "w") as f:
    json.dump(latest, f, separators=(",", ":"), ensure_ascii=False)

hp = os.path.join(A.out, "history.json")
hist = json.load(open(hp)) if os.path.exists(hp) else []
hist = [h for h in hist if h["date"] != fmtd(NOW)] + [{"date": fmtd(NOW), "window_end": fmtd(W_END - 1), "games": len(G),
        "opponents": no, "banned": nb, "opp_pct": op, "adj_mean": adj_mean, "lag_median": lag_med}]
with open(hp, "w") as f:
    json.dump(hist[-1000:], f, separators=(",", ":"))
log("wrote", A.out, json.dumps({k: ov[k] for k in ("games_n", "opp_n", "opp_banned", "opp_pct", "adj_mean", "lag_median", "profiles_checked_pct")}))
