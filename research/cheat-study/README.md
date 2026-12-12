# Multi-game cheat study (one-off)

Goal: estimate how many cheaters Chess.com does not catch, so the Radar can show "chance they cheated", not only "chance of a ban".

- `select.py`: all 630 opponents closed for fair play in the research sample, plus 250 random open ones in each account-age group (<30 days, 1–12 months, 1–3 years, 3+ years).
- `fetch.js`: each player's last 20 rated games in their usual time class (one request at a time).
- `analyze.js`: the Radar's own engine check (Stockfish 10, depth 12, MultiPV 3) on the player's moves only.
- `.github/workflows/cheat-study.yml`: 20 parallel jobs; results come back as artifacts.

## Result (2026-12-07): `result-2026-12-07.json`

1,523 players with 50+ judged moves (564 banned), 31,567 games. Score: top-move match rate vs. what's normal for the rating and time class (fitted on open 3+ year accounts), as a z-score with sampling noise.

- z > 2: 27.3% of banned players vs 2.7% of open players (population-weighted), likelihood ratio ≈ 10.
- Open players show little or no excess of engine-like play beyond chance: about 0–240 players out of ~60,000 at z > 2, depending on the null used (mirrored left tail vs. normal).
- Implied Chess.com catch rate for cheating that 20 games can expose: ~45–100% at z > 2, ~85–100% at z > 3. Light cheating that doesn't move the top-move rate is invisible to this study.
