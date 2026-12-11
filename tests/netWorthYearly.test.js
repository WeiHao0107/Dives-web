'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { App } = require('./harness');
const C = App.Calc, L = App.Ledger;
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

test('年度淨資產：首年從首筆起算，回呼以 null 表示含起日', () => {
  const calls = [];
  const snaps = [{ date: '2026-12-08', netWorth: 1300 }, { date: '2026-03-05', netWorth: 1000 }];
  const rows = C.netWorthYearly(snaps, {}, {
    dividends: (from, to) => { calls.push(['div', from, to]); return 30; },
    ledger: (from, to) => { calls.push(['ledger', from, to]); return { inc: 400, exp: 200 }; },
  });
  assert.deepEqual(rows, [{ year: 2026, from: '2026-03-05', to: '2026-12-08', partialStart: true,
    start: 1000, end: 1300, change: 300, pct: 30, inc: 400, exp: 200, sav: 200,
    realized: 0, unrealized: 0, div: 30, fut: 0, inv: 30, oth: 70 }]);
  assert.deepEqual(calls, [['div', null, '2026-12-08'], ['ledger', null, '2026-12-08']]);
  assert.equal(snaps[0].date, '2026-12-08'); // 不改動輸入排序
});

test('年度淨資產：跨年採前一有資料年度最後一筆，拆出期貨避免重算', () => {
  const calls = [];
  const rows = C.netWorthYearly([
    { date: '2024-06-01', netWorth: 800 },
    { date: '2024-12-30', netWorth: 1000, realizedPnl: 100, unrealizedPnl: 60, futRealizedPnl: 30, futUnrealizedTwd: 10 },
    { date: '2026-01-02', netWorth: 1100 },
    { date: '2026-12-08', netWorth: 1500, realizedPnl: 250, unrealizedPnl: 120, futRealizedPnl: 80, futUnrealizedTwd: -10 },
  ], {}, { dividends: (from, to) => { calls.push([from, to]); return 20; }, ledger: () => ({ inc: 300, exp: 100 }) });
  assert.deepEqual(rows.map(r => r.year), [2024, 2026]);
  assert.deepEqual(rows[1], { year: 2026, from: '2024-12-30', to: '2026-12-08', partialStart: false,
    start: 1000, end: 1500, change: 500, pct: 50, inc: 300, exp: 100, sav: 200,
    realized: 100, unrealized: 80, div: 20, fut: 30, inv: 230, oth: 70 });
  assert.deepEqual(calls[1], ['2024-12-30', '2026-12-08']);
  rows.forEach(r => assert.equal(r.sav + r.inv + r.oth, r.change));
});

test('年度淨資產：無記帳資料保留 null，差額由其他吸收；負基期用絕對值', () => {
  const [r] = C.netWorthYearly([{ date: '2026-01-01', netWorth: -200 }, { date: '2026-12-01', netWorth: -100, realizedPnl: 20 }], {}, { ledger: () => null });
  assert.equal(r.inc, null); assert.equal(r.exp, null); assert.equal(r.sav, 0);
  assert.equal(r.oth, 80); assert.equal(r.pct, 50);
  assert.equal(r.sav + r.inv + r.oth, r.change);
});

test('年度淨資產：缺欄位為零、舊快照回填、零基期 pct 為 null、空資料', () => {
  const [r] = C.netWorthYearly([{ date: '2026-01-01', totalMarketValueTwd: 100 }, { date: '2026-12-01', netAsset: 250 }], { cashTwd: 50, liabTwd: 150 });
  assert.equal(r.start, 0); assert.equal(r.end, 150); assert.equal(r.pct, null);
  assert.equal(r.inv, 0); assert.equal(r.oth, 150); assert.equal(r.inc, null);
  assert.equal(C.netWorthYearly([{ date: '2026-01-01', netWorth: 1e-10 }])[0].pct, null);
  assert.deepEqual(C.netWorthYearly([]), []);
});

test('區間收支：只計首尾日內且涵蓋範圍內的紀錄，不含投資股息或排除項', () => {
  const tx = [
    { d: '2026-02-28', k: 'inc', a: 900 },
    { d: '2026-03-01', k: 'inc', s: '薪資', a: 1000 },
    { d: '2026-03-02', k: 'exp', g: 'need', s: '飲食', a: 200 },
    { d: '2026-03-03', k: 'x', a: 500 },
    { d: '2026-03-05', k: 'inc', a: 800 }, // 涵蓋缺口
    { d: '2026-03-10', k: 'inc', a: 300 },
    { d: '2026-03-11', k: 'exp', a: 700 },
  ];
  const cov = { ranges: [['2026-02-01', '2026-03-03'], ['2026-03-10', '2026-03-31']] };
  assert.deepEqual(L.rangeSummary(tx, cov, '2026-03-01', '2026-03-10'), { inc: 1300, exp: 200 });
  assert.equal(L.rangeSummary(tx, cov, '2026-03-04', '2026-03-09'), null);
  assert.equal(L.rangeSummary(tx, cov, '2026-03-12', '2026-03-20'), null);
  assert.deepEqual(L.rangeSummary(tx, cov, '2026-03-03', '2026-03-03'), { inc: 0, exp: 0 });
  assert.equal(L.rangeSummary(tx, { ranges: [] }, null, '2026-12-31'), null);
});

// 最小 DOM 容器：載入真正的 views/charts，保留節點身分以檢查選年不重建範圍鈕。
function viewNode() {
  let html = '', nodes = new Map(), collections = new Map();
  return {
    writes: 0, style: {}, clientWidth: 319, handlers: {},
    get innerHTML() { return html; }, set innerHTML(v) { html = v; nodes = new Map(); collections = new Map(); this.writes++; },
    addEventListener(k, fn) { this.handlers[k] = fn; }, appendChild() {}, setAttribute() {},
    focus() { this.focused = true; },
    insertAdjacentHTML(where, v) { this.inserted(v); },
    querySelector(s) {
      const found = s[0] === '[' ? html.includes(s.slice(1, -1)) : s[0] === '#' ? html.includes(`id="${s.slice(1)}"`) : s === 'svg' ? html.includes('<svg') : s[0] === '.' && html.includes(`class="${s.slice(1)}"`);
      if (!found || s === '.page-list') return null;
      if (!nodes.has(s)) { const n = viewNode(); n.inserted = v => { html += v; }; nodes.set(s, n); }
      return nodes.get(s);
    },
    querySelectorAll(s) {
      const cls = { '.as-head': 'as-head', '.as-htrend[data-trend]': 'as-htrend', '#nw-metric .seg-btn': 'seg-btn', '#nw-year .chip': 'chip' }[s];
      if (cls) {
        if (!collections.has(s)) collections.set(s, [...html.matchAll(/<(?:button|div)\b[^>]*>/g)].filter(([tag]) => new RegExp(`class="[^\"]*\\b${cls}\\b`).test(tag)).map(([tag]) => {
          const node = viewNode(); node.dataset = Object.fromEntries([...tag.matchAll(/data-(\w+)="([^"]*)"/g)].map(([, k, v]) => [k, v])); return node;
        }));
        return collections.get(s);
      }
      if (!s.includes('.pv')) return [];
      const own = [...html.matchAll(/<(?:b|span|text)\b[^>]*class="[^"]*\bpv\b[^"]*"[^>]*>([^<]*)<\/(?:b|span|text)>/g)].map(([tag, value]) => ({
        set textContent(v) { html = html.replace(tag, tag.replace('>' + value + '<', '>' + v + '<')); },
      }));
      return own.concat([...nodes.values()].flatMap(n => n.querySelectorAll(s)));
    },
  };
}
function nwView(t, snaps, ledger, dividends = []) {
  const old = [App.Store.getSnapshots(), App.Store.getLedger(), App.Store.getDividends(), App.Store.getPrivacy()];
  App.Store.setSnapshots(snaps); App.Store.setLedger(ledger); App.Store.setDividends(dividends); App.Store.setPrivacy(false);
  t.after(() => { App.Store.setSnapshots(old[0]); App.Store.setLedger(old[1]); App.Store.setDividends(old[2]); App.Store.setPrivacy(old[3]); });
  const ctx = { App: { ...App }, document: { createElement: viewNode } }; ctx.window = ctx;
  vm.createContext(ctx);
  for (const file of ['ui.js', 'charts.js', 'views.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file), 'utf8'), ctx);
  const root = viewNode(); ctx.App.Views.assets(root);
  return { root, app: ctx.App, click: s => { const n = root.querySelector(s); assert.ok(n, `缺少 ${s}`); n.handlers.click(); } };
}
const nwSnaps = [
  { date: '2025-03-05', netWorth: 100000 },
  { date: '2025-12-31', netWorth: 150000 },
  { date: '2026-12-08', netWorth: 200000, realizedPnl: 7000, unrealizedPnl: 5000, futRealizedPnl: 1000, futUnrealizedTwd: 2000 },
];
const nwLedger = { v: 2, imports: [{ from: '2025-01-01', to: '2026-12-08' }], tx: [
  { d: '2025-03-04', k: 'inc', a: 99999 }, { d: '2025-03-05', k: 'inc', a: 10000 },
  { d: '2025-12-31', k: 'inc', a: 20000 }, { d: '2026-01-01', k: 'inc', a: 30000 },
  { d: '2026-12-08', k: 'exp', g: 'need', s: '飲食', a: 5000 }, { d: '2026-12-09', k: 'inc', a: 88888 },
] };

test('淨資產頁：資產專屬入口與數字皆可開啟；三卡且選年只更新年度圖與明細', t => {
  const { root, app, click } = nwView(t, nwSnaps, nwLedger, [
    { symbol: '2330', date: '2025-03-04', amount: 99999 }, { symbol: '2330', date: '2025-03-05', amount: 1000 },
    { symbol: '2330', date: '2025-12-31', amount: 2000 }, { symbol: '2330', date: '2026-12-08', amount: 3000 },
    { symbol: '2330', date: '2026-12-09', amount: 88888 },
  ]);
  assert.match(root.innerHTML, /class="ref-btn" id="nw-trend-btn" aria-label="淨資產走勢"/);
  assert.ok(root.innerHTML.indexOf('id="nw-trend-btn"') < root.innerHTML.indexOf('id="notif-btn"'));
  click('#nw-trend-btn');
  assert.match(root.innerHTML, /class="page-full"/); assert.doesNotMatch(root.innerHTML, /id="nw-metric"/);
  assert.equal((root.innerHTML.match(/class="card(?: [^"]*)?"/g) || []).length, 3);
  const cal = root.querySelector('#nw-cal'), line = root.querySelector('#nw-chart'), sum = root.querySelector('#nw-summary');
  const chart = root.querySelector('#nw-year-chart'), detail = root.querySelector('#nw-year-detail');
  assert.match(line.innerHTML, /viewBox="0 0 319 200"/);
  assert.match(detail.innerHTML, /2026 年/);
  assert.match(detail.innerHTML, /收入（不含股息）.*?\+30,000/);
  assert.match(detail.innerHTML, /支出.*?−5,000/);
  assert.match(detail.innerHTML, /股票已實現.*?\+6,000/);
  assert.match(detail.innerHTML, /股票未實現變化.*?\+3,000/);
  assert.match(detail.innerHTML, /股息.*?\+3,000/); assert.match(detail.innerHTML, /期貨.*?\+3,000/);
  assert.match(detail.innerHTML, /其他／未記錄.*?\+10,000/);
  const counts = [root.writes, line.writes, sum.writes], original = line.innerHTML;
  chart.onclick({ target: { closest: () => ({ dataset: { year: '2025' }, getAttribute: () => '2025' }) } });
  assert.deepEqual([root.writes, line.writes, sum.writes], counts);
  assert.equal(root.querySelector('#nw-cal'), cal); assert.equal(line.innerHTML, original);
  assert.match(detail.innerHTML, /2025 年/); assert.match(detail.innerHTML, /自 3\/5 起/);
  assert.match(detail.innerHTML, /收入（不含股息）.*?\+30,000/); assert.match(detail.innerHTML, /股息.*?\+3,000/);
  assert.doesNotMatch(detail.innerHTML, /期貨|貸款|負債/);
  assert.match(chart.innerHTML, /class="ys-bar" data-year="2025"/);
  click('.gd-back'); click('#nw-open'); assert.match(root.innerHTML, /每年漲跌（萬）/);
  app.Views.resetAssetsNav(); app.Views.portfolio(root); assert.doesNotMatch(root.innerHTML, /nw-trend-btn/);
});

test('淨資產頁：無記帳資料說明、金額遮罩與 pct null', t => {
  const { root, click } = nwView(t, [{ date: '2026-01-01', netWorth: 0 }, { date: '2026-12-08', netWorth: 1000 }], { v: 2, imports: [], tx: [] });
  App.Store.setPrivacy(true); click('#nw-open');
  const detail = root.querySelector('#nw-year-detail');
  assert.match(detail.innerHTML, /這段期間沒有記帳資料/);
  assert.match(detail.innerHTML, /＊＊＊＊/); assert.doesNotMatch(detail.innerHTML, />[+−]?[\d,]+<|\(.*?%\)|期貨/);
  assert.match(root.querySelector('#nw-year-chart').innerHTML, /＊＊＊＊/);
});

test('淨資產頁：首次選最新年，選年不改變其他資產的漲幅年份與模式', t => {
  const { root, click } = nwView(t, nwSnaps, nwLedger);
  const action = (selector, key, value) => {
    const n = root.querySelectorAll(selector).find(n => n.dataset[key] === value);
    assert.ok(n, `${selector} ${value}`); n.handlers.click({ stopPropagation() {} });
  };
  action('.as-head', 'cat', 'cash'); action('.as-htrend[data-trend]', 'trend', 'cash');
  assert.match(root.innerHTML, /id="nw-metric"/);
  assert.match(root.querySelector('#nw-chart').innerHTML, /viewBox="0 0 319 260"/);
  action('#nw-metric .seg-btn', 'v', 'change'); action('#nw-year .chip', 'v', '2025');
  click('.gd-back'); click('#nw-open');
  assert.match(root.querySelector('#nw-year-detail').innerHTML, /2026 年/);
  const chart = root.querySelector('#nw-year-chart');
  chart.onclick({ target: { closest: () => ({ dataset: { year: '2026' } }) } });
  click('.gd-back'); action('.as-htrend[data-trend]', 'trend', 'cash');
  assert.match(root.innerHTML, /資金 漲幅/);
  assert.match(root.innerHTML, /class="chip active" data-v="2025"/);
  action('#nw-metric .seg-btn', 'v', 'inflow'); assert.match(root.innerHTML, /資金 投入/);
});

test('淨資產頁：Enter 與空白鍵選年後焦點保留，其他鍵不觸發', t => {
  const { root, click } = nwView(t, nwSnaps, nwLedger); click('#nw-open');
  const chart = root.querySelector('#nw-year-chart'), detail = root.querySelector('#nw-year-detail');
  for (const [key, year] of [['Enter', '2025'], [' ', '2026']]) {
    let prevented = false;
    chart.onkeydown({ key, preventDefault() { prevented = true; }, target: { closest: () => ({ dataset: { year } }) } });
    assert.ok(prevented); assert.match(detail.innerHTML, new RegExp(year + ' 年'));
    assert.ok(chart.querySelector(`[data-year="${year}"]`).focused);
  }
  const writes = detail.writes;
  chart.onkeydown({ key: 'ArrowDown' }); assert.equal(detail.writes, writes);
});
