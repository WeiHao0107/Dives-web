/* 拆分：手動、規則（信件項目、試跑）與統計；商店、帳戶皆為虛構。 */
'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { App, resetStore } = require('./harness');
const L = App.Ledger, M = App.LedgerMail, R = App.LedgerRules;
beforeEach(resetStore);

const fresh = () => { const s = L.getState(); L.save(s); return L.getState(); };
const item = (id, patch = {}) => ({ id, src: 'test-bank', acct: '示範帳戶甲', date: '2027-02-05', amt: -25000, desc: '虛構房東', hint: 'transfer', final: false, ...patch });
const parts3 = [{ c: 'need.居住', amt: 12500, name: '房租' }, { c: 'need.生活', amt: 10000 }, { c: 'want.娛樂' }];
const splitRule = { id: 'r-split', on: true, when: { text: { has: ['虛構房東'] } }, then: { c: null, split: parts3 } };
const manual = a => L.addManual({ d: '2027-02-05', a, c: 'need.居住', n: '虛構房租', ac: '示範帳戶甲' });
const rows = () => L.getState().tx;

test('手動拆成三份：固定＋剩餘；子紀錄欄位', () => {
  fresh();
  const rec = manual(25000);
  const r = L.splitRecord(rec.id, parts3);
  assert.ok(r);
  const kids = L.children(L.getState(), rec.id);
  assert.deepEqual(kids.map(k => k.a), [12500, 10000, 2500]);
  assert.deepEqual(kids.map(k => k.c), ['need.居住', 'need.生活', 'want.娛樂']);
  assert.equal(kids[0].n, '房租');
  assert.equal(kids[1].n, '虛構房租');
  for (const k of kids) {
    assert.equal(k.parent, rec.id); assert.equal(k.by, 'user'); assert.equal(k.d, rec.d);
    assert.equal(k.sg, rec.sg); assert.equal(k.ac, rec.ac); assert.equal(k.ext, undefined); assert.equal(k.h, undefined);
  }
  assert.equal(rows().find(x => x.id === rec.id).split, true);
});

test('合計不符、份數不對、子分類不存在 → null 且不動資料', () => {
  fresh();
  const rec = manual(1000);
  assert.equal(L.splitRecord(rec.id, [{ c: 'need.居住', amt: 300 }, { c: 'need.飲食', amt: 600 }]), null);
  assert.equal(L.splitRecord(rec.id, [{ c: 'need.居住', amt: 1000 }]), null);
  assert.equal(L.splitRecord(rec.id, [{ c: 'need.居住', amt: 500 }, { c: 'nope', amt: 500 }]), null);
  assert.equal(L.splitRecord(rec.id, [{ c: 'need.居住' }, { c: 'need.飲食' }]), null);
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].split, undefined);
});

test('拆分前後 summarize 合計相同、原紀錄不重複；取消拆分回到原狀', () => {
  fresh();
  const rec = manual(25000);
  manual(400);
  const before = L.summarize(rows());
  L.splitRecord(rec.id, parts3);
  const after = L.summarize(rows());
  assert.equal(after.exp, before.exp);
  assert.equal(after.byGroup.need, before.byGroup.need - 2500);
  assert.equal(after.byGroup.want, 2500);
  assert.equal(after.count, before.count + 2);
  assert.equal(L.monthSummary(rows(), '2027-02').exp, before.exp);
  assert.ok(L.unsplit(rec.id));
  assert.equal(rows().length, 2);
  assert.equal(rows().find(x => x.id === rec.id).split, undefined);
  assert.deepEqual(L.summarize(rows()), before);
});

test('重拆：已拆分的先取消再拆；子紀錄不能單獨刪', () => {
  fresh();
  const rec = manual(1000);
  L.splitRecord(rec.id, [{ c: 'need.居住', amt: 400 }, { c: 'need.飲食' }]);
  L.splitRecord(rec.id, [{ c: 'need.居住', amt: 100 }, { c: 'need.飲食', amt: 100 }, { c: 'want.娛樂' }]);
  const kids = L.children(L.getState(), rec.id);
  assert.equal(kids.length, 3);
  assert.equal(rows().length, 4);
  assert.equal(L.deleteRecord(kids[0].id), false);
  assert.equal(rows().length, 4);
});

test('刪原紀錄連子紀錄一起刪，統計回到沒有這筆', () => {
  fresh();
  const rec = manual(25000), keep = manual(400);
  L.splitRecord(rec.id, parts3);
  assert.ok(L.deleteRecord(rec.id));
  assert.deepEqual(rows().map(r => r.id), [keep.id]);
  assert.equal(L.summarize(rows()).exp, 400);
});

test('拆分原紀錄不算待確認；金額變更才會 rv:1', () => {
  fresh();
  const rec = L.addManual({ d: '2027-02-05', a: 1000, c: null, n: '待分', ac: 'A' });
  assert.equal(L.pending().length, 1);
  L.splitRecord(rec.id, [{ c: 'need.居住', amt: 400 }, { c: 'need.飲食' }]);
  assert.equal(L.pending().length, 0);
});

test('LedgerMail：新項目命中拆分規則 → 1 原＋3 子；再匯一次不增加', () => {
  const s = fresh(); s.rules = [splitRule]; L.save(s);
  const items = [item('s1')];
  const p = M.plan(L.getState(), items);
  assert.equal(p.add.length, 1); assert.equal(p.kids.length, 3); assert.equal(p.review, 0);
  M.commit(p);
  assert.equal(rows().length, 4);
  const parent = rows().find(r => r.ext === 's1');
  assert.equal(parent.split, true); assert.equal(parent.c, null); assert.equal(parent.rv, 0);
  const kids = L.children(L.getState(), parent.id);
  assert.deepEqual(kids.map(k => k.a), [12500, 10000, 2500]);
  assert.ok(kids.every(k => k.by === 'rule' && k.rule === 'r-split' && k.src === 'mail'));
  assert.equal(L.pending().length, 0);
  M.commit(M.plan(L.getState(), items));
  assert.equal(rows().length, 4);
  assert.equal(L.summarize(rows()).exp, 25000);
});

test('LedgerMail：無效拆分（合計不符）→ 未分類待確認', () => {
  const s = fresh(); s.rules = [{ id: 'bad', on: true, when: { text: { has: ['虛構房東'] } }, then: { c: null, split: [{ c: 'need.居住', amt: 30000 }, { c: 'need.飲食' }] } }]; L.save(s);
  M.commit(M.plan(L.getState(), [item('b1')]));
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].rv, 1); assert.equal(rows()[0].split, undefined);
});

test('試跑後套用含拆分的規則 → 建立子紀錄，再套一次不重複', () => {
  const s = fresh();
  M.commit(M.plan(L.getState(), [item('t1')]));
  const s2 = L.getState(); s2.rules = [splitRule]; L.save(s2);
  const st = L.getState(), res = R.rerun(st, L.getCfg(st));
  assert.equal(res.changes.length, 1);
  assert.ok(res.changes[0].split);
  assert.equal(R.applyRerun(st, res.changes), 1);
  L.save(st);
  assert.equal(rows().length, 4);
  assert.equal(R.rerun(L.getState(), L.getCfg(L.getState())).changes.length, 0);
  const again = L.getState();
  assert.equal(R.applyRerun(again, res.changes), 0);
  assert.equal(again.tx.length, 4);
  assert.equal(L.summarize(rows()).exp, 25000);
});

test('重新匯入金額改變 → 原紀錄 rv:1，子紀錄不動', () => {
  const s = fresh(); s.rules = [splitRule]; L.save(s);
  M.commit(M.plan(L.getState(), [item('m1')]));
  const p = M.plan(L.getState(), [item('m1', { amt: -26000 })]);
  assert.equal(p.update.length, 1);
  M.commit(p);
  const parent = rows().find(r => r.ext === 'm1');
  assert.equal(parent.rv, 1); assert.equal(parent.split, true);
  assert.deepEqual(L.children(L.getState(), parent.id).map(k => k.a), [12500, 10000, 2500]);
  assert.equal(L.pending().length, 1);
});
