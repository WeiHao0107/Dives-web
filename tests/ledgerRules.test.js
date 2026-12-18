/* 規則比對、拆分驗證與安全試跑；所有商店、帳戶及金額皆為虛構。 */
'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { App, resetStore } = require('./harness');
const R = App.LedgerRules, C = App.LedgerCats;
beforeEach(resetStore);

const item = (patch = {}) => ({ acct: '示範帳戶甲', amt: -1000, desc: '阿明小吃', ...patch });
const rule = (when, then = { c: 'need.飲食' }, id = 'r-test') => ({ id, on: true, when, then });
const config = (rules = []) => ({
  own: [{ last4: '1111', name: '甲銀行' }],
  lists: [{ id: 'food', name: '餐廳', items: ['阿明小吃', '某早午餐'] }], rules,
});
const example = () => config([...R.builtins(),
  rule({ cp: { last4: ['5678'] }, amt: { eq: 20000 }, dir: 'out' },
    { c: 'need.居住', name: { prefix: '房租 ' } }, 'r1'),
  rule({ text: { list: ['food'] }, amt: { min: 1001 } }, { c: 'want.美食' }, 'r2'),
  rule({ text: { list: ['food'] } }, { c: 'need.飲食' }, 'r3'),
]);
const record = (id, patch = {}) => ({
  id, ac: '示範帳戶甲', a: 1000, sg: -1, n: '阿明小吃', c: 'need.生活',
  ...C.derive('need.生活', C.defaultCats()), by: 'map', d: '2026-01-02', ...patch,
});
const state = (tx = []) => ({ v: 3, cats: C.defaultCats(), tx, rules: [], lists: [], own: [], map: {}, imports: [], done: {} });
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

test('規則引擎公開 Task 3 的所有介面', () => {
  assert.ok(R, 'App.LedgerRules 必須載入');
  for (const key of ['norm', 'matches', 'classify', 'builtins', 'fromRecord', 'rerun', 'applyRerun']) {
    assert.equal(typeof R[key], 'function', key);
  }
});

test('自己帳戶 → 帳戶互轉；末四碼需存在且列在 own', () => {
  const cfg = example();
  assert.equal(R.classify(item({ amt: -5000, hint: 'transfer', cp: { last4: '1111' }, desc: '轉帳' }), cfg).c, 'excl.帳戶互轉');
  for (const cp of [undefined, {}, { last4: '2222' }]) {
    assert.equal(R.matches(R.builtins()[0], item({ cp }), cfg), false);
  }
  assert.equal(R.matches(R.builtins()[0], item({ cp: { last4: '1111' } }), { lists: [], own: [] }), false);
});

test('繳卡費內建規則、固定識別碼及每次獨立的設定', () => {
  const first = R.builtins(), second = R.builtins();
  assert.deepEqual(first.map(r => r.sys), ['own', 'cardpay']);
  assert.ok(first.every(r => typeof r.id === 'string' && r.id && r.on === true));
  assert.equal(new Set(first.map(r => r.id)).size, 2);
  assert.deepEqual(first, second);
  assert.equal(R.classify(item({ hint: 'cardpay' }), config(first)).c, 'excl.繳卡費');
  first[1].when.hint.push('fee'); first[0].then.c = null; first[0].on = false;
  assert.deepEqual(R.builtins(), second);
});

test('對方＋金額 → 居住並加前綴；每個條件都必須成立', () => {
  const cfg = example(), it = item({ amt: -20000, cp: { last4: '5678' }, desc: '網銀轉帳' });
  assert.deepEqual(R.classify(it, cfg), { rule: 'r1', c: 'need.居住', name: '房租 網銀轉帳' });
  for (const patch of [{ amt: 20000 }, { amt: -19999 }, { cp: { last4: '9999' } }, { cp: undefined }]) {
    assert.equal(R.classify({ ...it, ...patch }, cfg), null);
  }
});

test('金額門檻：1,001 美食、1,000 飲食；使用規則順序', () => {
  const cfg = example();
  assert.deepEqual(R.classify(item({ amt: -1001 }), cfg), { rule: 'r2', c: 'want.美食' });
  assert.deepEqual(R.classify(item(), cfg), { rule: 'r3', c: 'need.飲食' });
  cfg.rules.reverse();
  assert.equal(R.classify(item({ amt: -1001 }), cfg).rule, 'r3');
});

test('帳戶、摘要類型及對方銀行各陣列任一符合；不同欄位需全部成立', () => {
  const r = rule({ acct: ['示範帳戶乙', '示範帳戶甲'], hint: ['fee', 'transfer'],
    cp: { last4: ['2222', '5678'], bank: ['B02', 'B01'] } });
  const it = item({ hint: 'transfer', cp: { last4: '5678', bank: 'B01' } });
  assert.equal(R.matches(r, it, config()), true);
  for (const patch of [{ acct: '示範帳戶丙' }, { hint: 'card' }, { hint: undefined },
    { cp: { last4: '5678', bank: 'B03' } }, { cp: { bank: 'B01' } }]) {
    assert.equal(R.matches(r, { ...it, ...patch }, config()), false);
  }
});

test('own 與對方末四碼、銀行條件一起檢查', () => {
  const r = rule({ cp: { own: true, last4: ['1111'], bank: ['B01'] } });
  assert.equal(R.matches(r, item({ cp: { last4: '1111', bank: 'B01' } }), config()), true);
  assert.equal(R.matches(r, item({ cp: { last4: '1111', bank: 'B02' } }), config()), false);
});

test('金額取絕對值，最小最大含端點，等於可以和範圍並用', () => {
  const range = rule({ amt: { min: 100, max: 200 } });
  for (const amt of [-200, -100, 100, 200]) assert.equal(R.matches(range, item({ amt }), config()), true);
  for (const amt of [-201, -99, 99, 201]) assert.equal(R.matches(range, item({ amt }), config()), false);
  const exact = rule({ amt: { eq: 100, min: 100, max: 100 } });
  assert.equal(R.matches(exact, item({ amt: -100 }), config()), true);
  assert.equal(R.matches(exact, item({ amt: -101 }), config()), false);
  assert.equal(R.matches(rule({ amt: { eq: 0, max: 0 } }), item({ amt: 0 }), config()), true);
  assert.equal(R.matches(rule({ amt: { eq: 100, min: 101 } }), item({ amt: -100 }), config()), false);
});

test('方向：負為流出、正為流入，零沒有流向', () => {
  for (const [amt, out, incoming] of [[-1, true, false], [1, false, true], [0, false, false]]) {
    assert.equal(R.matches(rule({ dir: 'out' }), item({ amt }), config()), out);
    assert.equal(R.matches(rule({ dir: 'in' }), item({ amt }), config()), incoming);
  }
});

test('正規化：NFKC、大小寫、前後空白及四種銀行前綴，只移除開頭', () => {
  const cases = [
    ['  ＡＢＣ阿明小吃　', 'abc阿明小吃'], ['vd扣款某行 ＡＢＣ阿明小吃', 'abc阿明小吃'],
    [' ＶＤ扣款＊＊＊　ＡＢＣ阿明小吃 ', 'abc阿明小吃'], ['VDFE某行 ABC阿明小吃', 'abc阿明小吃'],
    ['連加*阿明小吃', '阿明小吃'], ['連支＊ 阿明小吃 ', '阿明小吃'],
    ['某店 連加*阿明小吃', '某店 連加*阿明小吃'], ['連加阿明小吃', '連加阿明小吃'],
    [' Ａ  Ｂ ', 'a  b'], ['', ''],
  ];
  for (const [input, expected] of cases) assert.equal(R.norm(input), expected, input);
  assert.equal(R.classify(item({ amt: -80, desc: 'vd扣款某行 ＡＢＣ阿明小吃' }), example()).c, 'need.飲食');
});

test('文字 has、start、eq 的候選和說明都先正規化；每組候選任一符合', () => {
  for (const [kind, values, desc, wrong] of [
    ['has', ['其他', ' ＡＢＣ '], '前 abc 後', '前 ab 後'],
    ['start', ['其他', '連加*ＡＢＣ'], 'VDFE某行 ABC分店', '某 ABC分店'],
    ['eq', ['其他', '連支*ＡＢＣ'], ' vd扣款某行 abc ', 'abc 分店'],
  ]) {
    const r = rule({ text: { [kind]: values } });
    assert.equal(R.matches(r, item({ desc }), config()), true, kind);
    assert.equal(R.matches(r, item({ desc: wrong }), config()), false, kind);
  }
});

test('文字各運算條件需全部成立；清單 id 和清單項目都是任一符合', () => {
  const cfg = config(); cfg.lists.push({ id: 'other', name: '別店', items: ['連加*ＡＢＣ'] });
  const r = rule({ text: { has: ['bc'], start: ['abc'], eq: ['ABC示範店'], list: ['missing', 'other'] } });
  assert.equal(R.matches(r, item({ desc: 'abc示範店' }), cfg), true);
  assert.equal(R.matches(r, item({ desc: '前abc示範店' }), cfg), false);
  assert.equal(R.matches(rule({ text: { list: ['food'] } }), item({ desc: '某早午餐 分店' }), cfg), true);
  assert.equal(R.matches(rule({ text: { list: ['missing'] } }), item(), cfg), false);
});

test('停用規則跳過；只跳過 on === false；無符合回傳 null', () => {
  const off = rule({ dir: 'out' }, { c: 'want.美食' }, 'off'); off.on = false;
  const active = rule({ dir: 'out' }); delete active.on;
  assert.equal(R.matches(off, item(), config()), true);
  assert.deepEqual(R.classify(item(), config([off, active])), { rule: 'r-test', c: 'need.飲食' });
  assert.equal(R.classify(item(), config([off])), null);
  assert.equal(R.classify(item(), config()), null);
});

test('空條件、空陣列或只有空白的文字不會意外符合全部', () => {
  for (const when of [{}, { amt: {} }, { cp: {} }, { text: {} }, { acct: [] }, { hint: [] },
    { cp: { last4: [] } }, { text: { has: [' ', 'vd扣款某行 '] } }, { text: { eq: [''] } }]) {
    assert.equal(R.matches(rule(when), item({ desc: '' }), config()), false, JSON.stringify(when));
  }
  const cfg = config(); cfg.lists[0].items = [' '];
  assert.equal(R.matches(rule({ text: { list: ['food'] } }), item(), cfg), false);
  assert.equal(R.classify(item(), config([rule({})])), null);
});

test('名稱 set 優先於 prefix，空字串也能設定；前綴保留原文', () => {
  for (const [name, expected] of [[{ set: '示範費用' }, '示範費用'],
    [{ set: '', prefix: '忽略' }, ''], [{ prefix: '餐費 ' }, '餐費 ＡＢＣ阿明小吃']]) {
    const it = item({ desc: 'ＡＢＣ阿明小吃' });
    assert.equal(R.classify(it, config([rule({ dir: 'out' }, { c: null, name })])).name, expected);
    assert.equal(it.desc, 'ＡＢＣ阿明小吃');
  }
  assert.deepEqual(R.classify(item(), config([rule({ dir: 'out' }, { c: null })])), { rule: 'r-test', c: null });
});

test('拆分超過原金額 → 未分類與 bad split，不繼續套下一條規則', () => {
  const cfg = config([rule({ dir: 'out' }, { c: 'need.居住', name: { set: '示範拆分' },
    split: [{ c: 'need.居住', amt: 15000 }, { c: 'need.生活', amt: 9000 }] }), rule({ dir: 'out' })]);
  assert.deepEqual(R.classify(item({ amt: -20000 }), cfg), { rule: 'r-test', c: null, bad: 'split' });
});

test('拆分驗證：至多一份剩餘，剩餘必須大於零，金額不可負或非有限數值', () => {
  const bad = [[], [{ c: null }, { c: null }], [{ c: null, amt: 1000 }, { c: null }],
    [{ c: null, amt: -1 }], [{ c: null, amt: NaN }], [{ c: null, amt: Infinity }],
    [{ c: null, amt: null }], [{ c: null, amt: '100' }]];
  for (const split of bad) {
    assert.deepEqual(R.classify(item(), config([rule({ dir: 'out' }, { c: 'need.生活', split })])),
      { rule: 'r-test', c: null, bad: 'split' });
  }
});

test('合法拆分只驗證並傳回；固定金額可等於或小於原額，剩餘不補寫金額', () => {
  for (const split of [
    [{ c: 'need.居住', amt: 600 }, { c: 'need.生活', amt: 400 }],
    [{ c: 'need.居住', amt: 600 }, { c: 'need.生活', amt: 300 }],
    [{ c: 'need.居住', amt: 600, name: '示範租金' }, { c: null }],
  ]) {
    const cfg = freeze(config([rule({ amt: { eq: 1000 } }, { c: 'need.居住', split, loan: { lid: 'demo-loan' } })]));
    for (const amt of [-1000, 1000]) {
      const it = freeze(item({ amt }));
      assert.deepEqual(R.classify(it, cfg), { rule: 'r-test', c: 'need.居住', split, loan: { lid: 'demo-loan' } });
    }
  }
});

test('紀錄轉 Item 保留帶符號金額與原始名稱、帳戶、對方及摘要', () => {
  const rec = freeze(record('r', { a: 80, n: '連加*ＡＢＣ', cp: { last4: '5678', bank: 'B01', name: '示範對方' }, hint: 'transfer' }));
  assert.deepEqual(R.fromRecord(rec), { acct: rec.ac, amt: -80, desc: rec.n, cp: rec.cp, hint: 'transfer' });
  assert.equal(R.fromRecord(record('in', { sg: 1 })).amt, 1000);
  assert.equal(R.fromRecord(record('zero', { sg: 0, a: 0 })).amt, 0);
});

test('rerun 純函式，只預覽分類真的改變者，不洗掉無規則的麻布分類', () => {
  const st = freeze(state([record('change'), record('same', { c: 'need.飲食', ...C.derive('need.飲食', C.defaultCats()) }),
    record('unmatched', { n: '示範雜貨店' })]));
  const cfg = freeze(example()), before = JSON.stringify(st);
  assert.deepEqual(R.rerun(st, cfg), { changes: [{ id: 'change', from: 'need.生活', to: 'need.飲食', rule: 'r3' }] });
  assert.equal(JSON.stringify(st), before);
  assert.equal(localStorage.length, 0);
});

test('rerun 不動手動、拆分、子紀錄', () => {
  const st = freeze(state([record('manual', { by: 'user' }), record('split', { split: true }), record('child', { parent: 'split' })]));
  assert.deepEqual(R.rerun(st, example()), { changes: [] });
});

test('試跑後套用：更新分類衍生欄位及規則來源，回傳筆數，不寫入儲存或執行拆分貸款', () => {
  const st = state([record('change', { memo: '保留備註', h: 'demo-hash', rv: 1 }), record('none', { n: '示範雜貨店' })]);
  const cfg = config([rule({ text: { has: ['阿明小吃'] } }, { c: 'excl.代墊支出', name: { set: '顯示名稱' },
    split: [{ c: 'need.飲食', amt: 500 }, { c: null }], loan: { lid: 'demo-loan' } })]);
  const changes = freeze(R.rerun(st, cfg).changes), before = structuredClone(st);
  assert.equal(R.applyRerun(st, changes), 1);
  assert.deepEqual(st.tx[0], { ...before.tx[0], c: 'excl.代墊支出', k: 'x', g: null, s: '代墊支出', by: 'rule', rule: 'r-test' });
  assert.deepEqual(st.tx[1], before.tx[1]);
  assert.equal(st.tx.length, 2);
  assert.equal(localStorage.length, 0);
  assert.equal(R.applyRerun(st, changes), 0);
});

test('applyRerun 本身也保護手動、拆分和子紀錄，即使變更清單包含它們', () => {
  const st = state([record('manual', { by: 'user' }), record('split', { split: true }), record('child', { parent: 'split' })]);
  const before = structuredClone(st);
  const changes = st.tx.map(r => ({ id: r.id, from: r.c, to: 'need.飲食', rule: 'r3' }));
  assert.equal(R.applyRerun(st, changes), 0);
  assert.deepEqual(st, before);
});

test('試跑後才改成手動、拆分或子紀錄，套用仍不動；其他紀錄可套用', () => {
  const st = state([record('manual'), record('split'), record('child'), record('ok')]);
  const { changes } = R.rerun(st, example()); assert.equal(changes.length, 4);
  st.tx[0].by = 'user'; st.tx[1].split = true; st.tx[2].parent = 'split';
  const protectedBefore = structuredClone(st.tx.slice(0, 3));
  assert.equal(R.applyRerun(st, changes), 1);
  assert.deepEqual(st.tx.slice(0, 3), protectedBefore);
  assert.equal(st.tx[3].c, 'need.飲食');
});

test('套用時略過已刪紀錄、已變分類及已刪目的分類，使用目前的分類名稱', () => {
  const st = state([record('gone'), record('changed'), record('ok')]);
  const { changes } = R.rerun(st, example());
  st.tx.shift(); st.tx[0].c = 'want.購物'; C.rename(st, 'need.飲食', '日常餐食');
  assert.equal(R.applyRerun(st, changes), 1);
  assert.equal(st.tx[0].c, 'want.購物'); assert.equal(st.tx[1].s, '日常餐食');
  const stale = state([record('stale')]), preview = R.rerun(stale, example());
  C.remove(stale, 'need.飲食', null);
  const before = structuredClone(stale);
  assert.equal(R.applyRerun(stale, preview.changes), 0);
  assert.deepEqual(stale, before);
});

test('無效拆分在試跑呈現未分類，套用標記待確認並保留原始紀錄', () => {
  const st = state([record('r')]);
  const cfg = config([rule({ dir: 'out' }, { c: 'need.居住', split: [{ c: 'need.居住', amt: 1001 }] })]);
  const { changes } = R.rerun(st, cfg);
  assert.deepEqual(changes, [{ id: 'r', from: 'need.生活', to: null, rule: 'r-test' }]);
  assert.equal(R.applyRerun(st, changes), 1);
  assert.deepEqual([st.tx[0].c, st.tx[0].k, st.tx[0].g, st.tx[0].s, st.tx[0].rv], [null, 'exp', null, '未分類', 1]);
  assert.equal(st.tx[0].n, '阿明小吃'); assert.equal(st.tx[0].a, 1000);
});

test('分類改名後規則仍使用穩定 id；刪除後引用規則清空並停用，不重判移走的紀錄', () => {
  const st = state([record('r', { c: 'need.飲食' })]); st.rules = [rule({ dir: 'out' })];
  C.rename(st, 'need.飲食', '日常餐食');
  assert.equal(st.tx[0].s, '日常餐食');
  assert.equal(R.classify(item(), st).c, 'need.飲食');
  C.remove(st, 'need.飲食', 'need.生活');
  assert.equal(st.rules[0].then.c, null); assert.equal(st.rules[0].on, false);
  assert.deepEqual([st.tx[0].c, st.tx[0].s], ['need.生活', '生活']);
  assert.equal(R.classify(item(), st), null);
  assert.deepEqual(R.rerun(st, st), { changes: [] });
});
