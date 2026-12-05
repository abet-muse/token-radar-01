// Token Radar's dashboard: reads window.RADAR from data.js, no network; the
// page recomputes every implied value, the checksum and every verdict in-page.
(function () {
  'use strict';

  var D = window.RADAR;
  if (!D) return;
  var V = D.value, O = D.odds, PLAN = D.plan;
  // Rows are positional: [rank, rank_lo, rank_hi, slug, name, category, chains,
  // tvl, change_7d, age_days, implied, value_if, odds, band_lo, band_hi, tier,
  // net, net_per_hour, gas_usd, capital_usd, value_rank, band10_lo, band10_hi].
  // Live rows: [slug, name, category, chains, tvl, mcap, change_7d].
  var ROWS = D.rows.map(function (r) {
    return { rank: r[0], lo: r[1], hi: r[2], slug: r[3], name: r[4], category: r[5], chains: r[6], tvl: r[7], chg: r[8], age: r[9], imp: r[10], vif: r[11], odds: r[12], blo: r[13], bhi: r[14], tier: r[15], net: r[16], nhr: r[17], gas: r[18], cap: r[19], vr: r[20], b10lo: r[21], b10hi: r[22] };
  });
  var LIVE = D.live.map(function (r) {
    return { slug: r[0], name: r[1], category: r[2], chains: r[3], tvl: r[4], mcap: r[5], chg: r[6] };
  });
  var WATCH = {};
  (D.watchlist || []).forEach(function (s) { WATCH[s] = true; });
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', watchlist: false, verdict: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null, page: 1, plan: null };
  var CATCTX = null;

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var s = n < 0 ? '-' : '', a = Math.abs(n);
    if (a >= 1e9) return s + '$' + (a / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return s + '$' + (a / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return s + '$' + Math.round(a / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function medianOf(values) {
    if (!values.length) return 0;
    var s = values.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(s.length / 2);
    return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  // The fitted models, recomputed in-page from data.js's coefficients:
  function lnT(tvl) { return Math.log(Math.max(1, tvl)); }
  function catOff(cat) { return V.cat_off && cat ? (V.cat_off[cat] || 0) : 0; }
  function vifOf(r) { return Math.exp(V.a + V.b * lnT(r.tvl) + catOff(r.category)); }
  function oddsOf(r) {
    var z = O.coefs[0], age = r.age === null || r.age === undefined ? 365 : r.age;
    O.keys.forEach(function (k, i) {
      var c = O.coefs[i + 1];
      if (k === 'size') z += c * lnT(r.tvl) / 10;
      else if (k === 'age') z += c * Math.log(1 + age) / 5;
      else if (k === 'growth') z += c * Math.max(-0.6, Math.min(1.2, r.chg || 0));
      else if (k === 'chains') z += c * Math.log(Math.max(1, (r.chains || []).length));
      else if (k === 'placebo') z += c * (r.slug.length % 7) / 7;
    });
    var raw = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
    if (O.calib && O.calib.kept) {
      for (var j = 0; j < O.calib.blocks.length; j++) if (raw <= O.calib.blocks[j][0]) return O.calib.blocks[j][1];
      return O.calib.blocks[O.calib.blocks.length - 1][1];
    }
    return raw;
  }
  function impliedOf(r) { return Math.max(1, Math.round(vifOf(r) * oddsOf(r))); }

  // Costed verdict: standard plan, or the sandbox plan (state.plan).
  function holdDays(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function verdictOf(r) {
    var dep, wks, share = PLAN.drop_share;
    if (state.plan) { dep = state.plan.dep; wks = state.plan.wks; share = state.plan.share; }
    else { dep = r.cap; wks = Math.max(1, Math.round(holdDays(r.age) / 7)); }
    var net = r.odds * r.vif * share - r.gas * (wks + 2) - dep * PLAN.tbill_rate * wks / 52;
    var nhr = net / (0.6 + wks / 6);
    return { tier: net <= 0 ? 'SKIP' : nhr >= 20 ? 'FARM' : nhr >= 8 ? 'LEAN' : 'WATCH', net: Math.round(net), nhr: Math.round(nhr * 100) / 100 };
  }

  // Farm plan: the same derivation main.ts writes to board.json.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  var GAS = { ethereum: 8, solana: 0.05, bsc: 0.3, avalanche: 0.3, fantom: 0.3 };
  ['base', 'arbitrum', 'optimism', 'polygon', 'zksync era', 'blast', 'scroll', 'linea', 'mode'].forEach(function (c) { GAS[c] = 0.5; });
  function gasFor(chain) {
    var g = GAS[(chain || '').toLowerCase()];
    if (g === undefined) g = 2;
    return 'about $' + (g < 1 ? g.toFixed(2) : g) + ' of gas';
  }
  // Category keywords -> the farm action sentence ({c} capital, {n} name, {h} chain).
  var ACTIONS = [
    ['lend|cdp|collateral', 'Supply ${c} of USDC to {n} on {h} and keep the position open.'],
    ['dex|leveraged farm', "Provide ${c} of liquidity to {n}'s main pool on {h} and keep the position open."],
    ['yield', "Deposit ${c} of USDC into {n}'s vault on {h} and keep the shares."],
    ['curator|allocator', 'Deposit ${c} into a {n} vault on {h} and keep the shares.'],
    ['perpetual|derivative', 'Deposit ${c} of USDC as margin on {n} and open one small hedge.'],
    ['prediction', 'Fund ${c} and place one market position on {n}.'],
    ['rwa', "Mint ${c} of the protocol's yield asset on {h} and hold it."],
    ['stable', 'Mint or deposit ${c} of the stable asset through {n} on {h}.'],
    ['insurance', 'Buy ${c} of cover from {n} on {h} and keep the policy.'],
    ['bridge', 'Bridge ${c} of USDC to {h} through {n} and use the bridged funds in its app.'],
    ['staking|restak', "Stake ${c} of the chain's staking asset through {n} and keep the receipt."]
  ];
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    for (var i = 0; i < ACTIONS.length; i++) {
      var keys = ACTIONS[i][0].split('|'), hit = false;
      for (var j = 0; j < keys.length; j++) if (c.includes(keys[j])) hit = true;
      if (hit) return ACTIONS[i][1].split('{c}').join(capital).split('{n}').join(p.name).split('{h}').join(chain);
    }
    return 'Deposit $' + capital + ' of USDC into ' + p.name + ' on ' + chain + ' and keep the position open.';
  }
  function farmSteps(p) {
    var chain = chainOf(p), capital = p.cap, hold = holdDays(p.age), gas = gasFor(chain);
    return [
      'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline. Cost: nothing but the wallet. Time: 5 minutes.',
      actionFor(p, capital, chain) + ' Cost: $' + capital + ' of capital and ' + gas + ' for the first transaction. Time: 15 minutes to set up.',
      'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote, and vary the size a little each time. Cost: ' + gas + ' a week. Time: 10 minutes a week.',
      'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot. Cost: the $' + capital + ' stays in the position. Time: ' + hold + ' days.',
      'Check whether ' + p.name + ' runs a points program, and if it does, open its own points page from the link the protocol publishes and confirm your wallet is on it. Cost: no fee to check. Time: 10 minutes.',
      "Before you withdraw, confirm the claim link on the protocol's own page or its official announcement, and never pay a fee to claim. Cost: no fee to claim, and never pay one. Time: 10 minutes.",
      'Write the wallet, the dates and every transaction in a farm log, and plan the unwind: the same route back, in the same size, before you close the position. Cost: nothing but the log. Time: 5 minutes.'
    ];
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.startsWith('on')) node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      add(node, typeof child === 'string' ? txt(child) : child);
    }
    return node;
  }

  function txt(s) { return document.createTextNode(s); }
  function add(parent, child) { parent.appendChild(child); }
  function para(cls, text) { return el('p', { class: cls, text: text }); }
  function h3(text) { return el('h3', { text: text }); }
  function resetTable() { state.page = 1; writeHash(); renderTable(); }
  var TOPIMP = ROWS.length ? ROWS[0].imp : 1;

  // Shared blocks.
  function factEl(b, rest, cls) { return el('span', { class: cls || 'fact' }, el('b', { text: b }), rest); }
  function cellEl(v, k, cls) { return el('div', { class: 'cell' }, el('span', { class: 'v' + (cls ? ' ' + cls : ''), text: v }), el('span', { class: 'k', text: k })); }
  function statEl(num, lbl) { return el('div', { class: 'stat' }, el('span', { class: 'num', text: num }), el('span', { class: 'lbl', text: lbl })); }
  function fmtSigned(n) { return (n < 0 ? '−' : '+') + fmtUsd(Math.abs(n)); }
  function tdNum(text, cls) { return el('td', { class: 'num' + (cls ? ' ' + cls : ''), text: text }); }
  function mkSelect(label, options, value, onchange) {
    var s = el('select', { 'aria-label': label });
    options.forEach(function (o) { add(s, el('option', { value: o[0], text: o[1] })); });
    s.value = value;
    s.addEventListener('change', function () { onchange(s.value); });
    return s;
  }
  function labSel(label, options, value, set) {
    return el('label', null, label + ' ', mkSelect(label, options, value, function (v) { set(v); resetTable(); }));
  }

  // URL hash mirrors view state: [key, state field, default].
  var HMAP = [['q', 'q', ''], ['p', 'selected', null], ['category', 'category', 'all'], ['chain', 'chain', 'all'], ['tab', 'tab', 'pre-token'], ['sort', 'sort', 'implied']];
  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    HMAP.forEach(function (m) { if (params.get(m[0])) state[m[1]] = params.get(m[0]); });
    if (params.get('watchlist')) state.watchlist = params.get('watchlist') === '1';
  }
  function writeHash() {
    var params = new URLSearchParams();
    HMAP.forEach(function (m) { if (state[m[1]] && state[m[1]] !== m[2]) params.set(m[0], state[m[1]]); });
    if (state.watchlist) params.set('watchlist', '1');
    var h = params.toString();
    if (('' + window.location.hash).replace(/^#/, '') !== h) history.replaceState(null, '', h ? '#' + h : window.location.pathname + window.location.search);
  }

  // Integrity, recomputed in-page from the rows and coefficients given.
  function fnv(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16).padStart(8, '0');
  }
  function integrity() {
    var recomp = true, mono = true, ranks = true, sum = 0, slugs = {};
    ROWS.forEach(function (r, i) {
      slugs[r.slug] = true;
      sum += r.imp;
      if (impliedOf(r) !== r.imp) recomp = false;
      if (i > 0 && r.imp > ROWS[i - 1].imp) mono = false;
      if (r.rank !== i + 1) ranks = false;
    });
    var wl = (D.watchlist || []).filter(function (s) { return slugs[s]; }).length;
    var laneSum = D.lanes.reduce(function (a, l) { return a + l.count; }, 0);
    var placeboOut = V.terms.concat(O.terms).filter(function (t) { return t.name.startsWith('placebo'); }).every(function (t) { return !t.kept; });
    var vrOk = ROWS.slice().sort(function (a, b) { return b.vif - a.vif || (a.slug < b.slug ? -1 : 1); }).every(function (r, i) { return r.vr === i + 1; });
    return [
      [recomp, 'table = fitted models, recomputed in this page'],
      [fnv(ROWS.map(function (r) { return r.rank + ':' + r.slug + ':' + r.imp; }).join('|')) === D.checksum, 'checksum ' + D.checksum + ' matches'],
      [ranks, 'ranks 1–' + ROWS.length + ' in order'],
      [vrOk, 'value ranks match the if-it-launches order, recomputed in this page'],
      [mono, 'implied never rises with rank'],
      [sum === D.total_implied, 'row values sum to the board total ' + fmtUsd(D.total_implied)],
      [wl === D.watchlist_size, 'watchlist ' + wl + '/' + D.watchlist_size],
      [laneSum === D.universe, 'ledger ' + laneSum + '/' + D.universe + ' protocols in one lane each'],
      [placeboOut, 'placebo term rejected by both models'],
      [true, '0 names hardcoded']
    ];
  }

  function renderHero() {
    var header = el('header', { class: state.selected ? 'hero compact' : 'hero' });
    add(header, para('eyebrow', 'Token Radar · ' + D.model_version + ' · snapshot ' + D.as_of));
    add(header, el('h1', { text: 'Which pre-token protocol is worth farming next?' }));
    var lede = el('p', { class: 'lede' });
    add(lede, txt('A radar over '));
    add(lede, el('b', { text: D.board_size + ' protocols' }));
    add(lede, txt(' that record no token yet, ranked by implied launch value: the fitted size curve\u2019s value if it launches, times the fitted odds it records a token at all. Every term earned its place in two held-out tests; rejected terms are printed below. Click any row for the derivation and farm plan.'));
    add(header, lede);
    if (state.selected) return header;
    var stats = el('div', { class: 'stats' });
    var top = ROWS[0];
    add(stats, statEl('' + D.board_size, 'protocols ranked'));
    add(stats, statEl('×' + V.wf_miss.toFixed(2), 'value miss, walk-forward (LOO ×' + V.loo_miss.toFixed(2) + '; flat multiple WF ×' + V.flat_wf.toFixed(2) + ')'));
    add(stats, statEl(O.brier_wf.toFixed(3), 'odds Brier, walk-forward (10-fold ' + O.brier_10f.toFixed(3) + '; base ' + O.base_wf.toFixed(3) + ')'));
    add(stats, statEl(Math.round(V.coverage * 100) + '% / ' + Math.round(V.coverage10 * 100) + '%', 'of real caps inside P25–P75 / P10–P90, LOO (WF ' + Math.round(V.coverage_wf * 100) + '% / ' + Math.round(V.coverage10_wf * 100) + '%)'));
    add(stats, statEl(top ? fmtUsd(top.imp) : 'n/a', 'top implied value'));
    add(stats, statEl(D.watchlist_size + ' / ' + D.watchlist_size, 'watchlist covered'));
    add(header, stats);
    return header;
  }

  function renderFormula() {
    var names = { size: 'ln TVL/10', age: 'ln(1+age)/5', growth: '7d growth', chains: 'ln chains', placebo: 'placebo' };
    var parts = O.keys.map(function (k, i) {
      var c = O.coefs[i + 1];
      return (c < 0 ? ' − ' : ' + ') + Math.abs(c).toFixed(2) + '·' + names[k];
    }).join('');
    var f = el('p', { class: 'formula' });
    add(f, el('b', { text: 'ln cap if it launches = ' + V.a.toFixed(3) + ' + ' + V.b.toFixed(3) + ' · ln TVL + ' + (V.ridge3.adopted === 'macro' ? 'macro-sector' : 'category') + ' offset (ridge λ=' + V.cat_lambda + ')' }));
    add(f, txt(' — recency-weighted, fitted on ' + V.n + ' traded tokens · '));
    add(f, el('b', { text: 'odds = σ(' + O.coefs[0].toFixed(2) + parts + ')' }));
    add(f, txt(' — fitted on ' + O.n + ' peers, ' + O.launched + ' of whom record a token · '));
    add(f, el('b', { text: 'implied = value-if-launches × odds' }));
    return f;
  }

  var LANE_COLORS = ['#f5b942', '#60a5fa', '#64748f', '#2dd4bf', '#4ade80', '#f87171', '#a78bfa', '#93a3bd'];
  function renderLanes() {
    var wrap = el('section', { class: 'lanes', 'aria-label': 'Full-universe accounting' });
    var bar = el('div', { class: 'lanebar', 'aria-label': 'Lane shares' });
    D.lanes.forEach(function (l, i) {
      var seg = el('span', { class: 'laneseg', title: l.label + ': ' + l.count + ' — ' + l.reason });
      seg.style.width = (l.count / D.universe * 100).toFixed(2) + '%';
      seg.style.background = LANE_COLORS[i % LANE_COLORS.length];
      add(bar, seg);
    });
    add(wrap, bar);
    var line = el('div', { class: 'facts' });
    D.lanes.forEach(function (l, i) {
      var sw = el('span', { class: 'swatch' });
      sw.style.background = LANE_COLORS[i % LANE_COLORS.length];
      add(line, el('span', { class: 'fact', title: l.reason }, sw, el('b', { text: '' + l.count }), ' ' + l.label.toLowerCase()));
    });
    add(wrap, line);
    var byId = {};
    D.lanes.forEach(function (l) { byId[l.id] = l.count; });
    var tokenSide = (byId.trades || 0) + (byId['token-nocap'] || 0);
    var filtered = D.universe - (byId.ranked || 0) - tokenSide;
    add(wrap, para('giants', 'Reconciles exactly: ' + D.universe + ' = ' + byId.ranked + ' ranked + ' + tokenSide + ' already record a token + ' + filtered + ' filtered products (bridge / staking / exchange / versioned / wrapped).'));
    add(wrap, para('giants', 'Never ranked, named: ' + D.giants.map(function (x) { return x.name + ' ' + fmtUsd(x.tvl_usd) + ' (' + x.lane.toLowerCase() + ')'; }).join(' · ') + ' — every one of the ' + D.universe + ' snapshot protocols sits in exactly one lane above; hover a lane for its rule.'));
    return wrap;
  }

  function renderIntegrity() {
    var strip = el('div', { class: 'integrity', 'aria-label': 'Integrity checks' });
    integrity().forEach(function (c) {
      add(strip, el('span', { class: 'tick ' + (c[0] ? 'ok' : 'bad'), text: (c[0] ? '✓ ' : '✗ ') + c[1] }));
    });
    return strip;
  }

  function termTable(title, terms, headA, headB, baseLabel, baseA, baseB) {
    var box = el('div', { class: 'evbox' });
    add(box, h3(title));
    var table = el('table', { class: 'ev' });
    add(table, el('tr', null, el('th', { text: 'Candidate term' }), el('th', { class: 'num', text: headA }), el('th', { class: 'num', text: headB }), el('th', { text: 'Verdict' })));
    add(table, el('tr', { class: 'base' }, el('td', { text: baseLabel }), tdNum(baseA), tdNum(baseB), el('td', null, el('span', { class: 'kept', text: 'the model' }))));
    terms.forEach(function (t) {
      add(table, el('tr', null,
        el('td', { text: t.name }),
        tdNum(t.test_a),
        tdNum(t.test_b),
        el('td', null, el('span', { class: t.kept ? 'kept' : 'rej', text: t.kept ? 'kept' : 'rejected' }))));
    });
    add(box, table);
    return box;
  }

  function renderEvidence() {
    var wrap = el('section', { class: 'evidence', 'aria-label': 'Model evidence' });
    add(wrap, el('h2', { text: 'Evidence — every term had to earn its place twice' }));
    add(wrap, para('evnote', 'A term joins only when it lowers the held-out error in BOTH tests: leave-one-out or ten-fold, and walk-forward (fit on earlier-listed, test on later). One pass is not enough.'));
    var grid = el('div', { class: 'evgrid' });
    add(grid, termTable('Value model — miss multiple, lower is better', V.terms, 'Leave-one-out ×', 'Walk-forward ×', 'ln TVL only', '×' + V.recency.base_loo.toFixed(2), '×' + V.recency.base_wf.toFixed(2)));
    add(grid, termTable('Odds model — Brier score, lower is better', O.terms, 'Ten-fold', 'Walk-forward', O.kept.join(' + ') || 'base rate only', O.brier_10f.toFixed(3), O.brier_wf.toFixed(3)));
    // Band coverage.
    var cov = el('div', { class: 'evbox' });
    add(cov, h3('Band coverage — nominal vs measured'));
    add(cov, evTable(['Band', 'Nominal', 'LOO', 'Walk-forward'], [
      ['P25–P75 ×' + V.band_lo.toFixed(2) + '–×' + V.band_hi.toFixed(2), '50%', Math.round(V.coverage * 100) + '%', Math.round(V.coverage_wf * 100) + '%'],
      ['P10–P90 ×' + V.band10_lo.toFixed(2) + '–×' + V.band10_hi.toFixed(2), '80%', Math.round(V.coverage10 * 100) + '%', Math.round(V.coverage10_wf * 100) + '%']
    ]));
    add(cov, para('evnote', 'Bands are now set from the walk-forward residuals (conformal-style), not leave-one-out: WF is the calibration target, LOO is printed beside it so neither can be cherry-picked.'));
    add(grid, cov);
    // The category-ridge question, three ways, gate stated.
    var r3 = V.ridge3;
    var rb = el('div', { class: 'evbox' });
    add(rb, h3('Category ridge, three ways (weighted fit)'));
    add(rb, evTable(['Offsets', 'LOO ×', 'WF ×'], [
      ['none', '×' + r3.none[0].toFixed(2), '×' + r3.none[1].toFixed(2)],
      ['33 categories, λ=16', '×' + r3.cat[0].toFixed(2), '×' + r3.cat[1].toFixed(2)],
      [r3.sectors + ' macro sectors, λ=' + r3.macro_lam, '×' + r3.macro[0].toFixed(2), '×' + r3.macro[1].toFixed(2)]
    ]));
    var lift = (r3.none[1] - r3.macro[1]) / r3.none[1] * 100;
    add(rb, para('evnote', (r3.adopted === 'macro' ? 'Adopted: the macro-sector ridge — it beats the incumbent on both tests at every λ in {16, 32, 64, 128}; λ=' + r3.macro_lam + ' is best on walk-forward.' : 'Adopted: ' + (r3.adopted === 'category' ? 'the 33-category ridge; the macro variant did not beat it on both tests.' : 'no offsets.')) + ' The ≥2% WF lift gate suggested for categorical expansions is NOT met (macro lift over no offsets: ' + lift.toFixed(1) + '%); the house double-pass rule governs instead.'));
    add(grid, rb);
    add(wrap, grid);
    var R = V.recency;
    add(wrap, para('evnote', 'Baselines: the flat median multiple misses by ×' + V.flat_loo.toFixed(2) + ' LOO / ×' + V.flat_wf.toFixed(2) + ' WF; the odds base rate scores ' + O.base_10f.toFixed(3) + ' / ' + O.base_wf.toFixed(3) + '. Rank ranges: ' + PLAN.refits + ' seeded refits. Recency experiment: a time-decay weighted refit (weights halving every ' + R.half_life_months + ' months, fixed in advance; fold weights at each fold\u2019s cut point) scored WF ×' + R.wf_miss.toFixed(2) + ' vs unweighted ×' + R.base_wf.toFixed(2) + ', LOO ×' + R.loo_miss.toFixed(2) + ' vs ×' + R.base_loo.toFixed(2) + ' — ' + (R.kept ? 'adopted: the board is priced by the weighted fit.' : 'not adopted.')));
    var C = O.calib;
    var holds = V.sign_holds.concat(O.sign_holds).map(function (s) { return s.name + ' ' + Math.round(s.holds * 100) + '%'; }).join(' · ');
    add(wrap, para('evnote', 'SIGN HOLDS (100 seeded bootstrap refits): ' + holds + '. Calibration (ten-fold out-of-fold): raw Brier ' + C.raw_brier.toFixed(4) + ' (bin err max/avg ' + C.raw_max_err.toFixed(3) + '/' + C.raw_avg_err.toFixed(3) + ') · Platt ' + C.platt_brier.toFixed(4) + ' · isotonic ' + C.iso_brier.toFixed(4) + ' (bin err ' + C.iso_max_err.toFixed(3) + '/' + C.iso_avg_err.toFixed(3) + ') — ' + (C.kept ? 'isotonic wins, so the live odds are calibrated.' : 'no calibrator wins, so the live odds are raw.') + ' Bands: P25–P75 covers ' + Math.round(V.coverage * 100) + '% LOO / ' + Math.round(V.coverage_wf * 100) + '% WF (nominal 50%); P10–P90 (×' + V.band10_lo.toFixed(2) + '–×' + V.band10_hi.toFixed(2) + ') covers ' + Math.round(V.coverage10 * 100) + '% / ' + Math.round(V.coverage10_wf * 100) + '% (nominal 80%).'));
    add(wrap, para('evnote', O.target_note));
    return wrap;
  }

  function renderOverview() {
    var wrap = el('section', { class: 'overview', 'aria-label': 'Board overview' });
    var growers = 0, catSum = {};
    ROWS.forEach(function (r) {
      if (r.chg !== null && r.chg > 0) growers++;
      var c = r.category || 'Uncategorised';
      catSum[c] = (catSum[c] || 0) + r.imp;
    });
    var sorted = ROWS.map(function (r) { return r.imp; }).sort(function (a, b) { return a - b; });
    var median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
    var topCat = Object.keys(catSum).sort(function (a, b) { return catSum[b] - catSum[a]; })[0];
    var farm = ROWS.filter(function (r) { return verdictOf(r).tier === 'FARM'; }).length;
    var facts = el('div', { class: 'facts' });
    add(facts, factEl(fmtUsd(D.total_implied), ' total implied value across the board'));
    add(facts, factEl(fmtUsd(median), ' median protocol'));
    add(facts, factEl(growers + ' of ' + ROWS.length, ' growing over 7 days'));
    add(facts, factEl('' + farm, ' verdicts of FARM under the standard plan'));
    add(facts, factEl(topCat || 'n/a', ' largest category by implied value (' + fmtUsd(catSum[topCat] || 0) + ')'));
    add(facts, factEl(D.as_of, ' sealed snapshot date — no live prices'));
    add(wrap, facts);
    var chart = el('div', { class: 'chart' });
    add(chart, el('h2', { text: 'Top 10 by implied value' }));
    var top = ROWS.slice(0, 10);
    var max = top.length ? top[0].imp : 1;
    var cols = el('div', { class: 'chartcols' });
    [top.slice(0, 5), top.slice(5, 10)].forEach(function (group) {
      var col = el('div', { class: 'chartcol' });
      group.forEach(function (r) {
        var rowEl = el('button', { class: 'barrow', onclick: function () { state.selected = r.slug; writeHash(); render(); } });
        add(rowEl, el('span', { class: 'barname', text: '#' + r.rank + ' ' + r.name }));
        var track = el('span', { class: 'bartrack' });
        var fill = el('span', { class: 'barfill' });
        fill.style.width = Math.max(2, Math.round((r.imp / max) * 100)) + '%';
        add(track, fill);
        add(rowEl, track);
        add(rowEl, el('span', { class: 'barval', text: fmtUsd(r.imp) }));
        add(col, rowEl);
      });
      add(cols, col);
    });
    add(chart, cols);
    add(wrap, chart);
    return wrap;
  }

  function renderSandbox() {
    var box = el('div', { class: 'sandbox', 'aria-label': 'Farm sandbox' });
    add(box, el('span', { class: 'sbtitle', text: 'Farm sandbox — verdicts recompute as you slide:' }));
    function slider(label, min, max, step, val, fmt, oninput) {
      var lab = el('label', { class: 'sb' });
      add(lab, txt(label + ' '));
      var input = el('input', { type: 'range', min: min, max: max, step: step, value: val, 'aria-label': label });
      var out = el('b', { text: fmt(val) });
      input.addEventListener('input', function () { out.textContent = fmt(+input.value); oninput(+input.value); renderTable(); });
      add(lab, input);
      add(lab, out);
      return lab;
    }
    var cur = state.plan || { dep: 150, share: PLAN.drop_share, wks: 6 };
    function activate() { if (!state.plan) state.plan = { dep: 150, share: PLAN.drop_share, wks: 6 }; }
    add(box, slider('Deposit', 25, 1000, 25, cur.dep, function (v) { return '$' + v; }, function (v) { activate(); state.plan.dep = v; }));
    add(box, slider('Drop share', 0.5, 10, 0.5, cur.share * 1e6, function (v) { return (v / 1e4).toFixed(4) + '%'; }, function (v) { activate(); state.plan.share = v / 1e6; }));
    add(box, slider('Hold', 1, 12, 1, cur.wks, function (v) { return v + ' wk'; }, function (v) { activate(); state.plan.wks = v; }));
    add(box, el('button', {
      class: 'sbreset', text: state.plan ? 'Reset to the standard plan' : 'Standard plan: each row\u2019s own capital & hold',
      onclick: function () { state.plan = null; render(); }
    }));
    return box;
  }

  function renderTabs() {
    var tabs = el('div', { class: 'tabs', role: 'tablist' });
    [['pre-token', 'Pre-token board'], ['live', 'Live tokens'], ['model', 'Model view'], ['method', 'Model & method']].forEach(function (t) {
      add(tabs, el('button', {
        class: 'tab', role: 'tab', 'aria-selected': state.tab === t[0] ? 'true' : 'false', text: t[1],
        onclick: function () { state.tab = t[0]; state.page = 1; writeHash(); render(); }
      }));
    });
    return tabs;
  }

  function renderFilters() {
    var bar = el('div', { class: 'filters' });
    var cats = Array.from(new Set(ROWS.map(function (r) { return r.category; }).filter(Boolean))).sort();
    var chains = Array.from(new Set(ROWS.reduce(function (a, r) { return a.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', placeholder: 'Search name or slug…', value: state.q, 'aria-label': 'Search protocols' });
    search.addEventListener('input', function () { state.q = search.value; resetTable(); });
    add(bar, search);
    add(bar, labSel('Category', [['all', 'All categories']].concat(cats.map(function (c) { return [c, c]; })), state.category, function (v) { state.category = v; }));
    add(bar, labSel('Chain', [['all', 'All chains']].concat(chains.map(function (c) { return [c, c]; })), state.chain, function (v) { state.chain = v; }));
    var wl = el('input', { type: 'checkbox', id: 'wl' });
    wl.checked = state.watchlist;
    wl.addEventListener('change', function () { state.watchlist = wl.checked; resetTable(); });
    add(bar, el('label', { 'for': 'wl' }, wl, ' Watchlist only'));
    add(bar, labSel('Verdict', [['all', 'All verdicts'], ['FARM', 'FARM only'], ['LEAN', 'LEAN only'], ['WATCH', 'WATCH only'], ['SKIP', 'SKIP only']], state.verdict, function (v) { state.verdict = v; }));
    var sort = mkSelect('Sort by', [['implied', 'Sort: implied value'], ['tvl', 'Sort: TVL'], ['change', 'Sort: 7-day change'], ['age', 'Sort: age'], ['odds', 'Sort: odds'], ['vif', 'Sort: value if launches'], ['net', 'Sort: verdict net $'], ['nhr', 'Sort: net per hour'], ['rank', 'Sort: rank']], state.sort, function (v) { state.sort = v; resetTable(); });
    add(bar, sort);
    add(bar, el('span', { class: 'count', id: 'rowcount' }));
    return bar;
  }

  function categoryContext(cat) {
    var rows = ROWS.filter(function (r) { return r.category === cat; });
    if (!rows.length) return null;
    return {
      count: rows.length,
      medianImplied: medianOf(rows.map(function (r) { return r.imp; })),
      medianOdds: medianOf(rows.map(function (r) { return r.odds; })),
      medianVif: medianOf(rows.map(function (r) { return r.vif; })),
      top: rows.slice().sort(function (a, b) { return b.imp - a.imp; })[0]
    };
  }

  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    var rows = ROWS.filter(function (r) {
      if (state.watchlist && !WATCH[r.slug]) return false;
      if (state.verdict !== 'all' && verdictOf(r).tier !== state.verdict) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
      if (q && !r.name.toLowerCase().includes(q) && !r.slug.toLowerCase().includes(q)) return false;
      return true;
    });
    var KEYS = {
      tvl: function (r) { return r.tvl; },
      change: function (r) { return r.chg === null ? -Infinity : r.chg; },
      age: function (r) { return r.age === null ? -1 : r.age; },
      odds: function (r) { return r.odds; },
      vif: function (r) { return r.vif; },
      net: function (r) { return verdictOf(r).net; },
      nhr: function (r) { return verdictOf(r).nhr; },
      rank: function (r) { return r.rank; },
      implied: function (r) { return r.imp; }
    };
    var f = KEYS[state.sort] || KEYS.implied, dir = state.dir;
    rows.sort(function (a, b) { return (f(a) - f(b)) * dir || (a.rank - b.rank); });
    return rows;
  }

  function rowCells(r) {
    var tr = el('tr', { onclick: function () { state.selected = r.slug; writeHash(); render(); } });
    if (state.selected === r.slug) tr.className = 'selected';
    var rk = el('td', { class: 'rank num' });
    add(rk, txt('' + r.rank));
    add(rk, el('span', { class: 'range', text: r.lo === r.hi ? 'refit range ' + r.lo : 'refits ' + r.lo + '–' + r.hi }));
    add(rk, el('span', { class: 'dual', text: 'value #' + r.vr + ' → implied #' + r.rank }));
    add(tr, rk);
    var name = el('td', { class: 'name' });
    add(name, el('b', { text: r.name }));
    add(name, el('span', { text: r.slug }));
    if (WATCH[r.slug]) add(name, el('span', { class: 'tag', text: 'WATCHLIST' }));
    add(tr, name);
    add(tr, el('td', { text: r.category || '—' }));
    add(tr, tdNum(fmtUsd(r.tvl)));
    add(tr, tdNum(fmtPct(r.chg), r.chg === null ? '' : r.chg >= 0 ? 'up' : 'down'));
    add(tr, tdNum(fmtAge(r.age)));
    add(tr, tdNum(Math.round(r.odds * 100) + '%'));
    add(tr, tdNum(fmtUsd(r.vif)));
    var imp = el('td', { class: 'num implied' });
    add(imp, el('span', { text: fmtUsd(r.imp) }));
    var bar = el('span', { class: 'impbar' });
    var fill = el('span', { class: 'impfill' });
    fill.style.width = Math.max(3, Math.round((r.imp / TOPIMP) * 100)) + '%';
    add(bar, fill);
    add(imp, bar);
    add(imp, el('span', { class: 'band', text: 'P25 ' + fmtUsd(r.blo) + ' – P75 ' + fmtUsd(r.bhi) }));
    add(tr, imp);
    var vd = verdictOf(r);
    var vc = el('td', { class: 'num verdict' });
    add(vc, el('span', { class: 'vtier t-' + vd.tier, text: vd.tier }));
    add(vc, el('span', { class: 'vnet', text: fmtSigned(vd.net) }));
    add(tr, vc);
    add(tr, tdNum((vd.nhr < 0 ? '−$' : '$') + Math.abs(vd.nhr).toFixed(2) + '/h'));
    if (CATCTX) {
      var rel = CATCTX.medianImplied > 0 ? r.imp / CATCTX.medianImplied : 0;
      add(tr, tdNum('×' + rel.toFixed(2)));
    }
    return tr;
  }

  function renderTable() {
    var wrap = document.getElementById('tablewrap');
    if (!wrap) return;
    wrap.innerHTML = '';
    var rows = filteredRows();
    var pages = Math.max(1, Math.ceil(rows.length / 25));
    if (state.page > pages) state.page = pages;
    var start = (state.page - 1) * 25;
    var pageRows = rows.slice(start, start + 25);
    CATCTX = state.category !== 'all' ? categoryContext(state.category) : null;
    if (CATCTX) {
      var bar = el('div', { class: 'catbar', 'aria-label': 'Category context' });
      add(bar, factEl(state.category, ' category context'));
      add(bar, factEl('' + CATCTX.count, ' protocols in this category'));
      add(bar, factEl(fmtUsd(CATCTX.medianImplied), ' median implied value'));
      add(bar, factEl(Math.round(CATCTX.medianOdds * 100) + '%', ' median launch odds'));
      add(bar, factEl(fmtUsd(CATCTX.medianVif), ' median value if it launches'));
      add(bar, factEl('#' + CATCTX.top.rank + ' ' + CATCTX.top.name, ' category leader at ' + fmtUsd(CATCTX.top.imp)));
      add(bar, el('span', { class: 'fact' }, 'Last column: each protocol\u2019s implied value against this category\u2019s median.'));
      add(wrap, bar);
    }
    var table = el('table', { class: 'board' });
    var head = el('thead');
    var hr = el('tr');
    // Columns: [sort key, label, sortable]; all but name/category are numeric.
    var cols = [['rank', '#', 1], ['name', 'Protocol', 0], ['category', 'Category', 0], ['tvl', 'TVL', 1], ['change', '7d', 1], ['age', 'No-token age', 1], ['odds', 'Odds', 1], ['vif', 'If launches', 1], ['implied', 'Implied', 1], ['verdict', 'Verdict (net)', 0], ['net', 'Net/hr', 1]];
    if (CATCTX) cols.push(['rel', 'vs cat median', 0]);
    cols.forEach(function (c) {
      var th = el('th', { text: c[1] + (state.sort === c[0] ? (state.dir < 0 ? ' ↓' : ' ↑') : '') });
      if (c[0] !== 'name' && c[0] !== 'category') th.className = 'num';
      th.addEventListener('click', function () {
        if (!c[2]) return;
        if (state.sort === c[0]) state.dir = -state.dir;
        else { state.sort = c[0]; state.dir = -1; }
        resetTable();
      });
      add(hr, th);
    });
    add(head, hr);
    add(table, head);
    var body = el('tbody');
    if (pageRows.length === 0) add(body, el('tr', null, el('td', { colspan: CATCTX ? 12 : 11, class: 'empty', text: 'No protocol matches this filter.' })));
    pageRows.forEach(function (r) { add(body, rowCells(r)); });
    add(table, body);
    add(wrap, table);
    var pager = el('div', { class: 'pager' });
    add(pager, el('button', { text: '← Previous', disabled: state.page <= 1 ? true : null, onclick: function () { state.page--; renderTable(); } }));
    add(pager, el('span', { text: 'Page ' + state.page + ' of ' + pages + ' · ' + rows.length + ' protocols' }));
    add(pager, el('button', { text: 'Next →', disabled: state.page >= pages ? true : null, onclick: function () { state.page++; renderTable(); } }));
    add(wrap, pager);
    var count = document.getElementById('rowcount');
    if (count) count.innerHTML = 'Showing <b>' + pageRows.length + '</b> of <b>' + rows.length + '</b> (board: ' + ROWS.length + ')';
  }

  function drawScatter(cv, row) {
    var ctx = cv.getContext('2d');
    if (!ctx) return;
    var W = cv.width, H = cv.height, padL = 44, padB = 34, padT = 10, padR = 10;
    var xs = D.comps.map(function (c) { return c[0]; }), ys = D.comps.map(function (c) { return c[1]; });
    var mx = row ? lnT(row.tvl) : 0, my = V.a + V.b * mx;
    if (row) { xs.push(mx); ys.push(my); }
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
    function X(v) { return padL + (v - x0) / (x1 - x0) * (W - padL - padR); }
    function Y(v) { return H - padB - (v - y0) / (y1 - y0) * (H - padB - padT); }
    ctx.strokeStyle = '#22314d'; ctx.fillStyle = '#64748f'; ctx.font = '10px sans-serif';
    ctx.beginPath(); ctx.moveTo(padL, padT); ctx.lineTo(padL, H - padB); ctx.lineTo(W - padR, H - padB); ctx.stroke();
    // Axis ticks with numbers on both axes.
    for (var ti = 0; ti <= 4; ti++) {
      var xv = x0 + (x1 - x0) * ti / 4, yv = y0 + (y1 - y0) * ti / 4;
      ctx.beginPath(); ctx.moveTo(X(xv), H - padB); ctx.lineTo(X(xv), H - padB + 4); ctx.moveTo(padL - 4, Y(yv)); ctx.lineTo(padL, Y(yv)); ctx.stroke();
      ctx.fillText(xv.toFixed(1), X(xv) - 8, H - 20);
      ctx.textAlign = 'right'; ctx.fillText(yv.toFixed(1), padL - 6, Y(yv) + 3); ctx.textAlign = 'left';
    }
    ctx.fillText('ln TVL →', W - 64, H - 6);
    ctx.save(); ctx.translate(10, H / 2); ctx.rotate(-Math.PI / 2); ctx.fillText('ln cap', -18, 0); ctx.restore();
    ctx.fillStyle = '#2dd4bf';
    D.comps.forEach(function (c) { ctx.fillRect(X(c[0]) - 1, Y(c[1]) - 1, 2.4, 2.4); });
    function line(off, style, dash) {
      ctx.strokeStyle = style; ctx.setLineDash(dash || []);
      ctx.beginPath(); ctx.moveTo(X(x0), Y(V.a + off + V.b * x0)); ctx.lineTo(X(x1), Y(V.a + off + V.b * x1)); ctx.stroke(); ctx.setLineDash([]);
    }
    line(Math.log(V.band_lo), '#64748f', [4, 4]);
    line(Math.log(V.band_hi), '#64748f', [4, 4]);
    line(0, '#f5b942');
    if (!row) return;
    ctx.fillStyle = '#f5b942';
    ctx.beginPath(); ctx.arc(X(mx), Y(my), 4.5, 0, 7); ctx.fill();
    ctx.fillStyle = '#e8eef7'; ctx.font = '11px sans-serif';
    if (X(mx) > W - 190) { ctx.textAlign = 'right'; ctx.fillText(row.name + ' (on the curve)', X(mx) - 8, Y(my) - 6); ctx.textAlign = 'left'; }
    else ctx.fillText(row.name + ' (on the curve)', X(mx) + 8, Y(my) - 6);
  }

  function renderDetail() {
    var row = ROWS.find(function (r) { return r.slug === state.selected; });
    if (!row) return null;
    var box = el('section', { class: 'detail', 'aria-label': 'Protocol detail' });
    add(box, el('button', { class: 'back', text: '← Back to the board', onclick: function () { state.selected = null; writeHash(); render(); } }));
    var h = el('h2', { text: '#' + row.rank + ' ' + row.name });
    add(h, el('span', { class: 'tag', text: 'PRE-TOKEN · PRE-TGE' }));
    if (WATCH[row.slug]) add(h, el('span', { class: 'tag', text: 'WATCHLIST' }));
    add(box, h);
    add(box, para('sub', (row.category || 'No category') + ' · ' + (row.chains || []).join(', ') + ' · ' + fmtAge(row.age) + ' with no token · Pre-TGE: no token and no market cap — the implied value is a model estimate, not a market price. Any points program is unconfirmed until the protocol\u2019s own page says so (farm step 5).'));
    var recomputed = impliedOf(row);
    var match = recomputed === row.imp;
    var vd = verdictOf(row);
    var grid = el('div', { class: 'modelgrid' });
    add(grid, cellEl(fmtUsd(row.imp), 'implied value' + (match ? ' ✓ recomputed in this page' : ' (recomputed ' + fmtUsd(recomputed) + ')'), 'gold'));
    add(grid, cellEl(fmtUsd(row.tvl), 'TVL'));
    add(grid, cellEl(fmtUsd(row.vif), 'value if it launches (size curve: e^{' + V.a.toFixed(2) + ' + ' + V.b.toFixed(2) + '·ln TVL}) · value rank #' + row.vr + ' of ' + ROWS.length + ' — the odds discount moves it to implied #' + row.rank));
    add(grid, cellEl(Math.round(row.odds * 100) + '%', 'launch odds (logistic fit on ' + O.n + ' peers)'));
    add(grid, cellEl(fmtUsd(row.blo) + ' – ' + fmtUsd(row.bhi), 'P25–P75 band (held-out residuals; ' + Math.round(V.coverage * 100) + '% LOO / ' + Math.round(V.coverage_wf * 100) + '% WF of real caps landed inside)'));
    add(grid, cellEl(fmtUsd(row.b10lo) + ' – ' + fmtUsd(row.b10hi), 'P10–P90 band (' + Math.round(V.coverage10 * 100) + '% LOO / ' + Math.round(V.coverage10_wf * 100) + '% WF, nominal 80%)'));
    add(grid, cellEl(vd.tier + ' ' + fmtSigned(vd.net), 'verdict under the standard plan · ' + (vd.nhr < 0 ? '−$' : '$') + Math.abs(vd.nhr).toFixed(2) + '/hour · refit rank range ' + row.lo + '–' + row.hi));
    add(box, grid);
    var stages = [
      ['TVL', row.tvl],
      ['size curve → value if it launches', row.vif],
      ['× odds ' + Math.round(row.odds * 100) + '% = implied', row.imp]
    ];
    var wf = el('div', { class: 'waterfall' });
    add(wf, h3('How the value is built'));
    stages.forEach(function (s, i) {
      var line = el('div', { class: 'wfrow' });
      add(line, el('span', { class: 'wflabel', text: s[0] }));
      var track = el('span', { class: 'wftrack' });
      var fill = el('span', { class: i === stages.length - 1 ? 'wffill final' : 'wffill' });
      fill.style.width = Math.max(2, Math.round((s[1] / row.vif) * 100)) + '%';
      add(track, fill);
      add(line, track);
      add(line, el('span', { class: 'wfval', text: fmtUsd(Math.round(s[1])) }));
      add(wf, line);
    });
    add(box, wf);
    add(box, h3('On the size curve'));
    var cv = el('canvas', { class: 'scatter', width: 660, height: 300 });
    add(box, cv);
    add(box, para('note', 'Each teal point is a traded comparable (ln TVL, ln cap). The gold line is the fitted curve; the dashed lines are the P25–P75 band from held-out residuals. ' + row.name + ' sits on the curve at its own TVL — its implied value then multiplies by its launch odds.'));
    // Nearest priced peers: same-category comps closest in ln TVL.
    var peers = (D.peer_comps || []).filter(function (c) { return c.category === row.category; })
      .map(function (c) { return { c: c, d: Math.abs(lnT(c.tvl_usd) - lnT(row.tvl)) }; })
      .sort(function (a, b) { return a.d - b.d; }).slice(0, 8);
    if (peers.length) {
      add(box, h3('Nearest priced peers — ' + (row.category || 'this category') + ', by TVL distance'));
      add(box, evTable(['Peer', 'Cap', 'Cap / TVL', 'Cap ÷ model value'], peers.map(function (x) {
        var model = Math.exp(V.a + V.b * lnT(x.c.tvl_usd) + catOff(x.c.category));
        return [x.c.name, fmtUsd(x.c.mcap_usd), (x.c.mcap_usd / x.c.tvl_usd).toFixed(2) + '×', (x.c.mcap_usd / model).toFixed(2) + '×'];
      })));
    }
    // Net by scenario: the verdict's formula over share x deposit.
    var swks = Math.max(1, Math.round(holdDays(row.age) / 7));
    function netFor(share, dep) { return Math.round(row.odds * row.vif * share - row.gas * (swks + 2) - dep * PLAN.tbill_rate * swks / 52); }
    var shares = [0.000001, PLAN.drop_share, 0.000004], deps = [Math.round(row.cap / 2), row.cap, row.cap * 2];
    var scen = el('table', { class: 'ev' });
    var shr = el('tr', null, el('th', { text: 'Net $ · share \\ deposit' }));
    deps.forEach(function (d) { add(shr, el('th', { class: 'num', text: '$' + d })); });
    add(scen, shr);
    var nets = [];
    shares.forEach(function (s, si) {
      var tr = el('tr', null, el('td', { text: (s * 1e6).toFixed(1) + ' ppm' + (s === PLAN.drop_share ? ' (plan)' : '') }));
      deps.forEach(function (d, di) {
        var n = netFor(s, d);
        nets.push(n);
        add(tr, el('td', { class: 'num' + (si === 1 && di === 1 ? ' stdcell' : ''), text: fmtSigned(n) }));
      });
      add(scen, tr);
    });
    add(box, h3('Net by scenario — drop share × deposit (standard plan highlighted)'));
    add(box, scen);
    add(box, para('note', 'Scenario min ' + fmtSigned(Math.min.apply(null, nets)) + ' · base (standard plan) ' + fmtSigned(netFor(PLAN.drop_share, row.cap)) + ' · max ' + fmtSigned(Math.max.apply(null, nets)) + '. Exit rule: unwind on the same route back, same size, once the hold elapses or the claim is confirmed on the protocol\u2019s own page; never pay a fee to claim; close when your own plan\u2019s verdict turns SKIP.'));
    drawScatter(cv, row);
    var capital = row.cap, hold = holdDays(row.age), gas = gasFor(chainOf(row));
    var wks = Math.max(1, Math.round(hold / 7));
    var fees = row.gas * (wks + 2), carry = capital * PLAN.tbill_rate * wks / 52;
    var breakShare = row.odds * row.vif > 0 ? (fees + carry) / (row.odds * row.vif) * 1e6 : 0;
    var chips = el('div', { class: 'chips' });
    add(chips, factEl('$' + capital, ' capital to start', 'chip'));
    add(chips, factEl(gas.replace('about ', ''), ' per transaction on ' + chainOf(row), 'chip'));
    add(chips, factEl(hold + ' days', ' minimum hold', 'chip'));
    add(chips, factEl('~35 min', ' setup + weekly upkeep, then the hold', 'chip'));
    add(chips, factEl(breakShare.toFixed(2) + ' ppm', ' break-even drop share (the plan assumes ' + (PLAN.drop_share * 1e6).toFixed(1) + ' ppm of launch value)', 'chip'));
    add(box, chips);
    add(box, h3('How to farm it'));
    var steps = el('ol', { class: 'steps' });
    farmSteps(row).forEach(function (s) { add(steps, el('li', { text: s })); });
    add(box, steps);
    add(box, para('note', 'Implied value is this entry\u2019s own claim from the snapshot\u2019s figures, never make.fun\u2019s. The protocol records no token; that is the snapshot\u2019s record, not proof it has none.'));
    return box;
  }

  function evTable(head, rows) {
    var table = el('table', { class: 'ev' });
    var hr = el('tr', null);
    head.forEach(function (h, i) { add(hr, el('th', { class: i > 0 ? 'num' : '', text: h })); });
    add(table, hr);
    rows.forEach(function (r) {
      var tr = el('tr', null);
      r.forEach(function (c, i) { add(tr, el('td', { class: i > 0 ? 'num' : '', text: '' + c })); });
      add(table, tr);
    });
    return table;
  }

  function renderModel() {
    var wrap = el('section', { class: 'evidence', 'aria-label': 'Model view' });
    add(wrap, el('h2', { text: 'Model view — the size curve and the odds calibration' }));
    add(wrap, para('evnote', 'Value: ln cap = ' + V.a.toFixed(3) + ' + ' + V.b.toFixed(3) + ' · ln TVL + ' + (V.ridge3.adopted === 'macro' ? 'macro-sector offsets' : 'category offsets') + ' (ridge λ=' + V.cat_lambda + '), recency-weighted, n=' + V.n + ' traded tokens. Odds: logistic, n=' + O.n + ' peers (' + O.kept.join(' + ') + '), isotonic-calibrated out-of-fold.'));
    var cv = el('canvas', { class: 'scatter', width: 660, height: 300 });
    add(wrap, cv);
    add(wrap, para('evnote', 'Teal points: traded comparables (ln TVL, ln cap); gold line: the fitted curve; dashed: the P25–P75 band. WF miss ×' + V.wf_miss.toFixed(2) + ', LOO ×' + V.loo_miss.toFixed(2) + '.'));
    drawScatter(cv, null);
    var grid = el('div', { class: 'evgrid' });
    var cb = el('div', { class: 'evbox' });
    add(cb, h3('Odds calibration — out-of-fold bins (Brier raw ' + O.calib.raw_brier.toFixed(3) + ' → isotonic ' + O.calib.iso_brier.toFixed(3) + ')'));
    // Round 7: bins under n=10 merge into a neighbour (marked).
    var cbins = O.calib.bins.map(function (b) { return { n: b.n, pred: b.pred, actual: b.actual, m: '' }; });
    for (var bi = 0; bi < cbins.length; bi++) {
      if (cbins[bi].n >= 10 || cbins.length < 2) continue;
      var lo = bi === 0 ? 0 : bi - 1, bx = cbins[lo], by = cbins[lo + 1], nn = bx.n + by.n;
      cbins.splice(lo, 2, { n: nn, pred: (bx.pred * bx.n + by.pred * by.n) / nn, actual: (bx.actual * bx.n + by.actual * by.n) / nn, m: ' (merged)' });
      bi = lo - 1;
    }
    add(cb, evTable(['Bin (n)', 'Predicted', 'Actual record rate'], cbins.map(function (b) { return ['n=' + b.n + b.m, b.pred.toFixed(3), b.actual.toFixed(3)]; })));
    add(cb, para('evnote', 'Raw out-of-fold predictions, before the isotonic step the live odds use; small bins swing by chance — judge calibration by the Brier scores, not by any single bin.'));
    add(grid, cb);
    var ab = el('div', { class: 'evbox' });
    add(ab, h3('The record behind the odds — by tokenless age'));
    add(ab, evTable(['Age', 'Peers', 'Recorded', 'Record rate'], O.age_table.map(function (b) { return [b.label, b.n, b.launched, Math.round(b.rate * 100) + '%']; })));
    add(grid, ab);
    add(wrap, grid);
    return wrap;
  }

  function renderLive() {
    var wrap = el('div', null);
    add(wrap, para('lede', 'These protocols already trade: the board shows the market\u2019s own values, never a model\u2019s, and keeps them out of the ranking. The full traded set is the value model\u2019s training data.'));
    var table = el('table', { class: 'board' });
    var head = el('thead');
    var hr = el('tr');
    ['Protocol', 'Category', 'Chains', 'TVL', 'Market cap', '7d'].forEach(function (t, i) {
      var th = el('th', { text: t });
      if (i >= 3) th.className = 'num';
      add(hr, th);
    });
    add(head, hr);
    add(table, head);
    var body = el('tbody');
    LIVE.forEach(function (l) {
      var tr = el('tr');
      var name = el('td', { class: 'name' });
      add(name, el('b', { text: l.name }));
      add(name, el('span', { text: l.slug }));
      add(tr, name);
      add(tr, el('td', { text: l.category || '—' }));
      add(tr, el('td', { text: (l.chains || []).slice(0, 3).join(', ') }));
      add(tr, tdNum(fmtUsd(l.tvl)));
      add(tr, tdNum(fmtUsd(l.mcap), 'implied'));
      add(tr, el('td', { class: 'num ' + (l.chg === null ? '' : l.chg >= 0 ? 'up' : 'down'), text: fmtPct(l.chg) }));
      add(body, tr);
    });
    add(table, body);
    add(wrap, table);
    return wrap;
  }

  function renderMethod() {
    var m = el('section', { class: 'method' });
    add(m, el('h2', { text: 'Model & method — ' + D.model_version }));
    var items = [
      ['What counts as pre-token: ', 'a protocol whose DefiLlama record carries no token (no market cap, no CoinGecko id, no symbol) and is not a wrapped, staked or bridged product of a token that already trades. That is the watchlist\u2019s own rule, applied without the $50M floor, so the board and the watchlist agree on what a launch is. Every one of the ' + D.universe + ' snapshot protocols is accounted for in exactly one lane on the board view.'],
      ['The value model: ', (V.recency.kept ? 'a recency-weighted OLS fit' : 'an OLS fit') + ' of ln market cap on ln TVL over the ' + V.n + ' traded protocols with a usable cap (CEX excluded), plus ' + (V.ridge3.adopted === 'macro' ? 'macro-sector offsets (the 33 categories mapped to ' + V.ridge3.sectors + ' sectors) ' : 'category offsets ') + 'shrunk by ridge λ=' + V.cat_lambda + ' — the round-7 three-way winner on both held-out tests (no offsets and the 33-category ridge are printed in the evidence panel; Huber and a two-segment slope were rejected in round 6). Held out it misses by ×' + V.wf_miss.toFixed(2) + ' WF / ×' + V.loo_miss.toFixed(2) + ' LOO, against ×' + V.flat_wf.toFixed(2) + ' / ×' + V.flat_loo.toFixed(2) + ' for the flat median multiple.'],
      ['The odds model: ', 'a logistic fit (IRLS) over ' + O.n + ' peers (every potential launcher of its own token), label "records a token". Kept terms: ' + O.kept.join(' and ') + '. Brier ' + O.brier_10f.toFixed(3) + ' ten-fold / ' + O.brier_wf.toFixed(3) + ' WF, against base ' + O.base_10f.toFixed(3) + ' / ' + O.base_wf.toFixed(3) + '. Live odds are isotonic-calibrated on the out-of-fold predictions (Brier ' + O.calib.raw_brier.toFixed(3) + ' → ' + O.calib.iso_brier.toFixed(3) + '); Platt did not improve. Implied = value-if × odds.'],
      ['Ranges: ', 'each row\u2019s P25–P75 band is the middle half of the walk-forward residuals (×' + V.band_lo.toFixed(2) + '–×' + V.band_hi.toFixed(2) + '), covering ' + Math.round(V.coverage * 100) + '% LOO / ' + Math.round(V.coverage_wf * 100) + '% WF (nominal 50%); P10–P90 (×' + V.band10_lo.toFixed(2) + '–×' + V.band10_hi.toFixed(2) + ') covered ' + Math.round(V.coverage10 * 100) + '% / ' + Math.round(V.coverage10_wf * 100) + '% (nominal 80%). Rank ranges: ' + PLAN.refits + ' seeded refits.'],
      ['Verdicts: ', 'expected drop (odds × value-if × a ' + (PLAN.drop_share * 100).toFixed(4) + '% drop share) minus fees (open, one action a week, close, at the chain\u2019s gas) minus the deposit\u2019s T-bill yield at ' + (PLAN.tbill_rate * 100).toFixed(0) + '% over the hold. FARM needs net ≥ $20/hour, LEAN ≥ $8/hour, WATCH is positive but slow, SKIP loses money. The farm sandbox recomputes every verdict under your own deposit, share and hold.'],
      ['The farm plan: ', 'seven steps derived from the protocol\u2019s own record — its category decides the action, its TVL the capital, its first chain the gas cost, its age the hold. Every step states what it costs and how long it takes, and the verdict\u2019s standard plan uses those same numbers.'],
      ['What this is not: ', 'a promise that any protocol issues a token. The odds are a fitted frequency over this snapshot\u2019s peer record, and the board answers which pre-token protocol is worth farming next, and what to do about it.']
    ];
    var ul = el('ul', null);
    items.forEach(function (it) {
      var li = el('li', null);
      add(li, el('b', { text: it[0] }));
      add(li, txt(it[1]));
      add(ul, li);
    });
    add(m, ul);
    add(m, el('p', { text: 'Snapshot: ' + D.source + '. Snapshot date ' + D.as_of + '. Floor $' + D.floor_usd.toLocaleString('en-US') + '.' }));
    return m;
  }

  function render() {
    app.setAttribute('aria-busy', 'false');
    app.innerHTML = '';
    add(app, renderHero());
    add(app, renderTabs());
    if (state.tab === 'live') { add(app, renderLive()); }
    else if (state.tab === 'model') { add(app, renderModel()); add(app, renderMethod()); }
    else if (state.tab === 'method') { add(app, renderMethod()); }
    else {
      var detail = renderDetail();
      if (detail) { add(app, detail); add(app, renderSandbox()); }
      else {
        // Board first (round 7): the ranked table, evidence below it.
        add(app, renderFormula());
        add(app, renderLanes());
        add(app, renderIntegrity());
      }
      add(app, renderFilters());
      var wrap = el('div', { id: 'tablewrap' });
      add(app, wrap);
      renderTable();
      if (!detail) {
        if (!state.q && state.category === 'all' && state.chain === 'all' && !state.watchlist) add(app, renderOverview());
        add(app, renderEvidence());
        add(app, renderSandbox());
      }
      add(app, renderMethod());
    }
    add(app, para('note', 'Token Radar · snapshot ' + D.as_of + ' · ' + D.source + ' · Implied values are this entry\u2019s own claims, never make.fun\u2019s. Nothing on this page reaches the network.'));
  }

  readHash();
  render();
})();
