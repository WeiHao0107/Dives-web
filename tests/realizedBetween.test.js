/* C.realizedBetween：某段期間賣出的已實現損益（TWD）。記帳年度檢視用它顯示「股市已實現」。 */
'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { App, resetStore } = require('./harness');
const C = App.Calc, S = App.Store;
beforeEach(() => resetStore());
const at = iso => Date.parse(iso + 'T12:00:00+08:00');

test('realizedBetween：依成交日加總；美股以目前匯率換算；含首尾日', () => {
  S.setFxRate(30);
  S.setRealized([
    { id: 'a', symbol: '2330', realizedPnl: 1000, time: at('2026-03-05') },
    { id: 'b', symbol: 'AAPL', realizedPnl: 100, time: at('2026-06-10') },
    { id: 'c', symbol: '2330', realizedPnl: -400, time: at('2025-12-30') },
    { id: 'd', symbol: '0050', realizedPnl: 250, time: at('2026-12-31') },
  ]);
  assert.equal(C.realizedBetween('2026-01-01', '2026-12-31'), 1000 + 100 * 30 + 250);
  assert.equal(C.realizedBetween('2026-01-01', '2026-03-31'), 1000);          // 同期口徑：只到 3 月底
  assert.equal(C.realizedBetween('2025-01-01', '2025-12-31'), -400);
  assert.equal(C.realizedBetween('2026-06-10', '2026-06-10'), 3000);          // 含首尾
  assert.equal(C.realizedBetween('2024-01-01', '2024-12-31'), 0);
});
test('realizedBetween：沒有賣出紀錄 → 0', () => {
  assert.equal(C.realizedBetween('2026-01-01', '2026-12-31'), 0);
});
