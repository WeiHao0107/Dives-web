/* 貸款連動：本金／利息、asOf、paid 退回、規則與信件匯入；負債名稱皆為虛構。 */
'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { App, resetStore } = require('./harness');
const L = App.Ledger, M = App.LedgerMail, R = App.LedgerRules, S = App.Store;
beforeEach(resetStore);

const fresh = () => { const s = L.getState(); L.save(s); return L.getState(); };
const setLiab = (o = {}) => { S.setLiabilities([{ id: 'ln1', name: '示範信貸', currency: 'TWD', balance: 100000, asOf: '2027-01-31', ...o }]); };
const bal = () => S.getLiabilities()[0].balance;
const pay = (a = 5000, d = '2027-02-10') => L.addManual({ d, a, c: 'debt.貸款', n: '虛構還款', ac: '示範帳戶甲' });
const rec = id => L.getState().tx.find(r => r.id === id);
const item = (id, patch = {}) => ({ id, src: 'test-bank', acct: '示範帳戶甲', date: '2027-02-10', amt: -5000, desc: '虛構信貸還款', hint: 'transfer', final: false, ...patch });
const loanRule = ref => ({ id: 'r-loan', on: true, when: { text: { has: ['信貸還款'] } }, then: { c: 'debt.貸款', loan: ref } });
const withRule = ref => { const s = L.getState(); L.setRules(s, [loanRule(ref)]); L.save(s); };

test('loanSplit：來源相加＝金額採用；有 rate 用餘額估；都沒有利息 0', () => {
  const r = { a: 5000 };
  assert.deepEqual(L.loanSplit(r, { balance: 1, rate: 0 }, { p: 4000, i: 1000 }), { p: 4000, i: 1000 });
  assert.deepEqual(L.loanSplit(r, { balance: 120000, rate: 2.5 }, { p: 1, i: 1 }), { p: 4750, i: 250 });
  assert.deepEqual(L.loanSplit(r, { balance: 120000, rate: 2.5 }), { p: 4750, i: 250 });
  assert.deepEqual(L.loanSplit(r, { balance: 120000 }), { p: 5000, i: 0 });
});

test('日期晚於 asOf 扣餘額並記 paid；不超扣', () => {
  fresh(); setLiab({ rate: 2.4 });
  const r = pay();
  const out = L.linkLoan(r.id, 'ln1');
  assert.deepEqual(out.loan, { lid: 'ln1', p: 4800, i: 200, paid: 4800 });
  assert.equal(bal(), 95200);
  setLiab({ balance: 3000 });
  const r2 = pay(5000, '2027-03-10');
  assert.equal(L.linkLoan(r2.id, 'ln1', { p: 5000 }).loan.paid, 3000);
  assert.equal(bal(), 0);
});

test('日期不晚於 asOf 不扣，但有 p／i（Review Focus 1）', () => {
  fresh(); setLiab();
  const r = pay(5000, '2027-01-31');
  const out = L.linkLoan(r.id, 'ln1', { p: 4000 });
  assert.deepEqual(out.loan, { lid: 'ln1', p: 4000, i: 1000, paid: 0 });
  assert.equal(bal(), 100000);
});

test('取消連動加回、改本金重算差額、刪紀錄加回、重連只扣一次', () => {
  fresh(); setLiab();
  const r = pay();
  L.linkLoan(r.id, 'ln1', { p: 4000 });
  assert.equal(bal(), 96000);
  L.linkLoan(r.id, 'ln1', { p: 4000 });
  assert.equal(bal(), 96000);
  L.linkLoan(r.id, 'ln1', { p: 3000 });
  assert.equal(bal(), 97000);
  assert.ok(L.unlinkLoan(r.id));
  assert.equal(bal(), 100000);
  assert.equal(rec(r.id).loan, undefined);
  L.linkLoan(r.id, 'ln1', { p: 4000 });
  assert.ok(L.deleteRecord(r.id));
  assert.equal(bal(), 100000);
});

test('改金額重算、改成 asOf 之前退回', () => {
  fresh(); setLiab();
  const r = pay();
  L.linkLoan(r.id, 'ln1', { i: 500 });
  assert.equal(bal(), 95500);
  L.updateRecord(r.id, { a: 6000 });
  assert.deepEqual(rec(r.id).loan, { lid: 'ln1', p: 5500, i: 500, paid: 5500 });
  assert.equal(bal(), 94500);
  L.updateRecord(r.id, { d: '2027-01-15' });
  assert.equal(rec(r.id).loan.paid, 0);
  assert.equal(bal(), 100000);
});

test('findLiability：lid、name、對不到', () => {
  setLiab();
  assert.equal(L.findLiability({ lid: 'ln1' }).id, 'ln1');
  assert.equal(L.findLiability({ name: '示範信貸' }).id, 'ln1');
  assert.equal(L.findLiability({ name: '不存在' }), null);
  assert.equal(L.findLiability(null), null);
});

test('沒有 asOf 的負債第一次補成今天，之後不再變', () => {
  S.setLiabilities([{ id: 'ln1', name: '示範信貸', currency: 'TWD', balance: 1000 }]);
  assert.equal(S.ensureLiabilityAsOf(), true);
  const a = S.getLiabilities()[0].asOf;
  assert.match(a, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(S.ensureLiabilityAsOf(), false);
  assert.equal(S.getLiabilities()[0].asOf, a);
});

test('規則 loan.name 對到負債：信件匯入連動、再匯一次不重扣；對不到只分類（Review Focus 5）', () => {
  fresh(); setLiab({ rate: 2.4 }); withRule({ name: '示範信貸' });
  const p = M.plan(L.getState(), [item('m1')]);
  assert.equal(p.loans.length, 1);
  M.commit(p);
  const r = L.getState().tx.find(x => x.ext === 'm1');
  assert.equal(r.c, 'debt.貸款');
  assert.deepEqual(r.loan, { lid: 'ln1', p: 4800, i: 200, paid: 4800 });
  assert.equal(bal(), 95200);
  M.commit(M.plan(L.getState(), [item('m1')]));
  assert.equal(bal(), 95200);
  withRule({ name: '不存在的貸款' });
  M.commit(M.plan(L.getState(), [item('m2', { date: '2027-02-11' })]));
  const r2 = L.getState().tx.find(x => x.ext === 'm2');
  assert.equal(r2.c, 'debt.貸款');
  assert.equal(r2.loan, undefined);
  assert.equal(bal(), 95200);
});

test('同批麻布貸款繳納的本金／利息列當來源，且本身不入帳', () => {
  fresh(); setLiab({ rate: 5 }); withRule({ name: '示範信貸' });
  const items = [item('m1'),
    { id: 'l1', mb: '貸款繳納', mbac: '示範貸款', acct: '示範貸款', date: '2027-02-10', amt: 4600, desc: '本金', final: false },
    { id: 'l2', mb: '貸款繳納', mbac: '示範貸款', acct: '示範貸款', date: '2027-02-10', amt: 400, desc: '利息 0.9%', final: false }];
  const p = M.plan(L.getState(), items);
  assert.equal(p.add.length, 1);
  M.commit(p);
  assert.deepEqual(L.getState().tx.find(x => x.ext === 'm1').loan, { lid: 'ln1', p: 4600, i: 400, paid: 4600 });
  // 相加不等於還款金額 → 不採用，退回 rate 估算
  fresh(); setLiab({ rate: 0 });
  const bad = [item('m9'), { ...items[1], id: 'l8', amt: 1 }, { ...items[2], id: 'l9', amt: 1 }];
  M.commit(M.plan(L.getState(), bad));
  assert.deepEqual(L.getState().tx.find(x => x.ext === 'm9').loan, { lid: 'ln1', p: 5000, i: 0, paid: 5000 });
});

test('過去的還款（早於 asOf）匯入：餘額不變但有 p／i', () => {
  fresh(); setLiab({ rate: 2.4 }); withRule({ name: '示範信貸' });
  M.commit(M.plan(L.getState(), [item('o1', { date: '2026-06-10' }), item('o2', { date: '2026-07-10' })]));
  const loans = L.getState().tx.map(r => r.loan);
  assert.equal(loans.length, 2);
  for (const l of loans) { assert.equal(l.paid, 0); assert.equal(l.p + l.i, 5000); }
  assert.equal(bal(), 100000);
});

test('試跑重套：套用兩次餘額只扣一次；改連到別筆負債會退回舊的', () => {
  fresh(); setLiab();
  const a = pay();
  withRule({ name: '示範信貸' });
  const s = L.getState(); s.tx.find(r => r.id === a.id).n = '虛構信貸還款'; s.tx.find(r => r.id === a.id).by = 'map'; L.save(s);
  let st = L.getState();
  const res = R.rerun(st, L.getCfg(st));
  assert.equal(res.changes.length, 1);
  assert.deepEqual(res.changes[0].loan, { name: '示範信貸' });
  R.applyRerun(st, res.changes); L.save(st);
  assert.equal(bal(), 95000);
  st = L.getState();
  assert.equal(R.rerun(st, L.getCfg(st)).changes.length, 0);
  R.applyRerun(st, res.changes); L.save(st);   // 過期變更再套一次
  assert.equal(bal(), 95000);
});

test('取代舊麻布紀錄時退回舊的 paid', () => {
  fresh(); setLiab();
  const a = pay();
  L.linkLoan(a.id, 'ln1', { p: 4000 });
  assert.equal(bal(), 96000);
  const s = L.getState(), old = s.tx.find(r => r.id === a.id);
  const next = { ...old, id: 'new1', ext: 'x1', loan: undefined }; delete next.loan;
  M.commit({ add: [], kids: [], loans: [], update: [], replace: [{ oldId: old.id, rec: { ...next, h: 'hh', src: 'mail', by: 'rule' } }], dup: 0, skipped: 0, alias: {} });
  assert.equal(L.getState().tx.length, 1);
  assert.equal(bal(), 96000);   // 退回後依 prev.p 重新連動，仍只扣一次
});

test('有啟用的定期繳款計畫 → activeLoanPlans 回傳；停用後沒有', () => {
  setLiab();
  S.setRecurringPlans([{ id: 'p1', kind: 'liability', liabilityId: 'ln1', amount: 5000, enabled: true }, { id: 'p2', kind: 'liability', liabilityId: 'ln1', enabled: false }]);
  assert.deepEqual(L.activeLoanPlans('ln1').map(p => p.id), ['p1']);
  S.setRecurringPlans([{ id: 'p1', kind: 'liability', liabilityId: 'ln1', enabled: false }]);
  assert.equal(L.activeLoanPlans('ln1').length, 0);
});

test('commit 回傳 loanWarn：連到有定期繳款的負債', () => {
  fresh(); setLiab(); withRule({ name: '示範信貸' });
  S.setRecurringPlans([{ id: 'p1', kind: 'liability', liabilityId: 'ln1', enabled: true }]);
  assert.equal(M.commit(M.plan(L.getState(), [item('w1')])).loanWarn, true);
});
