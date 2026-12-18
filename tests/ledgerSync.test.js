/* 記帳文件的同步：和投資文件各自判斷、互不影響。spec §11 */
'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { App } = require('./harness');
const S = App.Store, Sy = App.Sync, L = App.Ledger;
let gist, writes;                                                   // writes：每次 POST／PATCH 上傳了哪些檔
const ok = body => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
beforeEach(() => {
  localStorage.clear(); gist = null; writes = [];
  global.fetch = async (url, opts = {}) => {
    const m = opts.method || 'GET';
    if (m === 'GET' && url.endsWith('/gists?per_page=100')) return ok(gist ? [gist] : []);
    if (m === 'GET' && url.includes('/gists/')) return ok(gist);
    const files = JSON.parse(opts.body).files; writes.push(Object.keys(files));
    if (m === 'POST') { gist = { id: 'g1', files }; return ok(gist); }
    if (m === 'PATCH') { Object.assign(gist.files, files); return ok(gist); }   // 和 GitHub 一樣：沒提到的檔保持原樣
    throw new Error('unexpected ' + m + ' ' + url);
  };
});
const seed = async () => { S.setTransactions([{ id: 't1' }]); await Sy.enable('tok'); writes.length = 0; };   // 先建立只有投資檔的 Gist
const add = n => L.addManual({ d: '2026-11-05', a: 180, k: 'exp', g: 'need', s: '飲食', n, ac: '現金' });      // 內部會 markDirty('ledger')
const doc = () => JSON.parse(gist.files['dives-ledger.json'].content);
const bumpRemote = edit => { const d = doc(), st = JSON.parse(d.data); edit(st); gist.files['dives-ledger.json'].content = JSON.stringify({ ...d, updatedAt: d.updatedAt + 1000, data: JSON.stringify(st) }); };

test('只改記帳 → 只上傳 dives-ledger.json', async () => {
  await seed(); add('午餐'); await Sy.pushNow();
  assert.deepEqual(writes, [['dives-ledger.json']]);
  assert.deepEqual([doc().app, doc().version, JSON.parse(doc().data).tx.length], ['dives-ledger', 1, 1]);
});
test('只改投資 → 只上傳 dives-portfolio.json，記帳檔不動（舊版裝置也是這樣上傳）', async () => {
  await seed(); add('午餐'); await Sy.pushNow();
  const before = gist.files['dives-ledger.json'].content; writes.length = 0;
  S.setTransactions([{ id: 't1' }, { id: 't2' }]); Sy.markDirty(); await Sy.pushNow();
  assert.deepEqual(writes, [['dives-portfolio.json']]);
  assert.equal(gist.files['dives-ledger.json'].content, before);
});
test('雲端記帳較新、本機沒改 → 套用', async () => {
  await seed(); add('午餐'); await Sy.pushNow();
  bumpRemote(st => st.tx.push({ ...st.tx[0], id: 'remote-2' }));
  const r = await Sy.pull();
  assert.equal(r.ledgerChanged, true);
  assert.equal(L.getState().tx.length, 2);
});
for (const v of [1, 2]) test('同步：v' + v + ' 雲端混入舊分類，套用到 v3 後全數遷移', async () => {
  await seed(); add('本機'); await Sy.pushNow();
  bumpRemote(st => {
    st.v = v;
    st.tx.push({ ...st.tx[0], id: 'old', g: 'fixed', s: '貸款', by: 'user', a: 200 },
      { ...st.tx[0], id: 'unknown', g: 'quality', s: '不存在', a: 300 });
    st.map = { 自訂: { k: 'exp', g: 'special', s: '特殊醫療' } };
  });
  assert.equal((await Sy.pull()).ledgerChanged, true);
  const state = JSON.parse(localStorage.getItem('dives_ledger'));
  assert.equal(state.v, 3);
  assert.deepEqual(state.tx.map(r => [r.g, r.s, r.a]), [['need', '飲食', 180], ['debt', '貸款', 200], [null, '未分類', 300]]);
  assert.equal(state.tx[1].by, 'user');
  assert.deepEqual(state.map, { 自訂: 'need.健康' });
  assert.equal(L.monthSummary(state.tx, '2026-11').exp, 680);
});

test('同步：未開記帳頁的舊本機資料上傳為 v3，還原舊衝突副本也遷移', async () => {
  await seed();
  const state = { v: 1, tx: [{ id: 'old', d: '2026-11-05', a: 100, k: 'exp', g: 'daily', s: '健康保健', by: 'user' }],
    map: { 自訂: { k: 'exp', g: 'fixed', s: '房租' } }, imports: [] };
  localStorage.setItem('dives_ledger', JSON.stringify(state)); Sy.markDirty('ledger'); await Sy.pushNow();
  const expected = { ...state, v: 3, cats: App.LedgerCats.defaultCats(), rules: [], lists: [], own: [], done: {}, tx: [{ ...state.tx[0], c: 'need.健康', g: 'need', s: '健康' }], map: { 自訂: 'need.居住' } };
  assert.deepEqual(JSON.parse(doc().data), expected);
  localStorage.setItem('dives_sync_ledger_conflict', JSON.stringify({ savedAt: 123, data: JSON.stringify(state) }));
  assert.equal((await Sy.useConflictLocal('ledger')).ok, true);
  assert.deepEqual(JSON.parse(localStorage.getItem('dives_ledger')), expected);
  assert.deepEqual(JSON.parse(doc().data), expected);
});
test('雲端記帳檔壞掉 → 投資照常同步', async () => {
  await seed(); gist.files['dives-ledger.json'] = { content: '{bad' };
  S.setTransactions([{ id: 't1' }, { id: 't2' }]); Sy.markDirty();
  const r = await Sy.pushNow();
  assert.equal(r.error, undefined);
  assert.deepEqual(writes, [['dives-portfolio.json']]);
});
test('兩邊都改記帳 → 採用雲端、本機另存、可改用本機', async () => {
  await seed(); add('A'); await Sy.pushNow();
  bumpRemote(st => { st.tx[0].n = '雲端版'; });
  add('B'); await Sy.pushNow();
  assert.deepEqual(L.getState().tx.map(t => t.n), ['雲端版']);
  assert.ok(Sy.conflictInfo('ledger'));
  assert.equal(Sy.conflictInfo(), null);                             // 投資文件沒有衝突
  await Sy.useConflictLocal('ledger');
  assert.deepEqual(JSON.parse(doc().data).tx.map(t => t.n).sort(), ['A', 'B']);
});

// 以下補足文件建立、隔離失敗與既有收件匣的回歸情境。
const ledgerData = n => JSON.stringify({ v: 3, cats: App.LedgerCats.defaultCats(), rules: [], lists: [], own: [], done: {}, tx: [{ id: 'l1', n, c: 'need.飲食', k: 'exp', g: 'need', s: '飲食', a: 100, d: '2026-01-02' }], map: {}, imports: [] });
const remoteLedger = data => ({ content: JSON.stringify({ app: 'dives-ledger', version: 1, updatedAt: Date.now() + 1000, data }) });
const portfolioTx = () => JSON.parse(JSON.parse(gist.files['dives-portfolio.json'].content).data.dives_transactions);
require('node:test').after(() => { Sy.disable(); delete global.fetch; localStorage.clear(); });

test('記帳 dirty 與時間戳獨立；上傳保留原始 JSON 字串', async () => {
  await seed();
  const before = localStorage.getItem('dives_sync_local_ts');
  const data = JSON.stringify(JSON.parse(ledgerData('示範紀錄')), null, 2);
  localStorage.setItem('dives_ledger', data); Sy.markDirty('ledger');
  assert.equal(localStorage.getItem('dives_sync_dirty'), null);
  assert.equal(localStorage.getItem('dives_sync_local_ts'), before);
  assert.equal(localStorage.getItem('dives_sync_ledger_dirty'), '1');
  assert.ok(+localStorage.getItem('dives_sync_ledger_local_ts') > 0);
  await Sy.pushNow();
  assert.equal(doc().data, data);
  assert.equal(localStorage.getItem('dives_sync_ledger_dirty'), null);
  assert.equal(localStorage.getItem('dives_sync_ledger_remote_ts'), String(doc().updatedAt));
});

test('沒有投資紀錄也能建立、重新找到只有記帳的 Gist', async () => {
  add('午餐'); await Sy.enable('tok');
  assert.deepEqual(writes, [['dives-ledger.json']]);
  assert.equal(gist.files['dives-portfolio.json'], undefined);
  const data = doc().data;
  localStorage.clear(); writes.length = 0;
  const r = await Sy.enable('tok');
  assert.equal(r.ledgerChanged, true);
  assert.equal(localStorage.getItem('dives_ledger'), data);
  assert.deepEqual(writes, []);
});

test('初次同步兩份文件只建立一個私人 Gist', async () => {
  S.setTransactions([{ id: 't1' }]); add('午餐');
  const fetch = global.fetch, posts = [];
  global.fetch = async (url, opts = {}) => {
    if (opts.method === 'POST') posts.push(JSON.parse(opts.body));
    return fetch(url, opts);
  };
  await Sy.enable('tok');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].public, false);
  assert.deepEqual(portfolioTx(), [{ id: 't1' }]);
  assert.equal(JSON.parse(doc().data).tx.length, 1);
});

test('只有對應表、沒有記帳紀錄不視為 hasLocal；明確 dirty 仍上傳清空後的記帳', async () => {
  S.setLedger({ v: 2, tx: [], map: { '測試': { k: 'inc', s: '其他' } }, imports: [] });
  await Sy.enable('tok');
  assert.equal(gist, null);
  Sy.markDirty('ledger'); await Sy.pushNow();
  assert.deepEqual(writes, [['dives-ledger.json']]);
  assert.deepEqual(JSON.parse(doc().data).tx, []);
});

test('同次只 GET 一次 Gist，記帳與收件匣都從該回應套用', async () => {
  await seed();
  const data = JSON.stringify(JSON.parse(ledgerData('示範紀錄')), null, 2);
  gist.files['dives-ledger.json'] = remoteLedger(data);
  gist.files['dives-inbox.json'] = { content: JSON.stringify({ app: 'dives-inbox', version: 1, updatedAt: 123, items: [], balances: [] }) };
  const fetch = global.fetch, gets = [];
  global.fetch = async (url, opts = {}) => { if ((opts.method || 'GET') === 'GET') gets.push(url); return fetch(url, opts); };
  const r = await Sy.pull();
  assert.deepEqual(gets, ['https://api.github.com/gists/g1']);
  assert.equal(r.changed, true);
  assert.equal(r.ledgerChanged, true);
  assert.equal(localStorage.getItem('dives_ledger'), data);
  assert.equal(S.getInbox().updatedAt, 123);
});

for (const [name, file] of [
  ['外層 JSON', { content: '{bad' }],
  ['內層 JSON', remoteLedger('{bad')],
  ['data 不是字串', remoteLedger({ v: 2, tx: [] })],
  ['缺少紀錄陣列', remoteLedger('{"v":1}')],
  ['v3 缺少分類陣列', remoteLedger('{"v":3,"tx":[],"map":{},"imports":[]}')],
  ['v3 分類不是陣列', remoteLedger('{"v":3,"tx":[],"cats":null}')],
  ['錯誤文件種類', { content: JSON.stringify({ app: 'other', version: 1, updatedAt: 1, data: ledgerData('雲端') }) }],
]) {
  test('記帳格式錯誤只 warn、保留兩端記帳且投資照常上傳：' + name, async t => {
    await seed(); add('本機'); gist.files['dives-ledger.json'] = file;
    const local = localStorage.getItem('dives_ledger');
    const warn = t.mock.method(console, 'warn', () => {});
    S.setTransactions([{ id: 't2' }]); Sy.markDirty();
    const r = await Sy.pushNow();
    assert.equal(r.error, undefined);
    assert.equal(r.ledgerChanged, false);
    assert.deepEqual(writes, [['dives-portfolio.json']]);
    assert.deepEqual(portfolioTx(), [{ id: 't2' }]);
    assert.equal(localStorage.getItem('dives_ledger'), local);
    assert.equal(gist.files['dives-ledger.json'].content, file.content);
    assert.ok(warn.mock.callCount() > 0);
  });
}

test('記帳本機讀取失敗只 warn，投資仍可上傳', async t => {
  await seed(); S.setTransactions([{ id: 't2' }]); Sy.markDirty();
  const getItem = localStorage.getItem;
  t.mock.method(localStorage, 'getItem', k => { if (k === 'dives_ledger') throw new Error('ledger read failed'); return getItem(k); });
  const warn = t.mock.method(console, 'warn', () => {});
  const r = await Sy.pushNow();
  assert.equal(r.error, undefined);
  assert.equal(r.ledgerChanged, false);
  assert.deepEqual(portfolioTx(), [{ id: 't2' }]);
  assert.ok(warn.mock.callCount() > 0);
});

test('記帳截斷檔 HTTP 失敗只 warn，不能把回應當雲端資料', async t => {
  await seed();
  gist.files['dives-ledger.json'] = { truncated: true, raw_url: 'https://example.test/ledger' };
  const fetch = global.fetch;
  global.fetch = async (url, opts) => url === 'https://example.test/ledger'
    ? { ok: false, status: 503, text: async () => remoteLedger(ledgerData('錯誤回應')).content }
    : fetch(url, opts);
  const warn = t.mock.method(console, 'warn', () => {});
  S.setTransactions([{ id: 't2' }]); Sy.markDirty();
  const r = await Sy.pushNow();
  assert.equal(r.error, undefined);
  assert.equal(r.ledgerChanged, false);
  assert.equal(localStorage.getItem('dives_ledger'), null);
  assert.deepEqual(portfolioTx(), [{ id: 't2' }]);
  assert.ok(warn.mock.callCount() > 0);
});

test('記帳套用失敗只 warn、不推進記帳時間戳，投資照常上傳', async t => {
  await seed(); gist.files['dives-ledger.json'] = remoteLedger(ledgerData('雲端'));
  const setItem = localStorage.setItem;
  t.mock.method(localStorage, 'setItem', (k, v) => { if (k === 'dives_ledger') throw new Error('quota'); return setItem(k, v); });
  const warn = t.mock.method(console, 'warn', () => {});
  S.setTransactions([{ id: 't2' }]); Sy.markDirty();
  const r = await Sy.pushNow();
  assert.equal(r.error, undefined);
  assert.equal(r.ledgerChanged, false);
  assert.equal(localStorage.getItem('dives_sync_ledger_remote_ts'), null);
  assert.deepEqual(portfolioTx(), [{ id: 't2' }]);
  assert.ok(warn.mock.callCount() > 0);
});

test('記帳上傳失敗只 warn、保留 dirty，投資照常上傳', async t => {
  await seed(); add('本機'); S.setTransactions([{ id: 't2' }]); Sy.markDirty();
  const fetch = global.fetch;
  global.fetch = async (url, opts = {}) => {
    if (opts.method === 'PATCH' && JSON.parse(opts.body).files['dives-ledger.json']) throw new Error('ledger upload failed');
    return fetch(url, opts);
  };
  const warn = t.mock.method(console, 'warn', () => {});
  const r = await Sy.pushNow();
  assert.equal(r.error, undefined);
  assert.equal(r.conflict, false);
  assert.equal(r.ledgerChanged, false);
  assert.deepEqual(portfolioTx(), [{ id: 't2' }]);
  assert.equal(localStorage.getItem('dives_sync_dirty'), null);
  assert.equal(localStorage.getItem('dives_sync_ledger_dirty'), '1');
  assert.equal(localStorage.getItem('dives_sync_ledger_remote_ts'), null);
  assert.ok(warn.mock.callCount() > 0);
});

test('記帳衝突的備份與 dismiss 不影響投資衝突', async () => {
  await seed(); add('A'); await Sy.pushNow();
  bumpRemote(st => { st.tx[0].n = '雲端'; }); add('B');
  const portfolioConflict = JSON.stringify({ savedAt: 123, data: { dives_transactions: '[]' } });
  localStorage.setItem('dives_sync_conflict', portfolioConflict);
  const r = await Sy.pull();
  assert.equal(r.conflict, false);
  assert.equal(r.ledgerChanged, true);
  assert.deepEqual(JSON.parse(JSON.parse(localStorage.getItem('dives_sync_ledger_conflict')).data).tx.map(t => t.n), ['A', 'B']);
  Sy.dismissConflict('ledger');
  assert.equal(Sy.conflictInfo('ledger'), null);
  assert.equal(localStorage.getItem('dives_sync_conflict'), portfolioConflict);
});

test('enable 重設記帳 remoteTs；disable 清除記帳同步狀態而保留資料', async () => {
  await seed(); add('A'); await Sy.pushNow();
  const remote = doc();
  localStorage.setItem('dives_ledger', ledgerData('本機較新'));
  localStorage.setItem('dives_sync_ledger_local_ts', String(remote.updatedAt + 1000));
  localStorage.setItem('dives_sync_ledger_remote_ts', String(remote.updatedAt));
  await Sy.enable('tok');
  assert.equal(JSON.parse(doc().data).tx[0].n, 'A');               // 第一次同步（remoteTs 已重設）兩邊不同 → 不靠時鐘，採用雲端、本機另存
  assert.ok(Sy.conflictInfo('ledger'));
  const data = localStorage.getItem('dives_ledger');
  localStorage.setItem('dives_sync_ledger_conflict', JSON.stringify({ savedAt: 123, data }));
  Sy.disable();
  for (const key of ['local_ts', 'remote_ts', 'dirty', 'conflict']) assert.equal(localStorage.getItem('dives_sync_ledger_' + key), null);
  assert.equal(localStorage.getItem('dives_ledger'), data);
});

test('原 Gist 消失時仍建立新 Gist，不 PATCH 已失效的 id', async t => {
  await seed(); add('午餐'); gist = null;
  const fetch = global.fetch, methods = [];
  global.fetch = async (url, opts = {}) => {
    methods.push(opts.method || 'GET');
    if (url.endsWith('/gists/g1') && !gist) return { ok: false, status: 404, text: async () => 'Not Found' };
    return fetch(url, opts);
  };
  t.mock.method(console, 'warn', () => {});
  const r = await Sy.pushNow();
  assert.equal(r.error, undefined);
  assert.ok(methods.includes('POST'));
  assert.deepEqual(portfolioTx(), [{ id: 't1' }]);
  assert.equal(JSON.parse(doc().data).tx.length, 1);
});

test('搜尋 Gist 維持優先選原有投資文件，避免改連到只有記帳的 Gist', async () => {
  await seed();
  const portfolio = gist;
  const ledgerOnly = { id: 'ledger-only', files: { 'dives-ledger.json': remoteLedger(ledgerData('別份')) } };
  const fetch = global.fetch;
  global.fetch = async (url, opts = {}) => {
    if (url.endsWith('/gists?per_page=100')) return ok([ledgerOnly, portfolio]);
    if (url.endsWith('/gists/ledger-only')) return ok(ledgerOnly);
    return fetch(url, opts);
  };
  await Sy.enable('tok');
  assert.equal(Sy.gistId(), 'g1');
  assert.equal(localStorage.getItem('dives_ledger'), null);
});

test('Store 清空成 null 的記帳視為沒有紀錄，仍可套用雲端', async () => {
  await seed(); S.setLedger(null);
  const data = ledgerData('雲端');
  gist.files['dives-ledger.json'] = remoteLedger(data);
  const r = await Sy.pull();
  assert.equal(r.ledgerChanged, true);
  assert.equal(localStorage.getItem('dives_ledger'), data);
});

test('第一次同步、兩邊都有不同的記帳 → 衝突：採用雲端、本機另存', async () => {
  await seed(); add('A'); await Sy.pushNow();
  const cloud = gist.files['dives-ledger.json'].content, cloudData = doc().data;
  localStorage.clear(); writes.length = 0;                          // 第二台裝置
  L.addManual({ d: '2026-11-06', a: 99, k: 'exp', g: 'need', s: '飲食', n: '本機另一筆', ac: '現金' });
  const local = localStorage.getItem('dives_ledger');
  await Sy.enable('tok');
  assert.equal(localStorage.getItem('dives_ledger'), cloudData);
  assert.ok(Sy.conflictInfo('ledger'));
  assert.equal(gist.files['dives-ledger.json'].content, cloud);
  assert.ok(!writes.some(w => w.includes('dives-ledger.json')));
  await Sy.useConflictLocal('ledger');
  assert.equal(doc().data, local);
});
test('第一次同步、兩邊內容相同 → 不算衝突', async () => {
  await seed(); add('A'); await Sy.pushNow();
  const data = doc().data, cloud = gist.files['dives-ledger.json'].content;
  localStorage.clear(); writes.length = 0;
  localStorage.setItem('dives_ledger', data);
  await Sy.enable('tok');
  assert.equal(Sy.conflictInfo('ledger'), null);
  assert.equal(localStorage.getItem('dives_ledger'), data);
  assert.ok(!writes.some(w => w.includes('dives-ledger.json')));
  assert.equal(gist.files['dives-ledger.json'].content, cloud);
  assert.equal(Sy.docStatus('ledger').dirty, false);
});
test('記帳上傳途中又被編輯 → 維持 dirty', async () => {
  await seed(); add('A');
  const fetch = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const r = await fetch(url, opts);
    if (opts.method === 'PATCH' && JSON.parse(opts.body).files['dives-ledger.json']) add('上傳途中');
    return r;
  };
  await Sy.pushNow();
  assert.equal(Sy.docStatus('ledger').dirty, true);
});

test('同步：記帳收件匣檔交給 LedgerMail → 新增紀錄；再同步一次不增加；缺檔不報錯', async () => {
  await seed();
  assert.equal((await Sy.pull()).ledgerAdded || 0, 0);              // 沒有收件匣檔：不是錯誤
  const inbox = { items: [{ id: 'sx1', src: 'test-bank', acct: '示範帳戶甲', date: '2027-01-05', amt: -120, desc: '虛構小吃', hint: 'card', final: false }] };
  gist.files[App.LedgerMail.FILENAME] = { content: JSON.stringify(inbox) };
  const r = await Sy.pull();
  assert.equal(r.ledgerAdded, 1); assert.equal(r.ledgerChanged, true);
  assert.equal(L.getState().tx.length, 1);
  const r2 = await Sy.pull();
  assert.equal(r2.ledgerAdded, 0);
  assert.equal(L.getState().tx.length, 1);
  assert.ok(!writes.flat().includes(App.LedgerMail.FILENAME));       // App 不寫這個檔
});
