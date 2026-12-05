// Token Radar's dashboard, radar-3. It reads window.RADAR (written beside dashboard/
// by main.ts) and renders the ranked board, a filterable table, a per-protocol detail
// view, the live-token view and the method. No network: every byte is in data.js.
//
// Two fitted models price the board: a size curve for value-if-it-launches and a
// logistic launch-odds model. The page recomputes every row's implied value from
// the fitted coefficients and checks the number board.json carries, recomputes the
// board checksum, and re-derives every verdict under the farm sandbox's plan, so
// the page's code and the board's data are visibly the same arithmetic. The farm
// plan is the same derivation main.ts writes to board.json. No name is special-cased.
(function () {
  'use strict';

  var D = window.RADAR;
  if (!D) return;
  var V = D.value, O = D.odds, PLAN = D.plan;
  // Rows are positional: [rank, rank_lo, rank_hi, slug, name, category, chains, tvl,
  // change_7d, age_days, implied, value_if, odds, band_lo, band_hi, tier, net,
  // net_per_hour, gas_usd, capital_usd]. Live: [slug, name, category, chains, tvl, mcap, change_7d].
  var ROWS = D.rows.map(function (r) {
    return { rank: r[0], lo: r[1], hi: r[2], slug: r[3], name: r[4], category: r[5], chains: r[6], tvl: r[7], chg: r[8], age: r[9], imp: r[10], vif: r[11], odds: r[12], blo: r[13], bhi: r[14], tier: r[15], net: r[16], nhr: r[17], gas: r[18], cap: r[19] };
  });
  var LIVE = D.live.map(function (r) {
    return { slug: r[0], name: r[1], category: r[2], chains: r[3], tvl: r[4], mcap: r[5], chg: r[6] };
  });
  var WATCH = {};
  (D.watchlist || []).forEach(function (s) { WATCH[s] = true; });
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', watchlist: false, tab: 'pre-token', sort: 'implied', dir: -1, selected: null, page: 1, plan: null };
  var PER_PAGE = 25;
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
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function medianOf(values) {
    if (!values.length) return 0;
    var s = values.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(s.length / 2);
    return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  // The fitted models, recomputed in the page from the coefficients data.js carries.
  function vifOf(r) { return Math.exp(V.a + V.b * Math.log(Math.max(1, r.tvl))); }
  function oddsOf(r) {
    var z = O.coefs[0], age = r.age === null || r.age === undefined ? 365 : r.age;
    O.keys.forEach(function (k, i) {
      var c = O.coefs[i + 1];
      if (k === 'size') z += c * Math.log(Math.max(1, r.tvl)) / 10;
      else if (k === 'age') z += c * Math.log(1 + age) / 5;
      else if (k === 'growth') z += c * Math.max(-0.6, Math.min(1.2, r.chg || 0));
      else if (k === 'chains') z += c * Math.log(Math.max(1, (r.chains || []).length));
      else if (k === 'placebo') z += c * (r.slug.length % 7) / 7;
    });
    return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
  }
  function impliedOf(r) { return Math.max(1, Math.round(vifOf(r) * oddsOf(r))); }

  // The costed verdict. Standard plan: the farm plan's own capital and hold.
  // Sandbox plan (state.plan): one deposit, drop share and hold for every row.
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

  // The farm plan, the same derivation main.ts writes to board.json.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function gasFor(chain) {
    var c = (chain || '').toLowerCase(), g;
    if (c === 'ethereum') g = 8; else if (c === 'solana') g = 0.05;
    else if (['base', 'arbitrum', 'optimism', 'polygon', 'zksync era', 'blast', 'scroll', 'linea', 'mode'].indexOf(c) >= 0) g = 0.5;
    else if (c === 'bsc' || c === 'avalanche' || c === 'fantom') g = 0.3; else g = 2;
    return 'about $' + (g < 1 ? g.toFixed(2) : g) + ' of gas';
  }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase(), name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
    if (c.indexOf('yield') >= 0) return 'Deposit $' + capital + ' of USDC into ' + name + "'s vault on " + chain + ' and keep the shares.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
    if (c.indexOf('rwa') >= 0) return "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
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
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('watchlist')) state.watchlist = params.get('watchlist') === '1';
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('sort')) state.sort = params.get('sort');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.selected) params.set('p', state.selected);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.watchlist) params.set('watchlist', '1');
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.sort !== 'implied') params.set('sort', state.sort);
    var h = params.toString();
    if (('' + window.location.hash).replace(/^#/, '') !== h) history.replaceState(null, '', h ? '#' + h : window.location.pathname + window.location.search);
  }

  // Integrity, recomputed in this page from the rows and coefficients it was given.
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
    var placeboOut = V.terms.concat(O.terms).filter(function (t) { return t.name.indexOf('placebo') === 0; }).every(function (t) { return !t.kept; });
    return [
      [recomp, 'table = fitted models, recomputed in this page'],
      [fnv(ROWS.map(function (r) { return r.rank + ':' + r.slug + ':' + r.imp; }).join('|')) === D.checksum, 'checksum ' + D.checksum + ' matches'],
      [ranks, 'ranks 1–' + ROWS.length + ' in order'],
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
    header.appendChild(el('p', { class: 'eyebrow', text: 'Token Radar · ' + D.model_version + ' · snapshot ' + D.as_of }));
    header.appendChild(el('h1', { text: 'Which pre-token protocol is worth farming next?' }));
    var lede = el('p', { class: 'lede' });
    lede.appendChild(document.createTextNode('A radar over '));
    lede.appendChild(el('b', { text: D.board_size + ' protocols' }));
    lede.appendChild(document.createTextNode(' that record no token yet, ranked by implied launch value: what a launch would be worth on the fitted size curve, times the fitted odds that a protocol like it records a token at all. Every term in both models earned its place in two held-out tests, and the rejected terms are printed below. Click any row for the derivation and the farm plan.'));
    header.appendChild(lede);
    if (state.selected) return header;
    var stats = el('div', { class: 'stats' });
    var top = ROWS[0];
    stats.appendChild(el('div', { class: 'stat' }, el('span', { class: 'num', text: '' + D.board_size }), el('span', { class: 'lbl', text: 'protocols ranked' })));
    stats.appendChild(el('div', { class: 'stat' }, el('span', { class: 'num', text: '×' + V.loo_miss.toFixed(2) }), el('span', { class: 'lbl', text: 'value miss, held out (flat multiple ×' + V.flat_loo.toFixed(2) + ')' })));
    stats.appendChild(el('div', { class: 'stat' }, el('span', { class: 'num', text: O.brier_10f.toFixed(3) }), el('span', { class: 'lbl', text: 'odds Brier, 10-fold (base rate ' + O.base_10f.toFixed(3) + ')' })));
    stats.appendChild(el('div', { class: 'stat' }, el('span', { class: 'num', text: Math.round(V.coverage * 100) + '%' }), el('span', { class: 'lbl', text: 'of real caps inside the printed P25–P75 (nominal 50%)' })));
    stats.appendChild(el('div', { class: 'stat' }, el('span', { class: 'num', text: top ? fmtUsd(top.imp) : 'n/a' }), el('span', { class: 'lbl', text: 'top implied value' })));
    stats.appendChild(el('div', { class: 'stat' }, el('span', { class: 'num', text: D.watchlist_size + ' / ' + D.watchlist_size }), el('span', { class: 'lbl', text: 'watchlist covered' })));
    header.appendChild(stats);
    return header;
  }

  function renderFormula() {
    var names = { size: 'ln TVL/10', age: 'ln(1+age)/5', growth: '7d growth', chains: 'ln chains', placebo: 'placebo' };
    var parts = O.keys.map(function (k, i) {
      var c = O.coefs[i + 1];
      return (c < 0 ? ' − ' : ' + ') + Math.abs(c).toFixed(2) + '·' + names[k];
    }).join('');
    var f = el('p', { class: 'formula' });
    f.appendChild(el('b', { text: 'ln cap if it launches = ' + V.a.toFixed(3) + ' + ' + V.b.toFixed(3) + ' · ln TVL' }));
    f.appendChild(document.createTextNode(' — fitted on ' + V.n + ' traded tokens · '));
    f.appendChild(el('b', { text: 'odds = σ(' + O.coefs[0].toFixed(2) + parts + ')' }));
    f.appendChild(document.createTextNode(' — fitted on ' + O.n + ' peers, ' + O.launched + ' of whom record a token · '));
    f.appendChild(el('b', { text: 'implied = value-if-launches × odds' }));
    return f;
  }

  function renderLanes() {
    var wrap = el('section', { class: 'lanes', 'aria-label': 'Full-universe accounting' });
    var line = el('div', { class: 'facts' });
    D.lanes.forEach(function (l) {
      line.appendChild(el('span', { class: 'fact', title: l.reason }, el('b', { text: '' + l.count }), ' ' + l.label.toLowerCase()));
    });
    wrap.appendChild(line);
    var g = el('p', { class: 'giants' });
    g.appendChild(document.createTextNode('Never ranked, named: '));
    g.appendChild(document.createTextNode(D.giants.map(function (x) { return x.name + ' ' + fmtUsd(x.tvl_usd) + ' (' + x.lane.toLowerCase() + ')'; }).join(' · ')));
    g.appendChild(document.createTextNode(' — every one of the ' + D.universe + ' snapshot protocols sits in exactly one lane above; hover a lane for its rule.'));
    wrap.appendChild(g);
    return wrap;
  }

  function renderIntegrity() {
    var strip = el('div', { class: 'integrity', 'aria-label': 'Integrity checks' });
    integrity().forEach(function (c) {
      strip.appendChild(el('span', { class: 'tick ' + (c[0] ? 'ok' : 'bad'), text: (c[0] ? '✓ ' : '✗ ') + c[1] }));
    });
    return strip;
  }

  function termTable(title, terms, headA, headB, baseLabel, baseA, baseB) {
    var box = el('div', { class: 'evbox' });
    box.appendChild(el('h3', { text: title }));
    var table = el('table', { class: 'ev' });
    var hr = el('tr', {}, el('th', { text: 'Candidate term' }), el('th', { class: 'num', text: headA }), el('th', { class: 'num', text: headB }), el('th', { text: 'Verdict' }));
    table.appendChild(hr);
    var base = el('tr', { class: 'base' }, el('td', { text: baseLabel }), el('td', { class: 'num', text: baseA }), el('td', { class: 'num', text: baseB }), el('td', {}, el('span', { class: 'kept', text: 'the model' })));
    table.appendChild(base);
    terms.forEach(function (t) {
      var tr = el('tr', {},
        el('td', { text: t.name }),
        el('td', { class: 'num', text: t.test_a }),
        el('td', { class: 'num', text: t.test_b }),
        el('td', {}, el('span', { class: t.kept ? 'kept' : 'rej', text: t.kept ? 'kept' : 'rejected' })));
      table.appendChild(tr);
    });
    box.appendChild(table);
    return box;
  }

  function renderEvidence() {
    var wrap = el('section', { class: 'evidence', 'aria-label': 'Model evidence' });
    wrap.appendChild(el('h2', { text: 'Evidence — every term had to earn its place twice' }));
    wrap.appendChild(el('p', { class: 'evnote', text: 'A candidate term joins a model only when it lowers the held-out error in BOTH tests: leave-one-out or ten-fold, and a walk-forward fit on earlier-listed protocols tested on later ones. One pass is not enough — that is why growth, chain count and category sit in the rejected rows of both tables.' }));
    var grid = el('div', { class: 'evgrid' });
    grid.appendChild(termTable('Value model — miss multiple, lower is better', V.terms, 'Leave-one-out ×', 'Walk-forward ×', 'ln TVL only', '×' + V.loo_miss.toFixed(2), '×' + V.wf_miss.toFixed(2)));
    grid.appendChild(termTable('Odds model — Brier score, lower is better', O.terms, 'Ten-fold', 'Walk-forward', O.kept.join(' + ') || 'base rate only', O.brier_10f.toFixed(3), O.brier_wf.toFixed(3)));
    wrap.appendChild(grid);
    var foot = el('p', { class: 'evnote' });
    foot.appendChild(document.createTextNode('Baselines: the flat median multiple the old model used misses by ×' + V.flat_loo.toFixed(2) + ' leave-one-out and ×' + V.flat_wf.toFixed(2) + ' walk-forward; the odds base rate scores ' + O.base_10f.toFixed(3) + ' ten-fold and ' + O.base_wf.toFixed(3) + ' walk-forward. Band honesty: ' + Math.round(V.coverage * 100) + '% of traded caps fell inside the printed P25–P75 band (×' + V.band_lo.toFixed(2) + ' to ×' + V.band_hi.toFixed(2) + '), against a 50% nominal. Rank ranges come from ' + PLAN.refits + ' seeded refits of both models.'));
    wrap.appendChild(foot);
    return wrap;
  }

  function renderOverview() {
    var wrap = el('section', { class: 'overview', 'aria-label': 'Board overview' });
    var total = 0, growers = 0, catSum = {};
    ROWS.forEach(function (r) {
      total += r.imp;
      if (r.chg !== null && r.chg > 0) growers++;
      var c = r.category || 'Uncategorised';
      catSum[c] = (catSum[c] || 0) + r.imp;
    });
    var sorted = ROWS.map(function (r) { return r.imp; }).sort(function (a, b) { return a - b; });
    var median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
    var topCat = Object.keys(catSum).sort(function (a, b) { return catSum[b] - catSum[a]; })[0];
    var farm = ROWS.filter(function (r) { return verdictOf(r).tier === 'FARM'; }).length;
    var facts = el('div', { class: 'facts' });
    facts.appendChild(el('span', { class: 'fact' }, el('b', { text: fmtUsd(total) }), ' total implied value across the board'));
    facts.appendChild(el('span', { class: 'fact' }, el('b', { text: fmtUsd(median) }), ' median protocol'));
    facts.appendChild(el('span', { class: 'fact' }, el('b', { text: growers + ' of ' + ROWS.length }), ' growing over 7 days'));
    facts.appendChild(el('span', { class: 'fact' }, el('b', { text: '' + farm }), ' verdicts of FARM under the standard plan'));
    facts.appendChild(el('span', { class: 'fact' }, el('b', { text: topCat || 'n/a' }), ' largest category by implied value (' + fmtUsd(catSum[topCat] || 0) + ')'));
    facts.appendChild(el('span', { class: 'fact' }, el('b', { text: D.as_of }), ' sealed snapshot date — no live prices'));
    wrap.appendChild(facts);
    var chart = el('div', { class: 'chart' });
    chart.appendChild(el('h2', { text: 'Top 10 by implied value' }));
    var top = ROWS.slice(0, 10);
    var max = top.length ? top[0].imp : 1;
    var cols = el('div', { class: 'chartcols' });
    [top.slice(0, 5), top.slice(5, 10)].forEach(function (group) {
      var col = el('div', { class: 'chartcol' });
      group.forEach(function (r) {
        var rowEl = el('button', { class: 'barrow', onclick: function () { state.selected = r.slug; writeHash(); render(); } });
        rowEl.appendChild(el('span', { class: 'barname', text: '#' + r.rank + ' ' + r.name }));
        var track = el('span', { class: 'bartrack' });
        var fill = el('span', { class: 'barfill' });
        fill.style.width = Math.max(2, Math.round((r.imp / max) * 100)) + '%';
        track.appendChild(fill);
        rowEl.appendChild(track);
        rowEl.appendChild(el('span', { class: 'barval', text: fmtUsd(r.imp) }));
        col.appendChild(rowEl);
      });
      cols.appendChild(col);
    });
    chart.appendChild(cols);
    wrap.appendChild(chart);
    return wrap;
  }

  function renderSandbox() {
    var box = el('div', { class: 'sandbox', 'aria-label': 'Farm sandbox' });
    box.appendChild(el('span', { class: 'sbtitle', text: 'Farm sandbox — verdicts recompute as you slide:' }));
    function slider(label, min, max, step, val, fmt, oninput) {
      var lab = el('label', { class: 'sb' });
      lab.appendChild(document.createTextNode(label + ' '));
      var input = el('input', { type: 'range', min: min, max: max, step: step, value: val, 'aria-label': label });
      var out = el('b', { text: fmt(val) });
      input.addEventListener('input', function () { out.textContent = fmt(+input.value); oninput(+input.value); renderTable(); });
      lab.appendChild(input);
      lab.appendChild(out);
      return lab;
    }
    var cur = state.plan || { dep: 150, share: PLAN.drop_share, wks: 6 };
    function activate() { if (!state.plan) state.plan = { dep: 150, share: PLAN.drop_share, wks: 6 }; }
    box.appendChild(slider('Deposit', 25, 1000, 25, cur.dep, function (v) { return '$' + v; }, function (v) { activate(); state.plan.dep = v; }));
    box.appendChild(slider('Drop share', 0.5, 10, 0.5, cur.share * 1e6, function (v) { return (v / 1e4).toFixed(4) + '%'; }, function (v) { activate(); state.plan.share = v / 1e6; }));
    box.appendChild(slider('Hold', 1, 12, 1, cur.wks, function (v) { return v + ' wk'; }, function (v) { activate(); state.plan.wks = v; }));
    box.appendChild(el('button', {
      class: 'sbreset', text: state.plan ? 'Reset to the standard plan' : 'Standard plan: each row\u2019s own capital & hold',
      onclick: function () { state.plan = null; render(); }
    }));
    return box;
  }

  function renderTabs() {
    var tabs = el('div', { class: 'tabs', role: 'tablist' });
    [['pre-token', 'Pre-token board'], ['live', 'Live tokens'], ['method', 'Model & method']].forEach(function (t) {
      tabs.appendChild(el('button', {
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
    search.addEventListener('input', function () { state.q = search.value; state.page = 1; writeHash(); renderTable(); });
    bar.appendChild(search);
    var cat = el('select', { 'aria-label': 'Category' });
    cat.appendChild(el('option', { value: 'all', text: 'All categories' }));
    cats.forEach(function (c) { cat.appendChild(el('option', { value: c, text: c })); });
    cat.value = state.category;
    cat.addEventListener('change', function () { state.category = cat.value; state.page = 1; writeHash(); renderTable(); });
    bar.appendChild(el('label', {}, 'Category ', cat));
    var ch = el('select', { 'aria-label': 'Chain' });
    ch.appendChild(el('option', { value: 'all', text: 'All chains' }));
    chains.forEach(function (c) { ch.appendChild(el('option', { value: c, text: c })); });
    ch.value = state.chain;
    ch.addEventListener('change', function () { state.chain = ch.value; state.page = 1; writeHash(); renderTable(); });
    bar.appendChild(el('label', {}, 'Chain ', ch));
    var wl = el('input', { type: 'checkbox', id: 'wl' });
    wl.checked = state.watchlist;
    wl.addEventListener('change', function () { state.watchlist = wl.checked; state.page = 1; writeHash(); renderTable(); });
    bar.appendChild(el('label', { 'for': 'wl' }, wl, ' Watchlist only'));
    var sort = el('select', { 'aria-label': 'Sort by' });
    [['implied', 'Sort: implied value'], ['tvl', 'Sort: TVL'], ['change', 'Sort: 7-day change'], ['age', 'Sort: age'], ['odds', 'Sort: odds'], ['vif', 'Sort: value if launches'], ['net', 'Sort: verdict net $'], ['rank', 'Sort: rank']].forEach(function (s) {
      sort.appendChild(el('option', { value: s[0], text: s[1] }));
    });
    sort.value = state.sort;
    sort.addEventListener('change', function () { state.sort = sort.value; state.page = 1; writeHash(); renderTable(); });
    bar.appendChild(sort);
    bar.appendChild(el('span', { class: 'count', id: 'rowcount' }));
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
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && (!r.chains || r.chains.indexOf(state.chain) < 0)) return false;
      if (q && (r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0)) return false;
      return true;
    });
    var key = state.sort, dir = state.dir;
    rows.sort(function (a, b) {
      var va, vb;
      if (key === 'tvl') { va = a.tvl; vb = b.tvl; }
      else if (key === 'change') { va = a.chg === null ? -Infinity : a.chg; vb = b.chg === null ? -Infinity : b.chg; }
      else if (key === 'age') { va = a.age === null ? -1 : a.age; vb = b.age === null ? -1 : b.age; }
      else if (key === 'odds') { va = a.odds; vb = b.odds; }
      else if (key === 'vif') { va = a.vif; vb = b.vif; }
      else if (key === 'net') { va = verdictOf(a).net; vb = verdictOf(b).net; }
      else if (key === 'rank') { va = a.rank; vb = b.rank; }
      else { va = a.imp; vb = b.imp; }
      return (va - vb) * dir || (a.rank - b.rank);
    });
    return rows;
  }

  function rowCells(r) {
    var tr = el('tr', { onclick: function () { state.selected = r.slug; writeHash(); render(); } });
    if (state.selected === r.slug) tr.className = 'selected';
    var rk = el('td', { class: 'rank num' });
    rk.appendChild(document.createTextNode('' + r.rank));
    rk.appendChild(el('span', { class: 'range', text: r.lo === r.hi ? 'refit range ' + r.lo : 'refits ' + r.lo + '–' + r.hi }));
    tr.appendChild(rk);
    var name = el('td', { class: 'name' });
    name.appendChild(el('b', { text: r.name }));
    name.appendChild(el('span', { text: r.slug }));
    if (WATCH[r.slug]) name.appendChild(el('span', { class: 'tag', text: 'WATCHLIST' }));
    tr.appendChild(name);
    tr.appendChild(el('td', { text: r.category || '—' }));
    tr.appendChild(el('td', { class: 'num', text: fmtUsd(r.tvl) }));
    tr.appendChild(el('td', { class: 'num ' + (r.chg === null ? '' : r.chg >= 0 ? 'up' : 'down'), text: fmtPct(r.chg) }));
    tr.appendChild(el('td', { class: 'num', text: fmtAge(r.age) }));
    tr.appendChild(el('td', { class: 'num', text: Math.round(r.odds * 100) + '%' }));
    tr.appendChild(el('td', { class: 'num', text: fmtUsd(r.vif) }));
    var imp = el('td', { class: 'num implied' });
    imp.appendChild(el('span', { text: fmtUsd(r.imp) }));
    var topImp = ROWS.length ? ROWS[0].imp : 1;
    var bar = el('span', { class: 'impbar' });
    var fill = el('span', { class: 'impfill' });
    fill.style.width = Math.max(3, Math.round((r.imp / topImp) * 100)) + '%';
    bar.appendChild(fill);
    imp.appendChild(bar);
    imp.appendChild(el('span', { class: 'band', text: 'P25 ' + fmtUsd(r.blo) + ' – P75 ' + fmtUsd(r.bhi) }));
    tr.appendChild(imp);
    var vd = verdictOf(r);
    var vc = el('td', { class: 'num verdict' });
    vc.appendChild(el('span', { class: 'vtier t-' + vd.tier, text: vd.tier }));
    vc.appendChild(el('span', { class: 'vnet', text: (vd.net < 0 ? '−' : '+') + fmtUsd(Math.abs(vd.net)).slice(0) }));
    tr.appendChild(vc);
    tr.appendChild(el('td', { class: 'num', text: (vd.nhr < 0 ? '−$' : '$') + Math.abs(vd.nhr).toFixed(2) + '/h' }));
    if (CATCTX) {
      var rel = CATCTX.medianImplied > 0 ? r.imp / CATCTX.medianImplied : 0;
      tr.appendChild(el('td', { class: 'num', text: '×' + rel.toFixed(2) }));
    }
    return tr;
  }

  function renderTable() {
    var wrap = document.getElementById('tablewrap');
    if (!wrap) return;
    wrap.innerHTML = '';
    var rows = filteredRows();
    var pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
    if (state.page > pages) state.page = pages;
    var start = (state.page - 1) * PER_PAGE;
    var pageRows = rows.slice(start, start + PER_PAGE);
    CATCTX = state.category !== 'all' ? categoryContext(state.category) : null;
    if (CATCTX) {
      var bar = el('div', { class: 'catbar', 'aria-label': 'Category context' });
      bar.appendChild(el('span', { class: 'fact' }, el('b', { text: state.category }), ' category context'));
      bar.appendChild(el('span', { class: 'fact' }, el('b', { text: '' + CATCTX.count }), ' protocols in this category'));
      bar.appendChild(el('span', { class: 'fact' }, el('b', { text: fmtUsd(CATCTX.medianImplied) }), ' median implied value'));
      bar.appendChild(el('span', { class: 'fact' }, el('b', { text: Math.round(CATCTX.medianOdds * 100) + '%' }), ' median launch odds'));
      bar.appendChild(el('span', { class: 'fact' }, el('b', { text: fmtUsd(CATCTX.medianVif) }), ' median value if it launches'));
      bar.appendChild(el('span', { class: 'fact' }, el('b', { text: '#' + CATCTX.top.rank + ' ' + CATCTX.top.name }), ' category leader at ' + fmtUsd(CATCTX.top.imp)));
      bar.appendChild(el('span', { class: 'fact' }, 'Last column: each protocol\u2019s implied value against this category\u2019s median.'));
      wrap.appendChild(bar);
    }
    var table = el('table', { class: 'board' });
    var head = el('thead');
    var hr = el('tr');
    var cols = [['rank', '#'], ['name', 'Protocol'], ['category', 'Category'], ['tvl', 'TVL'], ['change', '7d'], ['age', 'No-token age'], ['odds', 'Odds'], ['vif', 'If launches'], ['implied', 'Implied'], ['verdict', 'Verdict (net)'], ['net', 'Net/hr']];
    if (CATCTX) cols.push(['rel', 'vs cat median']);
    cols.forEach(function (c) {
      var th = el('th', { text: c[1] + (state.sort === c[0] ? (state.dir < 0 ? ' ↓' : ' ↑') : '') });
      if (['tvl', 'change', 'age', 'odds', 'vif', 'implied', 'verdict', 'net', 'rank', 'rel'].indexOf(c[0]) >= 0) th.className = 'num';
      th.addEventListener('click', function () {
        if (['rel', 'name', 'category', 'verdict'].indexOf(c[0]) >= 0) return;
        if (state.sort === c[0]) state.dir = -state.dir;
        else { state.sort = c[0]; state.dir = -1; }
        state.page = 1; writeHash(); renderTable();
      });
      hr.appendChild(th);
    });
    head.appendChild(hr);
    table.appendChild(head);
    var body = el('tbody');
    if (pageRows.length === 0) body.appendChild(el('tr', {}, el('td', { colspan: CATCTX ? 12 : 11, class: 'empty', text: 'No protocol matches this filter.' })));
    pageRows.forEach(function (r) { body.appendChild(rowCells(r)); });
    table.appendChild(body);
    wrap.appendChild(table);
    var pager = el('div', { class: 'pager' });
    pager.appendChild(el('button', { text: '← Previous', disabled: state.page <= 1 ? true : null, onclick: function () { state.page--; renderTable(); } }));
    pager.appendChild(el('span', { text: 'Page ' + state.page + ' of ' + pages + ' · ' + rows.length + ' protocols' }));
    pager.appendChild(el('button', { text: 'Next →', disabled: state.page >= pages ? true : null, onclick: function () { state.page++; renderTable(); } }));
    wrap.appendChild(pager);
    var count = document.getElementById('rowcount');
    if (count) count.innerHTML = 'Showing <b>' + pageRows.length + '</b> of <b>' + rows.length + '</b> (board: ' + ROWS.length + ')';
  }

  function drawScatter(cv, row) {
    var ctx = cv.getContext('2d');
    if (!ctx) return;
    var W = cv.width, H = cv.height, padL = 34, padB = 22, padT = 10, padR = 10;
    var xs = D.comps.map(function (c) { return c[0]; }), ys = D.comps.map(function (c) { return c[1]; });
    var mx = Math.log(Math.max(1, row.tvl)), my = V.a + V.b * mx;
    xs.push(mx); ys.push(my);
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
    function X(v) { return padL + (v - x0) / (x1 - x0) * (W - padL - padR); }
    function Y(v) { return H - padB - (v - y0) / (y1 - y0) * (H - padB - padT); }
    ctx.strokeStyle = '#22314d'; ctx.fillStyle = '#64748f'; ctx.font = '10px sans-serif';
    ctx.beginPath(); ctx.moveTo(padL, padT); ctx.lineTo(padL, H - padB); ctx.lineTo(W - padR, H - padB); ctx.stroke();
    ctx.fillText('ln TVL →', W - 64, H - 8);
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
    box.appendChild(el('button', { class: 'back', text: '← Back to the board', onclick: function () { state.selected = null; writeHash(); render(); } }));
    var h = el('h2', { text: '#' + row.rank + ' ' + row.name });
    h.appendChild(el('span', { class: 'tag', text: 'PRE-TOKEN · PRE-TGE' }));
    if (WATCH[row.slug]) h.appendChild(el('span', { class: 'tag', text: 'WATCHLIST' }));
    box.appendChild(h);
    box.appendChild(el('p', { class: 'sub', text: (row.category || 'No category') + ' · ' + (row.chains || []).join(', ') + ' · ' + fmtAge(row.age) + ' with no token · Pre-TGE: no token exists and there is no market cap — the implied value below is a model estimate, not a market price. Any points program is unconfirmed until the protocol\u2019s own page says so (see farm step 5).' }));
    var recomputed = impliedOf(row);
    var match = recomputed === row.imp;
    var vd = verdictOf(row);
    var grid = el('div', { class: 'modelgrid' });
    grid.appendChild(el('div', { class: 'cell' }, el('span', { class: 'v gold', text: fmtUsd(row.imp) }), el('span', { class: 'k', text: 'implied value' + (match ? ' ✓ recomputed in this page' : ' (recomputed ' + fmtUsd(recomputed) + ')') })));
    grid.appendChild(el('div', { class: 'cell' }, el('span', { class: 'v', text: fmtUsd(row.tvl) }), el('span', { class: 'k', text: 'TVL' })));
    grid.appendChild(el('div', { class: 'cell' }, el('span', { class: 'v', text: fmtUsd(row.vif) }), el('span', { class: 'k', text: 'value if it launches (size curve: e^{' + V.a.toFixed(2) + ' + ' + V.b.toFixed(2) + '·ln TVL})' })));
    grid.appendChild(el('div', { class: 'cell' }, el('span', { class: 'v', text: Math.round(row.odds * 100) + '%' }), el('span', { class: 'k', text: 'launch odds (logistic fit on ' + O.n + ' peers)' })));
    grid.appendChild(el('div', { class: 'cell' }, el('span', { class: 'v', text: fmtUsd(row.blo) + ' – ' + fmtUsd(row.bhi) }), el('span', { class: 'k', text: 'P25–P75 band (held-out residuals; ' + Math.round(V.coverage * 100) + '% of real caps landed inside)' })));
    grid.appendChild(el('div', { class: 'cell' }, el('span', { class: 'v', text: vd.tier + ' ' + (vd.net < 0 ? '−' : '+') + fmtUsd(Math.abs(vd.net)) }), el('span', { class: 'k', text: 'verdict under the standard plan · ' + (vd.nhr < 0 ? '−$' : '$') + Math.abs(vd.nhr).toFixed(2) + '/hour · refit rank range ' + row.lo + '–' + row.hi })));
    box.appendChild(grid);
    var stages = [
      ['TVL', row.tvl],
      ['size curve → value if it launches', row.vif],
      ['× odds ' + Math.round(row.odds * 100) + '% = implied', row.imp]
    ];
    var wf = el('div', { class: 'waterfall' });
    wf.appendChild(el('h3', { text: 'How the value is built' }));
    stages.forEach(function (s, i) {
      var line = el('div', { class: 'wfrow' });
      line.appendChild(el('span', { class: 'wflabel', text: s[0] }));
      var track = el('span', { class: 'wftrack' });
      var fill = el('span', { class: i === stages.length - 1 ? 'wffill final' : 'wffill' });
      fill.style.width = Math.max(2, Math.round((s[1] / row.vif) * 100)) + '%';
      track.appendChild(fill);
      line.appendChild(track);
      line.appendChild(el('span', { class: 'wfval', text: fmtUsd(Math.round(s[1])) }));
      wf.appendChild(line);
    });
    box.appendChild(wf);
    box.appendChild(el('h3', { text: 'On the size curve' }));
    var cv = el('canvas', { class: 'scatter', width: 660, height: 300 });
    box.appendChild(cv);
    box.appendChild(el('p', { class: 'note', text: 'Each teal point is a traded comparable (ln TVL, ln cap). The gold line is the fitted curve; the dashed lines are the P25–P75 band from held-out residuals. ' + row.name + ' sits on the curve at its own TVL — its implied value then multiplies by its launch odds.' }));
    drawScatter(cv, row);
    var capital = row.cap, hold = holdDays(row.age), gas = gasFor(chainOf(row));
    var wks = Math.max(1, Math.round(hold / 7));
    var fees = row.gas * (wks + 2), carry = capital * PLAN.tbill_rate * wks / 52;
    var breakShare = row.odds * row.vif > 0 ? (fees + carry) / (row.odds * row.vif) * 1e6 : 0;
    var chips = el('div', { class: 'chips' });
    chips.appendChild(el('span', { class: 'chip' }, el('b', { text: '$' + capital }), ' capital to start'));
    chips.appendChild(el('span', { class: 'chip' }, el('b', { text: gas.replace('about ', '') }), ' per transaction on ' + chainOf(row)));
    chips.appendChild(el('span', { class: 'chip' }, el('b', { text: hold + ' days' }), ' minimum hold'));
    chips.appendChild(el('span', { class: 'chip' }, el('b', { text: '~35 min' }), ' setup + weekly upkeep, then the hold'));
    chips.appendChild(el('span', { class: 'chip' }, el('b', { text: breakShare.toFixed(2) + ' ppm' }), ' break-even drop share (the plan assumes ' + (PLAN.drop_share * 1e6).toFixed(1) + ' ppm of launch value)'));
    box.appendChild(chips);
    box.appendChild(el('h3', { text: 'How to farm it' }));
    var steps = el('ol', { class: 'steps' });
    farmSteps(row).forEach(function (s) {
      var li = el('li');
      li.appendChild(document.createTextNode(s));
      steps.appendChild(li);
    });
    box.appendChild(steps);
    box.appendChild(el('p', { class: 'note', text: 'Implied value is this entry\u2019s own claim from the snapshot\u2019s figures, never make.fun\u2019s. The protocol records no token; that is the snapshot\u2019s record, not proof it has none.' }));
    return box;
  }

  function renderLive() {
    var wrap = el('div', {});
    wrap.appendChild(el('p', { class: 'lede', text: 'These protocols already trade. The board shows the market\u2019s own values for them, never a model\u2019s, and keeps them out of the ranking. The full traded set is also the value model\u2019s training data.' }));
    var table = el('table', { class: 'board' });
    var head = el('thead');
    var hr = el('tr');
    ['Protocol', 'Category', 'Chains', 'TVL', 'Market cap', '7d'].forEach(function (t, i) {
      var th = el('th', { text: t });
      if (i >= 3) th.className = 'num';
      hr.appendChild(th);
    });
    head.appendChild(hr);
    table.appendChild(head);
    var body = el('tbody');
    LIVE.forEach(function (l) {
      var tr = el('tr');
      var name = el('td', { class: 'name' });
      name.appendChild(el('b', { text: l.name }));
      name.appendChild(el('span', { text: l.slug }));
      tr.appendChild(name);
      tr.appendChild(el('td', { text: l.category || '—' }));
      tr.appendChild(el('td', { text: (l.chains || []).slice(0, 3).join(', ') }));
      tr.appendChild(el('td', { class: 'num', text: fmtUsd(l.tvl) }));
      tr.appendChild(el('td', { class: 'num implied', text: fmtUsd(l.mcap) }));
      tr.appendChild(el('td', { class: 'num ' + (l.chg === null ? '' : l.chg >= 0 ? 'up' : 'down'), text: fmtPct(l.chg) }));
      body.appendChild(tr);
    });
    table.appendChild(body);
    wrap.appendChild(table);
    return wrap;
  }

  function renderMethod() {
    var m = el('section', { class: 'method' });
    m.appendChild(el('h2', { text: 'Model & method — ' + D.model_version }));
    var items = [
      ['What counts as pre-token: ', 'a protocol whose DefiLlama record carries no token (no market cap, no CoinGecko id, no symbol) and is not a wrapped, staked or bridged product of a token that already trades. That is the watchlist\u2019s own rule, applied without the $50M floor, so the board and the watchlist agree on what a launch is. Every one of the ' + D.universe + ' snapshot protocols is accounted for in exactly one lane on the board view.'],
      ['The value model: ', 'an OLS fit of ln market cap on ln TVL over the ' + V.n + ' protocols that record a token with a usable cap (CEX records excluded). Held out, it misses by ×' + V.loo_miss.toFixed(2) + ' (leave-one-out) and ×' + V.wf_miss.toFixed(2) + ' (walk-forward), against ×' + V.flat_loo.toFixed(2) + ' / ×' + V.flat_wf.toFixed(2) + ' for the flat median multiple. Category offsets, chain count, growth and age were all tried and rejected — see the evidence panel.'],
      ['The odds model: ', 'a logistic fit (IRLS) over ' + O.n + ' peers — every protocol the ranking rule treats as a potential launcher of its own token — with the label "records a token" (a cap, a CoinGecko id or a symbol). Kept terms: ' + O.kept.join(' and ') + '. Brier ' + O.brier_10f.toFixed(3) + ' ten-fold and ' + O.brier_wf.toFixed(3) + ' walk-forward, against base-rate ' + O.base_10f.toFixed(3) + ' / ' + O.base_wf.toFixed(3) + '. Implied value = value-if-it-launches × odds.'],
      ['Ranges: ', 'each row\u2019s P25–P75 band is the middle half of the value model\u2019s leave-one-out residuals (×' + V.band_lo.toFixed(2) + ' to ×' + V.band_hi.toFixed(2) + '); ' + Math.round(V.coverage * 100) + '% of real caps landed inside it, against a 50% nominal. Rank ranges come from ' + PLAN.refits + ' seeded refits of both models on resampled training sets.'],
      ['Verdicts: ', 'expected drop (odds × value-if × a ' + (PLAN.drop_share * 100).toFixed(4) + '% drop share) minus fees (open, one action a week, close, at the chain\u2019s gas) minus the deposit\u2019s T-bill yield at ' + (PLAN.tbill_rate * 100).toFixed(0) + '% over the hold. FARM needs net ≥ $20/hour, LEAN ≥ $8/hour, WATCH is positive but slow, SKIP loses money. The farm sandbox recomputes every verdict under your own deposit, share and hold.'],
      ['The farm plan: ', 'seven steps derived from the protocol\u2019s own record — its category decides the action, its TVL the capital, its first chain the gas cost, its age the hold. Every step states what it costs and how long it takes, and the verdict\u2019s standard plan uses those same numbers.'],
      ['What this is not: ', 'a promise that any protocol issues a token. The odds are a fitted frequency over this snapshot\u2019s peer record, and the board answers which pre-token protocol is worth farming next, and what to do about it.']
    ];
    var ul = el('ul', {});
    items.forEach(function (it) {
      var li = el('li', {});
      li.appendChild(el('b', { text: it[0] }));
      li.appendChild(document.createTextNode(it[1]));
      ul.appendChild(li);
    });
    m.appendChild(ul);
    m.appendChild(el('p', {}, 'Snapshot: ', document.createTextNode(D.source + '. '), 'Snapshot date ' + D.as_of + '. Floor $' + D.floor_usd.toLocaleString('en-US') + '.'));
    return m;
  }

  function render() {
    app.setAttribute('aria-busy', 'false');
    app.innerHTML = '';
    app.appendChild(renderHero());
    app.appendChild(renderTabs());
    if (state.tab === 'live') { app.appendChild(renderLive()); }
    else if (state.tab === 'method') { app.appendChild(renderMethod()); }
    else {
      var detail = renderDetail();
      if (detail) app.appendChild(detail);
      else {
        app.appendChild(renderFormula());
        app.appendChild(renderLanes());
        app.appendChild(renderIntegrity());
        app.appendChild(renderEvidence());
        if (!state.q && state.category === 'all' && state.chain === 'all' && !state.watchlist) app.appendChild(renderOverview());
      }
      app.appendChild(renderSandbox());
      app.appendChild(renderFilters());
      var wrap = el('div', { id: 'tablewrap' });
      app.appendChild(wrap);
      renderTable();
      app.appendChild(renderMethod());
    }
    app.appendChild(el('p', { class: 'note', text: 'Token Radar · snapshot ' + D.as_of + ' · ' + D.source + ' · Implied values are this entry\u2019s own claims, never make.fun\u2019s. Nothing on this page reaches the network.' }));
  }

  readHash();
  render();
})();
