/* App.Ledger — Moneybook 解析與分類對應。spec: docs/superpowers/specs/2026-12-10-ledger-design.md §4 §7 附錄 A */
'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { App, resetStore } = require('./harness');
const L = App.Ledger;
beforeEach(() => resetStore());
const HEAD = '金融機構/手動新增,身分證字號,機構名稱,帳戶名稱,分類,明細描述,幣別,金額,消費日,入帳日,標籤,備註,帳戶停用時間,是否排除收支';
const line = o => ['A銀', 'A123***789', 'A銀', o.acct || '信用卡', o.mb, o.n || '測試', o.cur || 'TWD', o.amt, o.d || '2026/11/05', o.d || '2026/11/05', '', '', '', o.excl ? '是' : '否'].join(',');
const csv = (...rows) => '﻿' + [HEAD, ...rows.map(line)].join('\r\n');
const one = (o, map) => L.classify(L.parseMoneybook(csv(o), 'x.csv').rows[0], map || {});
const C = (mb, amt) => { const c = one({ mb, amt }); return c === 'skip' ? c : [c.k, c.g, c.s, c.rv]; };

test('parseMoneybook：BOM、日期、金額、帳戶；身分證不外流', () => {
  const r = L.parseMoneybook(csv({ mb: '交通', n: '加油站', amt: '-88.00', d: '2025/12/31' }), 'Moneybook_明細_20260105_1.csv');
  assert.deepEqual(r.rows[0], { d: '2025-12-31', amt: -88, cur: 'TWD', n: '加油站', ac: 'A銀 信用卡', mb: '交通', excl: false });
  assert.deepEqual([r.from, r.to, r.bad], ['2025-12-31', '2026-01-05', 0]);
  assert.ok(!JSON.stringify(r).includes('A123'));
});
test('parseMoneybook：檔名沒有日期 → to 用最大消費日', () => {
  assert.equal(L.parseMoneybook(csv({ mb: '飲食', amt: '-1', d: '2026/03/02' }, { mb: '飲食', amt: '-1', d: '2026/03/09' }), 'a.csv').to, '2026-03-09');
});
test('parseCsv：引號內的逗號、換行與跳脫', () => {
  assert.deepEqual(L.parseCsv('﻿a,b\r\n"x,1","y ""q""\nz"\r\n'), [['a', 'b'], ['x,1', 'y "q"\nz']]);
});
test('parseMoneybook：不是 Moneybook 明細 → error', () => {
  assert.deepEqual(L.parseMoneybook('載具號碼,載具名稱,購買時間,商家名稱,發票金額\r\n/ABC,,2026-01-01 10:00:00,店,88.00', 'x.csv'), { error: 'not-moneybook' });
  assert.deepEqual(L.parseMoneybook('', 'x.csv'), { error: 'not-moneybook' });
});
test('parseMoneybook：壞列不進 rows、計入 bad', () => {
  const r = L.parseMoneybook(csv({ mb: '飲食', amt: '' }, { mb: '飲食', amt: '"1,200"' }, { mb: '飲食', amt: '-50', d: 'abc' }, { mb: '飲食', amt: '-50' }), 'x.csv');
  assert.deepEqual([r.rows.length, r.bad], [1, 3]);
});
test('classify：依分類對應（附錄 A）', () => {
  assert.deepEqual(C('貸款', '-24000'), ['exp', 'debt', '貸款', 0]);
  assert.deepEqual(C('住家', '-15000'), ['exp', 'need', '居住', 0]);
  assert.deepEqual(C('稅金', '-66948'), ['exp', 'need', '稅金', 0]);
  assert.deepEqual(C('生活用品', '-900'), ['exp', 'need', '生活', 0]);
  assert.deepEqual(C('電子票證加值', '-500'), ['exp', 'need', '交通', 0]);
  assert.deepEqual(C('費用/手續費', '-15'), ['exp', 'need', '其他', 0]);
  assert.deepEqual(C('健康', '-1200'), ['exp', 'need', '健康', 0]);
  assert.deepEqual(C('訂閱', '-390'), ['exp', 'want', '訂閱', 0]);
  assert.deepEqual(C('休閒娛樂', '-740'), ['exp', 'want', '娛樂', 0]);
  assert.deepEqual(C('運動', '-5000'), ['exp', 'want', '運動', 0]);
  assert.deepEqual(C('購物', '-40900'), ['exp', 'want', '購物', 0]);
  assert.deepEqual(C('贈禮', '-30000'), ['exp', 'want', '贈禮', 0]);
  assert.deepEqual(C('薪資', '78000'), ['inc', null, '薪資', 0]);
  assert.deepEqual(C('利息所得', '705'), ['inc', null, '股息利息', 0]);
  assert.deepEqual(C('繳信用卡費', '-16713'), ['x', null, '繳卡費', 0]);
  assert.deepEqual(C('貸款繳納', '12000'), 'skip');
  assert.deepEqual(C('尚未分類', '500'), ['inc', null, '未分類', 1]);   // 未分類的流入算收入那側
});
test('classify：不看說明、不看金額', () => {
  assert.equal(one({ mb: '旅遊', n: '白馬雪具', amt: '-11877' }).s, '旅遊');
  const big = one({ mb: '飲食', n: '牛排館', amt: '-1930' });
  assert.deepEqual([big.g, big.s, big.rv, big.a], ['need', '飲食', 0, 1930]);
});
test('classify：排除旗標優先、外幣、方向不符、沒對應的分類', () => {
  const ex = one({ mb: '飲食', amt: '-100', excl: true });
  assert.deepEqual([ex.k, ex.s, ex.rv], ['x', '已排除', 0]);
  const fx = one({ mb: '購物', amt: '-12.5', cur: 'USD' });
  assert.deepEqual([fx.k, fx.s, fx.rv, fx.a, fx.cur, fx.fa], ['x', '外幣', 1, null, 'USD', 12.5]);
  const wrong = one({ mb: '飲食', amt: '100' });
  assert.deepEqual([wrong.k, wrong.s, wrong.rv], ['x', '方向不符', 1]);
  assert.deepEqual(C('寵物', '-500'), ['exp', null, '未分類', 1]);
  assert.deepEqual(C('寵物', '500'), ['inc', null, '未分類', 1]);
});
test('resolveMap：使用者 > 內建 > 同名細項', () => {
  assert.deepEqual(L.resolveMap('健康', { 健康: { k: 'exp', g: 'want', s: '運動' } }), { k: 'exp', g: 'want', s: '運動' });
  assert.deepEqual(L.resolveMap('美食', {}), { k: 'exp', g: 'want', s: '美食' });
  assert.equal(L.resolveMap('寵物', {}), null);
  assert.equal(one({ mb: '健康', amt: '-1' }, { 健康: { k: 'x' } }).k, 'x');
});
test('buildRecords：欄位與去重雜湊', () => {
  const p = L.parseMoneybook(csv({ mb: '飲食', n: '便利商店', amt: '-33' }, { mb: '飲食', n: '便利商店', amt: '-33' }, { mb: '薪資', amt: '78000', acct: '活儲' }), 'x.csv');
  const r = L.buildRecords(p.rows, {});
  assert.equal(r.length, 3);
  assert.notEqual(r[0].h, r[1].h);                              // 同日同額同說明的兩筆都保留
  assert.deepEqual([r[0].a, r[0].sg, r[0].src, r[0].by, r[0].d, r[2].sg, r[2].ac], [33, -1, 'mb', 'map', '2026-11-05', 1, 'A銀 活儲']);
  assert.deepEqual(L.buildRecords(p.rows, {}).map(x => x.h), r.map(x => x.h));   // 重算雜湊相同
  assert.ok(r.every(x => x.id && !String(x.h).includes('便利商店')));             // 存雜湊值，不存原字串
});

test('parseMoneybook：必填表頭逐一檢查，欄位順序不影響解析', () => {
  for (const required of ['分類', '明細描述', '幣別', '金額', '消費日', '是否排除收支']) {
    assert.deepEqual(L.parseMoneybook(HEAD.replace(required, '缺欄'), 'x.csv'), { error: 'not-moneybook' });
  }
  const r = L.parseMoneybook('金額,消費日,分類,幣別,是否排除收支,明細描述\n-20,2026/11/05,飲食,TWD,否,"早餐,飲料\r\n備註"', 'x.csv');
  assert.deepEqual(r.rows[0], { d: '2026-11-05', amt: -20, cur: 'TWD', n: '早餐,飲料\r\n備註', ac: '', mb: '飲食', excl: false });
});
test('parseMoneybook：驗證曆日與十進位金額，壞檔名日期用消費日', () => {
  const r = L.parseMoneybook(csv(
    { mb: '飲食', amt: '-1', d: '2025/02/29' },
    { mb: '飲食', amt: '-1', d: '2026/04/31' },
    { mb: '飲食', amt: 'Infinity' },
    { mb: '飲食', amt: '0x10' },
    { mb: '飲食', amt: '-1', d: '2024/02/29' }
  ), 'Moneybook_明細_20260230_1.csv');
  assert.deepEqual([r.rows.length, r.bad, r.from, r.to], [1, 4, '2024-02-29', '2024-02-29']);
  assert.deepEqual(L.parseMoneybook(HEAD + '\r\n', 'x.csv'), { rows: [], from: null, to: null, bad: 0 });
});
test('classify：支出與收入四捨五入；原幣金額保留小數與排除原因', () => {
  assert.deepEqual(one({ mb: '飲食', amt: '-12.5' }), { c: 'need.飲食', k: 'exp', g: 'need', s: '飲食', a: 13, rv: 0 });
  assert.deepEqual(one({ mb: '獎金', amt: '12.5' }), { c: 'inc.獎金', k: 'inc', g: null, s: '獎金', a: 13, rv: 0 });
  assert.deepEqual(one({ mb: '薪資', amt: '-100' }), { c: null, k: 'x', g: null, s: '方向不符', a: 100, rv: 1 });
  assert.deepEqual(one({ mb: '薪資', amt: '0' }), { c: null, k: 'x', g: null, s: '方向不符', a: 0, rv: 1 });
  assert.deepEqual(one({ mb: '寵物', amt: '0' }), { c: null, k: 'x', g: null, s: '方向不符', a: 0, rv: 1 });
  assert.deepEqual(one({ mb: '購物', amt: '-12.5', cur: 'USD', excl: true }), { c: null, k: 'x', g: null, s: '已排除', a: null, rv: 0, cur: 'USD', fa: 12.5 });
});
test('resolveMap：收入同名類型、特殊屬性名稱與繼承屬性', () => {
  assert.deepEqual(L.resolveMap('股息利息', {}), { k: 'inc', g: null, s: '股息利息' });
  for (const mb of ['constructor', 'toString', '__proto__']) assert.equal(L.resolveMap(mb, {}), null);
  assert.deepEqual(L.resolveMap('飲食', Object.create({ 飲食: { k: 'x' } })), { k: 'exp', g: 'need', s: '飲食' });
});
test('buildRecords：重疊區間與分類更新不改雜湊，原始金額和帳戶能區分', () => {
  const oldRow = { mb: '飲食', n: '早餐', amt: '-20.4', d: '2026/11/01' };
  const duplicate = { mb: '飲食', n: '晚餐', amt: '-50', d: '2026/11/05' };
  const previous = L.buildRecords(L.parseMoneybook(csv(oldRow, duplicate, duplicate), 'x.csv').rows, {});
  const overlapRows = L.parseMoneybook(csv(duplicate, duplicate, { mb: '薪資', amt: '10' }), 'x.csv').rows;
  const overlap = L.buildRecords(overlapRows, { 飲食: { k: 'x' } });
  assert.deepEqual(overlap.slice(0, 2).map(x => x.h), previous.slice(1).map(x => x.h));
  assert.equal(overlap.filter(x => !previous.some(y => y.h === x.h)).length, 1);
  assert.notEqual(overlap[0].id, previous[1].id);
  const changed = L.buildRecords(L.parseMoneybook(csv(
    oldRow, { ...oldRow, amt: '-20.49' }, { ...oldRow, acct: '活儲' }, { ...oldRow, amt: '20.4' }
  ), 'x.csv').rows, {});
  assert.equal(new Set(changed.map(x => x.h)).size, 4);
  const raw = L.parseMoneybook(csv({ mb: '購物', n: '商店 - 卡號尾碼 1234', amt: '-12.5', cur: 'USD' }), 'x.csv').rows;
  const snapshot = JSON.stringify(raw);
  const record = L.buildRecords(raw, {})[0];
  assert.deepEqual([record.n, record.cur, record.fa, record.a, record.sg], ['商店 - 卡號尾碼 1234', 'USD', 12.5, null, -1]);
  assert.equal(JSON.stringify(raw), snapshot);
});
test('cleanDesc：只去除明確的結尾卡號雜訊，保留一般說明', () => {
  assert.equal(L.cleanDesc('商店 - 卡號尾碼 1234'), '商店');
  assert.equal(L.cleanDesc('商店 - 卡號末四碼：5678'), '商店');
  assert.equal(L.cleanDesc('商店 - ****1234'), '商店');
  assert.equal(L.cleanDesc('便利商店-某某店 - 6300'), '便利商店-某某店');   // Moneybook 實際格式：結尾是卡號末四碼
  assert.equal(L.cleanDesc('網路轉帳某銀行 - 00012345678'), '網路轉帳某銀行');
  assert.equal(L.cleanDesc('店名 - 分店 12'), '店名 - 分店 12');
  assert.equal(L.cleanDesc('卡號尾碼活動 - 餐點'), '卡號尾碼活動 - 餐點');
  assert.equal(L.cleanDesc(''), '');
});

test('parseMoneybook：to 只在檔名日期落在最後消費日起 31 天內才採用', () => {
  const f = '20261208';
  const to = (d, name) => L.parseMoneybook(csv({ mb: '飲食', amt: '-1', d }), name || 'Moneybook_明細_' + f + '_1.csv').to;
  assert.equal(to('2022/12/30'), '2022-12-30');                    // 今天匯出舊區間：不能讓中間月份看起來「有涵蓋、零花費」
  assert.equal(to('2026/12/07'), '2026-12-08');
  assert.equal(to('2026/12/20'), '2026-12-20');                    // 檔名日期早於最後一筆（改過檔名）→ 不能藏住紀錄
});
