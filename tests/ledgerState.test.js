/* App.Ledger — 狀態、匯入、分類對應與手動紀錄。 */
'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { App, resetStore } = require('./harness');
const L = App.Ledger;
beforeEach(() => resetStore());
const HEAD = '金融機構/手動新增,身分證字號,機構名稱,帳戶名稱,分類,明細描述,幣別,金額,消費日,入帳日,標籤,備註,帳戶停用時間,是否排除收支';
const line = o => ['A銀', 'A123***789', 'A銀', o.acct || '信用卡', o.mb, o.n || '測試', o.cur || 'TWD', o.amt, o.d || '2026/11/05', o.d || '2026/11/05', '', '', '', o.excl ? '是' : '否'].join(',');
const csv = (...rows) => '﻿' + [HEAD, ...rows.map(line)].join('\r\n');

test('匯入：預覽、寫入、重匯不重複', () => {
  const f = { name: 'Moneybook_明細_20261125_1.csv', text: csv({ mb: '飲食', amt: '-33' }, { mb: '薪資', amt: '78000', acct: '活儲' }, { mb: '繳信用卡費', amt: '-500', acct: '活儲' }, { mb: '寵物', amt: '-70' }) };
  const pv = L.previewImport([f]);
  assert.deepEqual([pv.add.length, pv.skipped, pv.bad, pv.rv], [4, 0, 0, 1]);
  assert.deepEqual(pv.counts, { exp: 2, inc: 1, x: 1 });
  assert.deepEqual(pv.cats[0], { mb: '寵物', k: 'exp', g: null, s: '未分類', n: 1, total: 70, mapped: false });
  assert.deepEqual(L.commitImport(pv), { ok: true, added: 4 });
  assert.equal(L.getState().tx.length, 4);
  assert.deepEqual(L.getState().imports.map(i => [i.from, i.to, i.added]), [['2026-11-05', '2026-11-25', 4]]);
  const again = L.previewImport([f]);
  assert.deepEqual([again.add.length, again.skipped], [0, 4]);
});
test('匯入：重疊的兩個檔只多出新的列', () => {
  L.commitImport(L.previewImport([{ name: 'a.csv', text: csv({ mb: '飲食', amt: '-33', d: '2026/06/01' }, { mb: '飲食', amt: '-40', d: '2026/06/30' }) }]));
  const pv = L.previewImport([{ name: 'b.csv', text: csv({ mb: '飲食', amt: '-40', d: '2026/06/30' }, { mb: '飲食', amt: '-40', d: '2026/06/30' }, { mb: '飲食', amt: '-55', d: '2026/07/02' }) }]);
  assert.deepEqual([pv.add.length, pv.skipped], [2, 1]);
});
test('匯入：選錯檔 → 列在 errors、不寫入', () => {
  const pv = L.previewImport([{ name: '發票.csv', text: '載具號碼,載具名稱,購買時間,商家名稱,發票金額\r\n/A,,2026-01-01 10:00:00,店,88.00' }]);
  assert.deepEqual([pv.add.length, pv.errors], [0, [{ name: '發票.csv', error: 'not-moneybook' }]]);
});
test('setMapping：重算 by:map、不動 by:user、可還原', () => {
  L.commitImport(L.previewImport([{ name: 'a.csv', text: csv({ mb: '健康', n: '魚油', amt: '-1200' }, { mb: '健康', n: '掛號', amt: '-420' }) }]));
  const [a, b] = L.getState().tx;
  L.updateRecord(b.id, { g: 'daily', s: '健康醫療' });
  assert.deepEqual(L.setMapping('健康', { k: 'exp', g: 'quality', s: '興趣活動' }), { ok: true, changed: 1 });
  const t = id => L.getState().tx.find(x => x.id === id);
  assert.deepEqual([t(a.id).s, t(a.id).by, t(b.id).s, t(b.id).by], ['興趣活動', 'map', '健康醫療', 'user']);
  L.setMapping('健康', null);
  assert.deepEqual([t(a.id).g, t(a.id).s, t(b.id).s], ['daily', '健康保健', '健康醫療']);
});
test('setMapping：把沒對應的分類補上後清掉待確認', () => {
  L.commitImport(L.previewImport([{ name: 'a.csv', text: csv({ mb: '寵物', amt: '-70' }) }]));
  assert.equal(L.pending().length, 1);
  L.setMapping('寵物', { k: 'exp', g: 'daily', s: '家用採購' });
  assert.deepEqual([L.pending().length, L.getState().tx[0].s], [0, '家用採購']);
});
test('手動新增、修改、刪除；可能重複會標待確認', () => {
  const m = L.addManual({ d: '2026-11-05', a: 180, k: 'exp', g: 'daily', s: '飲食', n: '午餐', ac: '現金' });
  assert.deepEqual([m.src, m.by, m.rv, m.h], ['manual', 'user', 0, undefined]);
  const pv = L.previewImport([{ name: 'a.csv', text: csv({ mb: '飲食', amt: '-180' }, { mb: '飲食', amt: '-99' }) }]);
  assert.deepEqual(pv.add.map(r => r.rv), [1, 0]);              // 同日同金額 → 可能和手動那筆重複
  assert.equal(L.updateRecord(m.id, { a: 200 }).a, 200);
  assert.equal(L.deleteRecord(m.id), true);
  assert.equal(L.getState().tx.length, 0);
});
test('外幣列沒填台幣金額不能改成計入', () => {
  L.commitImport(L.previewImport([{ name: 'a.csv', text: csv({ mb: '購物', amt: '-12.5', cur: 'USD' }) }]));
  const r = L.getState().tx[0];
  assert.equal(L.updateRecord(r.id, { k: 'exp', g: 'special', s: '購物' }), null);
  assert.equal(L.updateRecord(r.id, { k: 'exp', g: 'special', s: '購物', a: 410 }).a, 410);
});
test('存不進去（空間不足）→ ok:false、狀態不變', () => {
  const pv = L.previewImport([{ name: 'a.csv', text: csv({ mb: '飲食', amt: '-33' }) }]);
  const orig = localStorage.setItem; localStorage.setItem = () => { throw new Error('quota'); };
  try { assert.deepEqual(L.commitImport(pv), { ok: false, added: 0 }); } finally { localStorage.setItem = orig; }
  assert.equal(L.getState().tx.length, 0);
});
test('demoState：一年份假資料，四大類與收入都有', () => {
  const s = L.demoState(2026), m = L.monthSummary(s.tx, '2026-05');
  assert.ok(s.tx.length > 200 && s.imports.length === 1);
  assert.ok(m.inc > 0 && ['fixed', 'daily', 'quality', 'special'].every(g => m.byGroup[g] > 0));
  assert.deepEqual(L.demoState(2026).tx.map(t => t.a), s.tx.map(t => t.a));   // 固定種子，每次相同
});

test('狀態：每次讀取 store，清除記帳不影響投資，清除全部也會清記帳', () => {
  const empty = { v: 1, tx: [], map: {}, imports: [] };
  assert.equal(App.Store.getLedger(), null);
  assert.deepEqual(L.getState(), empty);
  const state = { ...empty, map: { 寵物: { k: 'x' } } };
  assert.equal(App.Store.setLedger(state), true);
  assert.deepEqual(L.getState(), state);
  L.getState().map.寵物.k = 'exp';
  assert.deepEqual(L.getState(), state);
  App.Store.setTransactions([{ id: 'fake-investment' }]);
  L.clearAll();
  assert.deepEqual(L.getState(), empty);
  assert.deepEqual(App.Store.getTransactions(), [{ id: 'fake-investment' }]);
  App.Store.setLedger(state);
  App.Store.clearAll();
  assert.equal(App.Store.getLedger(), null);
  assert.deepEqual(L.getState(), empty);
});

test('預覽不寫入：多檔去重、壞列、分類排序與各檔匯入統計', t => {
  const dirty = t.mock.method(App.Sync, 'markDirty');
  const pv = L.previewImport([
    { name: 'a.csv', text: csv({ mb: '飲食', amt: '-30', d: '2026/06/01' }, { mb: '薪資', amt: '1000', d: '2026/06/01' }, { mb: '寵物', amt: '-80', d: '2026/06/02' }, { mb: '飲食', amt: 'bad' }) },
    { name: 'b.csv', text: csv({ mb: '飲食', amt: '-30', d: '2026/06/01' }, { mb: '飲食', amt: '-30', d: '2026/06/01' }, { mb: '園藝', amt: '-120', d: '2026/06/03' }) },
    { name: 'wrong.csv', text: 'wrong' },
  ]);
  assert.equal(localStorage.length, 0);
  assert.equal(dirty.mock.callCount(), 0);
  assert.deepEqual([pv.add.length, pv.skipped, pv.bad, pv.rv], [5, 1, 1, 2]);
  assert.deepEqual(pv.cats.map(c => [c.mb, c.n, c.total, c.mapped]), [['園藝', 1, 120, false], ['寵物', 1, 80, false], ['薪資', 1, 1000, true], ['飲食', 2, 60, true]]);
  assert.deepEqual(pv.files, [{ name: 'a.csv', from: '2026-06-01', to: '2026-06-02' }, { name: 'b.csv', from: '2026-06-01', to: '2026-06-03' }]);
  assert.deepEqual(pv.errors, [{ name: 'wrong.csv', error: 'not-moneybook' }]);
  assert.deepEqual(L.commitImport(pv), { ok: true, added: 5 });
  assert.deepEqual(L.getState().imports.map(i => [i.file, i.from, i.to, i.added, i.skipped]), [['a.csv', '2026-06-01', '2026-06-02', 3, 0], ['b.csv', '2026-06-01', '2026-06-03', 2, 1]]);
  assert.ok(L.getState().imports.every(i => Number.isFinite(i.at)));
  assert.ok(!JSON.stringify(L.getState()).includes('A123'));
  assert.deepEqual(dirty.mock.calls.map(c => c.arguments), [['ledger']]);
});

test('匯入：另一個預覽先寫入後仍不重複，重匯可延長涵蓋範圍', () => {
  const text = csv({ mb: '飲食', amt: '-33' });
  const first = L.previewImport([{ name: 'a.csv', text }]);
  const later = L.previewImport([{ name: 'Moneybook_明細_20261125_1.csv', text }]);
  L.commitImport(first);
  assert.deepEqual(L.commitImport(later), { ok: true, added: 0 });
  assert.equal(L.getState().tx.length, 1);
  assert.deepEqual(L.getState().imports.map(i => [i.added, i.skipped]), [[1, 0], [0, 1]]);
  assert.equal(L.coverage(L.getState()).through, '2026-11-25');
});

test('setMapping：保留原始方向、外幣與排除旗標，未對應特殊名稱也可存', () => {
  L.commitImport(L.previewImport([{ name: 'a.csv', text: csv(
    { mb: '健康', amt: '-25' }, { mb: '健康', amt: '25' },
    { mb: '健康', amt: '-25', excl: true }, { mb: '健康', amt: '-12.5', cur: 'USD' },
    { mb: '__proto__', amt: '-7' }
  ) }]));
  const original = L.getState().tx.map(r => [r.id, r.h, r.sg, r.a, r.cur, r.fa]);
  assert.deepEqual(L.setMapping('健康', { k: 'inc', s: '其他' }), { ok: true, changed: 4 });
  assert.deepEqual(L.getState().tx.slice(0, 4).map(r => [r.k, r.g, r.s, r.rv]), [
    ['x', null, '方向不符', 1], ['inc', null, '其他', 0], ['x', null, '已排除', 0], ['x', null, '外幣', 1],
  ]);
  assert.deepEqual(L.getState().tx.map(r => [r.id, r.h, r.sg, r.a, r.cur, r.fa]), original);
  L.setMapping('健康', null);
  assert.equal(Object.hasOwn(L.getState().map, '健康'), false);
  assert.deepEqual(L.getState().tx.slice(0, 2).map(r => [r.k, r.s, r.rv]), [['exp', '健康保健', 0], ['x', '方向不符', 1]]);
  L.setMapping('__proto__', { k: 'exp', g: 'daily', s: '家用採購' });
  assert.equal(Object.hasOwn(L.getState().map, '__proto__'), true);
  assert.equal(L.getState().tx[4].s, '家用採購');
});

test('手動分類才清除待確認；匯入雜湊在編輯與重匯後不變', () => {
  const file = { name: 'a.csv', text: csv({ mb: '寵物', amt: '-70' }) };
  L.commitImport(L.previewImport([file]));
  const r = L.getState().tx[0];
  const edited = L.updateRecord(r.id, { n: '假想寵物店', a: 80, memo: '測試備註' });
  assert.deepEqual([edited.by, edited.rv, edited.h], ['map', 1, r.h]);
  const classified = L.updateRecord(r.id, { k: 'exp', g: 'daily', s: '家用採購' });
  assert.deepEqual([classified.by, classified.rv, classified.h], ['user', 0, r.h]);
  assert.equal(L.previewImport([file]).skipped, 1);
  assert.equal(L.updateRecord('missing', { a: 1 }), null);
  assert.equal(L.deleteRecord('missing'), false);
  const manual = L.addManual({ d: '2026-12-01', a: 12.5, k: 'inc', s: '其他', n: '假想收入', ac: '現金', memo: '測試' });
  assert.deepEqual([manual.a, manual.g, manual.memo, manual.mb, manual.sg], [13, null, '測試', undefined, undefined]);
});

test('外幣列的台幣金額必須是正整數，換算後保留原幣資訊', () => {
  L.commitImport(L.previewImport([{ name: 'a.csv', text: csv({ mb: '購物', amt: '-12.5', cur: 'USD' }) }]));
  const r = L.getState().tx[0];
  for (const a of [null, 0, -1, 12.5, NaN, Infinity, '410']) {
    assert.equal(L.updateRecord(r.id, { k: 'exp', g: 'special', s: '購物', a }), null);
    assert.deepEqual(L.getState().tx[0], r);
  }
  assert.deepEqual([L.updateRecord(r.id, { k: 'exp', g: 'special', s: '購物', a: 410 }).by, L.pending().length], ['user', 0]);
  const saved = L.updateRecord(r.id, { memo: '換算後備註' });
  assert.deepEqual([saved.a, saved.cur, saved.fa], [410, 'USD', 12.5]);
});

test('寫入失敗不改紀錄、對應或同步標記，所有成功操作才標記 ledger', t => {
  const dirty = t.mock.method(App.Sync, 'markDirty');
  const manual = L.addManual({ d: '2026-11-05', a: 180, k: 'exp', g: 'daily', s: '飲食', n: '假想午餐', ac: '現金' });
  const pv = L.previewImport([{ name: 'a.csv', text: csv({ mb: '飲食', amt: '-33' }) }]);
  const before = L.getState(), orig = localStorage.setItem;
  localStorage.setItem = () => { throw new Error('quota'); };
  try {
    assert.equal(App.Store.setLedger({ v: 1, tx: [], map: {}, imports: [] }), false);
    assert.deepEqual(L.commitImport(pv), { ok: false, added: 0 });
    assert.deepEqual(L.setMapping('飲食', { k: 'x' }), { ok: false, changed: 0 });
    assert.equal(L.addManual({ d: '2026-11-06', a: 20, k: 'exp', g: 'daily', s: '飲食' }), null);
    assert.equal(L.updateRecord(manual.id, { a: 200 }), null);
    assert.equal(L.deleteRecord(manual.id), false);
    L.clearAll();
  } finally { localStorage.setItem = orig; }
  assert.deepEqual(L.getState(), before);
  assert.equal(dirty.mock.callCount(), 1);
  L.commitImport(pv);
  L.setMapping('飲食', { k: 'x' });
  L.updateRecord(manual.id, { a: 200 });
  L.deleteRecord(manual.id);
  L.clearAll();
  assert.deepEqual(dirty.mock.calls.map(c => c.arguments), Array.from({ length: 6 }, () => ['ledger']));
});

test('Sync 尚未載入也能儲存', () => {
  const sync = App.Sync;
  try {
    delete App.Sync;
    L.addManual({ d: '2026-11-05', a: 10, k: 'inc', s: '其他' });
    assert.equal(L.getState().tx.length, 1);
  } finally { App.Sync = sync; }
});

test('demoState：完整狀態可重現、不讀時鐘或亂數、不寫入並涵蓋十二個月', () => {
  const now = Date.now, random = Math.random;
  let demo;
  try {
    Date.now = Math.random = () => { throw new Error('不可用未固定的時間或亂數'); };
    demo = L.demoState(2024);
    assert.deepEqual(L.demoState(2024), demo);
  } finally { Date.now = now; Math.random = random; }
  assert.equal(localStorage.length, 0);
  assert.equal(new Set(demo.tx.map(r => r.id)).size, demo.tx.length);
  assert.ok(demo.tx.every(r => r.d.startsWith('2024-') && Number.isInteger(r.a) && r.a > 0));
  const cov = L.coverage(demo);
  assert.deepEqual(cov, { ranges: [['2024-01-01', '2024-12-31']], through: '2024-12-31' });
  for (let month = 1; month <= 12; month++) {
    const ym = '2024-' + String(month).padStart(2, '0'), summary = L.monthSummary(demo.tx, ym);
    assert.equal(L.monthComplete(ym, cov), true);
    assert.ok(summary.inc > 0 && ['fixed', 'daily', 'quality', 'special'].every(g => summary.byGroup[g] > 0));
  }
});

test('setMapping：四捨五入為零仍依 sg 保留原始方向', () => {
  L.commitImport(L.previewImport([{ name: 'a.csv', text: csv({ mb: '飲食', amt: '-0.4' }, { mb: '薪資', amt: '0.4' }, { mb: '飲食', amt: '0' }) }]));
  L.setMapping('飲食', { k: 'exp', g: 'daily', s: '家用採購' });
  L.setMapping('薪資', null);
  assert.deepEqual(L.getState().tx.map(r => [r.a, r.sg, r.k, r.s, r.rv]), [
    [0, -1, 'exp', '家用採購', 0], [0, 1, 'inc', '薪資', 0], [0, 0, 'x', '方向不符', 1],
  ]);
});

test('編輯台幣收支不能清空金額，失敗時保留原紀錄', () => {
  const r = L.addManual({ d: '2026-11-05', a: 180, k: 'exp', g: 'daily', s: '飲食' });
  for (const a of [null, undefined, NaN, Infinity, 0, -1, 0.1]) {
    assert.equal(L.updateRecord(r.id, { a }), null);
    assert.deepEqual(L.getState().tx[0], r);
  }
});

test('缺幣別仍按外幣待確認處理，改對應不能當成台幣', () => {
  const text = csv({ mb: '購物', amt: '-12.5', cur: 'USD' }).replace(',USD,', ',,');
  L.commitImport(L.previewImport([{ name: 'a.csv', text }]));
  const r = L.getState().tx[0];
  L.setMapping('購物', { k: 'exp', g: 'special', s: '電子產品' });
  assert.deepEqual([L.getState().tx[0].k, L.getState().tx[0].s, L.getState().tx[0].rv], ['x', '外幣', 1]);
  assert.equal(L.updateRecord(r.id, { k: 'exp', g: 'special', s: '電子產品' }), null);
});

test('previewImport：分類列照對應表呈現；被排除、外幣、方向不符的列另外計數', () => {
  const pv = L.previewImport([{ name: 'a.csv', text: csv(
    { mb: '購物', amt: '-12.5', cur: 'USD' }, { mb: '購物', amt: '-900' }, { mb: '購物', amt: '-100', excl: true },
    { mb: '飲食', amt: '50' }, { mb: '繳信用卡費', amt: '-500' }, { mb: '旅遊', amt: '-300', excl: true }) }]);
  assert.deepEqual(pv.counts, { exp: 1, inc: 0, x: 5 });
  assert.deepEqual(pv.excl, { flagged: 2, foreign: 1, mismatch: 1 });
  assert.deepEqual(pv.cats, [
    { mb: '購物', k: 'exp', g: 'special', s: '購物', n: 1, total: 900, mapped: true },      // 第一筆是外幣也不影響
    { mb: '繳信用卡費', k: 'x', g: null, s: '繳信用卡費', n: 1, total: 500, mapped: true },
  ]);                                                                                         // 旅遊、飲食沒有照對應走的列 → 不列出
});

test('刪除匯入的紀錄只改成不計入，重匯不會再跑出來；手動紀錄仍真的刪除', () => {
  const f = { name: 'a.csv', text: csv({ mb: '飲食', amt: '-33' }, { mb: '飲食', amt: '-44' }) };
  L.commitImport(L.previewImport([f]));
  const [a, b] = L.getState().tx;
  assert.equal(L.deleteRecord(a.id), true);
  assert.equal(L.getState().tx.length, 2);
  const x = L.getState().tx.find(r => r.id === a.id);
  assert.deepEqual([x.k, x.s, x.by, x.g, x.rv], ['x', '已刪除', 'user', null, 0]);
  assert.equal(L.monthSummary(L.getState().tx, '2026-11').exp, b.a);
  const again = L.previewImport([f]);
  assert.deepEqual([again.add.length, again.skipped], [0, 2]);
  const m = L.addManual({ d: '2026-11-06', a: 10, k: 'exp', g: 'daily', s: '飲食' });
  assert.equal(L.deleteRecord(m.id), true);
  assert.equal(L.getState().tx.length, 2);
});
test('setMapping 不清掉「可能重複」旗標', () => {
  L.addManual({ d: '2026-11-05', a: 180, k: 'exp', g: 'daily', s: '飲食', n: '午餐' });
  L.commitImport(L.previewImport([{ name: 'a.csv', text: csv({ mb: '飲食', amt: '-180' }) }]));
  const imp = () => L.getState().tx.find(r => r.src === 'mb');
  assert.equal(imp().rv, 1);
  L.setMapping('飲食', { k: 'exp', g: 'daily', s: '家用採購' });
  assert.deepEqual([imp().s, imp().rv], ['家用採購', 1]);
});
