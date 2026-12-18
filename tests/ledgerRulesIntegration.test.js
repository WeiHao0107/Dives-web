/* 規則接上記帳：匯入優先序、規則檔合併／取代、重跑與單筆恢復；資料皆為虛構。 */
'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { App, resetStore } = require('./harness');
const L = App.Ledger, C = App.LedgerCats, R = App.LedgerRules;
beforeEach(() => { L.usePreview(null); resetStore(); });
afterEach(() => L.usePreview(null));

const file = (...rows) => ({ name: '示範.csv', text: '分類,明細描述,幣別,金額,消費日,是否排除收支,機構名稱,帳戶名稱\n' +
  rows.map(r => [r.mb, r.n, 'TWD', r.amt, '2026/01/02', '否', '示範銀行', '甲帳戶'].join(',')).join('\n') });
const ruleFile = (o = {}) => JSON.stringify({ app: 'dives-ledger-rules', version: 1, rules: [], lists: [], own: [], ...o });
const rule = (id, text, c, extra = {}) => ({ id, on: true, name: id, when: { text: { has: [text] } }, then: { c }, ...extra });
const seed = patch => { const st = L.getState(); Object.assign(st, patch); L.save(st); };

test('getCfg：沒有內建規則時補在前面，已有 sys 時原樣使用', () => {
  const st = L.getState();
  st.rules = [rule('u1', '甲', 'need.飲食')];
  const a = L.getCfg(st);
  assert.deepEqual(a.rules.map(r => r.id), ['sys.own', 'sys.cardpay', 'u1']);
  const custom = [rule('u1', '甲', 'need.飲食'), ...R.builtins().map(r => ({ ...r, on: false }))];
  st.rules = custom;
  assert.equal(L.getCfg(st).rules, custom);
  assert.deepEqual([L.getCfg({ rules: [] }).lists, L.getCfg({ rules: [] }).own], [[], []]);
});

test('麻布匯入：規則優先於對應表，沒命中走對應表，都沒有則未分類', () => {
  seed({ lists: [{ id: 'food', name: '餐廳', items: ['示範牛排館'] }],
    rules: [{ id: 'r1', on: true, when: { text: { list: ['food'] } }, then: { c: 'want.美食' } }] });
  const pv = L.previewImport([file(
    { mb: '飲食', n: '示範牛排館', amt: -1500 },
    { mb: '飲食', n: '街角早餐', amt: -60 },
    { mb: '怪分類', n: '某店', amt: -80 })]);
  const by = n => pv.add.find(r => r.n === n);
  assert.deepEqual([by('示範牛排館').c, by('示範牛排館').by, by('示範牛排館').rule], ['want.美食', 'rule', 'r1']);
  assert.deepEqual([by('街角早餐').c, by('街角早餐').by], ['need.飲食', 'map']);
  assert.deepEqual([by('某店').c, by('某店').s, by('某店').rv], [null, '未分類', 1]);
});

test('規則檔：格式錯誤丟「不是規則檔」，conflicts 列出同 id', () => {
  assert.throws(() => L.importRulesFile('{}'), /不是規則檔/);
  assert.throws(() => L.importRulesFile('not json'), /不是規則檔/);
  seed({ rules: [rule('a', 'x', 'need.飲食')] });
  const p = L.importRulesFile(ruleFile({ rules: [rule('a', 'y', 'need.生活'), rule('b', 'z', 'need.交通')], own: [{ last4: '9999', name: '乙' }] }));
  assert.deepEqual([p.rules.length, p.own.length, p.conflicts], [2, 1, ['a']]);
});

test('merge：同 id 覆蓋、新 id 附加、sys 不重複', () => {
  seed({ rules: [rule('a', 'x', 'need.飲食')] });
  L.commitRulesFile(L.importRulesFile(ruleFile({ rules: [...R.builtins(), rule('a', 'y', 'need.生活'), rule('b', 'z', 'need.交通')] })), 'merge');
  let ids = L.getState().rules.map(r => r.id);
  assert.deepEqual(ids, ['sys.own', 'sys.cardpay', 'a', 'b']);
  assert.equal(L.getState().rules.find(r => r.id === 'a').then.c, 'need.生活');
  L.commitRulesFile(L.importRulesFile(ruleFile({ rules: R.builtins() })), 'merge');
  assert.equal(L.getState().rules.filter(r => r.sys).length, 2);
});

test('replace：換掉自訂規則、清單與帳戶，保留 sys（含使用者的開關）', () => {
  seed({ rules: [...R.builtins().map(r => r.sys === 'own' ? { ...r, on: false } : r), rule('a', 'x', 'need.飲食')], lists: [{ id: 'l', name: 'L', items: ['q'] }] });
  L.commitRulesFile(L.importRulesFile(ruleFile({ rules: [rule('n', 'z', 'need.交通')], own: [{ last4: '1234', name: '甲' }] })), 'replace');
  const st = L.getState();
  assert.deepEqual(st.rules.map(r => r.id), ['sys.own', 'sys.cardpay', 'n']);
  assert.equal(st.rules[0].on, false);
  assert.deepEqual([st.lists, st.own], [[], [{ last4: '1234', name: '甲' }]]);
});

test('replace：原本沒存內建規則時也補上 sys', () => {
  L.commitRulesFile(L.importRulesFile(ruleFile({ rules: [rule('n', 'z', 'need.交通')] })), 'replace');
  assert.deepEqual(L.getState().rules.map(r => r.id), ['sys.own', 'sys.cardpay', 'n']);
});

test('applyRerun 不動 by:user；restoreRule 只重判單筆', () => {
  const mk = (id, by, n) => ({ id, ac: '甲', a: 100, sg: -1, n, c: 'need.生活', ...C.derive('need.生活', C.defaultCats()), by, d: '2026-01-02' });
  seed({ tx: [mk('t1', 'map', '示範小吃'), mk('t2', 'user', '示範小吃')], rules: [rule('r', '示範小吃', 'need.飲食')] });
  const st = L.getState(), res = R.rerun(st, L.getCfg(st));
  assert.deepEqual(res.changes.map(c => c.id), ['t1']);
  assert.equal(R.applyRerun(st, res.changes), 1);
  L.save(st);
  const tx = id => L.getState().tx.find(r => r.id === id);
  assert.deepEqual([tx('t1').c, tx('t1').by, tx('t2').c, tx('t2').by], ['need.飲食', 'rule', 'need.生活', 'user']);
  assert.ok(L.restoreRule('t2'));
  assert.deepEqual([tx('t2').c, tx('t2').by, tx('t2').rule], ['need.飲食', 'rule', 'r']);
});

test('setRules／setLists／setOwn 只改 state，不自動存檔', () => {
  const st = L.getState();
  L.setRules(st, [rule('a', 'x', 'need.飲食')]); L.setLists(st, [{ id: 'l', name: 'L', items: [] }]); L.setOwn(st, [{ last4: '1', name: 'n' }]);
  assert.deepEqual([st.rules.length, st.lists.length, st.own.length], [1, 1, 1]);
  assert.equal(L.getState().rules.length, 0);
});
