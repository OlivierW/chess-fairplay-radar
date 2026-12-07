# Multi-game cheat study (one-off)

Goal: estimate how many cheaters Chess.com does not catch, so the Radar can show "chance they cheated", not only "chance of a ban".

- `select.py`: all 630 opponents closed for fair play in the research sample, plus 250 random open ones in each account-age group (<30 days, 1–12 months, 1–3 years, 3+ years).
- `fetch.js`: each player's last 20 rated games in their usual time class (one request at a time).
- `analyze.js`: the Radar's own engine check (Stockfish 10, depth 12, MultiPV 3) on the player's moves only.
- `.github/workflows/cheat-study.yml`: 20 parallel jobs; results come back as artifacts.
