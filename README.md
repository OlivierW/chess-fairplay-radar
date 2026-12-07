# Fair-Play Radar

Live at https://chess-fairplay-radar.com (Cloudflare Pages, deployed from `main`).

Estimates which of your Chess.com opponents may have cheated, using Chess.com's public API.

- Risk score per opponent: fair-play closures, account age, accuracy vs. rating, rating jumps, win rate
- Engine check: replays games in Stockfish (in your browser) and compares the opponent's engine match and centipawn loss with yours
- Report helper: copies an evidence note and opens the player's profile
- **Research tab** (`#research`): how common caught cheating is, rebuilt every day from a fixed sample of 420 players in 30 countries

The opponent analysis runs in the browser; no server, no data stored except a 24-hour cache in your browser.

## Daily research update

`.github/workflows/research.yml` runs `research/update.py` every day at 10:17 UTC (also runnable by hand from the Actions tab). It:

1. pulls the last 8 weeks of games for the sampled players,
2. re-checks every opponent's account status (about 60,000 profiles, roughly an hour),
3. writes `data/research/latest.json` (all charts plus the risk-score model) and appends to `data/research/history.json`,
4. commits those two files.

Cached API answers live in the Actions cache (`research-state`), never in the repo. If the cache is lost, the next run rebuilds it.

The Radar's risk score reads `model` from `latest.json`: the starting probability and the account-age and time-control weights come from that day's sample. Other weights stay hand-set.

Run it locally: `pip install scipy && python research/update.py --state research-state`.

Scores are heuristics, not proof. Report suspicions to Chess.com rather than accusing players publicly.
