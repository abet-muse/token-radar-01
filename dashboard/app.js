// Token Radar's dashboard, radar-2. It reads window.RADAR (written beside dashboard/
// by main.ts) and renders the ranked board, a filterable table, a per-protocol detail
// view with the model's own inputs and the protocol's farm plan, the live-token view
// and the method. No network: every byte it shows is in data.js.
//
// The page recomputes every row's implied value from the snapshot figures and checks
// the number board.json carries, so the page's code and the board's data are visibly
// the same arithmetic. The farm plan is the same derivation main.ts writes to
// board.json: category, chains, TVL and age decide the action, the capital, the hold
// and every cost and time. No name is special-cased.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  // Rows are positional arrays: [rank, slug, name, category, chains, tvl, change_7d,
  // age_days, implied, multiple]. The page recomputes the growth, maturity and
  // breadth multipliers from these figures, so they are not carried twice.
  // Live rows are [slug, name, category, chains, tvl, mcap, change_7d].
  var ROWS = DATA.rows.map(function (r) {
    return {
      rank: r[0], slug: r[1], name: r[2], category: r[3], chains: r[4], tvl_usd: r[5],
      change_7d: r[6], age_days: r[7], implied_value_usd: r[8], multiple: r[9]
    };
  });
  var LIVE = DATA.live.map(function (r) {
    return { slug: r[0], name: r[1], category: r[2], chains: r[3], tvl_usd: r[4], mcap_usd: r[5], change_7d: r[6] };
  });
  var MODEL = DATA.model;
  // Category context for the filtered view: set by renderTable whenever exactly
  // one category is selected, so each row can be read against its own category.
  var CATCTX = null;
  function medianOf(values) {
    if (!values.length) return 0;
    var s = values.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(s.length / 2);
    return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }
  function categoryContext(cat) {
    var rows = ROWS.filter(function (r) { return r.category === cat; });
    if (!rows.length) return null;
    var boardMults = ROWS.map(function (r) { return r.multiple; });
    return {
      count: rows.length,
      medianImplied: medianOf(rows.map(function (r) { return r.implied_value_usd; })),
      medianMultiple: medianOf(rows.map(function (r) { return r.multiple; })),
      boardMedianMultiple: medianOf(boardMults),
      top: rows.slice().sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd; })[0]
    };
  }
  var WATCH = {};
  (DATA.watchlist || []).forEach(function (s) { WATCH[s] = true; });
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', watchlist: false, tab: 'pre-token', sort: 'implied', dir: -1, selected: null, page: 1 };
  var PER_PAGE = 25;

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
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

  // The model in one function: the page recomputes a row from the snapshot figures.
  function modelOf(row) {
    var growth = Math.min(MODEL.growth_cap, Math.max(MODEL.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * MODEL.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? MODEL.unknown_age_days : row.age_days;
    var maturity = MODEL.maturity_floor + (Math.min(Math.max(age, 0), MODEL.maturity_days) / MODEL.maturity_days) * MODEL.maturity_range;
    var breadth = 1 + Math.min(Math.max((row.chains ? row.chains.length : 1) - 1, 0), MODEL.breadth_max_chains) * MODEL.breadth_per_chain;
    return { growthMult: growthMult, maturityMult: maturity, breadthMult: breadth };
  }
  function impliedOf(row) {
    var m = modelOf(row);
    return Math.max(1, Math.round(row.tvl_usd * row.multiple * m.growthMult * m.maturityMult * m.breadthMult));
  }

  // The farm plan, the same derivation main.ts writes to board.json.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function gasFor(chain) {
    var c = (chain || '').toLowerCase();
    if (c === 'ethereum') return 'about $8 of gas';
    if (c === 'solana') return 'about $0.05 of gas';
    if (c === 'base' || c === 'arbitrum' || c === 'optimism' || c === 'polygon' || c === 'zksync era' || c === 'blast' || c === 'scroll' || c === 'linea' || c === 'mode') return 'about $0.50 of gas';
    if (c === 'bsc' || c === 'avalanche' || c === 'fantom') return 'about $0.30 of gas';
    return 'about $2 of gas';
  }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
    if (c.indexOf('yield aggregator') >= 0 || c.indexOf('yield') >= 0) return 'Deposit $' + capital + ' of USDC into ' + name + "'s vault on " + chain + ' and keep the shares.';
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
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var gas = gasFor(chain);
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'nothing but the wallet', time: '5 minutes' },
      { text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and ' + gas + ' for the first transaction', time: '15 minutes to set up' },
      { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote, and vary the size a little each time.', cost: gas + ' a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: 'Check whether ' + p.name + ' runs a points program, and if it does, open its own points page from the link the protocol publishes and confirm your wallet is on it.', cost: 'no fee to check', time: '10 minutes' },
      { text: "Before you withdraw, confirm the claim link on the protocol's own page or its official announcement, and never pay a fee to claim.", cost: 'no fee to claim, and never pay one', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log, and plan the unwind: the same route back, in the same size, before you close the position.', cost: 'nothing but the log', time: '5 minutes' }
    ].map(stepText);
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

  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    var rows = ROWS.filter(function (r) {
      if (state.watchlist && !WATCH[r.slug]) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && (!r.chains || r.chains.indexOf(state.chain) < 0)) return false;
      if (q && (r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0)) return false;
      return true;
    });
    var key = state.sort;
    var dir = state.dir;
    rows.sort(function (a, b) {
      var va, vb;
      if (key === 'tvl') { va = a.tvl_usd; vb = b.tvl_usd; }
      else if (key === 'change') { va = a.change_7d === null ? -Infinity : a.change_7d; vb = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { va = a.age_days === null ? -1 : a.age_days; vb = b.age_days === null ? -1 : b.age_days; }
      else if (key === 'rank') { va = a.rank; vb = b.rank; }
      else { va = a.implied_value_usd; vb = b.implied_value_usd; }
      return (va - vb) * dir || (a.rank - b.rank);
    });
    return rows;
  }

  function renderHero() {
    var header = el('header', { class: state.selected ? 'hero compact' : 'hero' });
    header.appendChild(el('p', { class: 'eyebrow', text: 'Token Radar · radar-2 · snapshot ' + DATA.as_of }));
    header.appendChild(el('h1', { text: 'Which pre-token protocol is worth farming next?' }));
    var lede = el('p', { class: 'lede' });
    lede.appendChild(document.createTextNode('A radar over '));
    lede.appendChild(el('b', { text: DATA.board_size + ' protocols' }));
    lede.appendChild(document.createTextNode(' that record no token yet, ranked by what a launch would be worth. The value is a comparables model: each protocol\u2019s TVL times the median market-cap / TVL of the live tokens in its own category, then its 7-day growth, its age with no token, and how many chains it runs on. Click any row for the model and the farm plan.'));
    header.appendChild(lede);
    if (state.selected) return header;
    var stats = el('div', { class: 'stats' });
    var top = ROWS[0];
    stats.appendChild(el('div', { class: 'stat' }, el('span', { class: 'num', text: '' + DATA.board_size }), el('span', { class: 'lbl', text: 'protocols ranked' })));
    stats.appendChild(el('div', { class: 'stat' }, el('span', { class: 'num', text: DATA.watchlist_size + ' / ' + DATA.watchlist_size }), el('span', { class: 'lbl', text: 'watchlist covered' })));
    stats.appendChild(el('div', { class: 'stat' }, el('span', { class: 'num', text: '' + DATA.early_size }), el('span', { class: 'lbl', text: 'below the $50M floor' })));
    stats.appendChild(el('div', { class: 'stat' }, el('span', { class: 'num', text: top ? fmtUsd(top.implied_value_usd) : 'n/a' }), el('span', { class: 'lbl', text: 'top implied value' })));
    stats.appendChild(el('div', { class: 'stat' }, el('span', { class: 'num', text: '' + DATA.live_size }), el('span', { class: 'lbl', text: 'live tokens set aside' })));
    header.appendChild(stats);
    return header;
  }

  function renderOverview() {
    var wrap = el('section', { class: 'overview', 'aria-label': 'Board overview' });
    var total = 0, growers = 0, catSum = {};
    ROWS.forEach(function (r) {
      total += r.implied_value_usd;
      if (r.change_7d !== null && r.change_7d > 0) growers++;
      var c = r.category || 'Uncategorised';
      catSum[c] = (catSum[c] || 0) + r.implied_value_usd;
    });
    var sorted = ROWS.map(function (r) { return r.implied_value_usd; }).sort(function (a, b) { return a - b; });
    var median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
    var topCat = Object.keys(catSum).sort(function (a, b) { return catSum[b] - catSum[a]; })[0];
    var facts = el('div', { class: 'facts' });
    facts.appendChild(el('span', { class: 'fact' }, el('b', { text: fmtUsd(total) }), ' total implied value across the board'));
    facts.appendChild(el('span', { class: 'fact' }, el('b', { text: fmtUsd(median) }), ' median protocol'));
    facts.appendChild(el('span', { class: 'fact' }, el('b', { text: growers + ' of ' + ROWS.length }), ' growing over 7 days'));
    facts.appendChild(el('span', { class: 'fact' }, el('b', { text: topCat || 'n/a' }), ' largest category by implied value (' + fmtUsd(catSum[topCat] || 0) + ')'));
    facts.appendChild(el('span', { class: 'fact' }, el('b', { text: DATA.as_of }), ' sealed snapshot date — no live prices'));
    wrap.appendChild(facts);
    var chart = el('div', { class: 'chart' });
    chart.appendChild(el('h2', { text: 'Top 10 by implied value' }));
    var top = ROWS.slice(0, 10);
    var max = top.length ? top[0].implied_value_usd : 1;
    var cols = el('div', { class: 'chartcols' });
    [top.slice(0, 5), top.slice(5, 10)].forEach(function (group) {
      var col = el('div', { class: 'chartcol' });
      group.forEach(function (r) {
        var rowEl = el('button', { class: 'barrow', onclick: function () { state.selected = r.slug; writeHash(); render(); } });
        rowEl.appendChild(el('span', { class: 'barname', text: '#' + r.rank + ' ' + r.name }));
        var track = el('span', { class: 'bartrack' });
        var fill = el('span', { class: 'barfill' });
        fill.style.width = Math.max(2, Math.round((r.implied_value_usd / max) * 100)) + '%';
        track.appendChild(fill);
        rowEl.appendChild(track);
        rowEl.appendChild(el('span', { class: 'barval', text: fmtUsd(r.implied_value_usd) }));
        col.appendChild(rowEl);
      });
      cols.appendChild(col);
    });
    chart.appendChild(cols);
    wrap.appendChild(chart);
    return wrap;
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
    [['implied', 'Sort: implied value'], ['tvl', 'Sort: TVL'], ['change', 'Sort: 7-day change'], ['age', 'Sort: age'], ['rank', 'Sort: rank']].forEach(function (s) {
      sort.appendChild(el('option', { value: s[0], text: s[1] }));
    });
    sort.value = state.sort;
    sort.addEventListener('change', function () { state.sort = sort.value; state.page = 1; writeHash(); renderTable(); });
    bar.appendChild(sort);
    bar.appendChild(el('span', { class: 'count', id: 'rowcount' }));
    return bar;
  }

  function rowCells(r) {
    var tr = el('tr', { onclick: function () { state.selected = r.slug; writeHash(); render(); } });
    if (state.selected === r.slug) tr.className = 'selected';
    tr.appendChild(el('td', { class: 'rank num', text: '' + r.rank }));
    var name = el('td', { class: 'name' });
    name.appendChild(el('b', { text: r.name }));
    name.appendChild(el('span', { text: r.slug }));
    if (WATCH[r.slug]) name.appendChild(el('span', { class: 'tag', text: 'WATCHLIST' }));
    tr.appendChild(name);
    tr.appendChild(el('td', { text: r.category || '—' }));
    tr.appendChild(el('td', { text: (r.chains || []).slice(0, 3).join(', ') + ((r.chains || []).length > 3 ? ' +' + ((r.chains || []).length - 3) : '') }));
    tr.appendChild(el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }));
    var chg = el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'up' : 'down'), text: fmtPct(r.change_7d) });
    tr.appendChild(chg);
    tr.appendChild(el('td', { class: 'num', text: fmtAge(r.age_days) }));
    var imp = el('td', { class: 'num implied' });
    imp.appendChild(el('span', { text: fmtUsd(r.implied_value_usd) }));
    var topImp = ROWS.length ? ROWS[0].implied_value_usd : 1;
    var bar = el('span', { class: 'impbar' });
    var fill = el('span', { class: 'impfill' });
    fill.style.width = Math.max(3, Math.round((r.implied_value_usd / topImp) * 100)) + '%';
    bar.appendChild(fill);
    imp.appendChild(bar);
    tr.appendChild(imp);
    tr.appendChild(el('td', { class: 'num', text: '×' + r.multiple.toFixed(3) }));
    if (CATCTX) {
      var rel = CATCTX.medianImplied > 0 ? r.implied_value_usd / CATCTX.medianImplied : 0;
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
      bar.appendChild(el('span', { class: 'fact' }, el('b', { text: '×' + CATCTX.medianMultiple.toFixed(3) }), ' median multiple (board median ×' + CATCTX.boardMedianMultiple.toFixed(3) + ', so this category prices at ×' + (CATCTX.boardMedianMultiple > 0 ? (CATCTX.medianMultiple / CATCTX.boardMedianMultiple).toFixed(2) : '0.00') + ' of the board)'));
      bar.appendChild(el('span', { class: 'fact' }, el('b', { text: '#' + CATCTX.top.rank + ' ' + CATCTX.top.name }), ' category leader at ' + fmtUsd(CATCTX.top.implied_value_usd)));
      bar.appendChild(el('span', { class: 'fact' }, 'Last column: each protocol\u2019s implied value against this category\u2019s median.'));
      wrap.appendChild(bar);
    }
    var table = el('table', { class: 'board' });
    var head = el('thead');
    var hr = el('tr');
    var cols = [['rank', 'Rank'], ['name', 'Protocol'], ['category', 'Category'], ['chains', 'Chains'], ['tvl', 'TVL'], ['change', '7d'], ['age', 'Age'], ['implied', 'Implied value'], ['multiple', '× multiple']];
    if (CATCTX) cols.push(['rel', 'vs cat median']);
    cols.forEach(function (c) {
      var th = el('th', { text: c[1] + (state.sort === c[0] ? (state.dir < 0 ? ' ↓' : ' ↑') : '') });
      if (c[0] === 'tvl' || c[0] === 'change' || c[0] === 'age' || c[0] === 'implied' || c[0] === 'multiple' || c[0] === 'rank' || c[0] === 'rel') th.className = 'num';
      th.addEventListener('click', function () {
        if (c[0] === 'rel' || c[0] === 'name' || c[0] === 'category' || c[0] === 'chains') return;
        if (state.sort === c[0]) state.dir = -state.dir;
        else { state.sort = c[0]; state.dir = -1; }
        state.page = 1; writeHash(); renderTable();
      });
      hr.appendChild(th);
    });
    head.appendChild(hr);
    table.appendChild(head);
    var body = el('tbody');
    if (pageRows.length === 0) body.appendChild(el('tr', {}, el('td', { colspan: CATCTX ? 10 : 9, class: 'empty', text: 'No protocol matches this filter.' })));
    pageRows.forEach(function (r) { body.appendChild(rowCells(r)); });
    table.appendChild(body);
    wrap.appendChild(table);
    var pager = el('div', { class: 'pager' });
    var prev = el('button', { text: '← Previous', disabled: state.page <= 1 ? true : null, onclick: function () { state.page--; renderTable(); } });
    var next = el('button', { text: 'Next →', disabled: state.page >= pages ? true : null, onclick: function () { state.page++; renderTable(); } });
    pager.appendChild(prev);
    pager.appendChild(el('span', { text: 'Page ' + state.page + ' of ' + pages + ' · ' + rows.length + ' protocols' }));
    pager.appendChild(next);
    wrap.appendChild(pager);
    var count = document.getElementById('rowcount');
    if (count) count.innerHTML = 'Showing <b>' + pageRows.length + '</b> of <b>' + rows.length + '</b> (board: ' + ROWS.length + ')';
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
    box.appendChild(el('p', { class: 'sub', text: (row.category || 'No category') + ' · ' + (row.chains || []).join(', ') + ' · ' + fmtAge(row.age_days) + ' with no token · Pre-TGE: no token exists and there is no market cap — the implied value below is a model estimate from TVL, not a market price. Any points program is unconfirmed until the protocol\u2019s own page says so (see farm step 5).' }));
    var recomputed = impliedOf(row);
    var match = recomputed === row.implied_value_usd;
    var mults = modelOf(row);
    var grid = el('div', { class: 'modelgrid' });
    grid.appendChild(el('div', { class: 'cell' }, el('span', { class: 'v gold', text: fmtUsd(row.implied_value_usd) }), el('span', { class: 'k', text: 'implied value' + (match ? ' ✓ recomputed' : ' (recomputed ' + fmtUsd(recomputed) + ')') })));
    grid.appendChild(el('div', { class: 'cell' }, el('span', { class: 'v', text: fmtUsd(row.tvl_usd) }), el('span', { class: 'k', text: 'TVL' })));
    grid.appendChild(el('div', { class: 'cell' }, el('span', { class: 'v', text: '×' + row.multiple.toFixed(3) }), el('span', { class: 'k', text: 'category multiple (median mcap/TVL of live tokens)' })));
    grid.appendChild(el('div', { class: 'cell' }, el('span', { class: 'v', text: '×' + mults.growthMult.toFixed(3) }), el('span', { class: 'k', text: 'growth × (7d ' + fmtPct(row.change_7d) + ' on a ' + fmtUsd(row.tvl_usd) + ' TVL base — a percentage on a small base is not scale)' })));
    grid.appendChild(el('div', { class: 'cell' }, el('span', { class: 'v', text: '×' + mults.maturityMult.toFixed(3) }), el('span', { class: 'k', text: 'maturity × (' + fmtAge(row.age_days) + ' with no token)' })));
    grid.appendChild(el('div', { class: 'cell' }, el('span', { class: 'v', text: '×' + mults.breadthMult.toFixed(3) }), el('span', { class: 'k', text: 'breadth × (' + (row.chains || []).length + ' chains)' })));
    box.appendChild(grid);
    // The model as a waterfall: base value, then each multiplier's step to the implied value.
    var base = row.tvl_usd * row.multiple;
    var stages = [
      ['TVL × category multiple', base],
      ['× growth ' + mults.growthMult.toFixed(3), base * mults.growthMult],
      ['× maturity ' + mults.maturityMult.toFixed(3), base * mults.growthMult * mults.maturityMult],
      ['× breadth ' + mults.breadthMult.toFixed(3) + ' = implied', row.implied_value_usd]
    ];
    var wf = el('div', { class: 'waterfall' });
    wf.appendChild(el('h3', { text: 'How the value is built' }));
    stages.forEach(function (s, i) {
      var line = el('div', { class: 'wfrow' });
      line.appendChild(el('span', { class: 'wflabel', text: s[0] }));
      var track = el('span', { class: 'wftrack' });
      var fill = el('span', { class: i === stages.length - 1 ? 'wffill final' : 'wffill' });
      fill.style.width = Math.max(2, Math.round((s[1] / base) * 100)) + '%';
      track.appendChild(fill);
      line.appendChild(track);
      line.appendChild(el('span', { class: 'wfval', text: fmtUsd(Math.round(s[1])) }));
      wf.appendChild(line);
    });
    box.appendChild(wf);
    // The farm plan at a glance: the same derivation the steps below spell out.
    var capital = capitalFor(row);
    var hold = holdDaysFor(row.age_days);
    var gas = gasFor(chainOf(row));
    var chips = el('div', { class: 'chips' });
    chips.appendChild(el('span', { class: 'chip' }, el('b', { text: '$' + capital }), ' capital to start'));
    chips.appendChild(el('span', { class: 'chip' }, el('b', { text: gas.replace('about ', '') }), ' per transaction on ' + chainOf(row)));
    chips.appendChild(el('span', { class: 'chip' }, el('b', { text: hold + ' days' }), ' minimum hold'));
    chips.appendChild(el('span', { class: 'chip' }, el('b', { text: '~35 min' }), ' setup + weekly upkeep, then the hold'));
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
    wrap.appendChild(el('p', { class: 'lede', text: 'These protocols already trade. The board shows the market\u2019s own values for them, never a model\u2019s, and keeps them out of the ranking.' }));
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
      tr.appendChild(el('td', { class: 'num', text: fmtUsd(l.tvl_usd) }));
      tr.appendChild(el('td', { class: 'num implied', text: fmtUsd(l.mcap_usd) }));
      tr.appendChild(el('td', { class: 'num ' + (l.change_7d === null ? '' : l.change_7d >= 0 ? 'up' : 'down'), text: fmtPct(l.change_7d) }));
      body.appendChild(tr);
    });
    table.appendChild(body);
    wrap.appendChild(table);
    return wrap;
  }

  function renderMethod() {
    var m = el('section', { class: 'method' });
    m.appendChild(el('h2', { text: 'Model & method — radar-2' }));
    var items = [
      ['What counts as pre-token: ', 'a protocol whose DefiLlama record carries no token (no market cap, no CoinGecko id, no symbol) and is not a wrapped, staked or bridged product of a token that already trades. That is the watchlist\u2019s own rule, applied without the $50M floor, so the board and the watchlist agree on what a launch is.'],
      ['The multiple: ', 'the median market-cap / TVL of the live-token protocols in the protocol\u2019s own category (at least 3 of them), else the median across every live-token protocol. It is computed from this snapshot at run time; no protocol name is ever special-cased.'],
      ['Implied value: ', 'TVL × multiple, then × (1 + clamped 7-day growth × 0.5), then × a maturity factor from 0.6 to 1.0 over three tokenless years, then × a breadth factor up to 1.25 for running on more chains.'],
      ['The farm plan: ', 'seven steps derived from the protocol\u2019s own record — its category decides the action, its TVL the capital, its first chain the gas cost, its age the hold. Every step states what it costs and how long it takes.'],
      ['What this is not: ', 'a prediction of whether or when a token is issued. The board answers which pre-token protocol is worth farming next, and what to do about it.']
    ];
    var ul = el('ul', {});
    items.forEach(function (it) {
      var li = el('li', {});
      li.appendChild(el('b', { text: it[0] }));
      li.appendChild(document.createTextNode(it[1]));
      ul.appendChild(li);
    });
    m.appendChild(ul);
    m.appendChild(el('p', {}, 'Snapshot: ', document.createTextNode(DATA.source + '. '), 'Snapshot date ' + DATA.as_of + '. Floor $' + DATA.floor_usd.toLocaleString('en-US') + '.'));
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
      else if (!state.q && state.category === 'all' && state.chain === 'all' && !state.watchlist) app.appendChild(renderOverview());
      app.appendChild(renderFilters());
      var wrap = el('div', { id: 'tablewrap' });
      app.appendChild(wrap);
      renderTable();
      app.appendChild(renderMethod());
    }
    app.appendChild(el('p', { class: 'note', text: 'Token Radar · snapshot ' + DATA.as_of + ' · ' + DATA.source + ' · Implied values are this entry\u2019s own claims, never make.fun\u2019s. Nothing on this page reaches the network.' }));
  }

  readHash();
  render();
})();
