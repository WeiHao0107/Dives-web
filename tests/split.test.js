/* 股票分割：股數與均價調整、已實現損益、補登分割前交易、反分割、待確認清單、歷史走勢（台股原始價／美股還原價）、CSV */
'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { App, resetStore } = require('./harness');
const S = App.Store, C = App.Calc, U = App.Util, Api = App.Api;
beforeEach(() => { resetStore(); try { localStorage.removeItem('dives_split_skip'); } catch (e) {} });
const T = (iso, hm) => Date.parse(iso + 'T' + (hm || '12:00') + ':00+08:00');
const buy = (sym, shares, price, iso, o) => C.addTransaction(Object.assign({ symbolInput: sym, type: 'BUY', shares, price, fee: 0, time: T(iso) }, o));
const sell = (sym, shares, price, iso) => C.addTransaction({ symbolInput: sym, type: 'SELL', shares, price, fee: 0, time: T(iso) });
const pos = sym => C.computeAvgCostPosition(S.getTransactions().filter(t => t.symbol === sym));

test('1 拆 5：股數 ×5、均價 ÷5、總成本不變；存成 STOCK_DIV（多出來的股數）', () => {
  buy('00662', 1000, 100, '2026-10-01', { market: 'tse' });
  const r = C.addSplit({ symbolInput: '00662', ratio: 5, date: '2026-11-17' });
  assert.equal(r.ok, true);
  assert.equal(r.before, 1000); assert.equal(r.after, 5000);
  const p = pos('00662');
  assert.equal(p.shares, 5000);
  assert.ok(Math.abs(p.avgCost - 20) < 1e-9);
  const row = S.getTransactions().find(t => t.split);
  assert.equal(row.type, 'STOCK_DIV'); assert.equal(row.shares, 4000); assert.equal(row.price, 0);
  assert.equal(U.isoDate(new Date(row.time)), '2026-11-17');
  // 市值：新股數 × 新股價
  S.setPrices({ '00662': { price: 23, dailyChange: 0, prevClose: 23 } });
  const bp = C.buildPositions().find(x => x.symbol === '00662');
  assert.equal(bp.marketValue, 115000);
});

test('生效日當天的交易算分割後；分割前後的賣出損益都用當時的均價', () => {
  buy('00662', 1000, 100, '2026-10-01', { market: 'tse' });
  sell('00662', 200, 110, '2026-11-05');                    // 分割前賣：均價 100
  buy('00662', 500, 23, '2026-11-17');                      // 生效日當天買：已是分割後的股數
  C.addSplit({ symbolInput: '00662', ratio: 5, date: '2026-11-17' });
  sell('00662', 1000, 25, '2026-11-18');                    // 分割後賣
  const p = pos('00662');
  assert.equal(p.shares, 800 * 5 + 500 - 1000);
  const rz = S.getRealized().filter(x => x.symbol === '00662').sort((a, b) => a.time - b.time);
  assert.equal(rz.length, 2);
  assert.ok(Math.abs(rz[0].realizedPnl - 200 * 10) < 1e-6);
  const avg = (800 * 100 + 500 * 23) / 4500;                // 分割後均價
  assert.ok(Math.abs(rz[1].avgCost - avg) < 1e-9);
  assert.ok(Math.abs(rz[1].realizedPnl - 1000 * (25 - avg)) < 1e-6);
});

test('補登或修改分割前的交易 → 分割紀錄的股數跟著重算', () => {
  buy('00662', 1000, 100, '2026-10-01', { market: 'tse' });
  C.addSplit({ symbolInput: '00662', ratio: 5, date: '2026-11-17' });
  buy('00662', 200, 105, '2026-10-20');                     // 後來才補登的分割前買入
  assert.equal(pos('00662').shares, 6000);
  assert.equal(S.getTransactions().find(t => t.split).shares, 4800);
  const first = S.getTransactions().find(t => t.type === 'BUY' && t.shares === 1000);
  C.updateTransaction(first.id, { type: 'BUY', shares: 500, price: 100, fee: 0, time: first.time });
  assert.equal(pos('00662').shares, 3500);
  assert.equal(S.getTransactions().find(t => t.split).shares, 2800);
  // 刪掉分割 → 回到原本的股數
  assert.equal(C.deleteTransaction(S.getTransactions().find(t => t.split).id).ok, true);
  assert.equal(pos('00662').shares, 700);
});

test('反分割 5 併 1：股數 ÷5；之後的賣出不能超過併股後的持股', () => {
  buy('00674R', 5000, 5, '2026-03-01', { market: 'tse' });
  sell('00674R', 600, 26, '2026-05-01');
  const bad = C.addSplit({ symbolInput: '00674R', ratio: 0.1, date: '2026-04-22' });   // 10 併 1 → 剩 500，後面賣 600 會超賣
  assert.equal(bad.ok, false);
  assert.equal(S.getTransactions().some(t => t.split), false);
  const r = C.addSplit({ symbolInput: '00674R', ratio: 0.2, date: '2026-04-22' });
  assert.equal(r.ok, true); assert.equal(r.after, 1000);
  assert.equal(pos('00674R').shares, 400);
  assert.equal(S.getTransactions().find(t => t.split).shares, -4000);
  assert.equal(C.splitLabel(0.2), '5 併 1'); assert.equal(C.splitLabel(5), '1 拆 5');
  const rz = S.getRealized().find(x => x.symbol === '00674R');
  assert.ok(Math.abs(rz.avgCost - 25) < 1e-9);               // 併股後均價 ×5
});

test('防呆：比例不對、生效日前沒有持股、同一次分割重複記錄', () => {
  buy('00662', 1000, 23, '2026-11-18', { market: 'tse' });   // 分割後才買
  assert.equal(C.addSplit({ symbolInput: '00662', ratio: 5, date: '2026-11-17' }).ok, false);
  assert.equal(C.addSplit({ symbolInput: '00662', ratio: 1, date: '2026-11-20' }).ok, false);
  assert.equal(C.addSplit({ symbolInput: '00662', ratio: -2, date: '2026-11-20' }).ok, false);
  assert.equal(C.addSplit({ symbolInput: '00662', ratio: 2, date: '2026-11-20' }).ok, true);
  assert.equal(C.addSplit({ symbolInput: '00662', ratio: 2, date: '2026-11-22' }).ok, false);   // ±7 天內視為同一次
});

test('待確認清單：只列持有期間發生、還沒記錄也沒略過的分割', () => {
  buy('00662', 1000, 100, '2026-10-01', { market: 'tse' });
  buy('0050', 1000, 50, '2025-07-23', { market: 'tse' });     // 分割（2025-06-18）之後才買
  buy('MUU', 10, 20, '2026-06-01', { market: 'us' });
  sell('MUU', 10, 25, '2026-06-20');                          // 分割前已賣光
  const events = [
    { symbol: '0050', date: '2025-06-18', ratio: 4, kind: '分割' },
    { symbol: '00662', date: '2026-11-17', ratio: 5, kind: '分割' },
    { symbol: 'MUU', date: '2026-07-15', ratio: 20, kind: '分割' },
    { symbol: '2330', date: '2026-01-01', ratio: 2, kind: '分割' },   // 沒買過
  ];
  const p = C.pendingSplits(events);
  assert.deepEqual(p.map(x => x.symbol), ['00662']);
  assert.equal(p[0].before, 1000); assert.equal(p[0].after, 5000);
  assert.ok(Math.abs(p[0].avgAfter - 20) < 1e-9);
  C.addSplit({ symbolInput: '00662', ratio: 5, date: '2026-11-17' });
  assert.equal(C.pendingSplits(events).length, 0);            // 記錄過了
  C.deleteTransaction(S.getTransactions().find(t => t.split).id);
  assert.equal(C.pendingSplits(events).length, 1);
  C.skipSplit(p[0]);
  assert.equal(C.pendingSplits(events).length, 0);            // 略過
});

test('比例推算：參考價有進位 → 取最接近的整數；反分割取倒數', () => {
  assert.equal(Api.splitRatio(117.8, 23.56), 5);
  assert.equal(Api.splitRatio(145.5, 36.38), 4);              // 145.5 / 36.38 = 3.9995
  assert.equal(Api.splitRatio(720, 72), 10);
  assert.equal(Api.splitRatio(306, 12.75), 24);
  assert.ok(Math.abs(Api.splitRatio(5.18, 25.9) - 0.2) < 1e-12);
  assert.equal(Api.splitRatio(100, 66.67), 1.4999);           // 不是整數倍 → 保留原值
  assert.equal(Api.splitRatio(0, 10), null);
});

test('重建走勢：台股歷史價是原始價（分割前用舊股數 × 舊價）；美股歷史價已還原（分割前要乘回比例）', () => {
  const realNow = Date.now;
  Date.now = () => T('2026-11-20');
  try {
    buy('00662', 1000, 100, '2026-11-09', { market: 'tse' });
    buy('SPLT', 10, 400, '2026-11-09', { market: 'us' });
    C.addSplit({ symbolInput: '00662', ratio: 5, date: '2026-11-17' });
    C.addSplit({ symbolInput: 'SPLT', ratio: 4, date: '2026-11-17' });
    const hist = {
      '00662': [{ date: '2026-11-10', close: 117.8 }, { date: '2026-11-17', close: 23.1 }],
      'SPLT': [{ date: '2026-11-10', close: 105 }, { date: '2026-11-17', close: 104 }],   // 還原價：分割前 420 ÷ 4
    };
    C.rebuildSnapshots(hist, 30);
    const snap = Object.fromEntries(S.getSnapshots().map(x => [x.date, x]));
    assert.equal(snap['2026-11-10'].twMarketValue, 117800);
    assert.equal(snap['2026-11-16'].twMarketValue, 117800);     // 暫停交易期間沿用最後收盤
    assert.equal(snap['2026-11-17'].twMarketValue, 115500);     // 5000 × 23.1
    assert.equal(snap['2026-11-10'].usMarketValueTwd, 10 * 420 * 30);
    assert.equal(snap['2026-11-17'].usMarketValueTwd, 40 * 104 * 30);
    // 個股走勢：美股的股價也乘回去，才能和當時的均價（400）比
    const ser = C.symbolSeries('SPLT', hist, 30).points;
    const at = d => ser.find(x => x.date === d);
    assert.equal(at('2026-11-10').price, 420); assert.equal(at('2026-11-10').shares, 10);
    assert.equal(at('2026-11-17').price, 104); assert.equal(at('2026-11-17').shares, 40);
    const tw = C.symbolSeries('00662', hist, 30).points;
    assert.equal(tw.find(x => x.date === '2026-11-10').price, 117.8);
    // 群組走勢
    const g = Object.fromEntries(C.buildGroupSeries(['SPLT', '00662'], hist, 30).map(x => [x.date, x.mv]));
    assert.equal(g['2026-11-10'], 117800 + 10 * 420 * 30);
    assert.equal(g['2026-11-17'], 115500 + 40 * 104 * 30);
  } finally { Date.now = realNow; }
});

test('CSV 匯出再匯入：分割比例保留（第 9 欄）；不認得這一欄的舊版當成配股，股數也一樣', () => {
  buy('00662', 1000, 100, '2026-10-01', { market: 'tse' });
  C.addSplit({ symbolInput: '00662', ratio: 5, date: '2026-11-17' });
  sell('00662', 1000, 25, '2026-11-18');
  const rzBefore = S.getRealized()[0].realizedPnl;
  const csv = App.Csv.exportCsv();
  assert.match(csv, /Symbol,Market,Type,Shares,Price,Fee,Time,Account,Split/);
  // 舊版的算法：非賣出一律「股數相加」→ 用存下來的 shares 也得到相同持股
  const legacy = S.getTransactions().reduce((a, t) => a + (t.type === 'SELL' ? -t.shares : t.shares), 0);
  assert.equal(legacy, 4000);
  resetStore();
  assert.equal(App.Csv.importCsv(csv).ok, true);
  const row = S.getTransactions().find(t => t.split);
  assert.equal(row.split, 5); assert.equal(row.shares, 4000);
  assert.equal(pos('00662').shares, 4000);
  assert.ok(Math.abs(S.getRealized()[0].realizedPnl - rzBefore) < 1e-6);
});
