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

## The model — radar-7 (current; the fitted model is radar-6's — round 8 audited the adoption and reworked the band presentation, round 9 the gate disclosure, and neither changed a fitted term)

Two fitted models, multiplied — nothing is a hand-set multiplier, and no
protocol name is ever special-cased:

- **Value if it launches:** a recency-weighted OLS fit of ln market cap on
  ln TVL over the snapshot's own traded comparables (119 protocols with a
  usable cap), plus a macro-sector offset shrunk by a ridge pseudo-count of
  λ=16: ln cap = 8.180 + 0.458 · ln TVL + sector offset on this snapshot.
  The weights came from a printed experiment, not a guess: a time-decay
  refit (weights halving every 12 months of listing age, fixed in advance)
  scored walk-forward ×7.16 against the unweighted fit's ×7.23. Round 7
  re-ran the offset question three ways under the weighted fit: no offsets
  (LOO ×4.82 / WF ×7.16), the round-6 33-category ridge λ=16 (×4.79 /
  ×7.15), and the 33 categories mapped to macro sectors (DeFi, L1/L2,
  Infra, Culture, Other — 4 sectors hold traded comparables here) at
  λ = 16/32/64/128. The macro-sector variant beat the incumbent on both
  held-out tests at every λ and was adopted at λ=16; the evidence panel
  prints all three ways. Round 8 then audited the adoption against a
  stricter four-part promotion gate (noise-scaled mean lift, fold sign
  consistency, an LOO non-regression cap, λ robustness) computed on four
  expanding-window walk-forward folds: the macro ridge meets three parts
  (mean fold lift +1.1% vs the 0.9% noise-scaled threshold; LOO lift
  +2.4%; positive at 4/4 strengths) and fails fold sign consistency
  (2/4 folds, worst fold −3.4% against a −2.5% floor; per-fold lifts
  −0.1% / −3.4% / +5.1% / +2.9%). The panel prints that verdict in full;
  the adoption stands on the house double-pass rule that every term in
  this model was judged by. Round 9 reworded that panel verdict into a
  single paragraph stating which rule governs, and added the pooled
  out-of-fold check an external review proposed in place of fold
  counting: across all 72 walk-forward test rows the macro fit cuts
  the per-row error on 58% of rows (mean Δℓ +0.012), but clustered by
  time block the one-sided paired p is 0.28 — broad, not provable at
  block level — and the panel prints that too. A Huber IRLS refit — alone and over the
  macro offsets — was also retested and rejected on the double pass
  (walk-forward improves to ×7.04, leave-one-out regresses to ×4.69).
  Against the flat median multiple the radar-2 model used (×5.88 / ×8.76),
  the adopted fit misses by ×4.67 (leave-one-out) and ×7.10
  (walk-forward), and the board's hero card leads with the walk-forward
  number.
- **Launch odds:** a logistic fit (IRLS) over 442 peers — every protocol the
  ranking rule treats as a potential launcher of its own token — keeping only
  size and tokenless age (7-day growth, chain count and the category token
  share were each re-screened in round 6 and rejected on the double test).
  Brier 0.225 ten-fold and 0.276 walk-forward, against base-rate
  0.247 / 0.302. The live odds are isotonic-calibrated on the ten-fold
  out-of-fold predictions, because that calibrator lowered the out-of-fold
  Brier (0.2245 → 0.2134); Platt scaling (0.2247) did not and is printed
  unused. The Model view tab shows the calibration bins (bins under n=10
  merged into a neighbour and marked) and the record behind the odds by
  tokenless age (record rate 31% at 0–1y rising to 86% at 3y+). Round 7
  checked whether a "records a token within 2 years of listing" label
  could be built without leakage: it cannot from this snapshot — its only
  date is `listed_at` (when the data source began tracking the protocol),
  no field dates the token itself, and every feature is measured at the
  snapshot date, not at listing. The label therefore stays "records a
  token by the snapshot date"; its known flaw is right-censoring (240 of
  the 383 dated peers were listed under 2 years before the snapshot), and
  the evidence panel prints that limitation in full.
- **Implied value** = value-if-it-launches × odds. Each row also carries
  two bands calibrated on the value model's walk-forward residuals
  (conformal-style, since round 7; they were leave-one-out-calibrated
  through round 6) — P25–P75 ×0.35–×6.99 (59% LOO / 52% WF of real caps
  landed inside, against a 50% nominal) and P10–P90 ×0.04–×18.34
  (89% / 83%, against an 80% nominal); the evidence panel prints the
  nominal-vs-LOO-vs-WF coverage table for both bands, and since round 8
  every band is printed with its coverage beside it (board rows, model
  view, evidence), including what the narrower leave-one-out bands
  would have covered on walk-forward caps (69% for the P10–P90) — a rank range from 100 seeded
  refits of both models, and a **dual ranking**: every row shows its value
  rank beside its implied rank, and the page recomputes both orderings as
  an integrity check. Sign-hold rates from the same 100 refits are printed
  in the evidence panel (value slope 100%, odds terms 100%).
- **Terms earn their place:** every candidate (category offsets and ridge
  strengths, Huber robust regression, a two-segment slope, chain count,
  7-day growth, tokenless age, category token share, a placebo built from
  the slug) was ablation-tested two ways — leave-one-out or ten-fold, and
  walk-forward. A term joins only when it lowers the held-out error in
  both; the rejected terms are printed in the dashboard's evidence panel,
  not hidden.
- **Verdicts are costed:** expected drop (odds × value-if × a 2 ppm drop
  share) minus fees minus the deposit's T-bill yield, per row, with a farm
  sandbox on the page that recomputes every verdict under your own plan,
  and a verdict filter plus a net-per-hour sort. Each protocol's detail
  view adds its nearest priced peers and a net-by-scenario matrix
  (drop share × deposit, the standard plan highlighted, with an exit rule).
- **Full-universe accounting:** all 758 snapshot protocols sit in exactly
  one lane on the board view — a stacked bar with an exact reconciliation
  line (758 = 198 ranked + 416 already record a token + 144 filtered
  products) — and the never-ranked giants are named with their TVLs.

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
- `screenshots/` — the board, the model view (size curve + odds calibration), and the evidence panel with the farm sandbox.
