/* 深色模式（v134）：主題偏好 auto|light|dark，預設 auto(跟隨系統)。 */
'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { App, resetStore } = require('./harness');
const S = App.Store;

beforeEach(() => resetStore());

test('getTheme：預設 auto', () => {
  assert.equal(S.getTheme(), 'auto');
});

test('setTheme/getTheme：light、dark、auto 往返', () => {
  S.setTheme('dark');
  assert.equal(S.getTheme(), 'dark');
  S.setTheme('light');
  assert.equal(S.getTheme(), 'light');
  S.setTheme('auto');
  assert.equal(S.getTheme(), 'auto');
});

test('getTheme：無效值回退 auto', () => {
  localStorage.setItem('dives_theme', 'neon');
  assert.equal(S.getTheme(), 'auto');
});

// ---- 圖表色變數：淺色 :root 與深色 :root[data-theme="dark"] 都要完整定義 ----
const fs = require('node:fs');
const path = require('node:path');
const CSS = fs.readFileSync(path.join(__dirname, '../css/style.css'), 'utf8');
const lightBlock = (CSS.match(/:root\s*\{([^}]*)\}/) || [])[1] || '';
const darkBlock = (CSS.match(/:root\[data-theme="dark"\]\s*\{([^}]*)\}/) || [])[1] || '';
const CHART_VARS = [
  '--ch-us', '--ch-tw', '--ch-crypto', '--ch-total', '--ch-nw', '--ch-cash', '--ch-invest', '--ch-liab', '--ch-fut',
  '--ch-mv', '--ch-cost', '--ch-in', '--ch-pl', '--ch-rep',
  '--ch-cash-ink', '--ch-invest-ink', '--ch-fut-ink', '--ch-liab-ink',
  ...Array.from({ length: 9 }, (_, i) => '--al-' + (i + 1)), '--al-other',
];

test('圖表色：淺色／深色主題區塊都定義了每個 --ch-* / --al-* 變數（#RRGGBB）', () => {
  assert.ok(lightBlock.length > 0 && darkBlock.length > 0, '找得到兩個主題區塊');
  for (const [name, block] of [['light', lightBlock], ['dark', darkBlock]]) {
    for (const v of CHART_VARS) {
      assert.match(block, new RegExp(v + '\\s*:\\s*#[0-9A-Fa-f]{6}\\s*;'), `${name} 缺少 ${v}`);
    }
  }
});

test('圖表色：幾個代表值（淺／深）', () => {
  assert.match(lightBlock, /--ch-us:\s*#4E79A7/);
  assert.match(darkBlock, /--ch-us:\s*#3A6DB5/);
  assert.match(lightBlock, /--al-9:\s*#D4695F/);
  assert.match(darkBlock, /--al-other:\s*#6B665F/);
});

test('圖表色：圖表 JS 不再寫死舊的色碼，改用 var(--ch-*)', () => {
  const old = /#E8823C|#4A82C8|#9B59D0|#0F766E|#34C759['"],\s*'oc-green|#8E9BEF|#E5A322|#B47D12|#2F80ED|#4B3F9E|#8B7FE0|#A8A29E['"],\s*dash/i;
  for (const f of ['charts.js', 'views.js', 'views-futures.js']) {
    const src = fs.readFileSync(path.join(__dirname, '../js', f), 'utf8');
    assert.doesNotMatch(src, old, f + ' 仍有寫死的圖表色碼');
  }
  const charts = fs.readFileSync(path.join(__dirname, '../js/charts.js'), 'utf8');
  assert.match(charts, /periodPnl >= 0 \? 'var\(--gain\)' : 'var\(--loss\)'/, '本期損益長條：正＝--gain、負＝--loss');
});

test('圖表色：報表本期損益長條在 SVG 輸出使用 var(--gain)/var(--loss)', () => {
  const vm = require('node:vm');
  const el = { innerHTML: '', clientWidth: 340, querySelector: () => null, appendChild() {}, addEventListener() {} };
  const ctx = vm.createContext({ window: {}, document: { createElement: () => ({ style: {} }) }, console });
  ctx.window.App = ctx.App = { Util: {} };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/charts.js'), 'utf8'), ctx);
  try {
    ctx.window.App.Charts.reportColumn(el, [{ label: 'a', periodPnl: 100 }, { label: 'b', periodPnl: -50 }], 'periodPnl');
  } catch (e) { /* 事件綁定需要 DOM；只關心已寫入的 innerHTML */ }
  assert.match(el.innerHTML, /fill:var\(--gain\)/);
  assert.match(el.innerHTML, /fill:var\(--loss\)/);
});
