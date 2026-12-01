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
- `lib/model.ts` — the comparables model, the farm-plan derivation and the board checks.
- `vendor/makefun-board.ts` — make.fun's dossier library, copied byte for byte from the kit.
- `dashboard/` — `index.html`, `app.css`, `app.js`: the static page, no framework, no network.
- `screenshots/` — the board, a protocol's detail view and a filtered view.
