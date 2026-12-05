[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/abet-muse/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/abet-muse/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)
# Token Radar — Build the best token launch radar

Entry for the make.fun bounty
[Build the best token launch radar](https://make.fun/bounty/token-radar-01).

- **Deadline:** Sunday, December 14, 2026, 2:00 AM PST (Monday, December 14, 10:00 UTC)
- **Prize:** $1,325 USDC, 10 places paid (1st $1,000, 2nd–5th $50 each, 6th–10th $25 each)
- **Entry fee:** none

## What it is

A program (`main.ts`, Node 22, standard library only) reads a sealed DefiLlama
snapshot of 758 protocols and writes a web dashboard that ranks the protocols
that record no token yet by what their launch would be worth — each with the
steps to farm it. An AI judge compares the dashboards two at a time; the 10
highest-ranked entries share the $1,325.

## The model — radar-2

Implied value follows only from the snapshot's own figures, never from a
hand-kept list of names:

- **Multiple:** the median market-cap / TVL of the live-token protocols in the
  protocol's own category (at least 3 of them), else the median across every
  live-token protocol. Computed from the snapshot at run time.
- **Base:** TVL × multiple.
- **Growth:** 1 + clamped 7-day TVL change × 0.5.
- **Maturity:** 0.6 to 1.0 over three tokenless years.
- **Breadth:** up to 1.25 for running on more chains.

The board ranks every protocol the house rule calls pre-token — the watchlist's
40 are the floor, never the ceiling — and keeps wrapped, staked and bridged
products of tokens that already trade out of the ranking. Live-token protocols
are shown apart, at the market's own values.

## The model — radar-3 (current)

Two fitted models, multiplied — nothing is a hand-set multiplier, and no
protocol name is ever special-cased:

- **Value if it launches:** an OLS fit of ln market cap on ln TVL over the
  snapshot's own traded comparables (119 protocols with a usable cap):
  ln cap = 7.788 + 0.472 · ln TVL on this snapshot. Held out, it misses by
  ×4.82 (leave-one-out) and ×7.23 (walk-forward), against ×5.88 / ×8.76 for
  the flat median multiple the radar-2 model used.
- **Launch odds:** a logistic fit (IRLS) over 442 peers — every protocol the
  ranking rule treats as a potential launcher of its own token — keeping only
  size and tokenless age. Brier 0.225 ten-fold and 0.276 walk-forward,
  against base-rate 0.247 / 0.303.
- **Implied value** = value-if-it-launches × odds. Each row also carries a
  P25–P75 band from the value model's held-out residuals (51% of real caps
  landed inside, against a 50% nominal) and a rank range from 24 seeded
  refits of both models.
- **Terms earn their place:** category offsets, chain count, 7-day growth,
  tokenless age (value) and a placebo built from the slug were each
  ablation-tested two ways — leave-one-out or ten-fold, and walk-forward.
  A term joins only when it lowers the held-out error in both; the rejected
  terms are printed in the dashboard's evidence panel, not hidden.
- **Verdicts are costed:** expected drop (odds × value-if × a 2 ppm drop
  share) minus fees minus the deposit's T-bill yield, per row, with a farm
  sandbox on the page that recomputes every verdict under your own plan.
- **Full-universe accounting:** all 758 snapshot protocols sit in exactly
  one lane on the board view, and the never-ranked giants are named with
  their TVLs.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
```

It writes `out/board.json` (the ranked board), `out/data.js` (the dashboard's
data), `out/dashboard/` (the static page) and `out/screenshots/`, then
`out/dossier.json` with the vendored make.fun library. It runs twice with
byte-identical output and reaches no network.

## Files

- `main.ts` — the entrypoint: reads the snapshot, writes the board, the data and the dossier.
- `lib/model.ts` — the two fitted models (OLS size curve, IRLS logistic odds), the ablation and validation machinery, the lane accounting, the farm-plan derivation and the board checks.
- `vendor/makefun-board.ts` — make.fun's dossier library, copied byte for byte from the kit.
- `dashboard/` — `index.html`, `app.css`, `app.js`: the static page, no framework, no network.
- `screenshots/` — the board, a protocol's detail view and a filtered view.
