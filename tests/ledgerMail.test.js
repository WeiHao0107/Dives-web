/* 項目入帳與取代麻布紀錄；商店、帳戶、末四碼皆為虛構。 */
'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { App, resetStore } = require('./harness');
const M = App.LedgerMail, L = App.Ledger, C = App.LedgerCats;
beforeEach(resetStore);

const fresh = () => { const s = L.getState(); L.save(s); return L.getState(); };
const item = (id, patch = {}) => ({ id, src: 'test-bank', acct: '示範帳戶甲', date: '2027-01-05', amt: -120, desc: '虛構小吃', hint: 'card', final: false, ...patch });
const run = (items, opts) => { const p = M.plan(L.getState(), items, opts); M.commit(p); return p; };
const rules = [{ id: 'r-food', on: true, when: { text: { has: ['虛構小吃'] } }, then: { c: 'need.飲食' } }];

test('新增兩筆；同一批再跑一次不再新增', () => {
  fresh();
  const items = [item('a1'), item('a2', { desc: '另一家' })];
  const p = M.plan(L.getState(), items);
  assert.equal(p.add.length, 2);
  M.commit(p);
  assert.equal(L.getState().tx.length, 2);
  assert.equal(L.getState().done.a1, 'i');
  const again = run(items);
  assert.equal(again.add.length, 0);
  assert.equal(L.getState().tx.length, 2);
});

test('同一份項目檔匯入兩次不會多出紀錄；解析錯誤丟訊息', () => {
  fresh();
  const text = JSON.stringify({ items: [item('f1'), item('f2')] });
  M.commit(M.importFile(text));
  M.commit(M.importFile(text));
  assert.equal(L.getState().tx.length, 2);
  assert.throws(() => M.importFile('{"x":1}'), /不是記帳項目檔/);
  assert.throws(() => M.importFile('壞掉'), /不是記帳項目檔/);
  assert.equal(M.importFile(JSON.stringify([item('f3')])).add.length, 1);
});

test('升級：final 變 true 並補時間 → update，手動分類不動', () => {
  const s = fresh(); s.rules = rules; L.save(s);
  run([item('u1')]);
  const rec = L.getState().tx[0];
  assert.equal(rec.c, 'need.飲食');
  L.updateRecord(rec.id, { c: 'want.美食' });
  const p = M.plan(L.getState(), [item('u1', { final: true, time: '12:30:00' })]);
  assert.equal(p.update.length, 1);
  assert.equal(p.add.length, 0);
  M.commit(p);
  const after = L.getState().tx[0];
  assert.equal(after.time, '12:30:00');
  assert.equal(after.c, 'want.美食');
  assert.equal(after.by, 'user');
});

test('非手動紀錄升級時重套規則', () => {
  const s = fresh(); L.save(s);
  run([item('u2')]);
  assert.equal(L.getState().tx[0].c, null);
  const st = L.getState(); st.rules = rules; L.save(st);
  run([item('u2', { time: '08:00' })]);
  assert.equal(L.getState().tx[0].c, 'need.飲食');
});

test('金額變了 → 不改金額、標待確認', () => {
  fresh(); run([item('m1', { desc: '一家店' })]);
  L.updateRecord(L.getState().tx[0].id, { rv: 0 });
  const p = M.plan(L.getState(), [item('m1', { desc: '一家店', amt: -999 })]);
  M.commit(p);
  const r = L.getState().tx[0];
  assert.equal(r.a, 120);
  assert.equal(r.rv, 1);
});

test('使用者刪過的項目不再建立', () => {
  fresh(); run([item('d1')]);
  const st = L.getState();
  const rec = st.tx.find(r => r.ext === 'd1');
  st.tx = st.tx.filter(r => r !== rec);
  M.markDeleted(st, 'd1'); L.save(st);
  const p = M.plan(L.getState(), [item('d1')]);
  assert.equal(p.skipped, 1);
  assert.equal(p.add.length, 0);
});

test('貸款繳納不建立紀錄；沒規則沒對應 → 未分類 rv:1', () => {
  fresh();
  const p = M.plan(L.getState(), [item('l1', { mb: '貸款繳納' }), item('n1', { desc: '無人認識', mb: '虛構分類' })]);
  assert.equal(p.skipped, 1);
  assert.equal(p.add.length, 1);
  assert.equal(p.review, 1);
  assert.equal(p.add[0].c, null);
  assert.equal(p.add[0].rv, 1);
  assert.equal(p.add[0].s, '未分類');
});

test('規則優先，其次麻布對應表，記錄含 k/g/s 與 hash', () => {
  const s = fresh(); s.rules = rules; L.save(s);
  const p = M.plan(L.getState(), [item('c1'), item('c2', { desc: '某店', mb: '購物' })]);
  const [a, b] = p.add;
  assert.deepEqual([a.c, a.by, a.k, a.g, a.s], ['need.飲食', 'rule', 'exp', 'need', '飲食']);
  assert.deepEqual([b.c, b.by, b.s, b.rv], ['want.購物', 'map', '購物', undefined]);
  assert.equal(a.ext, 'c1'); assert.equal(a.src, 'mail'); assert.equal(a.a, 120);
  assert.equal(a.h, L.hash('mail|c1'));
});

test('規則有 split 或 loan 但 c 為 null → 未分類 rv:1', () => {
  const s = fresh();
  s.rules = [{ id: 'r-sp', on: true, when: { text: { has: ['拆分店'] } }, then: { c: null, split: [{ c: 'need.飲食' }] } }];
  L.save(s);
  const p = M.plan(L.getState(), [item('s1', { desc: '拆分店', amt: -500 })]);
  assert.equal(p.add[0].c, null);
  assert.equal(p.add[0].rv, 1);
});

test('外幣且無台幣金額 → k:x、rv:1', () => {
  fresh();
  const p = M.plan(L.getState(), [item('fx', { amt: undefined, cur: 'USD', famt: -12.5 })]);
  assert.equal(p.add[0].k, 'x');
  assert.equal(p.add[0].rv, 1);
  assert.equal(p.add[0].a, null);
  assert.equal(p.add[0].fa, 12.5);
});

// 麻布列：與 Ledger.buildRecords 相同的 hash 規則
function mbState(rows) {
  const s = fresh();
  s.tx.push(...L.buildRecords(rows, s.map, s.cats));
  L.save(s);
}
const row = (patch = {}) => ({ d: '2026-03-04', amt: -300, cur: 'TWD', n: '虛構便當', ac: '甲銀行 示範帳戶', mb: '飲食', excl: false, ...patch });
const mbItem = (id, patch = {}) => item(id, { src: 'moneybook', date: '2026-03-04', amt: -300, desc: '虛構便當', raw: '虛構便當', mbac: '甲銀行 示範帳戶', mb: '飲食', final: true, ...patch });

test('麻布取代：同日同額同說明兩筆各自對到；第 2 筆手動分類沿用', () => {
  mbState([row(), row()]);
  let st = L.getState();
  const second = st.tx[1];
  L.updateRecord(second.id, { c: 'want.美食', memo: '朋友聚餐' });
  const oldIds = L.getState().tx.map(r => r.id);
  const p = M.plan(L.getState(), [mbItem('mb1'), mbItem('mb2')]);
  assert.equal(p.replace.length, 2);
  assert.equal(p.keptUser, 1);
  assert.equal(p.add.length, 0);
  assert.deepEqual(p.replace.map(x => x.oldId), oldIds);
  const kept = p.replace[1].rec;
  assert.equal(kept.c, 'want.美食'); assert.equal(kept.by, 'user'); assert.equal(kept.memo, '朋友聚餐');
  assert.equal(p.replace[0].rec.c, 'need.飲食');
  assert.equal(p.replace[0].rec.by, 'map');
  const r = M.commit(p);
  assert.equal(r.replaced, 2);
  st = L.getState();
  assert.equal(st.tx.length, 2);
  assert.ok(st.tx.every(t => t.src === 'mail'));
  assert.equal(st.acctAlias['甲銀行 示範帳戶'], '示範帳戶甲');
  // 再匯一次：不會多出紀錄
  const again = run([mbItem('mb1'), mbItem('mb2')]);
  assert.equal(again.replace.length, 0); assert.equal(again.add.length, 0);
  assert.equal(L.getState().tx.length, 2);
});

test('對不到的舊麻布紀錄保留；對不到的項目新增', () => {
  mbState([row({ n: '另一筆' })]);
  const p = M.plan(L.getState(), [mbItem('mx1')]);
  assert.equal(p.replace.length, 0);
  assert.equal(p.add.length, 1);
  M.commit(p);
  assert.equal(L.getState().tx.length, 2);
});

test('信件項目與同帳戶同金額的麻布紀錄去重（要先學到帳戶對照）', () => {
  mbState([row({ d: '2026-12-31', n: '舊店', amt: -450 })]);
  const mail = item('dp1', { date: '2027-01-01', amt: -450, desc: '舊店' });
  assert.equal(M.plan(L.getState(), [mail]).add.length, 1);   // 沒學到對照就不去重
  const s = L.getState(); s.acctAlias = { '甲銀行 示範帳戶': '示範帳戶甲' }; L.save(s);
  const p = M.plan(L.getState(), [mail]);
  assert.equal(p.dup, 1); assert.equal(p.add.length, 0);
  assert.equal(M.plan(L.getState(), [item('dp2', { date: '2027-01-05', amt: -450 })]).add.length, 1);
  assert.equal(M.plan(L.getState(), [item('dp3', { src: 'tcb-visa', date: '2027-01-05', amt: -450 })]).dup, 1);
});

test('收件匣：setFromRemote 內容變了才回 true；autoImport 不做取代', () => {
  mbState([row()]);
  const json = { items: [item('i1'), mbItem('mb9')] };
  assert.equal(M.setFromRemote(json), true);
  assert.equal(M.setFromRemote(json), false);
  const r = M.autoImport();
  assert.equal(r.added, 1);
  const st = L.getState();
  assert.ok(st.tx.some(t => t.src === 'mb'));
  assert.equal(M.autoImport().added, 0);
  assert.equal(L.getState().tx.length, 2);
  assert.equal(M.setFromRemote(null), false);
});

test('刪除信件項目 → done[ext]=d，之後 plan 略過該項目', () => {
  fresh();
  run([item('del1')]);
  const rec = L.getState().tx.find(t => t.ext === 'del1');
  assert.ok(rec);
  assert.equal(L.deleteRecord(rec.id), true);
  assert.equal(L.getState().tx.length, 0);
  assert.equal(L.getState().done.del1, 'd');
  const p = M.plan(L.getState(), [item('del1')]);
  assert.equal(p.add.length, 0);
});

test('麻布已標排除收支：對到排除子分類，否則維持已排除；規則不能把它算回收支', () => {
  const s = fresh(); s.rules = rules; L.save(s);
  run([
    item('x1', { amt: 3000, desc: '虛構轉入', hint: 'transfer', mb: '帳戶互轉', excl: true }),
    item('x2', { amt: -800, mb: '旅遊', excl: true }),                // 「虛構小吃」會命中飲食規則
    item('x3', { amt: 500, desc: '虛構入帳', hint: 'transfer', mb: '尚未分類', excl: true }),
  ]);
  const by = Object.fromEntries(L.getState().tx.map(r => [r.ext, r]));
  assert.deepEqual([by.x1.c, by.x1.k], ['excl.帳戶互轉', 'x']);
  assert.deepEqual([by.x2.c, by.x2.k, by.x2.s, by.x2.rv], [null, 'x', '已排除', 0]);
  assert.deepEqual([by.x3.c, by.x3.k, by.x3.s, by.x3.rv], [null, 'x', '已排除', 0]);
  const sum = L.summarize(L.getState().tx);
  assert.deepEqual([sum.exp, sum.inc], [0, 0]);
});

test('未分類的流入算在收入（未分類），不會灌進支出', () => {
  fresh();
  run([item('n1', { amt: 2000, desc: '虛構不明入帳', hint: 'transfer' }), item('n2', { amt: -300, desc: '虛構不明扣款', hint: 'other' })]);
  const by = Object.fromEntries(L.getState().tx.map(r => [r.ext, r]));
  assert.deepEqual([by.n1.c, by.n1.k, by.n1.s, by.n1.rv], [null, 'inc', '未分類', 1]);
  assert.deepEqual([by.n2.c, by.n2.k, by.n2.s, by.n2.rv], [null, 'exp', '未分類', 1]);
  const sum = L.summarize(L.getState().tx);
  assert.deepEqual([sum.exp, sum.inc], [300, 2000]);
  assert.deepEqual(C.derive(null, L.getState().cats, 1), { k: 'inc', g: null, s: '未分類' });
  assert.deepEqual(C.derive(null, L.getState().cats), { k: 'exp', g: null, s: '未分類' });
});

/* ---------- 刷卡退款：連原消費一起不計入 ---------- */
const refundRule = { id: 'r-refund', on: true, when: { hint: ['refund'] }, then: { c: 'excl.退款' } };
const withRefundRule = () => { const s = fresh(); s.rules = [refundRule, ...rules]; L.save(s); };
const back = (id, patch = {}) => item(id, { date: '2027-01-07', amt: 120, desc: '刷卡退款 虛構小吃', hint: 'refund', ...patch });
const byExt = () => Object.fromEntries(L.getState().tx.map(r => [r.ext, r]));

test('退款入帳 → 原消費一起不計入，支出與收入都是 0；之後規則重跑、對帳單升級都不會改回去', () => {
  withRefundRule();
  run([item('b1'), item('keep', { amt: -80 })]);
  run([back('rf1')]);
  let by = byExt();
  assert.deepEqual([by.b1.c, by.b1.k, by.b1.rv, by.b1.rf.id], ['excl.退款', 'x', 0, by.rf1.id]);
  assert.equal(by.keep.c, 'need.飲食');
  assert.deepEqual([L.summarize(L.getState().tx).exp, L.summarize(L.getState().tx).inc], [80, 0]);
  const st = L.getState();
  App.LedgerRules.applyRerun(st, App.LedgerRules.rerun(st, L.getCfg(st)).changes); L.save(st);
  run([item('b1', { final: true, time: '12:30' })]);
  assert.equal(byExt().b1.c, 'excl.退款');
});

test('消費與退款同一批、手動改過分類或還沒分類的消費，也一起不計入', () => {
  withRefundRule();
  run([back('rf1'), item('b1')]);
  assert.equal(byExt().b1.k, 'x');
  run([item('b2', { amt: -55, desc: '無人認識' }), item('b3', { amt: -66 })]);
  L.updateRecord(byExt().b3.id, { c: 'want.美食' });
  run([back('rf2', { amt: 55, desc: '刷卡退貨 無人認識' }), back('rf3', { amt: 66 })]);
  assert.deepEqual([byExt().b2.k, byExt().b2.rv, byExt().b3.k], ['x', 0, 'x']);
});

test('對不上就不動：金額、帳戶、商店不同，消費比退款晚，或超過 90 天', () => {
  withRefundRule();
  run([item('n1', { amt: -121 }), item('n2', { acct: '示範帳戶乙' }), item('n3', { desc: '虛構小吃二店' }),
    item('n4', { date: '2027-01-08' }), item('n5', { date: '2027-01-07', time: '10:00' }), item('n6', { date: '2026-10-01' }), item('n7', { hint: 'transfer' })]);
  run([back('rf1', { time: '09:00' })]);
  assert.deepEqual(L.getState().tx.filter(r => r.rf), []);
});

test('退款沒寫商店：只有一家符合才配，兩家以上不猜', () => {
  withRefundRule();
  run([item('b1'), item('b2', { amt: -200, desc: '甲店' }), item('b3', { amt: -200, desc: '乙店' })]);
  run([back('rf1', { desc: '刷卡退款' }), back('rf2', { desc: '刷卡退款', amt: 200 })]);
  const by = byExt();
  assert.deepEqual([by.b1.rf.id, by.b2.rf, by.b3.rf], [by.rf1.id, undefined, undefined]);
});

test('同店同金額買兩次：一筆退款只抵最近一筆，再退一筆才抵另一筆', () => {
  withRefundRule();
  run([item('b1', { date: '2027-01-04' }), item('b2', { date: '2027-01-06' })]);
  run([back('rf1')]);
  assert.deepEqual([byExt().b1.k, byExt().b2.k], ['exp', 'x']);
  run([back('rf1'), back('rf2', { date: '2027-01-08' })]);
  assert.equal(byExt().b1.k, 'x');
});

test('規則把消費改名後仍用信上的商店比對', () => {
  const s = fresh();
  s.rules = [refundRule, { ...rules[0], then: { c: 'need.飲食', name: { set: '午餐' } } }]; L.save(s);
  run([item('b1')]);
  run([item('b1'), back('rf1')]);
  assert.equal(byExt().b1.k, 'x');
});

test('退款本身有算進收支（沒有排除規則）→ 原消費照算', () => {
  const s = fresh(); s.rules = rules; L.save(s);
  run([item('b1'), back('rf1', { desc: '刷卡退款' })]);
  assert.equal(byExt().b1.k, 'exp');
});

test('使用者把原消費改回來後不會再被改；刪掉退款則原消費恢復計入', () => {
  withRefundRule();
  run([item('b1')]); run([back('rf1')]);
  L.updateRecord(byExt().b1.id, { c: 'want.美食' });
  run([item('b1'), back('rf1')]);
  assert.equal(byExt().b1.c, 'want.美食');

  run([item('b2', { amt: -90 }), back('rf2', { amt: 90 })]);
  assert.equal(byExt().b2.k, 'x');
  L.deleteRecord(byExt().rf2.id);
  assert.deepEqual([byExt().b2.c, byExt().b2.by, byExt().b2.rf], ['need.飲食', 'rule', undefined]);
});
