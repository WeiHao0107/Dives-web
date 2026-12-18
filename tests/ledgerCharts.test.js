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
  const full = { scrollTop: 0 }, chart = { innerHTML: '', clientHeight: 260 }, mchart = { innerHTML: '', clientHeight: 300 };
  const res = { scrollTop: 0, querySelector: () => null };
  const root = {
    innerHTML: '', actions: [], addEventListener() {},
    querySelector(s) { return s === '.page-full' ? full : s === '#ly-chart' && this.innerHTML.includes('id="ly-chart"') ? chart : s === '#lg-mchart' && this.innerHTML.includes('id="lg-mchart"') ? mchart : s === '#lg-res' && this.innerHTML.includes('id="lg-res"') ? res : null; },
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
  return { root, chart, mchart, click, app: ctx.App };
}

function yearlyState() {
  return { v: 2, map: {}, imports: [{ from: '2024-01-01', to: '2026-12-08' }], tx: [
    { id: 'exp24', d: '2024-05-05', a: 10000, k: 'exp', g: 'need', s: '飲食', n: '前年度飲食' },
    { id: 'inc24', d: '2024-05-05', a: 100000, k: 'inc', s: '薪資', n: '前年度薪資' },
    { id: 'exp25', d: '2025-05-05', a: 20000, k: 'exp', g: 'need', s: '飲食', n: '去年度飲食' },
    { id: 'inc25', d: '2025-05-05', a: 200000, k: 'inc', s: '薪資', n: '去年度薪資' },
    { id: 'exp26', d: '2026-05-05', a: 30000, k: 'exp', g: 'need', s: '飲食', n: '今年飲食' },
    { id: 'inc26', d: '2026-05-05', a: 300000, k: 'inc', s: '薪資', n: '今年薪資' },
    { id: 'openExp', d: '2026-12-01', a: 900000, k: 'exp', g: 'need', s: '健康', n: '未完月支出' },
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
  assert.doesNotMatch(root.innerHTML, /id="lg-eye"/);   // 記帳不放隱藏金額的眼睛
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
  assert.match(root.innerHTML, /全部 1/);
  assert.match(root.innerHTML, /去年度飲食/);
  assert.doesNotMatch(root.innerHTML, /去年度薪資|前年度|今年飲食|今年薪資|未完月/);
  click('lkind', 'v', 'inc');
  assert.match(root.innerHTML, /去年度薪資/);
  assert.doesNotMatch(root.innerHTML, /去年度飲食|data-flt/);
  click('sort');
  assert.doesNotMatch(root.innerHTML, /class="lg-mh"/);
  assert.match(root.innerHTML, /去年度薪資/);
});

const cardOf = (html, cls) => html.split(`class="card ${cls}`)[1].split('<div class="card ')[0];
const mtotal = html => html.match(/合計 <span class="pv">([^<]+)</)[1];

test('年度總覽：不出現任何和前一年的比較', t => {
  const { root, click } = ledgerView(t, yearlyState());
  click('year', 'year', '2026');
  assert.doesNotMatch(root.innerHTML, /▲|▼|黑線|lg-where|lg-tile-yoy|比 2025/);
});

test('年度總覽：收入長條把占比不到 2% 的類型併成「其他」，股息併入股息利息照列', t => {
  const state = yearlyState();
  state.tx.push({ id: 'int', d: '2026-06-05', a: 2000, k: 'inc', s: '利息', n: '利息' });
  state.tx.push({ id: 'bonus', d: '2026-06-06', a: 50000, k: 'inc', s: '獎金', n: '獎金' });
  const { root, click } = ledgerView(t, state, [{ symbol: '2330', date: '2026-11-30', amount: 30000 }]);
  click('year', 'year', '2026');
  const inc = cardOf(root.innerHTML, 'lg-incbar');
  assert.match(inc, /薪資 <span class="pv">30\.0萬<\/span> 79%/);
  assert.match(inc, /獎金 <span class="pv">5\.0萬<\/span>/);
  // 舊的「利息」紀錄已轉成股息利息，和投資的現金股利加在一起：3.0 萬 + 0.2 萬
  assert.match(inc, /股息利息 <span class="pv">3\.2萬<\/span>/);
  assert.doesNotMatch(inc, /<\/i>利息 /);
  assert.doesNotMatch(inc, /其他 <span/);
  assert.equal((inc.match(/<span style="flex:/g) || []).length, 3);
  // 配色跟每月支出一樣：薪資、獎金、股息利息依序用三大類的顏色
  assert.deepEqual([...inc.matchAll(/<span style="flex:[^;]+;background:([^"]+)"/g)].map(x => x[1]),
    ['var(--g-need)', 'var(--g-want)', 'var(--g-debt)']);
});

test('年度總覽：支出圓餅三列連到大類內頁，每月支出可複選且至少留一顆', t => {
  const { root, click, mchart } = ledgerView(t, yearlyState());
  click('year', 'year', '2026');
  const pie = cardOf(root.innerHTML, 'lg-pie');
  assert.equal((pie.match(/<circle/g) || []).length, 1);
  assert.deepEqual([...pie.matchAll(/data-act="grp" data-g="(\w+)"/g)].map(x => x[1]), ['need', 'want', 'debt']);
  assert.match(pie, /<b>必要支出<\/b><small>100%<\/small><span class="pv">3\.0萬<\/span>/);
  assert.deepEqual([...root.innerHTML.matchAll(/data-act="mcat" data-g="(\w+)"/g)].map(x => x[1]), ['need', 'want', 'debt']);
  assert.equal((root.innerHTML.match(/class="chip active" data-act="mcat"/g) || []).length, 3);
  assert.equal(mtotal(root.innerHTML), '3.0萬');
  assert.match(mchart.innerHTML, /viewBox="0 0 319 300"/);
  assert.doesNotMatch(mchart.innerHTML, /opacity="0\.36"|foreignObject/);
  click('mcat', 'g', 'need');
  assert.equal(mtotal(root.innerHTML), '0');
  assert.equal((root.innerHTML.match(/class="chip active" data-act="mcat"/g) || []).length, 2);
  click('mcat', 'g', 'debt');
  assert.equal((root.innerHTML.match(/class="chip active" data-act="mcat"/g) || []).length, 1);
  click('mcat', 'g', 'want');
  assert.equal((root.innerHTML.match(/class="chip active" data-act="mcat"/g) || []).length, 1);
  click('mcat', 'g', 'need');
  assert.equal(mtotal(root.innerHTML), '3.0萬');
});

test('三大類：圓餅、月圖配色一致，大類與細項帶正確條件到明細', t => {
  const state = yearlyState();
  state.tx.push({ id: 'travel', d: '2026-05-06', a: 10000, k: 'exp', g: 'want', s: '旅遊', n: '旅遊測試' },
    { id: 'loan', d: '2026-05-07', a: 20000, k: 'exp', g: 'debt', s: '貸款', n: '貸款測試' });
  const { root, click, mchart } = ledgerView(t, state);
  for (const [g, s, n] of [['need', '飲食', '今年飲食'], ['want', '旅遊', '旅遊測試'], ['debt', '貸款', '貸款測試']]) {
    click('year', 'year', '2026');
    assert.match(cardOf(root.innerHTML, 'lg-pie'), new RegExp('var\\(--g-' + g + '\\)'));
    assert.match(mchart.innerHTML, new RegExp('var\\(--g-' + g + '\\)'));
    click('grp', 'g', g); click('sub', 's', s); click('tolist');
    assert.match(root.innerHTML, new RegExp('class="chip active" data-flt="' + g + '"'));
    assert.deepEqual([...root.innerHTML.matchAll(/data-flt="([^"]*)"/g)].map(x => x[1]), ['', 'need', 'want', 'debt']);
    assert.match(root.innerHTML, new RegExp(n));
    assert.equal((root.innerHTML.match(/class="tx-row/g) || []).length, 1);
    click('home');
  }
});

// 替代面板 DOM，保留真正的分類按鈕事件與寫入流程。
function recordSheet(app) {
  let body, fields, cat;
  app.UI.closeSheet = () => {}; app.UI.toast = () => {};
  app.UI.openSheet = (title, html) => {
    body = html; fields = {};
    for (const [, id, value] of html.matchAll(/<input[^>]*id="([^"]+)"[^>]*value="([^"]*)"/g)) fields['#' + id] = { value };
    cat = { innerHTML: html.split('<div id="rf-cat">')[1].split('<div class="fld-l">日期')[0], actions: {},
      querySelectorAll(selector) {
        const key = selector === '[data-g]' ? 'g' : 's';
        return this.actions[key] = [...this.innerHTML.matchAll(new RegExp('data-' + key + '="([^"]+)"', 'g'))].map(([, value]) => ({
          dataset: { [key]: value }, addEventListener(type, fn) { this.click = fn; },
        }));
      },
    };
    return { querySelectorAll: () => [], querySelector: selector => selector === '#rf-cat' ? cat :
      (fields[selector] || (fields[selector] = { addEventListener(type, fn) { this.click = fn; } })) };
  };
  return { get body() { return body; }, get cat() { return cat; }, get fields() { return fields; } };
}

test('新增／編輯面板：三大類與合併細項依指定順序，能選擇並存下債務', t => {
  const { app } = ledgerView(t, yearlyState()), sheet = recordSheet(app);
  app.ViewsLedger.openRecordForm(null);
  assert.deepEqual(sheet.cat.actions.g.map(x => x.dataset.g), ['need', 'want', 'debt']);
  const subs = [
    ['居住', '生活', '飲食', '交通', '健康', '保險', '稅金', '現金消費', '必要支出', '共用基金', '其他'],
    ['美食', '旅遊', '購物', '運動', '訂閱', '娛樂', '學習', '贈禮'], ['貸款'],
  ];
  ['need', 'want', 'debt'].forEach((g, i) => {
    sheet.cat.actions.g.find(x => x.dataset.g === g).click();
    assert.deepEqual(sheet.cat.actions.s.map(x => x.dataset.s), subs[i]);
  });
  sheet.cat.actions.s[0].click();
  Object.assign(sheet.fields['#rf-a'], { value: '123' }); Object.assign(sheet.fields['#rf-d'], { value: '2026-11-05' });
  sheet.fields['#rf-save'].click();
  const r = App.Ledger.getState().tx.at(-1);
  assert.deepEqual([r.k, r.g, r.s, r.a], ['exp', 'debt', '貸款', 123]);
  app.ViewsLedger.openRecordForm({ ...r, g: 'need', s: '健康' });
  assert.match(sheet.cat.innerHTML, /data-g="need" class="on"/);
  assert.match(sheet.cat.innerHTML, /data-s="健康" class="on"/);
});

test('分類設定：舊版未知對應顯示未分類，已遷移對應與選擇器使用三大類', t => {
  const state = yearlyState();
  state.map = { 未知: { k: 'exp', g: 'fixed', s: '不存在' }, 自訂: { k: 'exp', g: 'special', s: '特殊醫療' } };
  const { root, app } = ledgerView(t, state);
  const query = root.querySelectorAll; let pick, sheet;
  root.querySelectorAll = function (selector) {
    if (selector !== '[data-pick]') return query.call(this, selector);
    pick = { dataset: { pick: '自訂' }, addEventListener(type, fn) { this.click = fn; } }; return [pick];
  };
  root.isConnected = true; app.ViewsLedger.openMapping();
  assert.match(root.innerHTML, /data-pick="未知">未分類 ▾/);
  assert.match(root.innerHTML, /data-pick="自訂">必要 › 健康 ▾/);
  app.UI.openSheet = (title, body) => { sheet = body; return { querySelectorAll: () => [], querySelector: () => null }; };
  pick.click();
  assert.deepEqual([...sheet.matchAll(/class="fld-l"[^>]*>([^<]+)</g)].map(x => x[1]), ['必要', '非必要', '債務', '收入', '排除']);
  assert.equal((sheet.match(/data-k="exp"/g) || []).length, 20);
  assert.match(sheet, /data-g="need" data-s="健康" class="on"/);
});

test('年度總覽：點每月支出的月份進明細並只列該月，月份鈕可恢復全年', t => {
  const state = yearlyState();
  state.tx.push({ id: 'mar', d: '2026-03-03', a: 5000, k: 'exp', g: 'need', s: '居住', n: '三月房租' });
  const { root, click, mchart, app } = ledgerView(t, state);
  click('year', 'year', '2026');
  assert.match(mchart.innerHTML, /class="hit" data-ym="2026-05"/);
  clickOn(mchart, 'data-ym', '2026-12');
  assert.doesNotMatch(root.innerHTML, /id="lg-res"/);
  clickOn(mchart, 'data-ym', '2026-03');
  assert.match(root.innerHTML, /id="lg-res"/);
  assert.match(root.innerHTML, /data-act="month">2026年3月<\/button>/);
  assert.doesNotMatch(root.innerHTML, /chip active" data-act="month"/);
  assert.match(root.innerHTML, /三月房租/);
  assert.doesNotMatch(root.innerHTML, /今年飲食|今年薪資/);
  assert.match(root.innerHTML, /全部 1/);
  let opts;
  app.Views.openChooser = (title, o, cur, cb) => { opts = { title, o, cur }; cb(''); };
  click('month');
  assert.deepEqual([...opts.o.map(x => x.label)], ['全年', '12月', '5月', '3月']);
  assert.equal(opts.cur, '03');
  assert.match(root.innerHTML, /data-act="month">2026年<\/button>/);
  assert.match(root.innerHTML, /今年飲食/);
  assert.match(root.innerHTML, /全部 3/);
});

test('記帳導覽：大類與細項內頁顯示精確金額，返回年度總覽', t => {
  const { root, click } = ledgerView(t, yearlyState());
  click('year', 'year', '2025'); click('grp', 'g', 'need');
  assert.match(root.innerHTML, /data-act="back">‹ 2025 年<\/button>/);
  assert.match(root.innerHTML, /class="nw-num"><span class="pv">20,000<\/span>/);
  click('back');
  assert.match(root.innerHTML, /class="tb-t">2025 年</);
  assert.match(root.innerHTML, /lg-pie/);
  assert.doesNotMatch(root.innerHTML, /id="ly-chart"/);
  click('grp', 'g', 'need'); click('sub', 's', '飲食');
  assert.match(root.innerHTML, /data-act="back">‹ 必要<\/button>/);
  assert.match(root.innerHTML, /class="nw-num"><span class="pv">20,000<\/span>/);
  click('back');
  assert.match(root.innerHTML, /class="tb-t">必要</);
  click('back');
  assert.match(root.innerHTML, /class="tb-t">2025 年</);
  assert.match(root.innerHTML, /lg-pie/);
});

test('大類／細項內頁：不列明細，改用按鈕帶條件跳到該年明細；占比在金額旁', t => {
  const state = App.Ledger.migrateState(yearlyState());
  const snack = App.LedgerCats.add(state, 'need', '零食');
  state.tx.push({ id: 'loan25', c: 'debt.貸款', d: '2025-06-01', a: 30000, k: 'exp', g: 'debt', s: '貸款', n: '貸款六月' },
    { id: 'snack25', c: snack, d: '2025-06-02', a: 500, k: 'exp', g: 'need', s: '零食', n: '零食六月' });
  const { root, click } = ledgerView(t, state);
  click('year', 'year', '2025'); click('grp', 'g', 'need');
  assert.match(root.innerHTML, /class="lg-scope-hero"><span class="nw-num">.*?<\/span><\/span><span class="pill">占全年 \d+%<\/span>/);
  assert.doesNotMatch(root.innerHTML, /點一項看它的每年變化與明細|tx-row/);
  assert.match(root.innerHTML, /class="lg-subs-body"/);
  click('tolist');
  assert.match(root.innerHTML, /class="seg-btn active" data-act="tab" data-v="list"/);
  assert.match(root.innerHTML, /class="chip active" data-flt="need"/);
  assert.match(root.innerHTML, /零食六月/);
  assert.doesNotMatch(root.innerHTML, /貸款六月|data-act="clearsub"/);
  click('tab', 'v', 'overview'); click('grp', 'g', 'need'); click('sub', 's', '零食'); click('tolist');
  assert.match(root.innerHTML, /data-act="clearsub">零食 ✕</);
  assert.match(root.innerHTML, /零食六月/);
  assert.doesNotMatch(root.innerHTML, /前年度飲食|貸款六月/);
  const before = (root.innerHTML.match(/class="tx-row/g) || []).length;
  click('clearsub');
  assert.ok((root.innerHTML.match(/class="tx-row/g) || []).length > before);
});

test('記帳首頁：沒有完整月份的年份仍列入表格並可開啟明細', t => {
  const state = { v: 2, map: {}, imports: [{ from: '2025-01-01', to: '2026-01-08' }], tx: [
    { id: 'old', d: '2025-05-05', a: 10000, k: 'exp', g: 'need', s: '飲食', n: '舊紀錄' },
    { id: 'new', d: '2026-01-05', a: 20000, k: 'exp', g: 'need', s: '飲食', n: '未完月紀錄' },
  ] };
  const { root, chart, click } = ledgerView(t, state);
  assert.match(root.innerHTML, /class="lg-title">2025–2026 累計</);
  assert.match(root.innerHTML, /data-act="year" data-year="2026"><span class="lg-year-cell">2026<small>不完整<\/small><\/span>(?:<span>—<\/span>){4}<\/button>/);
  assert.deepEqual(tileAmounts(root.innerHTML), ['0', '1.0萬', '−1.0萬']);
  assert.match(chart.innerHTML, /data-year="2025"/);
  click('year', 'year', '2026');
  assert.match(root.innerHTML, /class="tb-r">資料不完整</);
  assert.match(root.innerHTML, /這一年的資料不滿一個完整的月份/);
  assert.doesNotMatch(root.innerHTML, /lg-tiles|lg-pie|lg-months|id="ly-chart"/);
  click('tab', 'v', 'list');
  assert.match(root.innerHTML, /未完月紀錄/);
  assert.doesNotMatch(root.innerHTML, /舊紀錄/);
});

test('記帳首頁：只有不完整年份時累計為零且仍能進年度明細', t => {
  const state = { v: 2, map: {}, imports: [{ from: '2026-01-01', to: '2026-01-08' }], tx: [
    { id: 'new', d: '2026-01-05', a: 20000, k: 'exp', g: 'need', s: '飲食', n: '未完月紀錄' },
  ] };
  const { root, click } = ledgerView(t, state);
  assert.match(root.innerHTML, /class="lg-title">2026 累計</);
  assert.deepEqual(tileAmounts(root.innerHTML), ['0', '0', '0']);
  click('year', 'year', '2026'); click('tab', 'v', 'list');
  assert.match(root.innerHTML, /未完月紀錄/);
});

test('通知的記帳待確認：開啟最新年度明細且涵蓋所有年份，另選年度恢復一般明細；首頁不再有待確認列', t => {
  const state = yearlyState();
  state.tx.find(x => x.id === 'exp24').rv = 1;
  state.tx.find(x => x.id === 'exp26').rv = 1;
  const { root, click, app } = ledgerView(t, state);
  assert.doesNotMatch(root.innerHTML, /pend-row/);
  assert.match(root.innerHTML, /id="notif-btn" aria-label="通知，2 筆待確認">.*<span class="ntf-badge">2<\/span>/);
  assert.deepEqual(JSON.parse(JSON.stringify(app.ViewsLedger.pendingSummary())), { n: 2, text: '其他 2' });
  app.ViewsLedger.openPending();
  assert.match(root.innerHTML, /class="tb-t">2026 年</);
  assert.match(root.innerHTML, /全部年份的待確認/);
  assert.match(root.innerHTML, /前年度飲食/);
  assert.match(root.innerHTML, /今年飲食/);
  assert.doesNotMatch(root.innerHTML, /去年度飲食|今年薪資/);
  click('home'); click('year', 'year', '2025'); click('tab', 'v', 'list');
  assert.match(root.innerHTML, /去年度飲食/);
  assert.doesNotMatch(root.innerHTML, /全部年份的待確認|前年度飲食|今年飲食/);
  click('lkind', 'v', 'inc');
  assert.match(root.innerHTML, /去年度薪資/);
});

test('記帳不遮金額：資產頁開了隱藏金額，編輯面板的原幣金額照常顯示', t => {
  const { app } = ledgerView(t, { v: 2, tx: [], map: {}, imports: [] });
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
  assert.equal(amount.textContent, 'USD 99');
});

test('年度畫面：可選取涵蓋但沒有交易的年份，明細維持該空年度', t => {
  const state = { v: 2, map: {}, imports: [{ from: '2024-01-01', to: '2026-12-08' }], tx: [
    { id: 'old', d: '2024-05-05', a: 100, k: 'exp', g: 'need', s: '飲食', n: '舊紀錄' },
    { id: 'new', d: '2026-05-05', a: 200, k: 'exp', g: 'need', s: '飲食', n: '新紀錄' },
  ] };
  const { root, click } = ledgerView(t, state);
  click('year', 'year', '2025');
  assert.match(root.innerHTML, /class="tb-t">2025 年</);
  click('tab', 'v', 'list');
  assert.match(root.innerHTML, /這一年沒有紀錄/);
  assert.doesNotMatch(root.innerHTML, /新紀錄|舊紀錄/);
});

test('年度畫面：缺月份時股息仍取到最後完整月份，往年維持全年', t => {
  const state = { v: 2, map: {}, imports: [{ from: '2025-01-01', to: '2025-12-31' }, { from: '2026-07-01', to: '2026-12-08' }],
    tx: [{ id: 'cur', d: '2026-11-05', a: 100, k: 'exp', g: 'need', s: '飲食', n: '飲食' }] };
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
  assert.doesNotMatch(root.innerHTML, /黑線/);
});

test('donutSvg：兩段 3:1 弧長比 3:1，全 0 只畫底圈，單段弧長等於整圈', () => {
  const arc = svg => [...svg.matchAll(/stroke-dasharray="([\d.]+) ([\d.]+)"/g)].map(x => +x[1]);
  const two = App.Charts.donutSvg([{ value: 3, color: 'var(--g-debt)' }, { value: 1, color: 'var(--g-need)' }, { value: 0, color: 'var(--g-want)' }]);
  const [a, b] = arc(two);
  assert.equal(arc(two).length, 2);
  assert.ok(Math.abs((a + 2) / (b + 2) - 3) < 0.01);
  assert.doesNotMatch(two, /foreignObject/);
  const none = App.Charts.donutSvg([{ value: 0, color: 'red' }]);
  assert.equal(arc(none).length, 0);
  assert.match(none, /var\(--soft\)/);
  const one = App.Charts.donutSvg([{ value: 5, color: 'red' }], { size: 104, width: 16 });
  assert.ok(Math.abs(arc(one)[0] - 2 * Math.PI * 44) < 0.05);
});

test('stackedMonths：allOn 不淡化、height 控制 viewBox', () => {
  const c = fakeContainer();
  const months = [{ ym: '2026-01', label: '1', values: [100] }, { ym: '2026-02', label: '2', values: [50] }];
  App.Charts.stackedMonths(c, { months, colors: ['var(--g-debt)'], selected: '2026-01' });
  assert.match(c.innerHTML, /opacity="0\.36"/);
  App.Charts.stackedMonths(c, { months, colors: ['var(--g-debt)'], allOn: true, height: 220 });
  assert.doesNotMatch(c.innerHTML, /opacity="0\.36"|class="xl on"/);
  assert.match(c.innerHTML, /viewBox="0 0 319 220"/);
});

test('stackSegments：由下往上堆、段間留 2px、0 值不佔高度', () => {
  assert.deepEqual(App.Charts.stackSegments([50, 0, 25, 25], 100, 200, 2), [{ y: 100, h: 100 }, { y: 100, h: 0 }, { y: 50, h: 48 }, { y: 0, h: 48 }]);
  assert.deepEqual(App.Charts.stackSegments([0, 0], 100, 200, 2), [{ y: 200, h: 0 }, { y: 200, h: 0 }]);
});

// 以下是補充的煙霧測試：用最小的假容器檢查兩張圖的輸出與點擊
function fakeContainer() { return { innerHTML: '', onclick: null }; }
const clickOn = (c, attr, val) => c.onclick({ target: { closest: () => ({ getAttribute: () => val }) } });

const nwParts = (sav, inv, oth) => [{ key: 'sav', value: sav }, { key: 'inv', value: inv }, { key: 'oth', value: oth }];
const nwColors = { sav: 'var(--nw-sav)', inv: 'var(--nw-inv)', oth: 'var(--nw-oth)' };
test('yearStack：每年一組、選年與淡化、總額無萬字，正負堆疊且段間 1px', () => {
  const c = fakeContainer();
  App.Charts.yearStack(c, { rows: [
    { year: 2025, parts: nwParts(1000000, 1400000, -200000), total: 2200000, pct: 31.4 },
    { year: 2026, parts: nwParts(-200000, -210000, 0), total: -410000, pct: -10.2 },
  ], sel: 2026, colors: nwColors, width: 350, height: 240 });
  assert.match(c.innerHTML, /viewBox="0 0 350 240"/);
  assert.equal((c.innerHTML.match(/<g class="ys-bar(?: off)?"/g) || []).length, 2);
  assert.match(c.innerHTML, /<g class="ys-bar off" data-year="2025"/);
  assert.match(c.innerHTML, /<g class="ys-bar" data-year="2026"/);
  assert.match(c.innerHTML, /role="group" aria-label="每年淨資產漲跌"/);
  assert.match(c.innerHTML, /data-year="2025"[^>]*role="button"[^>]*tabindex="0"[^>]*aria-label="2025 年"[^>]*aria-pressed="false"/);
  assert.match(c.innerHTML, /data-year="2026"[^>]*aria-pressed="true"/);
  assert.match(c.innerHTML, />\+220<\/text>/); assert.match(c.innerHTML, />−41<\/text>/);
  assert.match(c.innerHTML, /fill:var\(--gain\)[^>]*>\+31%/);
  assert.match(c.innerHTML, /fill:var\(--loss\)[^>]*>−10%/);
  assert.doesNotMatch(c.innerHTML, /萬|foreignObject|NaN/);
  const tags = [...c.innerHTML.matchAll(/<rect\b[^>]*>/g)].map(([s]) => Object.fromEntries([...s.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v])));
  const bars = tags.filter(x => x.rx === '2'), hits = tags.filter(x => x.fill === 'transparent');
  const zero = +c.innerHTML.match(/class="zero"[^>]*y1="([^"]+)"/)[1];
  assert.equal(bars.length, 5); assert.equal(hits.length, 2);
  assert.equal(+bars[0].width, 36);
  assert.ok(Math.abs(+bars[0].y + +bars[0].height - zero) < 1e-8);
  assert.ok(Math.abs(+bars[1].y + +bars[1].height + 1 - +bars[0].y) < 1e-8);
  assert.equal(+bars[2].y, zero); assert.equal(+bars[3].y, zero);
  assert.ok(Math.abs(+bars[4].y - (+bars[3].y + +bars[3].height + 1)) < 1e-8);
});

test('yearStack：十年窄格用短年份、單行總額帶漲跌色、小額一位小數', () => {
  const c = fakeContainer();
  const rows = Array.from({ length: 10 }, (_, i) => ({ year: 2017 + i, parts: nwParts(55000, -20000, 0), total: 35000, pct: 2.1 }));
  App.Charts.yearStack(c, { rows, sel: 2026, colors: nwColors });
  assert.match(c.innerHTML, />'26<\/text>/); assert.doesNotMatch(c.innerHTML, />2026<\/text>|%<\/text>|萬/);
  assert.equal((c.innerHTML.match(/>\+3\.5<\/text>/g) || []).length, 10);
  assert.match(c.innerHTML, /fill:var\(--gain\)[^>]*>\+3\.5/);
  assert.equal((c.innerHTML.match(/<text /g) || []).length, 20);
});

test('yearStack：全零與負值標籤留在畫布內，pct null 不顯示百分比，空資料', () => {
  const c = fakeContainer();
  App.Charts.yearStack(c, { rows: [{ year: 2026, parts: nwParts(0, 0, 0), total: 0, pct: null }], sel: 2026, colors: nwColors });
  assert.doesNotMatch(c.innerHTML, /NaN|Infinity|%<\/text>/);
  App.Charts.yearStack(c, { rows: [{ year: 2026, parts: nwParts(-90000, 1, -1), total: -90000, pct: -80 }], sel: 2026, colors: nwColors, height: 200 });
  assert.match(c.innerHTML, />−9\.0<\/text>/);
  const ys = [...c.innerHTML.matchAll(/<text[^>]* y="([^"]+)"/g)].map(x => +x[1]);
  assert.ok(ys.every(y => y >= 12 && y < 200));
  App.Charts.yearStack(c, { rows: [] });
  assert.equal(c.innerHTML, '<div class="chart-empty">資料不足</div>');
});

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
  App.Charts.stackedMonths(c, { months, colors: ['var(--g-debt)', 'var(--g-need)'], selected: '2026-01', mode: 'amt', avg: 120, onPick: ym => { picked = ym; }, legend: [{ label: '債務', color: 'var(--g-debt)' }] });
  assert.match(c.innerHTML, /var\(--g-debt\)/);
  assert.match(c.innerHTML, /class="avg"/);
  assert.match(c.innerHTML, /月均/);
  assert.match(c.innerHTML, /債務/);
  assert.match(c.innerHTML, />2<\/text>/);
  clickOn(c, 'data-ym', '2026-02');
  assert.equal(picked, '2026-02');
  App.Charts.stackedMonths(c, { months, colors: ['var(--g-debt)', 'var(--g-need)'], selected: '2026-01', mode: 'pct', avg: 120, onPick() {} });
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

test('年度頁：每月圖可切換成收入，分段與收入卡相同、各自記住選取的分類', t => {
  const state = { v: 2, map: {}, imports: [{ from: '2026-01-01', to: '2026-12-08' }], tx: [
    { id: 's3', d: '2026-03-05', a: 100000, k: 'inc', s: '薪資', n: '薪資' },
    { id: 's5', d: '2026-05-05', a: 100000, k: 'inc', s: '薪資', n: '薪資' },
    { id: 'i3', d: '2026-03-21', a: 1000, k: 'inc', s: '利息', n: '利息' },
    { id: 'e3', d: '2026-03-10', a: 30000, k: 'exp', g: 'need', s: '居住', n: '居住' },
  ] };
  const { root, mchart, click } = ledgerView(t, state, [{ symbol: '2330', date: '2026-05-20', amount: 20000 }]);
  click('year', 'year', '2026');
  assert.equal(mtotal(root.innerHTML), '3.0萬');
  click('mkind', 'v', 'inc');
  assert.equal(mtotal(root.innerHTML), '22.1萬');
  assert.deepEqual([...root.innerHTML.matchAll(/data-act="mcat" data-g="([^"]+)"/g)].map(x => x[1]), ['薪資', '股息利息']);
  // 配色跟每月支出一樣：依序用三大類的顏色；舊的「利息」已併入股息利息，沒有「其他」
  assert.match(mchart.innerHTML, /fill:var\(--g-need\)/);
  assert.match(mchart.innerHTML, /fill:var\(--g-want\)/);
  assert.doesNotMatch(mchart.innerHTML, /--c-inc/);
  click('mcat', 'g', '薪資');
  assert.equal(mtotal(root.innerHTML), '2.1萬');
  click('mkind', 'v', 'exp');
  assert.equal(mtotal(root.innerHTML), '3.0萬');
  assert.match(root.innerHTML, /data-act="mcat" data-g="debt"/);
  click('mkind', 'v', 'inc');
  assert.equal(mtotal(root.innerHTML), '2.1萬');
});

test('長條圖：傳容器寬度時 viewBox 跟著變寬、長條依格子加寬；每根上方標數字', () => {
  const c = fakeContainer();
  const years = [2024, 2025, 2026].map(y => ({ year: y, label: String(y), inc: 800000, exp: 600000, value: 250000 }));
  App.Charts.yearPairs(c, { years, allOn: true, width: 350, height: 200 });
  assert.match(c.innerHTML, /viewBox="0 0 350 200"/);
  App.Charts.yearPairs(c, { years, allOn: true });
  assert.match(c.innerHTML, /viewBox="0 0 319 196"/);
  App.Charts.yearBars(c, { years, selected: 2026, width: 350, height: 124 });
  assert.match(c.innerHTML, /viewBox="0 0 350 124"/);
  assert.equal((c.innerHTML.match(/class="vl( off)?"/g) || []).length, 3);
  assert.equal((c.innerHTML.match(/class="vl off"/g) || []).length, 2);
  const months = [{ ym: '2026-01', label: '1', values: [20000, 7000] }, { ym: '2026-02', label: '2', values: [0, 300] }, { ym: '2026-03', label: '3', values: null }];
  App.Charts.stackedMonths(c, { months, colors: ['var(--g-debt)', 'var(--g-need)'], allOn: true, totals: true, width: 350, height: 220 });
  assert.match(c.innerHTML, /viewBox="0 0 350 220"/);
  assert.deepEqual([...c.innerHTML.matchAll(/class="vl"[^>]*>([^<]+)</g)].map(x => x[1]), ['2.7']);
  App.Charts.stackedMonths(c, { months, colors: [], allOn: true });
  assert.doesNotMatch(c.innerHTML, /class="vl/);
});

test('長條圖：年份多、格子窄時 X 軸改用兩位數年份，內頁數字不帶萬', () => {
  const c = fakeContainer();
  const many = Array.from({ length: 13 }, (_, i) => ({ year: 2014 + i, label: String(2014 + i), inc: 600000, exp: 240000, value: 277000 }));
  App.Charts.yearPairs(c, { years: many, allOn: true, width: 350 });
  assert.match(c.innerHTML, />'14<\/text>/);
  assert.doesNotMatch(c.innerHTML, />2014<\/text>/);
  App.Charts.yearBars(c, { years: many, selected: 2026, width: 350 });
  assert.match(c.innerHTML, /class="vl"[^>]*>27\.7<\/text>/);
  const few = many.slice(-5);
  App.Charts.yearBars(c, { years: few, selected: 2026, width: 350 });
  assert.match(c.innerHTML, />2026<\/text>/);
  assert.match(c.innerHTML, /class="vl"[^>]*>27\.7<\/text>/);
  assert.doesNotMatch(c.innerHTML, /class="vl[^"]*"[^>]*>[^<]*萬/);
});

test('每月圖：平均線與右端「均」標籤，月均只算有資料的月份', () => {
  const c = fakeContainer();
  const months = [{ ym: '2026-01', label: '1', values: [30000] }, { ym: '2026-02', label: '2', values: [10000] }, { ym: '2026-03', label: '3', values: null }];
  App.Charts.stackedMonths(c, { months, colors: ['var(--g-debt)'], allOn: true, avg: 20000, avgLabel: true, width: 350, height: 220 });
  assert.match(c.innerHTML, /class="avg"/);
  assert.match(c.innerHTML, /class="avg-t"[^>]*>均 2<\/text>/);
  assert.doesNotMatch(c.innerHTML, /月均/);
});

test('年度總覽：股息利息占比不到 2% 也單獨列，投資股利與銀行利息加在一起', t => {
  const state = yearlyState();
  state.tx.push({ id: 'bank-int', d: '2026-06-05', a: 400, k: 'inc', s: '股息利息', n: '虛構利息' });
  const { root, click } = ledgerView(t, state, [{ symbol: '2330', date: '2026-11-30', amount: 600 }]);
  click('year', 'year', '2026');
  const inc = cardOf(root.innerHTML, 'lg-incbar');
  assert.match(inc, /股息利息 <span class="pv">0\.1萬<\/span>/);
  assert.doesNotMatch(inc, /其他 <span/);
});

// ---- 明細頁改版：期間列、收支合計、分類／明細 ----
const label = html => html.match(/class="lg-plabel" data-act="month">([^<]+)</)[1];
const stepDisabled = (html, d) => new RegExp('data-act="pstep" data-d="' + d + '"[^>]*disabled').test(html);
const sumTiles = html => Object.fromEntries([...html.matchAll(/data-v="(inc|exp)" style="[^"]*"><small>[^<]+<\/small><b><span class="pv">([^<]+)</g)].map(x => [x[1], x[2]]));

function listState() {
  return { v: 2, map: {}, imports: [{ from: '2025-01-01', to: '2026-12-31' }], tx: [
    { id: 'a1', d: '2025-12-20', a: 700, k: 'exp', g: 'need', s: '飲食', n: '去年尾飲食', ac: '國泰 世華卡' },
    { id: 'a2', d: '2026-01-03', a: 300, k: 'exp', g: 'need', s: '飲食', n: '一月午餐', ac: '現金' },
    { id: 'a3', d: '2026-01-04', a: 100, k: 'exp', g: 'want', s: '旅遊', n: '一月車票', ac: '玉山 信用卡 白金' },
    { id: 'a4', d: '2026-01-05', a: 50, k: 'exp', n: '一月雜項' },
    { id: 'a5', d: '2026-01-06', a: 40000, k: 'inc', s: '薪資', n: '一月薪資', ac: '玉山 薪轉戶' },
    { id: 'a6', d: '2026-01-07', a: 9999, k: 'x', s: '轉帳', n: '一月自轉' },
    { id: 'a7', d: '2026-02-02', a: 200, k: 'exp', g: 'need', s: '飲食', n: '二月午餐', ac: '現金' },
  ] };
}
const DIV = [{ symbol: '2330', date: '2026-01-15', amount: 600 }];

test('明細：從總覽進來預設該年最新有紀錄的月份，‹ › 逐月跨年，到頭停用', t => {
  const { root, click } = ledgerView(t, listState(), DIV);
  click('year', 'year', '2026'); click('tab', 'v', 'list');
  assert.equal(label(root.innerHTML), '2026年2月');
  click('pstep', 'd', '-1'); assert.equal(label(root.innerHTML), '2026年1月');
  click('pstep', 'd', '-1'); assert.equal(label(root.innerHTML), '2025年12月');
  assert.match(root.innerHTML, /class="tb-t">2025 年</);
  assert.match(root.innerHTML, /去年尾飲食/);
  assert.ok(!stepDisabled(root.innerHTML, 1));
  click('pstep', 'd', '1'); click('pstep', 'd', '1');
  assert.equal(label(root.innerHTML), '2026年2月');
  // 往前走到第一個有紀錄年份的一月就停
  for (let i = 0; i < 13; i++) click('pstep', 'd', '-1');
  assert.equal(label(root.innerHTML), '2025年1月');
  assert.ok(stepDisabled(root.innerHTML, -1));
  click('pstep', 'd', '-1'); assert.equal(label(root.innerHTML), '2025年1月');
  // 往後走到最後一個有紀錄年份的十二月就停
  for (let i = 0; i < 23; i++) click('pstep', 'd', '1');
  assert.equal(label(root.innerHTML), '2026年12月');
  assert.ok(stepDisabled(root.innerHTML, 1));
  click('pstep', 'd', '1'); assert.equal(label(root.innerHTML), '2026年12月');
});

test('明細：全年模式 ‹ › 以年為單位且不超過有紀錄的年份', t => {
  const { root, click, app } = ledgerView(t, listState(), DIV);
  click('year', 'year', '2026'); click('tab', 'v', 'list');
  app.Views.openChooser = (title, o, cur, cb) => cb('');
  click('month');
  assert.equal(label(root.innerHTML), '2026年');
  assert.ok(stepDisabled(root.innerHTML, 1));
  assert.ok(!stepDisabled(root.innerHTML, -1));
  click('pstep', 'd', '-1');
  assert.equal(label(root.innerHTML), '2025年');
  assert.ok(stepDisabled(root.innerHTML, -1));
  assert.doesNotMatch(root.innerHTML, /▾/);
});

test('明細：收入／支出合計含股利、排除項目不計，點磚塊切換並標示選取', t => {
  const { root, click, app } = ledgerView(t, listState(), DIV);
  click('year', 'year', '2026'); click('tab', 'v', 'list');
  app.Views.openChooser = (title, o, cur, cb) => cb('01');
  click('month');
  assert.deepEqual(sumTiles(root.innerHTML), { inc: '40,600', exp: '450' });
  assert.match(root.innerHTML, /class="lg-sumt on" data-act="lkind" data-v="exp"/);
  click('lkind', 'v', 'inc');
  assert.match(root.innerHTML, /class="lg-sumt on" data-act="lkind" data-v="inc"/);
  assert.match(root.innerHTML, /一月薪資/);
  assert.doesNotMatch(root.innerHTML, /一月自轉|一月午餐|data-flt/);
});

test('明細：分類檢視列出細項（筆數、占比、金額大到小、未分類），收入多一列股利', t => {
  const { root, click } = ledgerView(t, listState(), DIV);
  click('year', 'year', '2026'); click('tab', 'v', 'list');
  click('pstep', 'd', '-1');
  click('lview', 'v', 'cats');
  assert.match(root.innerHTML, /支出分類/);
  const rows = [...root.innerHTML.matchAll(/class="cat-row go" data-act="cat" data-g="([^"]*)" data-s="([^"]*)"[^>]*>.*?<b>([^<]+)<\/b><small>(\d+) 筆明細<\/small>.*?<span class="pv">([^<]+)<\/span><\/b><small>(\d+%)<\/small>/g)].map(x => x.slice(3));
  assert.deepEqual(rows, [['飲食', '1', '300', '67%'], ['旅遊', '1', '100', '22%'], ['未分類', '1', '50', '11%']]);
  assert.match(root.innerHTML, /data-s="未分類"/);
  assert.match(root.innerHTML, /<span class="tile">未分<\/span>/);
  click('lkind', 'v', 'inc');
  assert.match(root.innerHTML, /收入分類/);
  const inc = [...root.innerHTML.matchAll(/class="cat-row( go)?"[^>]*>.*?<b>([^<]+)<\/b><small>([^<]+)<\/small>.*?<small>(\d+%)<\/small>/g)].map(x => [!!x[1], x[2], x[3], x[4]]);
  assert.deepEqual(inc, [[true, '薪資', '1 筆明細', '99%'], [false, '投資股利', '現金股利', '1%']]);
});

test('明細：點分類列帶著大類與細項回到明細，可用 ✕ 清掉', t => {
  const { root, click } = ledgerView(t, listState(), DIV);
  click('year', 'year', '2026'); click('tab', 'v', 'list');
  click('pstep', 'd', '-1');
  click('lview', 'v', 'cats');
  click('cat', 's', '旅遊');
  assert.match(root.innerHTML, /class="seg-btn active" data-act="lview" data-v="items"/);
  assert.match(root.innerHTML, /data-act="clearsub">旅遊 ✕</);
  assert.match(root.innerHTML, /一月車票/);
  assert.doesNotMatch(root.innerHTML, /一月午餐|一月雜項/);
  click('clearsub');   // 大類條件（非必要）仍在
  assert.match(root.innerHTML, /一月車票/);
  assert.doesNotMatch(root.innerHTML, /data-act="clearsub"|一月午餐/);
  click('lview', 'v', 'cats'); click('cat', 's', '未分類');
  assert.match(root.innerHTML, /data-act="clearsub">未分類 ✕</);
  assert.match(root.innerHTML, /一月雜項/);
  assert.doesNotMatch(root.innerHTML, /一月午餐|一月車票/);
});

test('明細：依月份分組、帳戶拆成標籤與文字、金額正負號、排除項目只在開關打開後出現', t => {
  const { root, click, app } = ledgerView(t, listState(), DIV);
  click('year', 'year', '2026');
  app.Views.openChooser = (title, o, cur, cb) => cb('');
  click('tab', 'v', 'list'); click('month');
  const html = root.innerHTML;
  assert.deepEqual([...html.matchAll(/class="lg-mh"><span>([^<]+)<\/span><span class="pv">([^<]*)</g)].map(x => [x[1], x[2]]),
    [['2026年2月', '200'], ['2026年1月', '450']]);
  assert.match(html, /<div class="it-date"><small>1月<\/small><b>3<\/b><\/div>/);
  assert.match(html, /<span class="ac-chip">玉山<\/span><span class="ac-rest">信用卡 白金<\/span>/);
  assert.match(html, /<span class="ac-chip">現金<\/span><\/div>/);
  assert.match(html, /class="it-s">旅遊<\/div><div class="tx-sym">一月車票<\/div>/);
  assert.match(html, /<div class="tx-amt">-<span class="pv">300<\/span>/);
  click('lkind', 'v', 'inc');
  assert.match(root.innerHTML, /<div class="tx-amt" style="color:[^"]*">\+<span class="pv">40,000<\/span>/);
  assert.doesNotMatch(root.innerHTML, /一月自轉/);
});

test('明細：有未分類的支出時多一顆「未分類 N」，沒有就不顯示', t => {
  const state = { v: 2, map: {}, imports: [{ from: '2026-01-01', to: '2026-03-31' }], tx: [
    { id: 'food', d: '2026-03-05', a: 300, k: 'exp', g: 'need', s: '飲食', n: '虛構便當' },
    { id: 'u1', d: '2026-03-06', a: 800, k: 'exp', g: null, s: '未分類', n: '虛構不明扣款', rv: 1 },
  ] };
  const { root, click } = ledgerView(t, state);
  click('year', 'year', '2026'); click('tab', 'v', 'list');
  assert.match(root.innerHTML, /data-flt="none"><i class="dot" style="background:var\(--chev\)"><\/i>未分類 1</);
  assert.deepEqual([...root.innerHTML.matchAll(/data-flt="([^"]*)"/g)].map(x => x[1]), ['', 'need', 'want', 'debt', 'none']);
});

test('明細：沒有未分類的支出時不顯示未分類那顆', t => {
  const state = { v: 2, map: {}, imports: [{ from: '2026-01-01', to: '2026-03-31' }], tx: [
    { id: 'food', d: '2026-03-05', a: 300, k: 'exp', g: 'need', s: '飲食', n: '虛構便當' },
  ] };
  const { root, click } = ledgerView(t, state);
  click('year', 'year', '2026'); click('tab', 'v', 'list');
  assert.doesNotMatch(root.innerHTML, /data-flt="none"/);
});

test('明細：排除的紀錄也列出（流出在支出、流入在收入），標「不計入」、不算進月合計，有「排除」篩選鈕', t => {
  const state = { v: 2, map: {}, imports: [{ from: '2026-01-01', to: '2026-03-31' }], tx: [
    { id: 'food', d: '2026-03-05', a: 300, sg: -1, k: 'exp', g: 'need', s: '飲食', n: '虛構便當' },
    { id: 'xo', d: '2026-03-06', a: 5000, sg: -1, k: 'x', g: null, s: '帳戶互轉', n: '虛構轉出' },
    { id: 'xi', d: '2026-03-07', a: 7000, sg: 1, k: 'x', g: null, s: '帳戶互轉', n: '虛構轉入' },
    { id: 'pay', d: '2026-03-08', a: 40000, sg: 1, k: 'inc', g: null, s: '薪資', n: '虛構薪水' },
  ] };
  const { root, click } = ledgerView(t, state);
  click('year', 'year', '2026'); click('tab', 'v', 'list');
  const html = root.innerHTML;
  assert.match(html, /<div class="it-s"><span class="x-tag">不計入<\/span>帳戶互轉<\/div><div class="tx-sym">虛構轉出/);
  assert.match(html, /class="tx-row it-row x"/);
  assert.doesNotMatch(html, /虛構轉入/);
  assert.match(html, /<span>2026年3月<\/span><span class="pv">300<\/span>/);   // 月合計不含排除
  assert.match(html, /data-flt="x"><i class="dot dot-x"><\/i>排除 1</);
  click('lkind', 'v', 'inc');
  assert.match(root.innerHTML, /虛構轉入/);
  assert.doesNotMatch(root.innerHTML, /虛構轉出/);
});
