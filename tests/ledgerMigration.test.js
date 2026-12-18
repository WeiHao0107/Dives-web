/* 記帳 v1 → v3：只換分類標籤，手動改判、原始欄位與金額都保留。 */
'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { App, resetStore } = require('./harness');
const L = App.Ledger;
beforeEach(() => resetStore());

const pairs = [
  ['fixed', '貸款', 'debt', '貸款'],
  ['fixed', '房租', 'need', '居住'],
  ['fixed', '社區管理費', 'need', '居住'],
  ['fixed', '稅金', 'need', '稅金'],
  ['fixed', '保險', 'need', '保險'],
  ['fixed', '電信及網路費', 'need', '生活'],
  ['daily', '飲食', 'need', '飲食'],
  ['daily', '家用採購', 'need', '生活'],
  ['daily', '個人照護', 'need', '生活'],
  ['daily', '日常服飾', 'need', '生活'],
  ['daily', '交通', 'need', '交通'],
  ['daily', '維修保養', 'need', '交通'],
  ['daily', '水電瓦斯', 'need', '生活'],
  ['daily', '健康醫療', 'need', '健康'],
  ['daily', '健康保健', 'need', '健康'],
  ['daily', '規費及罰單', 'need', '稅金'],
  ['daily', '現金消費', 'need', '現金消費'],
  ['quality', '訂閱費用', 'want', '訂閱'],
  ['quality', '娛樂費用', 'want', '娛樂'],
  ['quality', '運動健身', 'want', '運動'],
  ['quality', '學習進修', 'want', '學習'],
  ['quality', '興趣活動', 'want', '學習'],
  ['special', '高級餐廳', 'want', '美食'],
  ['special', '旅遊', 'want', '旅遊'],
  ['special', '電子產品', 'want', '購物'],
  ['special', '家具及家電', 'want', '購物'],
  ['special', '購物', 'want', '購物'],
  ['special', '搬家及裝潢', 'want', '購物'],
  ['special', '運動及戶外裝備', 'want', '運動'],
  ['special', '報名費', 'want', '運動'],
  ['special', '贈禮', 'want', '贈禮'],
  ['special', '特殊醫療', 'need', '健康'],
];
const record = (g, s, i = 0) => ({ id: 'old-' + i, k: 'exp', g, s, a: 100 + i, d: '2026-11-05', n: '測試紀錄', ac: '測試帳戶', mb: '飲食', src: 'mb', by: 'user', rv: 1, sg: -1, h: 'hash-' + i, memo: '手動分類' });
const oldState = () => ({ v: 1, tx: pairs.map(([g, s], i) => record(g, s, i)),
  map: Object.fromEntries(pairs.map(([g, s], i) => ['自訂' + i, { k: 'exp', g, s }])),
  imports: [{ at: 123, file: '測試.csv', from: '2026-11-01', to: '2026-11-30', added: 32, skipped: 0 }] });
const freeze = x => { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } return x; };

for (const [g, s, ng, ns] of pairs) test('migrateState：' + g + '/' + s + ' → ' + ng + '/' + ns, () => {
  const r = record(g, s), target = { k: 'exp', g, s };
  const state = freeze({ v: 1, tx: [r], map: { 飲食: target }, imports: [] });
  const migrated = L.migrateState(state);
  assert.equal(migrated.v, 3);
  assert.deepEqual(migrated.tx, [{ ...r, c: ng + '.' + ns, g: ng, s: ns }]);
  assert.deepEqual(migrated.map, { 飲食: ng + '.' + ns });
  assert.deepEqual(state.tx[0], r);
});

test('migrateState：純函式、重複遷移相同，v2 混入舊裝置紀錄和自訂對應仍轉換', () => {
  const input = oldState(), before = JSON.stringify(input);
  const first = L.migrateState(freeze(input));
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(L.migrateState(first), first);
  const mixed = { ...first, v: 2, tx: [...first.tx, record('fixed', '貸款', 99)], map: { ...first.map, 新對應: { k: 'exp', g: 'special', s: '特殊醫療' } } };
  const next = L.migrateState(mixed);
  assert.deepEqual(next.tx.at(-1), { ...mixed.tx.at(-1), c: 'debt.貸款', g: 'debt' });
  assert.deepEqual(next.map.新對應, 'need.健康');
  assert.deepEqual(L.migrateState(next), next);
});

test('migrateState：所有金額、收入類型、不計入與未分類不變，總收支守恆', () => {
  const state = oldState();
  state.tx.push({ ...record(null, '未分類', 40), a: 0 },
    { ...record(null, '薪資', 41), k: 'inc', a: 78901 },
    ...['繳信用卡費', '貸款繳納', '帳戶互轉'].map((s, i) => ({ ...record(null, s, 42 + i), k: 'x' })),
    { ...record(null, '外幣', 45), k: 'x', a: null, cur: 'USD', fa: 12.5 });
  state.map.薪資 = { k: 'inc', s: '薪資' }; state.map.貸款繳納 = { k: 'x' };
  const before = L.monthSummary(state.tx, '2026-11'), next = L.migrateState(state), after = L.monthSummary(next.tx, '2026-11');
  assert.deepEqual([after.exp, after.inc, after.count], [before.exp, before.inc, before.count]);
  assert.deepEqual([after.exp, after.inc], [3696, 78901]);
  assert.equal(Object.values(after.byGroup).reduce((a, b) => a + b, 0), after.exp);
  assert.equal(Object.values(after.bySub).reduce((a, b) => a + b, 0), after.exp);
  assert.deepEqual(next.tx.slice(32), [
    { ...state.tx[32], c: null }, { ...state.tx[33], c: 'inc.薪資' },
    { ...state.tx[34], c: 'excl.繳卡費', s: '繳卡費' }, { ...state.tx[35], c: null },
    { ...state.tx[36], c: 'excl.帳戶互轉' }, { ...state.tx[37], c: null },
  ]);
  assert.equal(next.map.薪資, 'inc.薪資'); assert.equal(next.map.貸款繳納, 'skip');
  assert.deepEqual(next.imports, state.imports);
});

test('migrateState：未知舊分類配對保留為支出未分類，不依原始 Moneybook 分類重算', () => {
  const tx = [record('fixed', '飲食'), record('unknown', '貸款', 1), record('daily', 'constructor', 2)];
  const state = { v: 1, tx, map: { 自訂: { k: 'exp', g: 'quality', s: '不存在' } }, imports: [] };
  const next = L.migrateState(state);
  assert.deepEqual(next.tx, tx.map(r => ({ ...r, c: null, g: null, s: '未分類' })));
  assert.deepEqual(next.map.自訂, null);
  assert.deepEqual(L.classify({ mb: '自訂', amt: -10, cur: 'TWD' }, next.map), { c: null, k: 'exp', g: null, s: '未分類', a: 10, rv: 1 });
});

test('本機載入 v1：手動改判與自訂 map 遷移並儲存 v3，不更動收支或去重資訊', () => {
  const state = oldState(); localStorage.setItem('dives_ledger', JSON.stringify(state));
  const next = L.getState();
  assert.equal(next.v, 3);
  assert.deepEqual(next.tx[0], { ...state.tx[0], c: 'debt.貸款', g: 'debt' });
  assert.deepEqual(next.map.自訂0, 'debt.貸款');
  assert.deepEqual(JSON.parse(localStorage.getItem('dives_ledger')), next);
  assert.deepEqual(L.getState(), next);
});

test('本機遷移儲存失敗：仍回傳 v3，原資料保持可重試', t => {
  const data = JSON.stringify(oldState()); localStorage.setItem('dives_ledger', data);
  t.mock.method(localStorage, 'setItem', () => { throw new Error('quota'); });
  assert.equal(L.getState().v, 3);
  assert.equal(localStorage.getItem('dives_ledger'), data);
});
