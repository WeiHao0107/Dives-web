'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { App } = require('./harness');

test('stackSegments：由下往上堆、段間留 2px、0 值不佔高度', () => {
  assert.deepEqual(App.Charts.stackSegments([50, 0, 25, 25], 100, 200, 2), [{ y: 100, h: 100 }, { y: 100, h: 0 }, { y: 50, h: 48 }, { y: 0, h: 48 }]);
  assert.deepEqual(App.Charts.stackSegments([0, 0], 100, 200, 2), [{ y: 200, h: 0 }, { y: 200, h: 0 }]);
});

// 以下是補充的煙霧測試：用最小的假容器檢查兩張圖的輸出與點擊
function fakeContainer() { return { innerHTML: '', onclick: null }; }
const clickOn = (c, attr, val) => c.onclick({ target: { closest: () => ({ getAttribute: () => val }) } });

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
