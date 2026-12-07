# Engine-check calibration (one-off, 2026-12-07)

Runs the Radar's own engine check (code read straight from `index.html`, Stockfish 10, depth 12) on up to 2 games each of 1,530 opponents of the research sample: all 630 closed for fair play + 900 random open ones. Then fits the nightly logistic model with the engine verdict added.

Result (`result-2026-12-07.json`):

| Verdict | Opponents | Share closed |
|---|---|---|
| Strongly engine-like | 22 | 73% |
| Some signs | 109 | 35% |
| Human-like | 329 | 29% |
| Too few moves | 1,070 | 45% |

(Shares are inflated by the case-control design; compare them with each other, not with the population.)

Adjusted weight: engine-like +0.98 log-odds (95% bootstrap 0.29–1.91, ≈ ×2.7). "Some signs": -0.31 (CI -0.73 to 0.06), so it is set to 0.

Rerun: `npm i stockfish@10.0.2 chess.js@0.10.3`, build `jobs.json` from the research state, `node run.js <shard> <nshards> 12`, `node agg.js`, `python fit.py` (paths in `fit.py` point at the research state).
