/* 五大類、子分類編輯、v3 轉換與既有記帳流程。 */
'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { App, resetStore } = require('./harness');
const C = App.LedgerCats, L = App.Ledger;
beforeEach(() => { L.usePreview(null); resetStore(); });
afterEach(() => L.usePreview(null));
const state = () => ({ v: 3, cats: C.defaultCats(), tx: [], map: {}, imports: [], rules: [], lists: [], own: [], done: {} });
const row = (mb, amt = -100, n = '虛構商店') => ({ mb, amt, n, cur: 'TWD', ac: '示範帳戶', d: '2026-01-02' });
const fields = r => [r.c, r.k, r.g, r.s];
const csvFile = (...rows) => ({ name: '示範.csv', text: '分類,明細描述,幣別,金額,消費日,是否排除收支\n' + rows.map(r => [r.mb, r.n, r.cur, r.amt, '2026/01/02', '否'].join(',')).join('\n') });

test('預設子分類與五大類：順序、穩定 id，各次呼叫互不影響', () => {
  assert.ok(C, 'App.LedgerCats 必須載入');
  const cats = C.defaultCats();
  assert.deepEqual(C.BIG, [{ id: 'inc', name: '收入' }, { id: 'need', name: '必要' }, { id: 'want', name: '非必要' }, { id: 'debt', name: '債務' }, { id: 'excl', name: '排除' }]);
  const names = [
    ['薪資', '獎金', '股息利息', '其他'],
    ['居住', '生活', '飲食', '交通', '健康', '保險', '稅金', '現金消費', '必要支出', '共用基金', '其他'],
    ['美食', '旅遊', '購物', '運動', '訂閱', '娛樂', '學習', '贈禮'],
    ['貸款'], ['帳戶互轉', '繳卡費', '刷退', '退款', '代墊支出', '借款'],
  ];
  C.BIG.forEach((b, i) => assert.deepEqual(cats.filter(c => c.g === b.id), names[i].map((name, order) => ({ id: b.id + '.' + name, g: b.id, name, order }))));
  cats[0].name = '改名';
  assert.equal(C.defaultCats()[0].name, '薪資');
});

test('derive：排除不計入、收入與支出，未分類和失效 id 算支出', () => {
  const cats = C.defaultCats();
  assert.deepEqual(C.derive('excl.代墊支出', cats), { k: 'x', g: null, s: '代墊支出' });
  assert.deepEqual(C.derive('inc.股息利息', cats), { k: 'inc', g: null, s: '股息利息' });
  assert.deepEqual(C.derive('debt.貸款', cats), { k: 'exp', g: 'debt', s: '貸款' });
  for (const c of [null, '', '不存在']) assert.deepEqual(C.derive(c, cats), { k: 'exp', g: null, s: '未分類' });
});

test('新增用 uuid，改名後紀錄的 s 跟著改，id、手動來源與規則不變', t => {
  const st = state();
  t.mock.method(App.Store, 'uuid', () => 'custom-cat');
  const id = C.add(st, 'need', '園藝');
  assert.equal(id, 'custom-cat');
  assert.deepEqual(st.cats.at(-1), { id, g: 'need', name: '園藝', order: 11 });
  st.tx = [{ c: id, ...C.derive(id, st.cats), by: 'user', a: 123 }];
  st.rules = [{ on: true, then: { c: id } }];
  C.rename(st, id, '植栽');
  assert.deepEqual(fields(st.tx[0]), [id, 'exp', 'need', '植栽']);
  assert.equal(st.tx[0].by, 'user');
  assert.equal(st.tx[0].a, 123);
  assert.equal(st.rules[0].then.c, id);
});

test('刪除：紀錄移到指定子分類；規則及拆分引用清空並停用', () => {
  const st = state();
  st.tx = [{ c: 'need.飲食', by: 'user' }, { c: 'want.旅遊', s: '旅遊' }];
  st.map = { 飲食: 'need.飲食' };
  st.rules = [
    { on: true, then: { c: 'need.飲食', split: [{ c: 'need.飲食', amt: 10 }, { c: 'want.旅遊' }] } },
    { on: true, then: { c: 'need.生活', split: [{ c: 'need.飲食' }] } },
    { on: true, then: { c: 'want.旅遊' } },
  ];
  C.remove(st, 'need.飲食', 'need.生活');
  assert.equal(st.cats.some(c => c.id === 'need.飲食'), false);
  assert.deepEqual(fields(st.tx[0]), ['need.生活', 'exp', 'need', '生活']);
  assert.equal(st.tx[0].by, 'user');
  assert.equal(st.tx[1].s, '旅遊');
  assert.deepEqual(st.rules, [
    { on: false, then: { c: null, split: [{ c: null, amt: 10 }, { c: 'want.旅遊' }] } },
    { on: false, then: { c: 'need.生活', split: [{ c: null }] } },
    { on: true, then: { c: 'want.旅遊' } },
  ]);
  assert.equal(st.map.飲食, null);
});

test('刪除到未分類重新計算紀錄；無效目的地不先刪資料', () => {
  const st = state(); st.tx = [{ c: 'excl.退款', k: 'x', s: '退款' }];
  for (const to of ['missing', 'excl.退款']) assert.throws(() => C.remove(st, 'excl.退款', to));
  assert.equal(st.cats.filter(c => c.id === 'excl.退款').length, 1);
  C.remove(st, 'excl.退款', null);
  assert.deepEqual(fields(st.tx[0]), [null, 'exp', null, '未分類']);
});

test('收入與其他四類不可互移；支出和排除互移會更新統計', () => {
  const st = state(); st.tx = [{ c: 'need.飲食', k: 'exp', g: 'need', s: '飲食', a: 100 }];
  assert.throws(() => C.move(st, 'inc.薪資', 'need'));
  assert.throws(() => C.move(st, 'need.飲食', 'inc'));
  C.move(st, 'inc.薪資', 'inc');
  for (const g of ['want', 'debt', 'excl', 'need']) {
    C.move(st, 'need.飲食', g);
    assert.deepEqual(fields(st.tx[0]), ['need.飲食', g === 'excl' ? 'x' : 'exp', g === 'excl' ? null : g, '飲食']);
    assert.equal(L.summarize(st.tx).exp, g === 'excl' ? 0 : 100);
  }
});

test('排序及即時 getter 使用目前狀態；分類名稱可查到穩定 id', () => {
  const st = state();
  C.reorder(st, 'inc', ['inc.其他', 'inc.股息利息', 'inc.獎金', 'inc.薪資']);
  C.rename(st, 'inc.其他', '額外收入'); C.rename(st, 'need.生活', '日用');
  C.rename(st, 'excl.退款', '退費');
  assert.equal(L.save(st), true);
  assert.deepEqual(L.INCOME_TYPES, ['額外收入', '股息利息', '獎金', '薪資']);
  assert.deepEqual(L.GROUPS.map(g => [g.id, g.name]), [['need', '必要'], ['want', '非必要'], ['debt', '債務']]);
  assert.equal(L.GROUPS[0].subs[1], '日用');
  assert.ok(L.EXCL.includes('退費'));
  assert.equal(L.catByName(st, 'need', '日用').id, 'need.生活');
  assert.equal(L.catByName(st, 'need', '生活'), undefined);
  const before = JSON.stringify(st);
  assert.throws(() => C.reorder(st, 'inc', ['inc.薪資']));
  assert.throws(() => C.reorder(st, 'inc', ['inc.薪資', 'inc.薪資', 'inc.其他', 'inc.獎金']));
  assert.equal(JSON.stringify(st), before);
});

test('v2 → v3：舊細項對到新子分類、手動改判保留 by，轉換不改原物件', () => {
  const pairs = [
    ['exp', 'need', '居住', 'need.居住'], ['exp', 'need', '水電通訊', 'need.生活'],
    ['exp', 'need', '家用與個人', 'need.生活'], ['exp', 'need', '醫療保健', 'need.健康'],
    ['exp', 'need', '稅金與規費', 'need.稅金'], ['exp', 'want', '3C 與家電', 'want.購物'],
    ['exp', 'want', '學習與興趣', 'want.學習'], ['inc', null, '利息', 'inc.股息利息'],
    ['x', null, '帳戶互轉', 'excl.帳戶互轉'], ['x', null, '繳信用卡費', 'excl.繳卡費'],
    ['x', null, '代墊費用', 'excl.代墊支出'], ['x', null, '退款', 'excl.退款'],
  ];
  const old = { v: 2, tx: pairs.map(([k, g, s], i) => ({ id: 'r' + i, k, g, s, a: 100, by: 'user', h: 'hash' + i })),
    map: { 健康: { k: 'exp', g: 'need', s: '醫療保健' }, 繳信用卡費: { k: 'x' }, 未知: { k: 'exp', g: null, s: '未分類' } }, imports: [] };
  const before = JSON.stringify(old), next = C.migrate(old);
  assert.equal(JSON.stringify(old), before);
  assert.equal(next.v, 3);
  assert.deepEqual(next.tx.map(r => r.c), pairs.map(p => p[3]));
  assert.deepEqual(next.tx.map(r => [r.by, r.a, r.h]), old.tx.map(r => [r.by, r.a, r.h]));
  assert.equal(next.tx[1].s, '生活');
  assert.deepEqual(next.map, { 健康: 'need.健康', 繳信用卡費: 'excl.繳卡費', 未知: null });
  assert.deepEqual([next.rules, next.lists, next.own, next.done], [[], [], [], {}]);
  assert.equal(C.migrate(next), next);
});

test('v2 未知排除原因仍不計入並待確認，不把貸款繳納變成支出', () => {
  const reasons = ['已排除', '外幣', '方向不符', '已刪除', '貸款繳納', '未知原因', '尚未分類'];
  const next = C.migrate({ v: 2, tx: reasons.map(s => ({ k: 'x', g: null, s, by: 'user', a: 123 })), map: {}, imports: [] });
  assert.deepEqual(next.tx.map(r => [r.c, r.k, r.s, r.rv]), reasons.map(s => [null, 'x', s, 1]));
  assert.equal(L.summarize(next.tx).exp, 0);
});

test('舊收入缺少類型時仍保留收入金額，不轉成未分類支出', () => {
  const next = C.migrate({ v: 2, tx: [{ k: 'inc', a: 100, by: 'user' }], map: {}, imports: [] });
  assert.deepEqual(fields(next.tx[0]), ['inc.其他', 'inc', null, '其他']);
  assert.equal(next.tx[0].by, 'user');
  assert.deepEqual([L.summarize(next.tx).inc, L.summarize(next.tx).exp], [100, 0]);
});

test('舊泛用排除對應轉成排除 id；貸款繳納仍略過，轉換可重現', () => {
  const old = { v: 2, tx: [], map: { 飲食: { k: 'x' }, 貸款繳納: { k: 'x' } }, imports: [] };
  const next = C.migrate(old);
  assert.equal(next.map.貸款繳納, 'skip');
  assert.ok(next.map.飲食);
  assert.equal(C.derive(next.map.飲食, next.cats).k, 'x');
  const records = L.buildRecords([row('飲食'), row('貸款繳納')], next.map, next.cats);
  assert.equal(records.length, 1);
  assert.equal(records[0].k, 'x');
  assert.deepEqual(C.migrate(old), next);
});

test('明確的未分類對應仍可供既有選單顯示', () => {
  assert.deepEqual(L.resolveMap('飲食', { 飲食: null }), { k: 'exp', g: null, s: '未分類' });
});

test('v3 原樣回傳，本機讀取不重寫；空狀態、清空與示範資料都是 v3', t => {
  const st = state(); assert.equal(C.migrate(st), st);
  L.save(st);
  const write = t.mock.method(App.Store, 'setLedger');
  assert.deepEqual(L.getState(), st); assert.equal(write.mock.callCount(), 0);
  L.clearAll(); assert.deepEqual(L.getState(), st);
  resetStore(); assert.deepEqual(L.getState(), st);
  const demo = L.demoState(2026);
  assert.equal(demo.v, 3); assert.ok(demo.tx.every(r => r.c));
});

test('麻布預設及其他退款例外：用 c 分類，使用者對應優先', () => {
  assert.equal(C.MB_DEFAULT['費用/手續費'], 'need.其他');
  assert.equal(C.MB_DEFAULT['貸款繳納'], 'skip');
  assert.equal(C.MB_DEFAULT['尚未分類'], null);
  assert.deepEqual(fields(L.classify(row('其他', 100, '虛構商店退貨'), {})), ['excl.退款', 'x', null, '退款']);
  assert.deepEqual(fields(L.classify(row('其他', 100), {})), ['inc.其他', 'inc', null, '其他']);
  assert.deepEqual(fields(L.classify(row('其他', 100, '退貨'), { 其他: 'inc.獎金' })), ['inc.獎金', 'inc', null, '獎金']);
  assert.deepEqual(fields(L.classify(row('尚未分類'), {})), [null, 'exp', null, '未分類']);
  assert.deepEqual(fields(L.classify(row('飲食'), { 飲食: null })), [null, 'exp', null, '未分類']);
  assert.deepEqual(fields(L.classify(row('代墊費用', 100), {})), ['excl.代墊支出', 'x', null, '代墊支出']);
});

test('貸款繳納不建立紀錄，同列次序與匯出 hash 保持穩定', () => {
  const rows = [row('貸款繳納'), row('飲食'), row('飲食')];
  const records = L.buildRecords(rows, {});
  assert.equal(records.length, 2);
  assert.deepEqual(records.map(r => r.c), ['need.飲食', 'need.飲食']);
  assert.notEqual(records[0].h, records[1].h);
  assert.equal(records[0].h, L.hash(JSON.stringify(['示範帳戶', '2026-01-02', -100, '虛構商店']) + '|2'));
});

test('新增和修改：c 優先於舊欄位，舊 k/g/s 也能轉成 c', () => {
  const r = L.addManual({ d: '2026-01-02', a: 100, c: 'need.飲食', k: 'inc', s: '薪資' });
  assert.deepEqual(fields(r), ['need.飲食', 'exp', 'need', '飲食']);
  assert.deepEqual(fields(L.updateRecord(r.id, { c: 'excl.代墊支出' })), ['excl.代墊支出', 'x', null, '代墊支出']);
  assert.deepEqual(fields(L.updateRecord(r.id, { k: 'inc', s: '股息利息' })), ['inc.股息利息', 'inc', null, '股息利息']);
  assert.deepEqual(fields(L.updateRecord(r.id, { c: null })), [null, 'exp', null, '未分類']);
  assert.equal(L.getState().tx[0].by, 'user');
});

test('舊版泛用不計入：新增、編輯及對應都存排除子分類，不計入支出', () => {
  const r = L.addManual({ d: '2026-01-02', a: 100, k: 'x', s: '已排除' });
  assert.equal(r.k, 'x');
  assert.ok(r.c);
  assert.equal(C.derive(r.c, L.getState().cats).k, 'x');
  const expense = L.addManual({ d: '2026-01-02', a: 50, c: 'need.飲食' });
  const edited = L.updateRecord(expense.id, { k: 'x', s: '已排除' });
  assert.equal(edited.c, r.c);
  L.setMapping('飲食', { k: 'x' });
  assert.equal(L.getState().map.飲食, r.c);
  assert.equal(L.summarize(L.getState().tx).exp, 0);
});

test('刪除對應後匯入、新增與改成未分類皆列待處理', () => {
  const st = state(); st.map = { 自訂: 'need.飲食' };
  C.remove(st, 'need.飲食', null); L.save(st);
  L.commitImport(L.previewImport([csvFile(row('自訂'))]));
  const added = L.addManual({ d: '2026-01-02', a: 50, c: null });
  const edited = L.addManual({ d: '2026-01-02', a: 60, c: 'need.生活' });
  L.updateRecord(edited.id, { c: null });
  assert.equal(added.rv, 1);
  assert.equal(L.pending().length, 3);
});

test('提交舊預覽時使用目前分類的名稱和大類，刪除的 id 改成待分類', () => {
  for (const change of ['rename', 'move', 'remove']) {
    resetStore();
    const pv = L.previewImport([csvFile(row('飲食'))]), st = L.getState();
    if (change === 'rename') C.rename(st, 'need.飲食', '餐點');
    if (change === 'move') C.move(st, 'need.飲食', 'excl');
    if (change === 'remove') C.remove(st, 'need.飲食', null);
    L.save(st); L.commitImport(pv);
    const r = L.getState().tx[0];
    if (change === 'rename') assert.equal(r.s, '餐點');
    if (change === 'move') assert.deepEqual([r.k, r.g], ['x', null]);
    if (change === 'remove') assert.deepEqual([r.c, r.k, r.s, r.rv], [null, 'exp', '未分類', 1]);
  }
});

test('分類 getter 重複讀取不反覆解析帳本，儲存後仍即時更新', t => {
  const st = state(); L.save(st);
  const read = t.mock.method(App.Store, 'getLedger');
  for (let i = 0; i < 10; i++) {
    assert.equal(L.GROUPS[0].subs[0], '居住');
    assert.equal(L.INCOME_TYPES[0], '薪資');
    assert.equal(L.EXCL[0], '帳戶互轉');
  }
  assert.ok(read.mock.callCount() <= 1);
  C.rename(st, 'need.居住', '住所'); L.save(st);
  assert.equal(L.GROUPS[0].subs[0], '住所');
});

test('預覽依實際退款結果分組；使用者排除不冒充麻布排除旗標', () => {
  const pv = L.previewImport([csvFile(row('其他', 100, '虛構商店退貨'), row('其他', 200, '額外收入'))]);
  assert.deepEqual(pv.cats.map(c => [c.k, c.s, c.n, c.total]).sort(), [['inc', '其他', 1, 200], ['x', '退款', 1, 100]]);
  L.setMapping('飲食', { k: 'x' });
  const excluded = L.previewImport([csvFile(row('飲食'))]);
  assert.equal(excluded.excl.flagged, 0);
  assert.equal(excluded.cats[0].k, 'x');
});

test('對應 catId 跟著改名移動，重新對應不改 by:user', () => {
  const st = state();
  st.tx = L.buildRecords([row('飲食'), row('飲食', -50)], {});
  st.tx[1].by = 'user';
  C.rename(st, 'need.生活', '日用'); L.save(st);
  L.setMapping('飲食', 'need.生活');
  assert.equal(L.getState().map.飲食, 'need.生活');
  assert.deepEqual(L.getState().tx.map(r => r.s), ['日用', '飲食']);
  assert.deepEqual(fields(L.buildRecords([row('飲食')], L.getState().map)[0]), ['need.生活', 'exp', 'need', '日用']);
});

test('排除紀錄不進 summarize、月統計或 yearTable', () => {
  const st = state();
  st.tx = [L.classify(row('代墊支出', -500), {}), L.classify(row('飲食'), {})].map(r => ({ ...r, d: '2026-01-02' }));
  st.imports = [{ from: '2026-01-01', to: '2026-12-31' }];
  for (const s of [L.summarize(st.tx), L.monthSummary(st.tx, '2026-01'), L.yearTable(st.tx, L.coverage(st))[0].s]) {
    assert.equal(s.exp, 100); assert.equal(s.inc, 0);
    assert.equal(s.bySub['none|代墊支出'], undefined);
  }
});

test('記憶體預覽維持 v3；改分類不寫入真實資料或同步標記', t => {
  L.addManual({ d: '2026-01-02', a: 100, c: 'need.飲食' });
  const original = localStorage.getItem('dives_ledger');
  const dirty = t.mock.method(App.Sync, 'markDirty');
  const st = L.usePreview({ items: [{ id: 'sample', date: '2026-01-02', amt: -200, desc: '虛構轉帳', acct: '示範帳戶', hint: 'transfer' }] });
  assert.equal(st.v, 3); assert.equal(L.isPreview(), true);
  assert.equal(st.tx[0].c, 'excl.帳戶互轉');
  C.rename(st, 'excl.帳戶互轉', '自己的帳戶'); L.save(st);
  assert.ok(L.EXCL.includes('自己的帳戶'));
  assert.equal(L.getState().tx[0].s, '自己的帳戶');
  assert.equal(localStorage.getItem('dives_ledger'), original);
  assert.equal(dirty.mock.callCount(), 0);
  L.usePreview(null); assert.equal(L.getState().tx[0].a, 100);
});
