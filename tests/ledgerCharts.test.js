'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { App } = require('./harness');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 載入真正的畫面模組；只替代 DOM 容器，透過產生的按鈕操作公開 render。
function ledgerView(t, state, dividends = []) {
  const old = App.Store.getLedger(), oldDiv = App.Store.getDividends();
  App.Store.setLedger(state); App.Store.setDividends(dividends);
  t.after(() => { App.Store.setLedger(old); App.Store.setDividends(oldDiv); });
  const ctx = { App: { ...App } }; ctx.window = ctx;
  vm.createContext(ctx);
  for (const file of ['ui.js', 'views.js', 'views-ledger.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file), 'utf8'), ctx);
  const full = { scrollTop: 0 }, chart = { innerHTML: '', clientHeight: 260 };
  const res = { scrollTop: 0, querySelector: () => null };
  const root = {
    innerHTML: '', actions: [], addEventListener() {},
    querySelector(s) { return s === '.page-full' ? full : s === '#ly-chart' && this.innerHTML.includes('id="ly-chart"') ? chart : s === '#lg-res' && this.innerHTML.includes('id="lg-res"') ? res : null; },
    querySelectorAll(s) {
      if (s !== '[data-act]') return [];
      return this.actions = [...this.innerHTML.matchAll(/<button\b[^>]*data-act="[^"]+"[^>]*>/g)].map(([tag]) => ({
        dataset: Object.fromEntries([...tag.matchAll(/data-([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v])),
      }));
    },
  };
  ctx.App.ViewsLedger.render(root);
  const click = (act, key, value) => root.actions.find(x => x.dataset.act === act && x.dataset[key] === value).onclick();
  return { root, chart, click, app: ctx.App };
}

test('年度畫面：獨立編輯面板也遮罩原幣金額', t => {
  const { app } = ledgerView(t, { v: 1, tx: [], map: {}, imports: [] });
  const privacy = App.Store.getPrivacy();
  t.after(() => App.Store.setPrivacy(privacy));
  App.Store.setPrivacy(true);
  let amount;
  const field = { addEventListener() {}, querySelectorAll: () => [] };
  app.UI.openSheet = (title, body) => {
    amount = { textContent: body.match(/原幣金額：<span class="pv">([^<]+)<\/span>/)[1] };
    return { querySelector: () => field, querySelectorAll: s => s.includes('.pv') ? [amount] : [] };
  };
  app.ViewsLedger.openRecordForm({ id: 'foreign', d: '2026-12-01', k: 'x', cur: 'USD', fa: 99, n: '外幣紀錄', s: '已排除' });
  assert.equal(amount.textContent, '＊＊＊＊');
});

test('年度畫面：可選取涵蓋但沒有交易的年份，明細維持該空年度', t => {
  const state = { v: 1, map: {}, imports: [{ from: '2024-01-01', to: '2026-12-08' }], tx: [
    { id: 'old', d: '2024-05-05', a: 100, k: 'exp', g: 'daily', s: '飲食', n: '舊紀錄' },
    { id: 'new', d: '2026-05-05', a: 200, k: 'exp', g: 'daily', s: '飲食', n: '新紀錄' },
  ] };
  const { root, click } = ledgerView(t, state);
  click('tab', 'v', 'stats'); click('yearpick', 'year', '2025');
  assert.match(root.innerHTML, /class="lg-year-row on" data-act="yearpick" data-year="2025"/);
  click('tab', 'v', 'list');
  assert.match(root.innerHTML, />2025 年 ▾<\/button>/);
  assert.match(root.innerHTML, /這一年沒有紀錄/);
  assert.doesNotMatch(root.innerHTML, /新紀錄|舊紀錄/);
});

test('年度畫面：缺月份時股息仍取到最後完整月份，往年維持全年', t => {
  const state = { v: 1, map: {}, imports: [{ from: '2025-01-01', to: '2025-12-31' }, { from: '2026-07-01', to: '2026-12-08' }],
    tx: [{ id: 'cur', d: '2026-11-05', a: 100, k: 'exp', g: 'daily', s: '飲食', n: '飲食' }] };
  const { root, chart, click } = ledgerView(t, state, [
    { symbol: '2330', date: '2026-11-30', amount: 80000 }, { symbol: '2330', date: '2026-12-01', amount: 90000 },
    { symbol: '2330', date: '2025-12-15', amount: 50000 },
  ]);
  assert.match(root.innerHTML, /<span class="pv">8\.0萬<\/span>/);
  assert.match(chart.innerHTML, /class="vl"[^>]*>8<\/text>/);
  click('tab', 'v', 'stats');
  assert.match(root.innerHTML, /<span class="pv">5\.0萬<\/span>/);
});

test('stackSegments：由下往上堆、段間留 2px、0 值不佔高度', () => {
  assert.deepEqual(App.Charts.stackSegments([50, 0, 25, 25], 100, 200, 2), [{ y: 100, h: 100 }, { y: 100, h: 0 }, { y: 50, h: 48 }, { y: 0, h: 48 }]);
  assert.deepEqual(App.Charts.stackSegments([0, 0], 100, 200, 2), [{ y: 200, h: 0 }, { y: 200, h: 0 }]);
});

// 以下是補充的煙霧測試：用最小的假容器檢查兩張圖的輸出與點擊
function fakeContainer() { return { innerHTML: '', onclick: null }; }
const clickOn = (c, attr, val) => c.onclick({ target: { closest: () => ({ getAttribute: () => val }) } });

test('yearPairs：支援自訂高度，未指定時維持 196', () => {
  const c = fakeContainer();
  const years = [{ year: 2026, label: '2026', inc: 800000, exp: 600000 }];
  App.Charts.yearPairs(c, { years, selected: 2026, height: 260 });
  assert.match(c.innerHTML, /viewBox="0 0 319 260"/);
  App.Charts.yearPairs(c, { years, selected: 2026 });
  assert.match(c.innerHTML, /viewBox="0 0 319 196"/);
});

test('stackedMonths：空月份只留標籤、金額模式畫月均線並附圖例、點擊回傳 ym', () => {
  const c = fakeContainer(); let picked = null;
  const months = [{ ym: '2026-01', label: '1', values: [100, 50] }, { ym: '2026-02', label: '2', values: null }];
  App.Charts.stackedMonths(c, { months, colors: ['var(--g-fixed)', 'var(--g-daily)'], selected: '2026-01', mode: 'amt', avg: 120, onPick: ym => { picked = ym; }, legend: [{ label: '固定', color: 'var(--g-fixed)' }] });
  assert.match(c.innerHTML, /var\(--g-fixed\)/);
  assert.match(c.innerHTML, /class="avg"/);
  assert.match(c.innerHTML, /月均/);
  assert.match(c.innerHTML, /固定/);
  assert.match(c.innerHTML, />2<\/text>/);
  clickOn(c, 'data-ym', '2026-02');
  assert.equal(picked, '2026-02');
  App.Charts.stackedMonths(c, { months, colors: ['var(--g-fixed)', 'var(--g-daily)'], selected: '2026-01', mode: 'pct', avg: 120, onPick() {} });
  assert.doesNotMatch(c.innerHTML, /class="avg"/);
  assert.doesNotMatch(c.innerHTML, /chart-legend/);
});

test('yearPairs：推估部分淡色、只標選取年份、有推估才出現說明', () => {
  const c = fakeContainer(); let picked = null;
  const years = [{ year: 2025, label: '2025', inc: 1200000, exp: 800000, incActual: 1200000, expActual: 800000 }, { year: 2026, label: '2026', inc: 1300000, exp: 900000, incActual: 1100000, expActual: 700000 }];
  App.Charts.yearPairs(c, { years, selected: 2026, onPick: y => { picked = y; } });
  assert.match(c.innerHTML, /opacity="\.35"/);
  assert.match(c.innerHTML, /淺色＝今年推估的部分/);
  assert.equal((c.innerHTML.match(/class="vl"/g) || []).length, 2);
  clickOn(c, 'data-year', '2025');
  assert.equal(picked, 2025);
  App.Charts.yearPairs(c, { years: [years[0]], selected: 2025, onPick() {} });
  assert.doesNotMatch(c.innerHTML, /淺色＝/);
});
