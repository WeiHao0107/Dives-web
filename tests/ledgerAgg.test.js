/* App.Ledger — 涵蓋範圍與月／年彙總。spec §7（資料涵蓋範圍）§8 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { App } = require('./harness');
const L = App.Ledger;
const R = (d, a, g, s, k) => ({ id: d + a + s, d, a, k: k || 'exp', g: g || null, s, src: 'mb', by: 'map', rv: 0 });
const cov = L.coverage({ tx: [], imports: [{ from: '2026-01-01', to: '2026-12-08' }] });

test('yearTable：往年用全年實際值，今年用完整月份並和去年同期比較', () => {
  const tx = [];
  for (let m = 1; m <= 12; m++) {
    const mm = String(m).padStart(2, '0');
    tx.push(R(`2024-${mm}-05`, 600, 'daily', '飲食'), R(`2025-${mm}-05`, 800, 'daily', '飲食'));
    if (m <= 6) tx.push(R(`2026-${mm}-05`, 1000, 'daily', '飲食'));
  }
  const c = L.coverage({ tx: [], imports: [{ from: '2024-01-01', to: '2026-06-08' }] });
  const table = L.yearTable(tx, c);
  assert.deepEqual(table.map(x => [x.year, x.partial, x.months, x.s.exp, x.s.estimated]),
    [[2024, false, 12, 7200, false], [2025, false, 12, 9600, false], [2026, true, 5, 5000, false]]);
  assert.equal(table[0].cmp, null);
  assert.equal(table[1].cmp.exp, 7200);
  assert.equal(table[2].cmp.exp, 4000);
});

test('yearTable：一月初尚無完整月份時只列到去年', () => {
  const tx = [R('2025-12-05', 800, 'daily', '飲食'), R('2026-12-05', 1000, 'daily', '飲食'), R('2027-01-03', 50, 'daily', '飲食')];
  const c = L.coverage({ tx: [], imports: [{ from: '2025-01-01', to: '2027-01-08' }] });
  assert.deepEqual(L.yearTable(tx, c).map(x => [x.year, x.partial, x.s.exp, x.s.estimated]),
    [[2025, false, 800, false], [2026, false, 1000, false]]);
});

test('yearTable：涵蓋至十二月三十一日即為完整年度', () => {
  const tx = [R('2026-12-31', 900, 'daily', '飲食')];
  const c = L.coverage({ tx: [], imports: [{ from: '2026-01-01', to: '2026-12-31' }] });
  assert.deepEqual(L.yearTable(tx, c).map(x => [x.year, x.partial, x.months, x.s.exp, x.s.estimated]),
    [[2026, false, 12, 900, false]]);
});

test('yearTable：沒有資料回傳空陣列', () => {
  assert.deepEqual(L.yearTable([], L.coverage({ tx: [], imports: [] })), []);
});

test('coverage 與月份狀態', () => {
  assert.equal(cov.through, '2026-12-08');
  assert.deepEqual([L.monthComplete('2026-11', cov), L.monthComplete('2026-12', cov), L.monthHasData('2026-12', cov), L.monthHasData('2025-12', cov)], [true, false, true, false]);
  const c = L.coverage({ tx: [{ d: '2027-02-10', src: 'manual' }, { d: '2026-03-01', src: 'mb' }], imports: [{ from: '2026-01-01', to: '2026-06-30' }, { from: '2026-06-01', to: '2026-12-08' }] });
  assert.deepEqual(c.ranges, [['2026-01-01', '2026-12-08'], ['2027-02-10', '2027-02-10']]);
  assert.equal(L.coverage({ tx: [], imports: [] }).through, null);
});
test('monthSummary：不計入的不算、未分類算進總額', () => {
  const tx = [R('2026-11-03', 24000, 'fixed', '貸款'), R('2026-11-05', 330, 'daily', '飲食'), R('2026-11-09', 500, null, '未分類'),
    R('2026-11-05', 78000, null, '薪資', 'inc'), R('2026-11-06', 16713, null, '繳信用卡費', 'x'), R('2026-10-30', 999, 'daily', '飲食')];
  const m = L.monthSummary(tx, '2026-11');
  assert.deepEqual([m.exp, m.inc, m.count], [24830, 78000, 4]);
  assert.deepEqual(m.byGroup, { fixed: 24000, daily: 330, quality: 0, special: 0, none: 500 });
  assert.equal(m.bySub['daily|飲食'], 330);
  assert.deepEqual(m.byInc, { 薪資: 78000 });
});
test('monthCompare：沒過完的月份和上月同期比', () => {
  const tx = [R('2026-12-03', 100, 'daily', '飲食'), R('2026-11-02', 40, 'daily', '飲食'), R('2026-11-08', 60, 'daily', '飲食'), R('2026-11-20', 900, 'daily', '飲食')];
  assert.deepEqual(L.monthCompare(tx, '2026-12', cov), { prev: 100, partial: true, throughDay: 8 });
  assert.deepEqual(L.monthCompare(tx, '2026-11', cov), { prev: 0, partial: false, throughDay: null });
});
test('monthlyAverage：只算過完的月份', () => {
  const c = L.coverage({ tx: [], imports: [{ from: '2026-09-01', to: '2026-12-08' }] });
  const tx = [R('2026-09-10', 300, 'daily', '飲食'), R('2026-10-10', 600, 'daily', '飲食'), R('2026-11-10', 900, 'daily', '飲食'), R('2026-12-01', 5000, 'daily', '飲食')];
  assert.equal(L.monthlyAverage(tx, c), 600);
  assert.equal(L.monthlyAverage([], L.coverage({ tx: [], imports: [] })), null);
});
test('yearSummary：同期、全年推估、資料不完整、年增', () => {
  const tx = [];
  for (let m = 1; m <= 11; m++) { const mm = String(m).padStart(2, '0'); tx.push(R(`2026-${mm}-05`, 1000, 'daily', '飲食'), R(`2026-${mm}-05`, 3000, null, '薪資', 'inc'), R(`2025-${mm}-05`, 800, 'daily', '飲食')); }
  tx.push(R('2026-12-02', 200, 'daily', '飲食'), R('2025-12-05', 800, 'daily', '飲食'));
  const c = L.coverage({ tx: [], imports: [{ from: '2025-01-01', to: '2026-12-08' }] });
  assert.deepEqual(L.years(tx, c), [2025, 2026]);
  const s = L.yearSummary(tx, c, 2026, 'same'), p = L.yearSummary(tx, c, 2025, 'same');
  assert.deepEqual([s.exp, s.inc, s.months, s.estimated, p.exp, p.incomplete], [11000, 33000, 11, false, 8800, false]);
  assert.deepEqual(L.yoy(s, p), { exp: 25, inc: null, bal: 30800, rate: null });
  const f = L.yearSummary(tx, c, 2026, 'full'), pf = L.yearSummary(tx, c, 2025, 'full');
  assert.deepEqual([f.exp, f.inc, f.estimated, f.actual.exp, pf.exp, pf.estimated], [12000, 36000, true, 11200, 9600, false]);
  const c2 = L.coverage({ tx: [], imports: [{ from: '2025-07-01', to: '2026-12-08' }] });
  const h = L.yearSummary(tx, c2, 2025, 'full');
  assert.deepEqual([h.incomplete, h.estimated, h.exp, h.months], [true, false, 4800, 6]);
  assert.deepEqual(L.yoy(L.yearSummary(tx, c2, 2026, 'full'), h), { exp: null, inc: null, bal: null, rate: null });
  assert.deepEqual(L.years(tx, L.coverage({ tx: [], imports: [{ from: '2025-12-31', to: '2026-12-08' }] })), [2026]);   // 2025 沒有過完的月份
});

test('coverage：相鄰區間與手動首末日合併，保留中間缺口且不改輸入', () => {
  const state = {
    tx: [{ d: '2024-03-31', src: 'manual' }, { d: '2024-03-01', src: 'manual' }, { d: '2023-01-01', src: 'mb' }],
    imports: [{ from: '2024-02-15', to: '2024-02-29' }, { from: '2023-12-01', to: '2023-12-31' },
      { from: '2024-01-01', to: '2024-02-14' }, { from: '2024-05-01', to: '2024-05-31' }],
  };
  const before = JSON.stringify(state);
  const c = L.coverage(state);
  assert.deepEqual(c, { ranges: [['2023-12-01', '2024-03-31'], ['2024-05-01', '2024-05-31']], through: '2024-05-31' });
  assert.equal(L.monthComplete('2024-02', c), true);
  assert.equal(L.monthHasData('2024-04', c), false);
  assert.equal(JSON.stringify(state), before);
  const gap = L.coverage({ tx: [], imports: [{ from: '2024-02-01', to: '2024-02-14' }, { from: '2024-02-16', to: '2024-02-29' }] });
  assert.equal(L.monthComplete('2024-02', gap), false);
});
test('monthComplete：閏年與世紀年的二月月底', () => {
  for (const [year, last, complete] of [[2024, 28, false], [2024, 29, true], [2000, 28, false], [2100, 28, true]]) {
    const c = L.coverage({ tx: [], imports: [{ from: `${year}-02-01`, to: `${year}-02-${last}` }] });
    assert.equal(L.monthComplete(`${year}-02`, c), complete);
  }
});
test('monthCompare：跨年同期與上月較短的月底', () => {
  const c = L.coverage({ tx: [], imports: [{ from: '2025-12-01', to: '2026-01-08' }] });
  const tx = [R('2025-12-08', 70, 'daily', '飲食'), R('2025-12-09', 900, 'daily', '飲食'), R('2025-12-02', 500, null, '薪資', 'inc')];
  assert.deepEqual(L.monthCompare(tx, '2026-01', c), { prev: 70, partial: true, throughDay: 8 });
  const leap = L.coverage({ tx: [], imports: [{ from: '2024-02-01', to: '2024-03-30' }] });
  assert.deepEqual(L.monthCompare([R('2024-02-29', 120, 'daily', '飲食'), R('2024-03-01', 900, 'daily', '飲食')], '2024-03', leap),
    { prev: 120, partial: true, throughDay: 30 });
});
test('monthlyAverage：取最近十二個完整月份，含零支出月份但排除缺口', () => {
  const c = L.coverage({ tx: [], imports: [{ from: '2024-10-01', to: '2025-03-31' }, { from: '2025-05-01', to: '2025-12-08' }] });
  const tx = [R('2024-10-01', 9000, 'daily', '飲食'), R('2024-12-01', 120, 'daily', '飲食'), R('2025-01-01', 240, 'daily', '飲食'),
    R('2025-04-01', 8888, 'daily', '飲食'), R('2025-11-01', 360, 'daily', '飲食'), R('2025-12-01', 9999, 'daily', '飲食')];
  assert.equal(L.monthlyAverage(tx, c), 60);
});
test('yearSummary：全年推估同步放大分類，actual 保留未過完月份的收支', () => {
  const c = L.coverage({ tx: [], imports: [{ from: '2026-01-01', to: '2026-03-08' }] });
  const tx = [R('2026-01-05', 100, 'fixed', '貸款'), R('2026-02-05', 50, null, '未分類'), R('2026-02-06', 300, null, '薪資', 'inc'),
    R('2026-03-01', 25, 'daily', '飲食'), R('2026-03-02', 40, null, '利息', 'inc')];
  const before = JSON.stringify({ tx, c });
  const s = L.yearSummary(tx, c, 2026, 'full');
  assert.deepEqual([s.exp, s.inc, s.months, s.estimated, s.incomplete], [900, 1800, 2, true, false]);
  assert.deepEqual(s.byGroup, { fixed: 600, daily: 0, quality: 0, special: 0, none: 300 });
  assert.deepEqual(s.byInc, { 薪資: 1800 });
  assert.deepEqual([s.actual.exp, s.actual.inc], [175, 340]);   // v187 起 actual 另帶 byGroup／bySub／byInc（見下一個測試）
  assert.equal(JSON.stringify({ tx, c }), before);
});
test('yoy：收支年增、結餘差與儲蓄率百分點，任一年度不完整則不比較', () => {
  const cur = { exp: 150, inc: 600, incomplete: false };
  const prev = { exp: 200, inc: 400, incomplete: false };
  assert.deepEqual(L.yoy(cur, prev), { exp: -25, inc: 50, bal: 250, rate: 25 });
  assert.deepEqual(L.yoy({ ...cur, incomplete: true }, prev), { exp: null, inc: null, bal: null, rate: null });
  assert.deepEqual(L.yoy(cur, { exp: 0, inc: 0, incomplete: false }), { exp: null, inc: null, bal: 450, rate: null });
});

test('yearSummary：今年還沒有過完的月份（一月初）時，同期口徑不可把往年算成 0', () => {
  const tx = [];
  for (let m = 1; m <= 12; m++) { const mm = String(m).padStart(2, '0'); tx.push(R(`2026-${mm}-05`, 1000, 'daily', '飲食'), R(`2025-${mm}-05`, 800, 'daily', '飲食')); }
  tx.push(R('2027-01-03', 50, 'daily', '飲食'));
  const c = L.coverage({ tx: [], imports: [{ from: '2025-01-01', to: '2027-01-08' }] });
  assert.deepEqual(L.years(tx, c), [2025, 2026]);
  const s = L.yearSummary(tx, c, 2026, 'same'), p = L.yearSummary(tx, c, 2025, 'same');
  assert.deepEqual([s.exp, s.months, s.incomplete, s.estimated, p.exp], [12000, 12, false, false, 9600]);
  assert.equal(L.yoy(s, p).exp, 25);
});

test('yearSummary：bySub 與 actual 的分項；推估時同比例放大', () => {
  const tx = [];
  for (let m = 1; m <= 11; m++) { const mm = String(m).padStart(2, '0'); tx.push(R(`2026-${mm}-05`, 1000, 'daily', '飲食'), R(`2026-${mm}-06`, 500, 'special', '旅遊'), R(`2026-${mm}-05`, 3000, null, '薪資', 'inc')); }
  tx.push(R('2026-12-02', 200, 'daily', '飲食'));
  const c = L.coverage({ tx: [], imports: [{ from: '2026-01-01', to: '2026-12-08' }] });
  const s = L.yearSummary(tx, c, 2026, 'same');
  assert.deepEqual(s.bySub, { 'daily|飲食': 11000, 'special|旅遊': 5500 });
  const f = L.yearSummary(tx, c, 2026, 'full');
  assert.deepEqual(f.bySub, { 'daily|飲食': 12000, 'special|旅遊': 6000 });
  assert.deepEqual(f.actual.bySub, { 'daily|飲食': 11200, 'special|旅遊': 5500 });
  assert.deepEqual([f.actual.byGroup.daily, f.actual.byGroup.special, f.actual.byInc.薪資, f.actual.exp, f.actual.inc], [11200, 5500, 33000, 16700, 33000]);
});
