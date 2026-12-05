// Token Radar's model, radar-7: two fitted models, multiplied. (The fit is
// radar-6's — round 8 changed no fitted term; it added the four-part gate
// audit of the macro-sector adoption, the Huber-over-macro retest, and the
// band presentation. Every one of those is computed below, none hard-coded.)
//
//   value-if-launches: an OLS fit of log market cap on log TVL over the snapshot's
//     own traded comparables (protocols that record a token with a usable cap).
//   odds: a logistic fit (IRLS) over the peer record — which protocols of the kind
//     that could launch their own token have recorded one, by size and tokenless age.
//   implied = value-if-launches x odds.
//
// Neither model keeps a term on intuition. Every candidate term (category offsets,
// chain count, 7-day growth, tokenless age, and a placebo built from the slug) is
// ablation-tested two ways — leave-one-out (value) or ten-fold (odds), and a
// walk-forward split that fits on earlier-listed protocols and tests on later ones.
// A term is kept only when it lowers the held-out error in BOTH tests; the rejected
// terms are carried into the dashboard's evidence panel, not hidden. The value
// model's held-out miss is printed against the flat median-multiple baseline the
// old model used, and each row's P25-P75 band comes from the walk-forward
// residual distribution (round 7: calibrated on the fold that never saw the
// fit, not on leave-one-out residuals), with its measured coverage on both
// held-out tests printed beside it.
//
// Rank ranges come from seeded refits: both models are refitted on resamples of
// their own training sets with a fixed-seed PRNG in this file, so two runs of the
// program agree byte for byte. All fitting happens here, at build time.
//
// Each board row also carries a value rank — its place in the ordering by
// value-if-it-launches alone, before the odds discount — so the dashboard can
// show both rankings side by side and name the rows the odds pushed down.
// A recency-weighted refit of the value model (weights halving every 12 months
// of listing age, the half-life fixed in advance) is run as a printed
// experiment and adopted only on the double test stated at RecencyResult.
//
// The board ranks every protocol the house rule calls pre-token (the watchlist is
// the floor, never the ceiling), and the lane accounting below places every one of
// the snapshot's protocols in exactly one lane, so nothing is silently dropped.
//
// Boundary handling, stated once and applied everywhere below:
//   - Zero or negative TVL never divides or logs: the traded comparables require
//     tvl_usd > 0 and mcap_usd > 0, and feature builders clamp TVL at 1.
//   - Missing values never propagate: a null change_7d scores as 0 growth (via
//     finite()), a null or unparseable listed_at gives age null and the models
//     substitute unknown_age_days (365) wherever an age is required, and a
//     protocol with no chains counts as one chain.
//   - Growth is the snapshot's 7-day change as a fraction, clamped to [-0.6, 1.2]
//     wherever a candidate term uses it.
//   - Implied value is floored at 1 so every board row carries a positive integer.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-7';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** Age substituted wherever a protocol's listed_at is missing or unparseable. */
const UNKNOWN_AGE_DAYS = 365;

/** The standard farm plan's economics, stated once and used by every verdict. */
export interface PlanConstants {
  /** The share of a launch's value one small farm position is assumed to capture. */
  drop_share: number;
  /** T-bill yield used for the deposit's opportunity cost, per year. */
  tbill_rate: number;
  /** Seeded refits behind each rank range. */
  refits: number;
}

export const PLAN: PlanConstants = { drop_share: 0.000002, tbill_rate: 0.04, refits: 100 };

/** One candidate term's ablation record: both held-out errors, and the verdict. */
export interface TermResult {
  name: string;
  test_a: number;
  test_b: number;
  kept: boolean;
}

/**
 * The recency experiment's record: a time-decay weighted refit of the value
 * model, run once with its half-life fixed in advance (12 months — a protocol
 * listed a year before the reference point counts half as much; conservative
 * because the traded set spans years and a shorter half-life would let a
 * handful of recent listings dominate 119 samples). The weighted numbers are
 * printed either way; the weighted fit is adopted only when its walk-forward
 * miss beats the unweighted fit's and its leave-one-out miss is no more than
 * 5% worse.
 */
export interface RecencyResult {
  half_life_months: number;
  loo_miss: number;
  wf_miss: number;
  base_loo: number;
  base_wf: number;
  kept: boolean;
}

/** The value model as fitted, with its validation numbers. */
export interface ValueFit {
  a: number;
  b: number;
  n: number;
  loo_miss: number;
  wf_miss: number;
  flat_loo: number;
  flat_wf: number;
  band_lo: number;
  band_hi: number;
  coverage: number;
  /** The wider P10–P90 band from the same walk-forward residuals, and its measured coverages. */
  band10_lo: number;
  band10_hi: number;
  coverage10: number;
  coverage_wf: number;
  coverage10_wf: number;
  /**
   * Round 8: the same two bands calibrated on the leave-one-out residuals
   * instead (the round-6 method), printed so the width's price is visible,
   * with their measured walk-forward coverages.
   */
  band_loo_lo: number;
  band_loo_hi: number;
  band10_loo_lo: number;
  band10_loo_hi: number;
  cov_loo_wf: number;
  cov10_loo_wf: number;
  /** Category offsets of the adopted weighted fit, shrunk with the adopted pseudo-count. */
  cat_lambda: number;
  cat_off: Record<string, number>;
  /**
   * The round-7 three-way ridge comparison on the weighted fit: no offsets,
   * the 33-category ridge at λ=16, and the best macro-sector ridge, each as
   * [leave-one-out miss, walk-forward miss], with the adopted variant named.
   */
  ridge3: {
    none: [number, number];
    cat: [number, number];
    macro_lam: number;
    macro: [number, number];
    sectors: number;
    adopted: string;
    /**
     * Round 8: the four-part promotion gate for the adopted macro ridge,
     * computed on expanding-window walk-forward folds (see valueWfFoldMisses):
     * per-fold relative lifts vs the displaced incumbent, their mean and
     * spread, the noise-scaled threshold, fold wins, the worst fold, the LOO
     * lift, how many of the four strengths keep a positive mean fold lift,
     * and the four part verdicts in order. Printed on the evidence panel
     * either way — a failed part is disclosed, not hidden.
     */
    gate: {
      folds: number;
      incumbent: string;
      rk: number[];
      rbar: number;
      sr: number;
      thr: number;
      wins: number;
      worst: number;
      loo_lift: number;
      lam_pos: number;
      parts: boolean[];
      passed: boolean;
      /**
       * Round 9: the pooled out-of-fold test over the same folds — test
       * rows pooled, how many the macro fit's per-row loss won, that
       * share, the mean per-row loss delta, and the one-sided paired
       * p-value with the rows clustered by their time block (cluster-
       * robust t, df = blocks − 1). Printed whether or not it supports
       * the adoption.
       */
      pool_n: number;
      pool_pos: number;
      pool_share: number;
      pool_mean: number;
      pool_p: number;
    };
  };
  /** Sign-hold rates over the seeded refits, one per printed coefficient. */
  sign_holds: { name: string; holds: number }[];
  terms: TermResult[];
  recency: RecencyResult;
}

/** One calibration bin: mean out-of-fold prediction against the actual record rate. */
export interface CalibBin {
  n: number;
  pred: number;
  actual: number;
}

/** The odds calibration experiment: Platt and isotonic recalibration of the ten-fold out-of-fold predictions. */
export interface CalibResult {
  raw_brier: number;
  platt_brier: number;
  iso_brier: number;
  raw_max_err: number;
  raw_avg_err: number;
  platt_max_err: number;
  platt_avg_err: number;
  iso_max_err: number;
  iso_avg_err: number;
  bins: CalibBin[];
  /** The isotonic step function as [upper edge, calibrated value] pairs, applied to live odds when kept. */
  blocks: [number, number][];
  kept: boolean;
}

/** The odds model as fitted, with its validation numbers. */
export interface OddsFit {
  coefs: number[];
  keys: string[];
  kept: string[];
  n: number;
  launched: number;
  base_rate: number;
  brier_10f: number;
  brier_wf: number;
  base_10f: number;
  base_wf: number;
  terms: TermResult[];
  calib: CalibResult;
  /** The record behind the odds: peers and record rate by tokenless-age bucket. */
  age_table: { label: string; n: number; launched: number; rate: number }[];
  sign_holds: { name: string; holds: number }[];
  /** Why the odds target is not redefined to a 2-year window: the snapshot carries no token date. */
  target_note: string;
}

/** One lane of the full-universe accounting: every protocol lands in exactly one. */
export interface Lane {
  id: string;
  label: string;
  count: number;
  reason: string;
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  rank_lo: number;
  rank_hi: number;
  /** This row's rank by value-if-it-launches alone (the printed value_if_usd, slug breaks ties). */
  value_rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  value_if_usd: number;
  odds: number;
  implied_value_usd: number;
  band_lo_usd: number;
  band_hi_usd: number;
  band10_lo_usd: number;
  band10_hi_usd: number;
  verdict_tier: string;
  net_usd: number;
  net_per_hour: number;
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  rank_lo: number;
  rank_hi: number;
  value_rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  implied_value_usd: number;
  value_if_usd: number;
  odds: number;
  band_lo_usd: number;
  band_hi_usd: number;
  band10_lo_usd: number;
  band10_hi_usd: number;
  verdict_tier: string;
  net_usd: number;
  net_per_hour: number;
  gas_usd: number;
  capital_usd: number;
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the fitted models. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  watchlist: string[];
  board_size: number;
  early_size: number;
  live_size: number;
  universe: number;
  total_implied: number;
  checksum: string;
  value: ValueFit;
  odds: OddsFit;
  lanes: Lane[];
  giants: { name: string; tvl_usd: number; lane: string }[];
  comps: [number, number][];
  /** The traded comparables in full, for the detail view's nearest priced peers table. */
  peer_comps: { slug: string; name: string; category: string | null; tvl_usd: number; mcap_usd: number }[];
  plan: PlanConstants;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories whose products are wrapped, staked or bridged forms of a token that trades. */
const WRAPPED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** A whole word that marks a wrapped, staked or bridged product. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** An exchange whose name at the start of a protocol's name marks its product. */
const EXCHANGES = ['binance', 'coinbase', 'bybit', 'kraken', 'bitget', 'okx', 'bitfinex', 'gemini'];

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol is one the board may rank: pre-token, and not a wrapped, staked
 * or bridged product of a token that already trades. This is the house watchlist's own
 * rule, applied without the TVL floor, so the board and the watchlist agree on what a
 * launch is.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && WRAPPED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  const lower = p.name.toLowerCase();
  if (EXCHANGES.some((e) => lower.startsWith(e))) return false;
  return true;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The 7-day change as a fraction, clamped to the range the candidate terms use. */
function growthFrac(p: SnapshotProtocol): number {
  return Math.min(1.2, Math.max(-0.6, finite(p.change_7d, 0)));
}

/** The control term: a deterministic function of the slug alone, with no economics in it. */
function placebo(p: SnapshotProtocol): number {
  return (p.slug.length % 7) / 7;
}

// ---------------------------------------------------------------------------
// Fitting machinery: closed-form OLS and fixed-iteration IRLS logistic fits.
// Everything is deterministic — no randomness anywhere except the seeded PRNG
// used for the rank-range refits.
// ---------------------------------------------------------------------------

/** Solve A x = b by Gaussian elimination with partial pivoting. */
function solveLin(A: number[][], b: number[]): number[] {
  const k = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < k; c++) {
    let piv = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    const tmp = M[c]!;
    M[c] = M[piv]!;
    M[piv] = tmp;
    const d = M[c]![c]!;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / d;
      for (let j = c; j <= k; j++) M[r]![j] = M[r]![j]! - f * M[c]![j]!;
    }
  }
  return M.map((row, i) => row[k]! / row[i]!);
}

/** Ordinary least squares through the normal equations. */
function ols(X: number[][], y: number[]): number[] {
  const k = X[0]!.length;
  const A = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b = new Array<number>(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    for (let a = 0; a < k; a++) {
      b[a] = b[a]! + X[i]![a]! * y[i]!;
      for (let c = 0; c < k; c++) A[a]![c] = A[a]![c]! + X[i]![a]! * X[i]![c]!;
    }
  }
  return solveLin(A, b);
}

/** A logistic sigmoid with the linear predictor clamped away from overflow. */
function sigmoid(z: number): number {
  const c = Math.max(-30, Math.min(30, z));
  return 1 / (1 + Math.exp(-c));
}

// ---------------------------------------------------------------------------
// The value model: log cap on log TVL over the traded comparables, with every
// candidate term ablation-tested before it may join.
// ---------------------------------------------------------------------------

/** Protocols that record a token with a usable cap: the value model's training set. */
function tradedComps(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter(
    (p) => !isPreToken(p) && p.category !== 'CEX' && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
}

type ValueTerm = 'cat' | 'chains' | 'growth' | 'age' | 'placebo';
const VALUE_CANDIDATES: ValueTerm[] = ['cat', 'chains', 'growth', 'age', 'placebo'];

/** The non-category features of one comparable, in a fixed order. */
function valueFeatures(p: SnapshotProtocol, asOf: string, terms: ValueTerm[]): number[] {
  const row = [1, Math.log(Math.max(1, p.tvl_usd))];
  for (const t of terms) {
    if (t === 'chains') row.push(Math.log(Math.max(1, p.chains.length)));
    else if (t === 'growth') row.push(growthFrac(p));
    else if (t === 'age') row.push(Math.log(1 + (ageDays(asOf, p.listed_at) ?? UNKNOWN_AGE_DAYS)));
    else if (t === 'placebo') row.push(placebo(p));
  }
  return row;
}

interface ValueModel {
  beta: number[];
  catOff: Map<string, number>;
}

/** Fit the value model on `train`; category offsets are shrunk toward zero by n/(n+8). */
function fitValue(train: SnapshotProtocol[], asOf: string, terms: ValueTerm[]): ValueModel {
  const plain = terms.filter((t) => t !== 'cat');
  const beta = ols(
    train.map((p) => valueFeatures(p, asOf, plain)),
    train.map((p) => Math.log(p.mcap_usd!)),
  );
  const catOff = new Map<string, number>();
  if (terms.includes('cat')) {
    const byCat = new Map<string, number[]>();
    train.forEach((p) => {
      const pred = valueFeatures(p, asOf, plain).reduce((s, v, j) => s + v * beta[j]!, 0);
      const list = byCat.get(p.category ?? '') ?? [];
      list.push(Math.log(p.mcap_usd!) - pred);
      byCat.set(p.category ?? '', list);
    });
    for (const [cat, resid] of byCat) {
      catOff.set(cat, (resid.length / (resid.length + 8)) * (resid.reduce((s, v) => s + v, 0) / resid.length));
    }
  }
  return { beta, catOff };
}

/** The fitted log cap of one protocol under a fitted value model. */
function predValue(model: ValueModel, p: SnapshotProtocol, asOf: string, terms: ValueTerm[]): number {
  const plain = terms.filter((t) => t !== 'cat');
  let v = valueFeatures(p, asOf, plain).reduce((s, x, j) => s + x * model.beta[j]!, 0);
  if (terms.includes('cat')) v += model.catOff.get(p.category ?? '') ?? 0;
  return v;
}

/** The typical miss, as a multiple: exp of the mean absolute log error. */
function missMultiple(errs: number[]): number {
  return Math.exp(errs.reduce((s, v) => s + v, 0) / errs.length);
}

/** Leave-one-out miss multiple of a value term set over the comparables. */
function valueLoo(comps: SnapshotProtocol[], asOf: string, terms: ValueTerm[]): { miss: number; residuals: number[] } {
  const errs: number[] = [];
  const residuals: number[] = [];
  comps.forEach((p, i) => {
    const train = comps.filter((_, j) => j !== i);
    const model = fitValue(train, asOf, terms);
    const resid = Math.log(p.mcap_usd!) - predValue(model, p, asOf, terms);
    residuals.push(resid);
    errs.push(Math.abs(resid));
  });
  return { miss: missMultiple(errs), residuals };
}

/** The comparables in listed order: earlier first, undated last. */
function byListed(comps: SnapshotProtocol[]): SnapshotProtocol[] {
  return [...comps].sort((a, b) => (a.listed_at ?? '9999-12-31') < (b.listed_at ?? '9999-12-31') ? -1 : 1);
}

/** Walk-forward miss multiple: fit on the earliest-listed 60%, test on the rest. */
function valueWalkForward(comps: SnapshotProtocol[], asOf: string, terms: ValueTerm[]): number {
  const sorted = byListed(comps);
  const cut = Math.floor(sorted.length * 0.6);
  const model = fitValue(sorted.slice(0, cut), asOf, terms);
  return missMultiple(sorted.slice(cut).map((p) => Math.abs(Math.log(p.mcap_usd!) - predValue(model, p, asOf, terms))));
}

/** The recency experiment's half-life: 12 months, in days, fixed before any test is run. */
const RECENCY_HALF_LIFE_DAYS = 365.25;

/** A comparable's recency weight at a reference instant: halved per half-life of age. */
function recencyWeight(listedAt: string | null, refMs: number): number {
  const t = listedAt === null ? NaN : Date.parse(`${listedAt}T00:00:00Z`);
  const age = Number.isFinite(t) ? Math.max(0, (refMs - t) / DAY_MS) : UNKNOWN_AGE_DAYS;
  return Math.pow(0.5, age / RECENCY_HALF_LIFE_DAYS);
}

/** Weighted least squares through the weighted normal equations. */
function wols(X: number[][], y: number[], w: number[]): number[] {
  const k = X[0]!.length;
  const A = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b = new Array<number>(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    for (let a = 0; a < k; a++) {
      b[a] = b[a]! + w[i]! * X[i]![a]! * y[i]!;
      for (let c = 0; c < k; c++) A[a]![c] = A[a]![c]! + w[i]! * X[i]![a]! * X[i]![c]!;
    }
  }
  return solveLin(A, b);
}

/** Fit the value model with recency weights taken at `refMs`; category offsets use weighted means. */
function fitValueW(train: SnapshotProtocol[], asOf: string, terms: ValueTerm[], refMs: number): ValueModel {
  const plain = terms.filter((t) => t !== 'cat');
  const beta = wols(
    train.map((p) => valueFeatures(p, asOf, plain)),
    train.map((p) => Math.log(p.mcap_usd!)),
    train.map((p) => recencyWeight(p.listed_at, refMs)),
  );
  const catOff = new Map<string, number>();
  if (terms.includes('cat')) {
    const byCat = new Map<string, { sw: number; swr: number }>();
    train.forEach((p) => {
      const pred = valueFeatures(p, asOf, plain).reduce((s, v, j) => s + v * beta[j]!, 0);
      const acc = byCat.get(p.category ?? '') ?? { sw: 0, swr: 0 };
      const w = recencyWeight(p.listed_at, refMs);
      acc.sw += w;
      acc.swr += w * (Math.log(p.mcap_usd!) - pred);
      byCat.set(p.category ?? '', acc);
    });
    for (const [cat, acc] of byCat) catOff.set(cat, (acc.sw / (acc.sw + 8)) * (acc.swr / acc.sw));
  }
  return { beta, catOff };
}

/** Leave-one-out miss of the recency-weighted fit; weights are taken at the snapshot date. */
function valueLooW(comps: SnapshotProtocol[], asOf: string, terms: ValueTerm[]): { miss: number; residuals: number[] } {
  const refMs = Date.parse(`${asOf}T00:00:00Z`);
  const errs: number[] = [];
  const residuals: number[] = [];
  comps.forEach((p, i) => {
    const model = fitValueW(comps.filter((_, j) => j !== i), asOf, terms, refMs);
    const resid = Math.log(p.mcap_usd!) - predValue(model, p, asOf, terms);
    residuals.push(resid);
    errs.push(Math.abs(resid));
  });
  return { miss: missMultiple(errs), residuals };
}

/**
 * Walk-forward miss of the recency-weighted fit. Weights inside the training
 * fold are taken at the fold's cut point — the first test protocol's listed
 * date — never at the snapshot date, so no fold sees its own future.
 */
function valueWalkForwardW(comps: SnapshotProtocol[], asOf: string, terms: ValueTerm[]): number {
  const sorted = byListed(comps);
  const cut = Math.floor(sorted.length * 0.6);
  const cutAt = sorted[cut]!.listed_at;
  const refMs = cutAt === null ? Date.parse(`${asOf}T00:00:00Z`) : Date.parse(`${cutAt}T00:00:00Z`);
  const model = fitValueW(sorted.slice(0, cut), asOf, terms, refMs);
  return missMultiple(sorted.slice(cut).map((p) => Math.abs(Math.log(p.mcap_usd!) - predValue(model, p, asOf, terms))));
}

/** Round-6 value experiments, all on the adopted recency-weighted fit. */
interface ValueOpts {
  /** Category-offset shrinkage as an equivalent pseudo-count; null means no offsets. */
  catLambda?: number | null;
  /** Huber IRLS with the tuning constant fixed in advance at 1.345 * sigma-hat. */
  huber?: boolean;
  /** A second slope above this ln TVL knot (the comparables' median), continuously joined. */
  pieceX?: number | null;
  /** Round 7: group categories before offsetting (the macro-sector variant's map). */
  catGroup?: Map<string, string>;
}

/**
 * Round 7's macro sectors: the 33 traded categories mapped by name into five
 * sectors, fixed in advance from the category names alone (no outcomes seen).
 * Anything unmapped — including a category this snapshot has never carried —
 * falls into Other.
 */
const MACRO_SECTORS: Record<string, string> = {
  Lending: 'DeFi', Dexs: 'DeFi', Yield: 'DeFi', 'Yield Aggregator': 'DeFi', CDP: 'DeFi',
  'Basis Trading': 'DeFi', Indexes: 'DeFi', Derivatives: 'DeFi', Options: 'DeFi',
  'Leveraged Farming': 'DeFi', 'Liquidity Manager': 'DeFi', 'Collateral Management': 'DeFi',
  'Onchain Capital Allocator': 'DeFi', 'Risk Curators': 'DeFi', 'Token Locker': 'DeFi',
  'Dual-Token Stablecoin': 'DeFi', RWA: 'DeFi', Payments: 'DeFi',
  'Liquid Staking': 'DeFi', Restaking: 'DeFi', 'Liquid Restaking': 'DeFi', 'Staking Pool': 'DeFi',
  Chain: 'L1/L2',
  Bridge: 'Infra', 'Canonical Bridge': 'Infra', 'Cross Chain Bridge': 'Infra', Privacy: 'Infra', DOR: 'Infra', Launchpad: 'Infra',
  'NFT Marketplace': 'Culture', 'Prediction Market': 'Culture', 'AI Agents': 'Culture', 'Decentralized AI': 'Culture',
};

/** The macro sector of one category name; Other when the name is unmapped. */
function macroSector(category: string): string {
  return MACRO_SECTORS[category] ?? 'Other';
}

/** The offset-group key of one protocol under an experiment's options. */
function catKeyOf(p: SnapshotProtocol, opts: ValueOpts): string {
  const cat = p.category ?? '';
  return opts.catGroup ? (opts.catGroup.get(cat) ?? 'Other') : cat;
}

/** The round-6 feature row: size, plus the hinge term when the two-segment experiment asks for it. */
function valueFeaturesX(p: SnapshotProtocol, opts: ValueOpts): number[] {
  const x = Math.log(Math.max(1, p.tvl_usd));
  const row = [1, x];
  if (opts.pieceX != null) row.push(Math.max(0, x - opts.pieceX));
  return row;
}

/** The weighted value fit with the round-6 experiment switches; category offsets use weighted means shrunk by catLambda. */
function fitValueX(train: SnapshotProtocol[], terms: ValueTerm[], refMs: number, opts: ValueOpts): ValueModel {
  const plain = terms.filter((t) => t !== 'cat');
  const X = train.map((p) => valueFeaturesX(p, opts));
  const y = train.map((p) => Math.log(p.mcap_usd!));
  const w = train.map((p) => recencyWeight(p.listed_at, refMs));
  let beta = wols(X, y, w);
  if (opts.huber) {
    // IRLS, 50 fixed iterations: sigma-hat is the initial fit's residual spread,
    // the tuning constant is 1.345 * sigma-hat and is never tuned on the folds.
    for (let it = 0; it < 50; it++) {
      const res = y.map((v, i) => v - X[i]!.reduce((s, x, j) => s + x * beta[j]!, 0));
      const mean = res.reduce((s, v) => s + v, 0) / res.length;
      const sigma = Math.sqrt(res.reduce((s, v) => s + (v - mean) ** 2, 0) / res.length) || 1;
      const c = 1.345 * sigma;
      const w2 = w.map((wi, i) => wi * (Math.abs(res[i]!) / c <= 1 ? 1 : c / Math.abs(res[i]!)));
      const next = wols(X, y, w2);
      const delta = Math.max(...next.map((v, j) => Math.abs(v - beta[j]!)));
      beta = next;
      if (delta < 1e-10) break;
    }
  }
  const catOff = new Map<string, number>();
  if (opts.catLambda != null) {
    const byCat = new Map<string, { sw: number; swr: number }>();
    train.forEach((p, i) => {
      const pred = X[i]!.reduce((s, v, j) => s + v * beta[j]!, 0);
      const acc = byCat.get(catKeyOf(p, opts)) ?? { sw: 0, swr: 0 };
      acc.sw += w[i]!;
      acc.swr += w[i]! * (y[i]! - pred);
      byCat.set(catKeyOf(p, opts), acc);
    });
    for (const [cat, acc] of byCat) catOff.set(cat, (acc.sw / (acc.sw + opts.catLambda)) * (acc.swr / acc.sw));
  }
  return { beta, catOff };
}

/** Predict under fitValueX: the hinge row plus the category offset when fitted. */
function predValueX(model: ValueModel, p: SnapshotProtocol, opts: ValueOpts): number {
  let v = valueFeaturesX(p, opts).reduce((s, x, j) => s + x * model.beta[j]!, 0);
  if (opts.catLambda != null) v += model.catOff.get(catKeyOf(p, opts)) ?? 0;
  return v;
}

function valueLooX(comps: SnapshotProtocol[], asOf: string, terms: ValueTerm[], opts: ValueOpts): { miss: number; residuals: number[] } {
  const snapMs = Date.parse(`${asOf}T00:00:00Z`);
  const errs: number[] = [];
  const residuals: number[] = [];
  comps.forEach((p, i) => {
    const model = fitValueX(comps.filter((_, j) => j !== i), terms, snapMs, opts);
    const resid = Math.log(p.mcap_usd!) - predValueX(model, p, opts);
    residuals.push(resid);
    errs.push(Math.abs(resid));
  });
  return { miss: missMultiple(errs), residuals };
}

function valueWalkForwardX(comps: SnapshotProtocol[], asOf: string, terms: ValueTerm[], opts: ValueOpts): { miss: number; residuals: number[] } {
  const sorted = byListed(comps);
  const cut = Math.floor(sorted.length * 0.6);
  const cutAt = sorted[cut]!.listed_at;
  const refMs = cutAt === null ? Date.parse(`${asOf}T00:00:00Z`) : Date.parse(`${cutAt}T00:00:00Z`);
  const model = fitValueX(sorted.slice(0, cut), terms, refMs, opts);
  const residuals = sorted.slice(cut).map((p) => Math.log(p.mcap_usd!) - predValueX(model, p, opts));
  return { miss: missMultiple(residuals.map(Math.abs)), residuals };
}

/**
 * Multi-fold walk-forward (round 8): the comparables in listed order under an
 * expanding window — the first 40% train, the rest form four consecutive test
 * blocks, each fold fitted on everything before its block with recency
 * weights taken at the block's first listed date (the same weighting rule as
 * the single-split walk-forward). Returns the per-fold miss multiples. The
 * single split above stays the headline test; these folds exist so a
 * promotion gate can judge sign consistency, which one split cannot show.
 */
function valueWfFoldMisses(comps: SnapshotProtocol[], asOf: string, terms: ValueTerm[], opts: ValueOpts): number[] {
  const sorted = byListed(comps);
  const init = Math.floor(sorted.length * 0.4);
  const K = 4;
  const sizes: number[] = [];
  let rem = sorted.length - init;
  for (let k = 0; k < K; k++) {
    const s = Math.ceil(rem / (K - k));
    sizes.push(s);
    rem -= s;
  }
  const misses: number[] = [];
  let start = init;
  for (let k = 0; k < K; k++) {
    const test = sorted.slice(start, start + sizes[k]!);
    const firstAt = test[0]!.listed_at;
    const refMs = firstAt === null ? Date.parse(`${asOf}T00:00:00Z`) : Date.parse(`${firstAt}T00:00:00Z`);
    const model = fitValueX(sorted.slice(0, start), terms, refMs, opts);
    misses.push(missMultiple(test.map((p) => Math.abs(Math.log(p.mcap_usd!) - predValueX(model, p, opts)))));
    start += sizes[k]!;
  }
  return misses;
}

/**
 * The same expanding-window folds as valueWfFoldMisses, but returning the
 * per-row absolute log residuals of each test block instead of their miss
 * multiples (round 9). The pooled out-of-fold test the gate prints works
 * row by row — a fold count of 2/4 says nothing about how many individual
 * rows each fit won — so it needs the losses themselves, not their means.
 */
function valueWfFoldLosses(comps: SnapshotProtocol[], asOf: string, terms: ValueTerm[], opts: ValueOpts): number[][] {
  const sorted = byListed(comps);
  const init = Math.floor(sorted.length * 0.4);
  const K = 4;
  const sizes: number[] = [];
  let rem = sorted.length - init;
  for (let k = 0; k < K; k++) {
    const s = Math.ceil(rem / (K - k));
    sizes.push(s);
    rem -= s;
  }
  const folds: number[][] = [];
  let start = init;
  for (let k = 0; k < K; k++) {
    const test = sorted.slice(start, start + sizes[k]!);
    const firstAt = test[0]!.listed_at;
    const refMs = firstAt === null ? Date.parse(`${asOf}T00:00:00Z`) : Date.parse(`${firstAt}T00:00:00Z`);
    const model = fitValueX(sorted.slice(0, start), terms, refMs, opts);
    folds.push(test.map((p) => Math.abs(Math.log(p.mcap_usd!) - predValueX(model, p, opts))));
    start += sizes[k]!;
  }
  return folds;
}

/** Lanczos log-gamma, for the Student-t tail below. */
function lgamma(z: number): number {
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  const w = z - 1;
  let x = c[0]!;
  for (let i = 1; i < 9; i++) x += c[i]! / (w + i);
  const t = w + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (w + 0.5) * Math.log(t) - t + Math.log(x);
}

/** Continued fraction for the incomplete beta function. */
function betacf(a: number, b: number, x: number): number {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < 1e-300) d = 1e-300;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-300) d = 1e-300;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-300) d = 1e-300;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 3e-14) break;
  }
  return h;
}

/** Regularized incomplete beta I_x(a, b). */
function betai(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/** One-sided upper tail P(T > t) for T ~ Student-t with df degrees of freedom. */
function tUpperP(t: number, df: number): number {
  const ib = betai(df / 2, 0.5, df / (df + t * t));
  return t > 0 ? 0.5 * ib : 1 - 0.5 * ib;
}

/** The flat baseline the old model used: one median cap/TVL multiple for everyone. */
function flatMiss(train: SnapshotProtocol[], test: SnapshotProtocol[]): number {
  const med = median(train.map((p) => p.mcap_usd! / p.tvl_usd));
  return missMultiple(test.map((p) => Math.abs(Math.log(p.mcap_usd!) - Math.log(p.tvl_usd * med))));
}

function flatLoo(comps: SnapshotProtocol[]): number {
  return missMultiple(
    comps.map((p, i) => {
      const med = median(comps.filter((_, j) => j !== i).map((q) => q.mcap_usd! / q.tvl_usd));
      return Math.abs(Math.log(p.mcap_usd!) - Math.log(p.tvl_usd * med));
    }),
  );
}

function flatWalkForward(comps: SnapshotProtocol[]): number {
  const sorted = byListed(comps);
  const cut = Math.floor(sorted.length * 0.6);
  return flatMiss(sorted.slice(0, cut), sorted.slice(cut));
}

// ---------------------------------------------------------------------------
// The odds model: a logistic fit over the peer record. The peer set is every
// protocol the ranking rule treats as a potential launcher of its own token —
// not a bridge, staking or exchange product, not a versioned pool, not a
// wrapped or exchange-prefixed name. The label is 1 when the peer's record
// carries a token (a cap, a CoinGecko id or a symbol), else 0.
// ---------------------------------------------------------------------------

/** Whether a protocol belongs to the odds model's peer set. */
function isPeer(p: SnapshotProtocol): boolean {
  if (p.category !== null && WRAPPED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  const lower = p.name.toLowerCase();
  if (EXCHANGES.some((e) => lower.startsWith(e))) return false;
  return true;
}

type OddsTerm = 'size' | 'age' | 'growth' | 'chains' | 'share' | 'placebo';
const ODDS_CANDIDATES: OddsTerm[] = ['size', 'age', 'growth', 'chains', 'share', 'placebo'];

/**
 * The category token share of a peer set: for each category, the share of its
 * peers that record a token. Computed from the snapshot alone (the peer record
 * itself), and inside each training fold when a fold is being scored, so a
 * fold never sees its own test labels.
 */
function shareMap(data: SnapshotProtocol[]): Map<string, number> {
  const acc = new Map<string, { total: number; launched: number }>();
  for (const p of data) {
    const a = acc.get(p.category ?? '') ?? { total: 0, launched: 0 };
    a.total += 1;
    if (!isPreToken(p)) a.launched += 1;
    acc.set(p.category ?? '', a);
  }
  return new Map([...acc].map(([c, a]) => [c, a.launched / a.total] as [string, number]));
}

/** The odds features of one peer, scaled for conditioning, in a fixed order. */
function oddsFeatures(p: SnapshotProtocol, asOf: string, terms: OddsTerm[], sm?: Map<string, number>): number[] {
  const row = [1];
  for (const t of terms) {
    if (t === 'size') row.push(Math.log(Math.max(1, p.tvl_usd)) / 10);
    else if (t === 'age') row.push(Math.log(1 + (ageDays(asOf, p.listed_at) ?? UNKNOWN_AGE_DAYS)) / 5);
    else if (t === 'growth') row.push(growthFrac(p));
    else if (t === 'chains') row.push(Math.log(Math.max(1, p.chains.length)));
    else if (t === 'share') row.push(sm?.get(p.category ?? '') ?? 0);
    else if (t === 'placebo') row.push(placebo(p));
  }
  return row;
}

/** Fit the logistic model by IRLS: a fixed 25 iterations, a whisper of ridge. */
function fitLogit(data: SnapshotProtocol[], asOf: string, terms: OddsTerm[]): number[] {
  const sm = shareMap(data);
  const X = data.map((p) => oddsFeatures(p, asOf, terms, sm));
  const y = data.map((p) => (isPreToken(p) ? 0 : 1));
  const k = X[0]!.length;
  let beta = new Array<number>(k).fill(0);
  for (let iter = 0; iter < 25; iter++) {
    const A = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    const g = new Array<number>(k).fill(0);
    for (let i = 0; i < X.length; i++) {
      const pr = sigmoid(X[i]!.reduce((s, v, j) => s + v * beta[j]!, 0));
      const w = Math.max(1e-6, pr * (1 - pr));
      for (let a = 0; a < k; a++) {
        g[a] = g[a]! + X[i]![a]! * (y[i]! - pr);
        for (let c = 0; c < k; c++) A[a]![c] = A[a]![c]! + X[i]![a]! * X[i]![c]! * w;
      }
    }
    for (let a = 0; a < k; a++) A[a]![a] = A[a]![a]! + 1e-6;
    const step = solveLin(A, g);
    beta = beta.map((v, j) => v + step[j]!);
  }
  return beta;
}

/** The fitted launch probability of one protocol; `sm` is the training set's category share map. */
function predOdds(beta: number[], p: SnapshotProtocol, asOf: string, terms: OddsTerm[], sm?: Map<string, number>): number {
  return sigmoid(oddsFeatures(p, asOf, terms, sm).reduce((s, v, j) => s + v * beta[j]!, 0));
}

/** The Brier score of a probability predictor over a labelled set. */
function brier(data: SnapshotProtocol[], predict: (p: SnapshotProtocol) => number): number {
  return data.reduce((s, p) => s + (predict(p) - (isPreToken(p) ? 0 : 1)) ** 2, 0) / data.length;
}

/** Ten-fold Brier: folds are every tenth peer in slug order — deterministic. */
function oddsTenFold(peers: SnapshotProtocol[], asOf: string, terms: OddsTerm[]): number {
  const sorted = [...peers].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  let total = 0;
  for (let f = 0; f < 10; f++) {
    const train = sorted.filter((_, i) => i % 10 !== f);
    const beta = fitLogit(train, asOf, terms);
    const sm = shareMap(train);
    total += sorted
      .filter((_, i) => i % 10 === f)
      .reduce((s, p) => s + (predOdds(beta, p, asOf, terms, sm) - (isPreToken(p) ? 0 : 1)) ** 2, 0);
  }
  return total / sorted.length;
}

/** The ten-fold out-of-fold predictions themselves, in slug order, for the calibration experiment. */
function oddsOof(peers: SnapshotProtocol[], asOf: string, terms: OddsTerm[]): { p: SnapshotProtocol; pred: number }[] {
  const sorted = [...peers].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const out = new Map<string, number>();
  for (let f = 0; f < 10; f++) {
    const train = sorted.filter((_, i) => i % 10 !== f);
    const beta = fitLogit(train, asOf, terms);
    const sm = shareMap(train);
    sorted.filter((_, i) => i % 10 === f).forEach((p) => out.set(p.slug, predOdds(beta, p, asOf, terms, sm)));
  }
  return sorted.map((p) => ({ p, pred: out.get(p.slug)! }));
}

/** Walk-forward Brier over dated peers, with the earlier cohort's base rate as its baseline. */
function oddsWalkForward(peers: SnapshotProtocol[], asOf: string, terms: OddsTerm[]): { model: number; base: number } {
  const dated = peers
    .filter((p) => p.listed_at !== null)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const cut = Math.floor(dated.length * 0.6);
  const train = dated.slice(0, cut);
  const test = dated.slice(cut);
  const beta = fitLogit(train, asOf, terms);
  const sm = shareMap(train);
  const trainBase = train.filter((p) => !isPreToken(p)).length / train.length;
  return {
    model: brier(test, (p) => predOdds(beta, p, asOf, terms, sm)),
    base: brier(test, () => trainBase),
  };
}

// ---------------------------------------------------------------------------
// Fitting both models on this snapshot, with the ablation protocol run in the
// open: a candidate term joins only when it lowers the held-out error in both
// tests. The records of the losing terms are kept for the evidence panel.
// ---------------------------------------------------------------------------

const VALUE_TERM_LABELS: Record<ValueTerm, string> = {
  cat: 'category offsets (shrunk)',
  chains: 'ln chain count',
  growth: '7d growth',
  age: 'tokenless age',
  placebo: 'placebo (slug length)',
};

const ODDS_TERM_LABELS: Record<OddsTerm, string> = {
  size: 'size (ln TVL)',
  age: 'tokenless age',
  growth: '7d growth',
  chains: 'ln chain count',
  share: 'category token share',
  placebo: 'placebo (slug length)',
};

/** Ten equal-width bins of predictions: mean prediction against the actual record rate. */
function calibBins(pairs: { pred: number; y: number }[]): CalibBin[] {
  const bins = Array.from({ length: 10 }, () => ({ n: 0, sp: 0, sy: 0 }));
  for (const d of pairs) {
    const b = bins[Math.min(9, Math.floor(d.pred * 10))]!;
    b.n += 1;
    b.sp += d.pred;
    b.sy += d.y;
  }
  return bins.filter((b) => b.n > 0).map((b) => ({ n: b.n, pred: round4(b.sp / b.n), actual: round4(b.sy / b.n) }));
}

function binErrors(bins: CalibBin[]): { max: number; avg: number } {
  const errs = bins.map((b) => Math.abs(b.pred - b.actual));
  return { max: round4(Math.max(...errs)), avg: round4(errs.reduce((s, v) => s + v, 0) / errs.length) };
}

/** Isotonic recalibration by the pool-adjacent-violators algorithm: deterministic, no parameters. */
function isotonicBlocks(pairs: { pred: number; y: number }[]): [number, number][] {
  const sorted = [...pairs].sort((a, b) => a.pred - b.pred);
  const stack: { sy: number; n: number; hi: number }[] = [];
  for (const d of sorted) {
    let cur = { sy: d.y, n: 1, hi: d.pred };
    while (stack.length > 0 && stack[stack.length - 1]!.sy / stack[stack.length - 1]!.n > cur.sy / cur.n) {
      const prev = stack.pop()!;
      cur = { sy: prev.sy + cur.sy, n: prev.n + cur.n, hi: cur.hi };
    }
    stack.push(cur);
  }
  return stack.map((b) => [round4(b.hi), round4(b.sy / b.n)] as [number, number]);
}

/** Apply an isotonic step function stored as [upper edge, value] pairs. */
export function calibApply(blocks: [number, number][], pred: number): number {
  for (const [hi, v] of blocks) if (pred <= hi) return v;
  return blocks.length > 0 ? blocks[blocks.length - 1]![1] : pred;
}

/** Platt scaling of out-of-fold predictions: a two-parameter logistic fit on the logit. */
function plattPredictions(pairs: { pred: number; y: number }[]): number[] {
  const xs = pairs.map((d) => {
    const pc = Math.min(1 - 1e-6, Math.max(1e-6, d.pred));
    return Math.log(pc / (1 - pc));
  });
  let beta = [0, 1];
  for (let it = 0; it < 50; it++) {
    const A = [
      [0, 0],
      [0, 0],
    ];
    const g = [0, 0];
    pairs.forEach((d, i) => {
      const x = [1, xs[i]!];
      const pr = sigmoid(x[0]! * beta[0]! + x[1]! * beta[1]!);
      const w = Math.max(1e-6, pr * (1 - pr));
      for (let a = 0; a < 2; a++) {
        g[a] = g[a]! + x[a]! * (d.y - pr);
        for (let c = 0; c < 2; c++) A[a]![c] = A[a]![c]! + x[a]! * x[c]! * w;
      }
    });
    A[0]![0] = A[0]![0]! + 1e-6;
    A[1]![1] = A[1]![1]! + 1e-6;
    const step = solveLin(A, g);
    beta = beta.map((v, j) => v + step[j]!);
  }
  return xs.map((x) => sigmoid(beta[0]! + beta[1]! * x));
}

interface FittedAll {
  value: ValueFit;
  odds: OddsFit;
  valueTerms: ValueTerm[];
  oddsTerms: OddsTerm[];
  valueModel: ValueModel;
  valueOpts: ValueOpts;
  oddsBeta: number[];
  oddsShare: Map<string, number>;
  comps: SnapshotProtocol[];
  peers: SnapshotProtocol[];
}

function fitAll(snapshot: Snapshot): FittedAll {
  const asOf = snapshot.as_of;
  const comps = tradedComps(snapshot);
  const peers = snapshot.protocols.filter(isPeer);

  // Value ablation: each candidate alone against the size-only base, both tests.
  const baseLoo = valueLoo(comps, asOf, []);
  const baseWf = valueWalkForward(comps, asOf, []);
  const vTerms: TermResult[] = [];
  const keptV: ValueTerm[] = [];
  for (const cand of VALUE_CANDIDATES) {
    const loo = valueLoo(comps, asOf, [cand]).miss;
    const wf = valueWalkForward(comps, asOf, [cand]);
    const kept = loo < baseLoo.miss && wf < baseWf;
    vTerms.push({ name: VALUE_TERM_LABELS[cand], test_a: round4(loo), test_b: round4(wf), kept });
    if (kept) keptV.push(cand);
  }
  const finalLoo = keptV.length > 0 ? valueLoo(comps, asOf, keptV) : baseLoo;
  const finalWf = keptV.length > 0 ? valueWalkForward(comps, asOf, keptV) : baseWf;
  // The recency experiment, run once on the kept term set: adopted only when
  // its walk-forward miss beats the unweighted fit's and its leave-one-out
  // miss is no more than 5% worse. The record is printed either way.
  const wLoo = valueLooW(comps, asOf, keptV);
  const wWf = valueWalkForwardW(comps, asOf, keptV);
  const recencyKept = wWf < finalWf && wLoo.miss <= finalLoo.miss * 1.05;
  // Round-6 experiments, each benchmarked against the round-5 model (the
  // recency-weighted size-only fit) and kept only on the same double pass:
  // both held-out tests must improve.
  const benchLoo = wLoo.miss;
  const benchWf = wWf;
  // (1) Category ridge retest under the weighted fit: shrinkage strengths as
  // equivalent pseudo-counts 16/32/64/128, each measured on both tests.
  let catLambda = 0;
  let catLoo: { miss: number; residuals: number[] } | null = null;
  let catWf = 0;
  const catSweep: { lam: number; loo: number; wf: number; pass: boolean }[] = [];
  for (const lam of [16, 32, 64, 128]) {
    const l = valueLooX(comps, asOf, keptV, { catLambda: lam });
    const w = valueWalkForwardX(comps, asOf, keptV, { catLambda: lam });
    catSweep.push({ lam, loo: l.miss, wf: w.miss, pass: l.miss < benchLoo && w.miss < benchWf });
    if (l.miss < benchLoo && w.miss < benchWf && (catLoo === null || w.miss < catWf)) {
      catLambda = lam;
      catLoo = l;
      catWf = w.miss;
    }
  }
  // Every passing strength is printed; only the best walk-forward one is adopted.
  for (const s of catSweep) {
    vTerms.push({ name: `category ridge λ=${s.lam} (weighted)`, test_a: round4(s.loo), test_b: round4(s.wf), kept: s.lam === catLambda });
  }
  // (2) Huber robust regression (IRLS, tuning constant fixed at 1.345 sigma-hat).
  const hubLoo = valueLooX(comps, asOf, keptV, { huber: true });
  const hubWf = valueWalkForwardX(comps, asOf, keptV, { huber: true });
  vTerms.push({ name: 'Huber IRLS (weighted)', test_a: round4(hubLoo.miss), test_b: round4(hubWf.miss), kept: hubLoo.miss < benchLoo && hubWf.miss < benchWf });
  // (3) Two-segment slope: a hinge at the comparables' median ln TVL.
  const lnTvls = comps.map((p) => Math.log(Math.max(1, p.tvl_usd))).sort((a, b) => a - b);
  const medianLnTvl = lnTvls[Math.floor(lnTvls.length / 2)]!;
  const segLoo = valueLooX(comps, asOf, keptV, { pieceX: medianLnTvl });
  const segWf = valueWalkForwardX(comps, asOf, keptV, { pieceX: medianLnTvl });
  vTerms.push({ name: 'two-segment slope at median TVL (weighted)', test_a: round4(segLoo.miss), test_b: round4(segWf.miss), kept: segLoo.miss < benchLoo && segWf.miss < benchWf });
  // (4) Round 7: the macro-sector ridge — the same sweep, but the 33
  // categories are first mapped into five sectors (MACRO_SECTORS). The best
  // walk-forward strength is the challenger; it replaces the incumbent
  // (the 33-category λ=16, or the no-offset fit if that had failed) only
  // when it beats the incumbent on BOTH held-out tests.
  const macroMap = new Map<string, string>();
  for (const p of snapshot.protocols) macroMap.set(p.category ?? '', macroSector(p.category ?? ''));
  const sectorCount = new Set(comps.map((p) => macroSector(p.category ?? ''))).size;
  let macroLam = 0;
  let macroLoo: { miss: number; residuals: number[] } | null = null;
  let macroWf = 0;
  let macroBestWf = Infinity;
  const macroSweep: { lam: number; loo: number; wf: number }[] = [];
  for (const lam of [16, 32, 64, 128]) {
    const l = valueLooX(comps, asOf, keptV, { catLambda: lam, catGroup: macroMap });
    const w = valueWalkForwardX(comps, asOf, keptV, { catLambda: lam, catGroup: macroMap });
    macroSweep.push({ lam, loo: l.miss, wf: w.miss });
    if (w.miss < macroBestWf) {
      macroBestWf = w.miss;
      macroLam = lam;
      macroLoo = l;
      macroWf = w.miss;
    }
  }
  const incumbent = catLoo !== null ? { loo: catLoo.miss, wf: catWf } : { loo: benchLoo, wf: benchWf };
  const macroAdopted = macroLoo !== null && macroLoo.miss < incumbent.loo && macroWf < incumbent.wf;
  for (const s of macroSweep) {
    vTerms.push({ name: `macro-sector ridge λ=${s.lam} (${sectorCount} sectors, weighted)`, test_a: round4(s.loo), test_b: round4(s.wf), kept: macroAdopted && s.lam === macroLam });
  }
  if (macroAdopted) {
    for (const t of vTerms) if (t.name.startsWith('category ridge λ=')) t.kept = false;
  }
  // (5) Round 8: Huber IRLS over the macro-sector offsets — the round-6
  // Huber row's walk-forward hint, given the offsets it lacked. Same double
  // pass, judged against the adopted macro fit: both tests must improve.
  const hmOpts: ValueOpts = { huber: true, catLambda: macroLam, catGroup: macroMap };
  const hmLoo = valueLooX(comps, asOf, keptV, hmOpts);
  const hmWf = valueWalkForwardX(comps, asOf, keptV, hmOpts);
  const hmKept = macroAdopted && hmLoo.miss < macroLoo!.miss && hmWf.miss < macroWf;
  vTerms.push({ name: `Huber IRLS + macro-sector ridge λ=${macroLam} (weighted)`, test_a: round4(hmLoo.miss), test_b: round4(hmWf.miss), kept: hmKept });
  // (6) Round 8: the four-part promotion gate for the macro ridge, against
  // the incumbent it displaced (the adopted category ridge, or the
  // no-offset fit had that failed). Computed either way; the evidence
  // panel prints the verdict part by part, pass or fail.
  const gateIncOpts: ValueOpts = catLambda > 0 ? { catLambda } : {};
  const macroFolds = valueWfFoldMisses(comps, asOf, keptV, { catLambda: macroLam, catGroup: macroMap });
  const incFolds = valueWfFoldMisses(comps, asOf, keptV, gateIncOpts);
  const rk = macroFolds.map((m, k) => 1 - m / incFolds[k]!);
  const rbar = rk.reduce((s, v) => s + v, 0) / rk.length;
  const sr = Math.sqrt(rk.reduce((s, v) => s + (v - rbar) ** 2, 0) / (rk.length - 1));
  const thr = Math.max(0.003, (0.5 * Math.max(sr, 0.001)) / Math.sqrt(rk.length));
  const wins = rk.filter((v) => v > 0).length;
  const needWins = Math.max(Math.ceil(0.65 * rk.length), rk.length <= 5 ? rk.length - 1 : 0);
  const worst = Math.min(...rk);
  const gateLooLift = 1 - macroLoo!.miss / incumbent.loo;
  let lamPos = 0;
  for (const lam of [16, 32, 64, 128]) {
    const f = valueWfFoldMisses(comps, asOf, keptV, { catLambda: lam, catGroup: macroMap });
    if (f.reduce((s, m, k) => s + (1 - m / incFolds[k]!), 0) / f.length > 0) lamPos += 1;
  }
  const gateParts = [rbar >= thr, wins >= needWins && worst >= -0.025, gateLooLift >= -0.002, lamPos >= 3];
  // (7) Round 9: the pooled out-of-fold test. The fold count above can
  // call the macro ridge a sign-consistency failure while it still cuts
  // the error on most individual rows, so pool every test row of the
  // same folds: Δℓ per row = the incumbent's per-row loss minus the
  // macro fit's. The p-value is a one-sided paired t on the mean Δℓ
  // with a cluster-robust (CR1) variance, clusters = the time blocks —
  // rows inside a block share a fit and a market window, so treating
  // all rows as independent would flatter the result.
  const macroLosses = valueWfFoldLosses(comps, asOf, keptV, { catLambda: macroLam, catGroup: macroMap });
  const incLosses = valueWfFoldLosses(comps, asOf, keptV, gateIncOpts);
  const poolD: { d: number; g: number }[] = [];
  macroLosses.forEach((fold, g) => fold.forEach((loss, i) => poolD.push({ d: incLosses[g]![i]! - loss, g })));
  const poolN = poolD.length;
  const poolPos = poolD.filter((x) => x.d > 0).length;
  const poolMean = poolD.reduce((s, x) => s + x.d, 0) / poolN;
  const poolG = macroLosses.length;
  const blockSums = macroLosses.map((_, g) => poolD.filter((x) => x.g === g).reduce((s, x) => s + (x.d - poolMean), 0));
  const poolSe = Math.sqrt((poolG / (poolG - 1)) * (blockSums.reduce((s, v) => s + v * v, 0) / (poolN * poolN)));
  const poolP = tUpperP(poolMean / poolSe, poolG - 1);
  const gate = {
    folds: rk.length,
    incumbent: catLambda > 0 ? `33 categories, λ=${catLambda}` : 'no offsets',
    rk: rk.map(round4),
    rbar: round4(rbar),
    sr: round4(sr),
    thr: round4(thr),
    wins,
    worst: round4(worst),
    loo_lift: round4(gateLooLift),
    lam_pos: lamPos,
    parts: gateParts,
    passed: gateParts.every(Boolean),
    pool_n: poolN,
    pool_pos: poolPos,
    pool_share: round4(poolPos / poolN),
    pool_mean: round4(poolMean),
    pool_p: round4(poolP),
  };
  const valueOpts: ValueOpts = hmKept ? hmOpts : macroAdopted ? { catLambda: macroLam, catGroup: macroMap } : catLambda > 0 ? { catLambda } : {};
  const adoptedLambda = macroAdopted ? macroLam : catLambda;
  const usedLoo = hmKept ? hmLoo : macroAdopted ? macroLoo! : catLoo ?? wLoo;
  const usedWfResid = valueWalkForwardX(comps, asOf, keptV, valueOpts);
  const usedWf = catLoo ? catWf : wWf;
  void usedWf;
  const valueModel = fitValueX(comps, keptV, Date.parse(`${asOf}T00:00:00Z`), valueOpts);
  // The dashboard's category offsets: under the macro variant the fitted
  // offsets are per sector, so they are expanded back onto every category
  // the snapshot carries — the page recomputes each row from its own
  // category and must find the same offset the model applied.
  const catOffOut: Record<string, number> = {};
  if (macroAdopted) {
    for (const [cat, sector] of macroMap) catOffOut[cat] = valueModel.catOff.get(sector) ?? 0;
  } else {
    for (const [c, v] of valueModel.catOff) catOffOut[c] = v;
  }
  // The bands (round 7): the middle half and the middle 80% of the
  // WALK-FORWARD residuals — calibrated on the fold the fit never saw, so
  // the printed WF coverage is honest by construction and the LOO coverage
  // of the same bands is printed beside it, not hidden.
  const sortedResid = [...usedWfResid.residuals].sort((a, b) => a - b);
  const qAt = (f: number): number => sortedResid[Math.min(sortedResid.length - 1, Math.max(0, Math.floor(f * sortedResid.length)))]!;
  const bandLo = qAt(0.25);
  const bandHi = qAt(0.75);
  const band10Lo = qAt(0.1);
  const band10Hi = qAt(0.9);
  const covOf = (res: number[], lo: number, hi: number): number => round4(res.filter((r) => r >= lo && r <= hi).length / res.length);
  // Round 8: the same bands calibrated on the leave-one-out residuals (the
  // round-6 method), so the panel can print what the narrower bands would
  // have covered on the walk-forward fold.
  const sortedLooResid = [...usedLoo.residuals].sort((a, b) => a - b);
  const qLoo = (f: number): number => sortedLooResid[Math.min(sortedLooResid.length - 1, Math.max(0, Math.floor(f * sortedLooResid.length)))]!;
  const bandLooLo = qLoo(0.25);
  const bandLooHi = qLoo(0.75);
  const band10LooLo = qLoo(0.1);
  const band10LooHi = qLoo(0.9);
  const value: ValueFit = {
    a: valueModel.beta[0]!,
    b: valueModel.beta[1]!,
    n: comps.length,
    loo_miss: round4(usedLoo.miss),
    wf_miss: round4(usedWfResid.miss),
    flat_loo: round4(flatLoo(comps)),
    flat_wf: round4(flatWalkForward(comps)),
    band_lo: round4(Math.exp(bandLo)),
    band_hi: round4(Math.exp(bandHi)),
    coverage: covOf(usedLoo.residuals, bandLo, bandHi),
    band10_lo: round4(Math.exp(band10Lo)),
    band10_hi: round4(Math.exp(band10Hi)),
    coverage10: covOf(usedLoo.residuals, band10Lo, band10Hi),
    coverage_wf: covOf(usedWfResid.residuals, bandLo, bandHi),
    coverage10_wf: covOf(usedWfResid.residuals, band10Lo, band10Hi),
    band_loo_lo: round4(Math.exp(bandLooLo)),
    band_loo_hi: round4(Math.exp(bandLooHi)),
    band10_loo_lo: round4(Math.exp(band10LooLo)),
    band10_loo_hi: round4(Math.exp(band10LooHi)),
    cov_loo_wf: covOf(usedWfResid.residuals, bandLooLo, bandLooHi),
    cov10_loo_wf: covOf(usedWfResid.residuals, band10LooLo, band10LooHi),
    cat_lambda: adoptedLambda,
    cat_off: catOffOut,
    ridge3: {
      none: [round4(benchLoo), round4(benchWf)],
      cat: [round4(catSweep[0]!.loo), round4(catSweep[0]!.wf)],
      macro_lam: macroLam,
      macro: [round4(macroLoo!.miss), round4(macroWf)],
      sectors: sectorCount,
      adopted: macroAdopted ? 'macro' : catLambda > 0 ? 'category' : 'none',
      gate,
    },
    sign_holds: [],
    terms: vTerms,
    recency: {
      half_life_months: 12,
      loo_miss: round4(wLoo.miss),
      wf_miss: round4(wWf),
      base_loo: round4(finalLoo.miss),
      base_wf: round4(finalWf),
      kept: recencyKept,
    },
  };

  // Odds ablation: forward selection, each candidate against the kept set, both tests.
  const oTerms: TermResult[] = [];
  const keptO: OddsTerm[] = [];
  let curA = oddsTenFold(peers, asOf, []);
  let curWf = oddsWalkForward(peers, asOf, []);
  for (const cand of ODDS_CANDIDATES) {
    const trial = [...keptO, cand];
    const a = oddsTenFold(peers, asOf, trial);
    const w = oddsWalkForward(peers, asOf, trial);
    const kept = a < curA && w.model < curWf.model;
    oTerms.push({ name: ODDS_TERM_LABELS[cand], test_a: round4(a), test_b: round4(w.model), kept });
    if (kept) {
      keptO.push(cand);
      curA = a;
      curWf = w;
    }
  }
  const oddsBeta = fitLogit(peers, asOf, keptO);
  const oddsShare = shareMap(peers);
  const launched = peers.filter((p) => !isPreToken(p)).length;
  const baseRate = launched / peers.length;
  // Calibration experiment on the ten-fold out-of-fold predictions: Platt
  // scaling and isotonic regression, each scored by its out-of-fold Brier and
  // its ten-bin calibration error. The isotonic step function is applied to
  // the live odds only when it lowers the out-of-fold Brier.
  const oof = oddsOof(peers, asOf, keptO).map(({ p, pred }) => ({ pred, y: isPreToken(p) ? 0 : 1 }));
  const brierOf = (pairs: { pred: number; y: number }[]): number => pairs.reduce((s, d) => s + (d.pred - d.y) ** 2, 0) / pairs.length;
  const plattPairs = plattPredictions(oof).map((pred, i) => ({ pred, y: oof[i]!.y }));
  const isoBlocksRaw = isotonicBlocks(oof);
  const isoPairs = oof.map((d) => ({ pred: calibApply(isoBlocksRaw, d.pred), y: d.y }));
  const rawErr = binErrors(calibBins(oof));
  const plattErr = binErrors(calibBins(plattPairs));
  const isoErr = binErrors(calibBins(isoPairs));
  const calib: CalibResult = {
    raw_brier: round4(brierOf(oof)),
    platt_brier: round4(brierOf(plattPairs)),
    iso_brier: round4(brierOf(isoPairs)),
    raw_max_err: rawErr.max,
    raw_avg_err: rawErr.avg,
    platt_max_err: plattErr.max,
    platt_avg_err: plattErr.avg,
    iso_max_err: isoErr.max,
    iso_avg_err: isoErr.avg,
    bins: calibBins(oof),
    blocks: isoBlocksRaw,
    kept: brierOf(isoPairs) < brierOf(oof),
  };
  // The record behind the odds, by tokenless-age bucket (unknown listing
  // dates take the model's substituted age, 365 days).
  const ageBuckets: { label: string; lo: number; hi: number }[] = [
    { label: '0–1y', lo: 0, hi: 365 },
    { label: '1–2y', lo: 365, hi: 730 },
    { label: '2–3y', lo: 730, hi: 1095 },
    { label: '3y+', lo: 1095, hi: Infinity },
  ];
  const ageTable = ageBuckets.map((b) => {
    const inBucket = peers.filter((p) => {
      const a = ageDays(asOf, p.listed_at) ?? UNKNOWN_AGE_DAYS;
      return a >= b.lo && a < b.hi;
    });
    const l = inBucket.filter((p) => !isPreToken(p)).length;
    return { label: b.label, n: inBucket.length, launched: l, rate: inBucket.length ? round4(l / inBucket.length) : 0 };
  });
  // Round 7's odds-target check, printed on the evidence panel either way:
  // the snapshot's only date is listed_at (when the data source began
  // tracking a protocol) and no field dates the token itself, so a
  // "records within 2 years of listing" label cannot be constructed — a
  // recorded peer's token may have appeared at any time after listing, and
  // every feature is measured at the snapshot date, not at listing. The
  // current label's right-censoring is stated with its measured size.
  const datedPeers = peers.filter((p) => p.listed_at !== null);
  const youngPeers = datedPeers.filter((p) => (ageDays(asOf, p.listed_at) ?? 0) < 730);
  const targetNote =
    `Odds target check: a "records a token within 2 years of listing" label cannot be built from this snapshot — its only date is listed_at, when the data source began tracking the protocol; no field dates the token itself, so a recorded peer's token may have appeared at any time after listing, and every feature is measured at the snapshot date, not at listing. The label therefore stays "records a token by the snapshot date". Its known flaw is right-censoring: ${youngPeers.length} of the ${datedPeers.length} dated peers were listed under 2 years before the snapshot, so a young peer scored 0 may still record later; the age term absorbs part of this (record rate ${Math.round(ageTable[0]!.rate * 100)}% at 0–1y against ${Math.round(ageTable[3]!.rate * 100)}% at 3y+).`;
  const odds: OddsFit = {
    coefs: oddsBeta,
    keys: keptO,
    kept: keptO.map((t) => ODDS_TERM_LABELS[t]),
    n: peers.length,
    launched,
    base_rate: round4(baseRate),
    brier_10f: round4(curA),
    brier_wf: round4(curWf.model),
    base_10f: round4(brier(peers, () => baseRate)),
    base_wf: round4(curWf.base),
    terms: oTerms,
    calib,
    age_table: ageTable,
    sign_holds: [],
    target_note: targetNote,
  };
  return { value, odds, valueTerms: keptV, oddsTerms: keptO, valueModel, valueOpts, oddsBeta, oddsShare, comps, peers };
}

/** A deterministic PRNG (mulberry32) so the seeded refits agree run over run. */
function mulberry32(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Rank ranges from seeded refits: both models refitted on resamples of their training sets. */
function rankRanges(
  candidates: SnapshotProtocol[],
  snapshot: Snapshot,
  fitted: FittedAll,
): Map<string, [number, number]> {
  const rand = mulberry32(20261204);
  const seen = new Map<string, number[]>(candidates.map((p) => [p.slug, []]));
  const resample = (data: SnapshotProtocol[]): SnapshotProtocol[] =>
    data.map(() => data[Math.floor(rand() * data.length)]!);
  for (let r = 0; r < PLAN.refits; r++) {
    const compResample = resample(fitted.comps);
    const vm = fitValueX(compResample, fitted.valueTerms, Date.parse(`${snapshot.as_of}T00:00:00Z`), fitted.valueOpts);
    const peerResample = resample(fitted.peers);
    const ob = fitLogit(peerResample, snapshot.as_of, fitted.oddsTerms);
    const sm = shareMap(peerResample);
    const scored = candidates.map((p) => ({
      slug: p.slug,
      imp: Math.exp(predValueX(vm, p, fitted.valueOpts)) * liveOdds(fitted, predOdds(ob, p, snapshot.as_of, fitted.oddsTerms, sm)),
    }));
    scored.sort((a, b) => b.imp - a.imp || (a.slug < b.slug ? -1 : 1));
    scored.forEach((s, i) => seen.get(s.slug)!.push(i + 1));
  }
  const out = new Map<string, [number, number]>();
  for (const [slug, ranks] of seen) {
    const sorted = [...ranks].sort((a, b) => a - b);
    out.set(slug, [sorted[Math.floor(0.1 * sorted.length)]!, sorted[Math.min(sorted.length - 1, Math.ceil(0.9 * sorted.length) - 1)]!]);
  }
  return out;
}

/** The live odds of a raw logistic prediction: the adopted isotonic calibrator applied, when it was kept. */
function liveOdds(fitted: FittedAll, raw: number): number {
  return fitted.odds.calib.kept ? calibApply(fitted.odds.calib.blocks, raw) : raw;
}

/**
 * Sign-hold rates from 100 seeded bootstrap refits (a fixed seed, the same
 * resampling as the rank ranges): for each printed coefficient, the share of
 * refits whose coefficient keeps the full fit's sign.
 */
function computeSignHolds(fitted: FittedAll, snapshot: Snapshot): void {
  const rand = mulberry32(20261205);
  const resample = (data: SnapshotProtocol[]): SnapshotProtocol[] =>
    data.map(() => data[Math.floor(rand() * data.length)]!);
  const refMs = Date.parse(`${snapshot.as_of}T00:00:00Z`);
  const vFull = [fitted.value.a, fitted.value.b];
  const vCount = [0, 0];
  const oCount = fitted.oddsBeta.map(() => 0);
  const REFITS = 100;
  for (let r = 0; r < REFITS; r++) {
    const vm = fitValueX(resample(fitted.comps), fitted.valueTerms, refMs, fitted.valueOpts);
    vFull.forEach((full, j) => {
      if (Math.sign(vm.beta[j]!) === Math.sign(full)) vCount[j] = vCount[j]! + 1;
    });
    const ob = fitLogit(resample(fitted.peers), snapshot.as_of, fitted.oddsTerms);
    fitted.oddsBeta.forEach((full, j) => {
      if (Math.sign(ob[j]!) === Math.sign(full)) oCount[j] = oCount[j]! + 1;
    });
  }
  fitted.value.sign_holds = [
    { name: 'value intercept', holds: round4(vCount[0]! / REFITS) },
    { name: 'value slope (ln TVL)', holds: round4(vCount[1]! / REFITS) },
  ];
  const oddsNames = ['odds intercept', ...fitted.oddsTerms.map((t) => ODDS_TERM_LABELS[t])];
  fitted.odds.sign_holds = fitted.oddsBeta.map((_, j) => ({ name: oddsNames[j]!, holds: round4(oCount[j]! / REFITS) }));
}

// ---------------------------------------------------------------------------
// The farm plan's economics: the same derivation the steps spell out, priced.
// ---------------------------------------------------------------------------

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** What one transaction costs on a chain, in dollars. */
export function gasUsd(chain: string): number {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return 8;
  if (c === 'solana') return 0.05;
  if (c === 'base' || c === 'arbitrum' || c === 'optimism' || c === 'polygon' || c === 'zksync era' || c === 'blast' || c === 'scroll' || c === 'linea' || c === 'mode') return 0.5;
  if (c === 'bsc' || c === 'avalanche' || c === 'fantom') return 0.3;
  return 2;
}

/** What one transaction costs on a chain, in the words a farmer can budget with. */
function gasFor(chain: string): string {
  const g = gasUsd(chain);
  return `about $${g < 1 ? g.toFixed(2) : g} of gas`;
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

export interface Verdict {
  tier: string;
  net: number;
  netHr: number;
}

/**
 * The costed verdict under a stated plan: the expected drop (odds x value-if x
 * the plan's drop share) minus the plan's fees (open, one action a week, close)
 * minus the T-bill yield the deposit would have earned over the hold. Hours are
 * the plan's own: about 35 minutes to set up, 10 minutes a week of upkeep.
 */
export function verdictFor(
  valueIf: number,
  odds: number,
  gas: number,
  deposit: number,
  weeks: number,
  share: number = PLAN.drop_share,
): Verdict {
  const fees = gas * (weeks + 2);
  const carry = deposit * PLAN.tbill_rate * (weeks / 52);
  const net = odds * valueIf * share - fees - carry;
  const hours = 0.6 + weeks / 6;
  const netHr = net / hours;
  const tier = net <= 0 ? 'SKIP' : netHr >= 20 ? 'FARM' : netHr >= 8 ? 'LEAN' : 'WATCH';
  return { tier, net: Math.round(net), netHr: round2(netHr) };
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('yield aggregator') || c.includes('yield')) return `Deposit $${capital} of USDC into ${name}'s vault on ${chain} and keep the shares.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time. The plan is
 * derived from the protocol's own record (category, chains, TVL, age), never from a
 * hand-written list of names. Its capital, gas and hold are the verdict's standard plan.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  const gas = gasFor(chain);
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'nothing but the wallet',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and ${gas} for the first transaction`,
      time: '15 minutes to set up',
    },
    {
      text: `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote, and vary the size a little each time.`,
      cost: `${gas} a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Check whether ${p.name} runs a points program, and if it does, open its own points page from the link the protocol publishes and confirm your wallet is on it.`,
      cost: 'no fee to check',
      time: '10 minutes',
    },
    {
      text: `Before you withdraw, confirm the claim link on the protocol's own page or its official announcement, and never pay a fee to claim.`,
      cost: 'no fee to claim, and never pay one',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log, and plan the unwind: the same route back, in the same size, before you close the position.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

// ---------------------------------------------------------------------------
// The full-universe accounting: every protocol in exactly one lane.
// ---------------------------------------------------------------------------

const LANE_DEFS: { id: string; label: string; reason: string }[] = [
  { id: 'ranked', label: 'Ranked on the board', reason: 'records no token and is not a product of a token that trades' },
  { id: 'trades', label: 'Already trades', reason: 'records a token with a usable market cap — shown at market value, never ranked' },
  { id: 'token-nocap', label: 'Token recorded, no usable cap', reason: 'records a token id or symbol but no usable market cap, so no size curve can price it' },
  { id: 'bridge', label: 'Bridge products', reason: 'a bridge or canonical bridge: its value is the bridged asset, not a launch of its own' },
  { id: 'staking', label: 'Staking products', reason: 'liquid staking, restaking or restaked BTC: a receipt on a token that already trades' },
  { id: 'cex', label: 'Exchange products', reason: 'an exchange category record, not a protocol launch candidate' },
  { id: 'versioned', label: 'Versioned pools', reason: 'the name carries a version marker: a pool of another protocol, not a separate launch' },
  { id: 'wrapped', label: 'Wrapped / exchange-named', reason: 'the name marks a wrapped or staked product, or begins with an exchange name' },
];

/** The one lane a protocol belongs to. */
function laneIdOf(p: SnapshotProtocol, ranked: Set<string>): string {
  if (!isPreToken(p)) return p.mcap_usd !== null && p.mcap_usd > 0 ? 'trades' : 'token-nocap';
  if (ranked.has(p.slug)) return 'ranked';
  if (p.category === 'Bridge' || p.category === 'Canonical Bridge') return 'bridge';
  if (p.category === 'Liquid Staking' || p.category === 'Liquid Restaking' || p.category === 'Restaked BTC') return 'staking';
  if (p.category === 'CEX') return 'cex';
  if (VERSIONED.test(p.name)) return 'versioned';
  return 'wrapped';
}

/** The lane counts over the whole snapshot: they sum to the protocol count by construction. */
function buildLanes(snapshot: Snapshot, ranked: Set<string>): Lane[] {
  const counts = new Map<string, number>(LANE_DEFS.map((d) => [d.id, 0]));
  for (const p of snapshot.protocols) {
    const id = laneIdOf(p, ranked);
    counts.set(id, counts.get(id)! + 1);
  }
  return LANE_DEFS.map((d) => ({ ...d, count: counts.get(d.id)! }));
}

/** The largest never-ranked protocols, named: the giants the board refuses, with their TVLs. */
function buildGiants(snapshot: Snapshot, ranked: Set<string>): { name: string; tvl_usd: number; lane: string }[] {
  const labelOf = new Map(LANE_DEFS.map((d) => [d.id, d.label]));
  return snapshot.protocols
    .filter((p) => isPreToken(p) && !ranked.has(p.slug))
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .slice(0, 6)
    .map((p) => ({ name: p.name, tvl_usd: p.tvl_usd, lane: labelOf.get(laneIdOf(p, ranked))! }));
}

/** An FNV-1a checksum over the board's canonical row string. */
function boardChecksum(board: BoardRow[]): string {
  const text = board.map((r) => `${r.rank}:${r.slug}:${r.implied_value_usd}`).join('|');
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

// ---------------------------------------------------------------------------
// The board and the dashboard's data.
// ---------------------------------------------------------------------------

/** Score one candidate under the fitted models. */
function scoreOf(
  p: SnapshotProtocol,
  snapshot: Snapshot,
  fitted: FittedAll,
): { valueIf: number; odds: number; implied: number; age: number | null } {
  const valueIf = Math.exp(predValueX(fitted.valueModel, p, fitted.valueOpts));
  const odds = liveOdds(fitted, predOdds(fitted.oddsBeta, p, snapshot.as_of, fitted.oddsTerms, fitted.oddsShare));
  return { valueIf, odds, implied: Math.max(1, Math.round(valueIf * odds)), age: ageDays(snapshot.as_of, p.listed_at) };
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, fitted: FittedAll): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other rankable protocol, whatever its TVL.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }
  const candidates = [...chosen.values()];
  const ranges = rankRanges(candidates, snapshot, fitted);
  const scored = candidates.map((p) => ({ p, s: scoreOf(p, snapshot, fitted) }));
  scored.sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  // The second ranking: by the printed value-if-it-launches alone, slug breaking
  // ties, so the page can recompute it from the numbers it is given.
  const valueRank = new Map(
    [...scored]
      .sort((a, b) => Math.round(b.s.valueIf) - Math.round(a.s.valueIf) || (a.p.slug < b.p.slug ? -1 : 1))
      .map((x, i) => [x.p.slug, i + 1] as [string, number]),
  );
  return scored.map(({ p, s }, i) => {
    const range = ranges.get(p.slug) ?? [i + 1, i + 1];
    const rankLo = Math.min(range[0], i + 1);
    const rankHi = Math.max(range[1], i + 1);
    const gas = gasUsd(chainOf(p));
    const capital = capitalFor(p);
    const hold = holdDaysFor(s.age);
    const verdict = verdictFor(s.valueIf, s.odds, gas, capital, Math.max(1, Math.round(hold / 7)));
    return {
      rank: i + 1,
      rank_lo: rankLo,
      rank_hi: rankHi,
      value_rank: valueRank.get(p.slug)!,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      token_status: 'pre-token' as const,
      age_days: s.age,
      value_if_usd: Math.round(s.valueIf),
      odds: round4(s.odds),
      implied_value_usd: s.implied,
      band_lo_usd: Math.max(1, Math.round(s.implied * fitted.value.band_lo)),
      band_hi_usd: Math.round(s.implied * fitted.value.band_hi),
      band10_lo_usd: Math.max(1, Math.round(s.implied * fitted.value.band10_lo)),
      band10_hi_usd: Math.round(s.implied * fitted.value.band10_hi),
      verdict_tier: verdict.tier,
      net_usd: verdict.net,
      net_per_hour: verdict.netHr,
      farm_steps: farmSteps(p, s.age).map(stepText),
    };
  });
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    rank_lo: row.rank_lo,
    rank_hi: row.rank_hi,
    value_rank: row.value_rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    value_if_usd: row.value_if_usd,
    odds: row.odds,
    band_lo_usd: row.band_lo_usd,
    band_hi_usd: row.band_hi_usd,
    band10_lo_usd: row.band10_lo_usd,
    band10_hi_usd: row.band10_hi_usd,
    verdict_tier: row.verdict_tier,
    net_usd: row.net_usd,
    net_per_hour: row.net_per_hour,
    gas_usd: gasUsd(row.chains.length > 0 ? row.chains[0]! : ''),
    capital_usd: row.tvl_usd >= 5_000_000_000 ? 250 : row.tvl_usd >= 1_000_000_000 ? 150 : row.tvl_usd >= 100_000_000 ? 100 : 50,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const fitted = fitAll(snapshot);
  const board = buildBoard(snapshot, fitted);
  computeSignHolds(fitted, snapshot);
  const live = liveRows(snapshot);
  const ranked = new Set(board.map((r) => r.slug));
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    watchlist: [...snapshot.watchlist],
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    universe: snapshot.protocols.length,
    total_implied: board.reduce((s, r) => s + r.implied_value_usd, 0),
    checksum: boardChecksum(board),
    value: fitted.value,
    odds: fitted.odds,
    lanes: buildLanes(snapshot, ranked),
    giants: buildGiants(snapshot, ranked),
    comps: fitted.comps.map((p) => [round2(Math.log(p.tvl_usd)), round2(Math.log(p.mcap_usd!))]),
    peer_comps: fitted.comps.map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd! })),
    plan: PLAN,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/**
 * A compact data.js: the dashboard's whole dataset as one script, no fetch and no
 * network. Rows are positional arrays so the dossier's text cap still holds the whole
 * source: [rank, rank_lo, rank_hi, slug, name, category, chains, tvl, change_7d,
 * age_days, implied, value_if, odds, band_lo, band_hi, tier, net, net_per_hour,
 * gas_usd, capital_usd, value_rank]; live rows are [slug, name, category, chains, tvl, mcap,
 * change_7d]. The page refits nothing: it recomputes each row's implied value from
 * the fitted coefficients data.js carries and checks the number board.json carries.
 */
export function dataScript(radar: RadarData): string {
  const rows = radar.rows.map((r) => [
    r.rank,
    r.rank_lo,
    r.rank_hi,
    r.slug,
    r.name,
    r.category,
    r.chains,
    r.tvl_usd,
    r.change_7d,
    r.age_days,
    r.implied_value_usd,
    r.value_if_usd,
    r.odds,
    r.band_lo_usd,
    r.band_hi_usd,
    r.verdict_tier,
    r.net_usd,
    r.net_per_hour,
    r.gas_usd,
    r.capital_usd,
    r.value_rank,
    r.band10_lo_usd,
    r.band10_hi_usd,
  ]);
  const live = radar.live.map((l) => [l.slug, l.name, l.category, l.chains, l.tvl_usd, l.mcap_usd, l.change_7d]);
  const compact = {
    as_of: radar.as_of,
    source: radar.source,
    floor_usd: radar.floor_usd,
    model_version: radar.model_version,
    watchlist_size: radar.watchlist_size,
    watchlist: radar.watchlist,
    board_size: radar.board_size,
    early_size: radar.early_size,
    live_size: radar.live_size,
    universe: radar.universe,
    total_implied: radar.total_implied,
    checksum: radar.checksum,
    value: radar.value,
    odds: radar.odds,
    lanes: radar.lanes,
    giants: radar.giants,
    comps: radar.comps,
    peer_comps: radar.peer_comps,
    plan: radar.plan,
    rows,
    live,
  };
  return `window.RADAR=${JSON.stringify(compact)};\n`;
}
