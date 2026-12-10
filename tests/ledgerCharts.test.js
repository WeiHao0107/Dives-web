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
      return this.actions = [...this.innerHTML.matchAll(/<(?:button|div)\b[^>]*data-act="[^"]+"[^>]*>/g)].map(([tag]) => ({
        dataset: Object.fromEntries([...tag.matchAll(/data-([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v])),
      }));
    },
  };
  ctx.App.ViewsLedger.render(root);
  const click = (act, key, value) => {
    const action = root.actions.find(x => x.dataset.act === act && (!key || x.dataset[key] === value));
    assert.ok(action, `找不到動作 ${act} ${key || ''}=${value || ''}`);
    action.onclick();
  };
  return { root, chart, click, app: ctx.App };
}

function yearlyState() {
  return { v: 1, map: {}, imports: [{ from: '2024-01-01', to: '2026-12-08' }], tx: [
    { id: 'exp24', d: '2024-05-05', a: 10000, k: 'exp', g: 'daily', s: '飲食', n: '前年度飲食' },
    { id: 'inc24', d: '2024-05-05', a: 100000, k: 'inc', s: '薪資', n: '前年度薪資' },
    { id: 'exp25', d: '2025-05-05', a: 20000, k: 'exp', g: 'daily', s: '飲食', n: '去年度飲食' },
    { id: 'inc25', d: '2025-05-05', a: 200000, k: 'inc', s: '薪資', n: '去年度薪資' },
    { id: 'exp26', d: '2026-05-05', a: 30000, k: 'exp', g: 'daily', s: '飲食', n: '今年飲食' },
    { id: 'inc26', d: '2026-05-05', a: 300000, k: 'inc', s: '薪資', n: '今年薪資' },
    { id: 'openExp', d: '2026-12-01', a: 900000, k: 'exp', g: 'special', s: '特殊醫療', n: '未完月支出' },
    { id: 'openInc', d: '2026-12-01', a: 800000, k: 'inc', s: '獎金', n: '未完月收入' },
  ] };
}

const tileAmounts = html => [...html.matchAll(/class="lg-tile-amount"><span class="pv">([^<]+)<\/span>/g)].map(x => x[1]);

test('記帳首頁：累計完整月份收支含股息，逐年表新到舊且不選取任何列', t => {
  const { root, chart } = ledgerView(t, yearlyState(), [
    { symbol: '2330', date: '2024-11-30', amount: 10000 },
    { symbol: '2330', date: '2025-11-30', amount: 20000 },
    { symbol: '2330', date: '2026-11-30', amount: 30000 },
    { symbol: '2330', date: '2026-12-01', amount: 40000 },
  ]);
  assert.match(root.innerHTML, /class="lg-title">2024–2026 累計</);
  assert.deepEqual([...root.innerHTML.matchAll(/class="lg-tile-label">([^<]+)</g)].map(x => x[1]), ['累計總收入', '累計總支出', '總淨累積']);
  assert.deepEqual(tileAmounts(root.innerHTML), ['66.0萬', '6.0萬', '60.0萬']);
  assert.doesNotMatch(root.innerHTML.split('class="card lg-chart"')[0], /lg-tile-yoy/);
  assert.deepEqual([...root.innerHTML.matchAll(/class="lg-year-row" data-act="year" data-year="(\d+)"/g)].map(x => x[1]), ['2026', '2025', '2024']);
  assert.doesNotMatch(root.innerHTML, /lg-year-row on|data-act="tab"/);
  assert.match(root.innerHTML, /id="lg-eye"/);
  assert.match(root.innerHTML, /id="notif-btn"/);
  assert.match(root.innerHTML, /id="lg-add"/);
  assert.equal((chart.innerHTML.match(/class="vl"/g) || []).length, 6);
});

test('記帳導覽：逐年表開啟年度總覽，返回與 reset 回首頁', t => {
  const { root, click, app } = ledgerView(t, yearlyState());
  click('year', 'year', '2026');
  assert.match(root.innerHTML, /class="page-full lg-fit"/);
  assert.match(root.innerHTML, /data-act="home">‹ 記帳<\/button>/);
  assert.match(root.innerHTML, /class="tb-t">2026 年</);
  assert.match(root.innerHTML, /class="tb-r">1–11月</);
  assert.deepEqual([...root.innerHTML.matchAll(/data-act="tab" data-v="([^"]+)"/g)].map(x => x[1]), ['overview', 'list']);
  assert.deepEqual(tileAmounts(root.innerHTML), ['30.0萬', '3.0萬', '27.0萬']);
  assert.doesNotMatch(root.innerHTML, /id="ly-chart"|id="lg-eye"|id="notif-btn"/);
  assert.match(root.innerHTML, /id="lg-add"/);
  click('home');
  assert.match(root.innerHTML, /class="lg-title">2024–2026 累計</);
  click('year', 'year', '2025');
  app.ViewsLedger.reset(); app.ViewsLedger.render(root);
  assert.match(root.innerHTML, /累計總收入/);
});

test('記帳導覽：首頁圖表可開啟年度頁，明細只列該年並可按金額排序', t => {
  const { root, chart, click } = ledgerView(t, yearlyState());
  clickOn(chart, 'data-year', '2025');
  assert.match(root.innerHTML, /class="tb-t">2025 年</);
  assert.doesNotMatch(root.innerHTML, /id="ly-chart"/);
  click('tab', 'v', 'list');
  assert.match(root.innerHTML, /全部 2/);
  assert.match(root.innerHTML, /去年度飲食/);
  assert.match(root.innerHTML, /去年度薪資/);
  assert.doesNotMatch(root.innerHTML, /前年度|今年飲食|今年薪資|未完月/);
  click('sort');
  assert.doesNotMatch(root.innerHTML, /class="day-h"/);
  assert.ok(root.innerHTML.indexOf('去年度薪資') < root.innerHTML.indexOf('去年度飲食'));
});

test('年度總覽：收入來源含比較年才有的類型，黑線說明只出現一次', t => {
  const state = yearlyState();
  state.tx.push({ id: 'bonus', d: '2025-06-05', a: 50000, k: 'inc', s: '獎金', n: '去年獎金' });
  const { root, click } = ledgerView(t, state, [{ symbol: '2330', date: '2026-11-30', amount: 30000 }]);
  click('year', 'year', '2026');
  const income = root.innerHTML.split('class="card lg-where lg-income"')[1].split('class="card lg-where"')[0];
  assert.match(income, /收入來源/);
  assert.match(income, /<div class="lg-where-row"/);
  assert.doesNotMatch(income, /<button|data-act=/);
  assert.match(income, /<b>獎金<\/b><span class="pv">0<\/span><small>.*▼ 100\.0%/);
  assert.match(income, /<b>股息<\/b><span class="pv">3\.0萬<\/span>/);
  assert.match(income, /--gc:var\(--c-inc\)/);
  assert.match(income, /黑線＝去年同期/);
  assert.equal((root.innerHTML.match(/黑線＝/g) || []).length, 1);
  click('home'); click('year', 'year', '2025');
  assert.match(root.innerHTML, /黑線＝前一年/);
  click('home'); click('year', 'year', '2024');
  assert.doesNotMatch(root.innerHTML, /黑線＝|<em style="left:/);
});

test('年度總覽：收入無黑線時說明放在支出卡，零支出保留比較線', t => {
  const state = yearlyState();
  state.tx = state.tx.filter(x => x.k === 'exp' && x.id !== 'exp26');
  const { root, click } = ledgerView(t, state);
  click('year', 'year', '2026');
  const [income, expense] = root.innerHTML.split('class="card lg-where lg-income"')[1].split('class="card lg-where"');
  assert.doesNotMatch(income, /黑線＝/);
  assert.match(expense, /黑線＝去年同期/);
  assert.match(expense, /▼ 100\.0%/);
  assert.match(expense, /width:0%.*<em style="left:100%/);
});

test('記帳導覽：大類與細項內頁顯示精確金額，返回年度總覽', t => {
  const { root, click } = ledgerView(t, yearlyState());
  click('year', 'year', '2025'); click('grp', 'g', 'daily');
  assert.match(root.innerHTML, /data-act="back">‹ 2025 年<\/button>/);
  assert.match(root.innerHTML, /class="nw-num"><span class="pv">20,000<\/span>/);
  click('back');
  assert.match(root.innerHTML, /class="tb-t">2025 年</);
  assert.match(root.innerHTML, /收入來源/);
  assert.doesNotMatch(root.innerHTML, /id="ly-chart"/);
  click('grp', 'g', 'daily'); click('sub', 's', '飲食');
  assert.match(root.innerHTML, /data-act="back">‹ 2025 年<\/button>/);
  assert.match(root.innerHTML, /class="nw-num"><span class="pv">20,000<\/span>/);
  click('back');
  assert.match(root.innerHTML, /class="tb-t">2025 年</);
  assert.match(root.innerHTML, /收入來源/);
});

test('記帳首頁：沒有完整月份的年份仍列入表格並可開啟明細', t => {
  const state = { v: 1, map: {}, imports: [{ from: '2025-01-01', to: '2026-01-08' }], tx: [
    { id: 'old', d: '2025-05-05', a: 10000, k: 'exp', g: 'daily', s: '飲食', n: '舊紀錄' },
    { id: 'new', d: '2026-01-05', a: 20000, k: 'exp', g: 'daily', s: '飲食', n: '未完月紀錄' },
  ] };
  const { root, chart, click } = ledgerView(t, state);
  assert.match(root.innerHTML, /class="lg-title">2025–2026 累計</);
  assert.match(root.innerHTML, /data-act="year" data-year="2026"><span class="lg-year-cell">2026<small>不完整<\/small><\/span>(?:<span>—<\/span>){4}<\/button>/);
  assert.deepEqual(tileAmounts(root.innerHTML), ['0', '1.0萬', '−1.0萬']);
  assert.match(chart.innerHTML, /data-year="2025"/);
  click('year', 'year', '2026');
  assert.match(root.innerHTML, /class="tb-r">資料不完整</);
  assert.match(root.innerHTML, /這一年的資料不滿一個完整的月份/);
  assert.doesNotMatch(root.innerHTML, /lg-tiles|lg-where|id="ly-chart"/);
  click('tab', 'v', 'list');
  assert.match(root.innerHTML, /未完月紀錄/);
  assert.doesNotMatch(root.innerHTML, /舊紀錄/);
});

test('記帳首頁：只有不完整年份時累計為零且仍能進年度明細', t => {
  const state = { v: 1, map: {}, imports: [{ from: '2026-01-01', to: '2026-01-08' }], tx: [
    { id: 'new', d: '2026-01-05', a: 20000, k: 'exp', g: 'daily', s: '飲食', n: '未完月紀錄' },
  ] };
  const { root, click } = ledgerView(t, state);
  assert.match(root.innerHTML, /class="lg-title">2026 累計</);
  assert.deepEqual(tileAmounts(root.innerHTML), ['0', '0', '0']);
  click('year', 'year', '2026'); click('tab', 'v', 'list');
  assert.match(root.innerHTML, /未完月紀錄/);
});

test('記帳首頁：待確認開啟最新年度明細且涵蓋所有年份，另選年度恢復一般明細', t => {
  const state = yearlyState();
  state.tx.find(x => x.id === 'exp24').rv = 1;
  state.tx.find(x => x.id === 'exp26').rv = 1;
  const { root, click } = ledgerView(t, state);
  click('pending');
  assert.match(root.innerHTML, /class="tb-t">2026 年</);
  assert.match(root.innerHTML, /全部年份的待確認/);
  assert.match(root.innerHTML, /前年度飲食/);
  assert.match(root.innerHTML, /今年飲食/);
  assert.doesNotMatch(root.innerHTML, /去年度飲食|今年薪資/);
  click('home'); click('year', 'year', '2025'); click('tab', 'v', 'list');
  assert.match(root.innerHTML, /去年度飲食/);
  assert.match(root.innerHTML, /去年度薪資/);
  assert.doesNotMatch(root.innerHTML, /全部年份的待確認|前年度飲食|今年飲食/);
});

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
  click('year', 'year', '2025');
  assert.match(root.innerHTML, /class="tb-t">2025 年</);
  click('tab', 'v', 'list');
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
  assert.match(root.innerHTML, /<span class="pv">5\.0萬<\/span>/);
  assert.deepEqual(tileAmounts(root.innerHTML), ['13.0萬', '0.0萬', '13.0萬']);
  click('year', 'year', '2026');
  assert.deepEqual(tileAmounts(root.innerHTML), ['8.0萬', '0.0萬', '8.0萬']);
  assert.doesNotMatch(root.innerHTML, /黑線＝/);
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

test('yearPairs：allOn 三個年度皆實色並標六個金額，年份不加粗', () => {
  const c = fakeContainer(); let picked = null;
  const years = [
    { year: 2024, label: '2024', inc: 100000, exp: 10000 },
    { year: 2025, label: '2025', inc: 200000, exp: 20000 },
    { year: 2026, label: '2026', inc: 300000, exp: 30000 },
  ];
  App.Charts.yearPairs(c, { years, selected: 2026, allOn: true, onPick: y => { picked = y; } });
  assert.equal((c.innerHTML.match(/class="vl"/g) || []).length, 6);
  assert.equal((c.innerHTML.match(/<g opacity="1">/g) || []).length, 3);
  assert.doesNotMatch(c.innerHTML, /class="xl on"|foreignObject/);
  clickOn(c, 'data-year', '2024');
  assert.equal(picked, 2024);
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
