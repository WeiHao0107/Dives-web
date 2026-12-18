# 記帳規則（階段 1–3）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 子分類可編輯（五大類）、統一格式的自動分類規則與商店清單、dives-sync 信件收支與麻布轉檔項目自動入帳。

**Architecture:** 純瀏覽器 JS（`window.App` 模組、無建置工具）。新增三個無 DOM 的模組：`ledger-cats.js`（分類模型與 v2→v3 轉換）、`ledger-rules.js`（規則引擎）、`ledger-mail.js`（項目入帳／取代麻布紀錄／收件匣）。紀錄新增子分類 id `c`，但**照舊存 `k/g/s`**（由 `c` 推出、改名時同步更新），所以既有統計與畫面不用改寫；`L.GROUPS`、`L.INCOME_TYPES` 改成依目前分類即時算出的 getter。dives-sync 端的兩支 Python 腳本由 Claude 在本機寫並用真實資料執行。

**Tech Stack:** 瀏覽器 ES2020、localStorage、GitHub Gist；測試 node:test（`tests/harness.js` 用 vm 載入 js/）；dives-sync 為 Python 3.8 標準庫。

**Spec:** `docs/superpowers/specs/2026-12-18-ledger-rules-design.md`（階段 4「拆分與貸款連動」另寫計畫；本計畫的規則格式已含 `split`／`loan` 欄位但只驗證、不執行）

## Global Constraints

- 本 repo 公開：程式、測試、註解只用虛構的商店、帳號末四碼、金額。真實規則檔、轉檔結果只在 dives-sync 的 `out/`（不進版本庫）與使用者的 App 資料。
- 大類固定五個：`inc` 收入、`need` 必要、`want` 非必要、`debt` 債務、`excl` 排除；排除不計入任何收支統計。
- 初始子分類（順序照列）：收入＝薪資、獎金、股息利息、其他；必要＝居住、生活、飲食、交通、健康、保險、稅金、現金消費、必要支出、共用基金、其他；非必要＝美食、旅遊、購物、運動、訂閱、娛樂、學習、贈禮；債務＝貸款；排除＝帳戶互轉、繳卡費、刷退、退款、代墊支出、借款。
- `by:'user'` 的紀錄永遠不被規則、對應表或入帳流程改分類。
- 新檔案要加進 `index.html` 的 `<script>`（`ledger.js` 之後、`inbox.js` 之前）、`sw.js` 的 `SHELL`、`tests/harness.js` 的載入清單。
- 註解與介面文字用繁體中文，沿用現有寫法（短欄位名、純函式、`App.X = (function(){…})()`）。
- 每個任務結束 `npm test` 全綠才 commit；commit 訊息繁中，結尾 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。
- 發版：最後一個任務把 `js/app.js` 的 `App.VERSION` 與 `sw.js` 的 `CACHE` 一起升到 `v199`。

## Review Focus

1. 子分類改名或刪除後：紀錄的 `s` 跟著改、刪除時紀錄移到指定子分類或未分類、引用它的規則改成未分類並停用 — 測在 Task 1、Task 3。
2. 同一份項目檔匯入兩次、或收件匣同步兩次 → 不會多出紀錄（依 `ext`）— 測在 Task 5。
3. 麻布取代時，同一天同金額同說明的兩筆（出現次序 1、2）各自對到正確的舊紀錄 — 測在 Task 5。
4. 排除大類的紀錄不出現在 `summarize`／`yearTable`／月統計 — 測在 Task 1。
5. 規則重跑（試跑後套用）不動 `by:'user'`、也不動已拆分（`split:true`）或有 `parent` 的紀錄 — 測在 Task 3。

---

### Task 1: 分類模型與 v2 → v3 轉換（`ledger-cats.js`）

**Files:**
- Create: `js/ledger-cats.js`
- Modify: `js/ledger.js`（`getState`、`migrateState`、`classify`、`resolveMap`、`buildRecords`、`addManual`、`updateRecord`、`setMapping`、`clearAll`、`demoState`、匯出的 `GROUPS`／`INCOME_TYPES`／`DEFAULT_MAP`）、`js/sync.js:76-95`（`migrateLedgerData` 走新的轉換）、`index.html`、`sw.js`、`tests/harness.js`
- Test: `tests/ledgerCats.test.js`；更新既有 `tests/ledger*.test.js` 中寫死舊大類名稱的斷言

**Interfaces:**
- Produces（`App.LedgerCats`）：
  - `BIG = [{id:'inc',name:'收入'},{id:'need',name:'必要'},{id:'want',name:'非必要'},{id:'debt',name:'債務'},{id:'excl',name:'排除'}]`
  - `defaultCats(): Cat[]`，`Cat = { id: string, g: 'inc'|'need'|'want'|'debt'|'excl', name: string, order: number }`；預設 id 用 `g + '.' + name`（例 `'need.居住'`），之後改名 id 不變；新增的用 `App.Store.uuid()`。
  - `derive(c: string|null, cats: Cat[]): { k:'inc'|'exp'|'x', g: string|null, s: string }` — `c` 空或找不到 → `{k:'exp', g:null, s:'未分類'}`；收入 → `{k:'inc', g:null, s:name}`；排除 → `{k:'x', g:null, s:name}`；其餘 `{k:'exp', g, s:name}`。
  - `add(state, g, name): string`、`rename(state, id, name): void`、`remove(state, id, moveTo: string|null): void`、`move(state, id, g): void`（收入只能在收入內，其他四類互移；違反丟 Error）、`reorder(state, g, ids: string[]): void`。全部直接改 `state.cats` 並重算受影響紀錄的 `k/g/s`；`remove` 另把 `state.rules` 中 `then.c === id` 的規則改成 `then.c = null, on = false`、`split` 內的同 id 改成 `null`。
  - `MB_DEFAULT: { [麻布分類]: catId|null }`：照 spec §5.2 表。`'貸款繳納'` → `'skip'`（不建立紀錄）；`'其他'` 依方向在 `classify` 內處理（流入且說明含「退」→ `excl.退款`，否則 `inc.其他`）；`'尚未分類'` → `null`。
  - `migrate(state): state` — `v:2`（或 `v:1` 先走既有 `migrateState`）→ `v:3`：加 `cats: defaultCats()`、`rules: []`、`lists: []`、`own: []`、`done: {}`；每筆依 `(k,g,s)` 用 `V2_TO_V3` 對照表給 `c`（`need|居住→need.居住`、`need|水電通訊→need.生活`、`need|家用與個人→need.生活`、`need|醫療保健→need.健康`、`need|稅金與規費→need.稅金`、`want|3C 與家電→want.購物`、`want|學習與興趣→want.學習`、同名直接對；`inc|利息→inc.股息利息`；`k:'x'` 依 `s`（麻布分類名）查 `MB_DEFAULT`，查不到或 `s` 是 `已排除／外幣／方向不符／已刪除` → 保持 `k:'x'`、`c` 為 `excl` 中同名者或 `null` 並 `rv:1`）；`map` 的值換成 catId。再用 `derive` 重寫 `k/g/s`。已是 `v:3` 原樣回傳（同一物件）。
- Produces（`App.Ledger` 變動）：`L.GROUPS`、`L.INCOME_TYPES`、`L.EXCL` 改成 getter：`GROUPS` → `[{id,name,subs:[name…]}]` 只含 need/want/debt；`INCOME_TYPES` → 收入子分類名稱陣列；`EXCL` → 排除子分類名稱陣列。`L.catByName(state, g, name): Cat|undefined`。`addManual`／`updateRecord` 接受 `c`（或舊的 `k/g/s`，自動換成 `c`）。`L.hash` 對外匯出。

- [ ] **Step 1: 寫失敗測試 `tests/ledgerCats.test.js`**

```js
test('預設子分類與五大類', () => {
  const cats = C.defaultCats();
  assert.deepEqual(C.BIG.map(b => b.id), ['inc', 'need', 'want', 'debt', 'excl']);
  assert.deepEqual(cats.filter(c => c.g === 'excl').map(c => c.name), ['帳戶互轉', '繳卡費', '刷退', '退款', '代墊支出', '借款']);
  assert.equal(cats.filter(c => c.g === 'need').length, 11);
});
test('derive：排除不計入、未分類算支出', () => {
  const cats = C.defaultCats();
  assert.deepEqual(C.derive('excl.代墊支出', cats), { k: 'x', g: null, s: '代墊支出' });
  assert.deepEqual(C.derive(null, cats), { k: 'exp', g: null, s: '未分類' });
});
test('改名後紀錄的 s 跟著改，id 不變', () => { /* add → 紀錄 c=id → rename → tx[0].s === 新名, c === id */ });
test('刪除：紀錄移到指定子分類；規則改成未分類並停用', () => { /* remove(state,id,'need.生活') → tx.c==='need.生活'；rules[0].then.c===null && on===false */ });
test('收入子分類不能移到支出大類', () => { assert.throws(() => C.move(state, 'inc.薪資', 'need')); });
test('v2 → v3：舊細項對到新子分類、手動改判保留 by', () => {
  // v2 紀錄 {k:'exp',g:'need',s:'水電通訊',by:'user'} → c:'need.生活', by:'user', s:'生活'
  // {k:'inc',s:'利息'} → c:'inc.股息利息'；{k:'x',s:'帳戶互轉'} → c:'excl.帳戶互轉'
});
test('排除紀錄不進 summarize', () => {
  const s = L.summarize([{ k: 'x', g: null, s: '代墊支出', a: 500, d: '2026-01-02' }, { k: 'exp', g: 'need', s: '飲食', a: 100, d: '2026-01-02' }]);
  assert.equal(s.exp, 100);
});
```

- [ ] **Step 2:** `node --test tests/ledgerCats.test.js` → FAIL（`App.LedgerCats` undefined）
- [ ] **Step 3:** 實作 `js/ledger-cats.js` 與上列 `ledger.js` 變動；`getState()` 改為讀出後 `LedgerCats.migrate`（有變才寫回，與現在一樣）；`classify(row, userMap)` 改用 `MB_DEFAULT`＋`userMap` 得 `c`、再 `derive`。
- [ ] **Step 4:** `npm test` → 全部 PASS（既有測試若寫死舊大類名稱或 `v:2`，改成新值；不可刪測試）
- [ ] **Step 5:** commit「記帳：五大類、子分類可編輯的資料模型與 v3 轉換」

### Task 2: 分類管理畫面與既有畫面接上新分類

**Files:**
- Create: `js/views-ledger-settings.js`（`App.ViewsLedgerSettings`：分類、規則、商店清單、自己的帳戶、匯入檔案等設定子頁；本任務只做「分類」）
- Modify: `js/views-ledger.js`（`settingsPage` 加入口；`openRecordForm` 與 `openMapPicker` 的選單改用 `L.GROUPS`＋`L.INCOME_TYPES`＋`L.EXCL`，存 `c`；大類色票加 `excl`）、`css/style.css`（`--g-excl`）、`index.html`、`sw.js`
- Test: 無 DOM 測試；手動驗證步驟

**Interfaces:**
- Consumes: Task 1 的 `App.LedgerCats.add/rename/remove/move/reorder`、`L.GROUPS/INCOME_TYPES/EXCL`
- Produces: `App.ViewsLedgerSettings.open(root, page: 'cats'|'rules'|'lists'|'own'|'import', onBack)`

- [ ] **Step 1:** 設定 › 記帳 › 分類：五個大類各一段，列出子分類；每列可改名（`UI` 既有的輸入對話）、刪除（先選要移到哪個子分類，預設未分類）、上下移、移到別的大類；每段底部「新增」。每次變更 `L.save` 後重繪。
- [ ] **Step 2:** 紀錄編輯面板與對應表選單：多一段「排除」可選；選了存 `c`、`by:'user'`。
- [ ] **Step 3:** 手動驗證：`preview_start dives-static`，示範資料下新增子分類、改名、刪除（移到生活）、把紀錄改成排除，記帳首頁總支出隨之變化；主控台無錯誤。`npm test` 全綠。
- [ ] **Step 4:** commit「記帳：分類管理畫面，紀錄可選排除類」

### Task 3: 規則引擎（`ledger-rules.js`）

**Files:**
- Create: `js/ledger-rules.js`
- Modify: `index.html`、`sw.js`、`tests/harness.js`
- Test: `tests/ledgerRules.test.js`

**Interfaces:**
- 項目（規則的輸入）：`Item = { acct: string, amt: number /*帶正負，負＝流出*/, hint?: string, cp?: {bank?, last4?, name?}, desc: string }`
- 規則：spec §6.1 的 `Rule`；另加 `sys?: 'own'|'cardpay'`（內建，不可刪）。
- Produces（`App.LedgerRules`）：
  - `norm(s: string): string` — NFKC、轉小寫、去前後空白、去掉開頭的 `vd扣款\S*\s*`、`vdfe\S*\s*`、`連加*`、`連支*`。
  - `matches(rule: Rule, it: Item, cfg: {lists, own}): boolean` — `amt` 條件比絕對值；`dir:'out'` ⇔ `amt<0`；`cp.own:true` ⇔ `it.cp.last4` 在 `cfg.own[].last4`；`text` 比 `norm(it.desc)` 對 `norm(各字串)`；`text.list` ⇔ 該清單任一項為 `norm(desc)` 的子字串。空的 `when` 不符合任何項目（避免誤設的空規則吃掉全部）。
  - `classify(it: Item, cfg: {rules, lists, own}): null | { rule: string, c: string|null, name?: string, split?: Part[], loan?: {lid} }` — 依 `cfg.rules` 順序，跳過 `on===false`；`name` 由 `then.name.set` 或 `prefix + desc` 算好；`split` 驗證不過（§6.1）→ 回傳 `{ rule, c: null, bad: 'split' }`。
  - `builtins(): Rule[]` — `sys:'own'`（`cp.own:true` → `excl.帳戶互轉`）、`sys:'cardpay'`（`hint:['cardpay']` → `excl.繳卡費`）。
  - `fromRecord(rec): Item` — 紀錄 → Item（`amt = rec.sg * rec.a`，`desc = rec.n`，帶 `cp/hint/ac→acct`）。
  - `rerun(state, cfg): { changes: [{id, from: c, to: c, rule}] }`（純函式，不寫入）與 `applyRerun(state, changes): number`。只看 `by !== 'user'`、非 `split`、無 `parent` 的紀錄；沒有規則符合的紀錄不變（不把麻布對應的分類洗成未分類）。

- [ ] **Step 1: 寫失敗測試**（全部虛構資料）

```js
const cfg = { own: [{ last4: '1111', name: '甲銀行' }], lists: [{ id: 'food', name: '餐廳', items: ['阿明小吃', '某早午餐'] }],
  rules: [...R.builtins(),
    { id: 'r1', on: true, when: { cp: { last4: ['5678'] }, amt: { eq: 20000 }, dir: 'out' }, then: { c: 'need.居住', name: { prefix: '房租 ' } } },
    { id: 'r2', on: true, when: { text: { list: ['food'] }, amt: { min: 1001 } }, then: { c: 'want.美食' } },
    { id: 'r3', on: true, when: { text: { list: ['food'] } }, then: { c: 'need.飲食' } }] };
test('自己帳戶 → 帳戶互轉', () => assert.equal(R.classify({ acct: 'A', amt: -5000, hint: 'transfer', cp: { last4: '1111' }, desc: '轉帳' }, cfg).c, 'excl.帳戶互轉'));
test('對方＋金額 → 居住並加前綴', () => assert.deepEqual(pick(R.classify({ acct: 'A', amt: -20000, cp: { last4: '5678' }, desc: '網銀轉帳' }, cfg)), { c: 'need.居住', name: '房租 網銀轉帳' }));
test('金額門檻：1,001 美食、1,000 飲食', () => { /* 同一家店 -1001 → want.美食；-1000 → need.飲食 */ });
test('正規化：全形、大小寫、vd扣款前綴', () => assert.equal(R.classify({ acct: 'A', amt: -80, desc: 'vd扣款某行 ＡＢＣ阿明小吃' }, cfg).c, 'need.飲食'));
test('停用的規則跳過、空條件不符合', () => { /* on:false 不生效；{when:{}} 不符合 */ });
test('拆分金額超過原金額 → c null, bad split', () => { /* split [{c,amt:15000},{c,amt:9000}] on -20000 */ });
test('rerun 不動手動、拆分、子紀錄', () => { /* 三筆 by:'user' / split:true / parent:'x' → changes 為空 */ });
```

- [ ] **Step 2:** `node --test tests/ledgerRules.test.js` → FAIL
- [ ] **Step 3:** 實作上列函式
- [ ] **Step 4:** `npm test` → PASS
- [ ] **Step 5:** commit「記帳：自動分類規則引擎」

### Task 4: 規則接上記帳（匯入、重跑、規則檔）與規則畫面

**Files:**
- Modify: `js/ledger.js`（`previewImport`：每筆先 `LedgerRules.classify`，有結果用規則（`by:'rule'`、`rule`），否則麻布對應表（`by:'map'`），都沒有未分類；新增 `getCfg(state)`、`setRules(state, rules)`、`setLists`、`setOwn`、`importRulesFile(json): {rules, lists, own, conflicts}` 與 `commitRulesFile(parsed, mode:'replace'|'merge')`）、`js/views-ledger-settings.js`（規則、商店清單、自己的帳戶三個子頁；規則編輯表單；試跑結果頁；匯入規則檔）、`js/views-ledger.js`（紀錄面板顯示分類來源；「恢復成規則判斷」＝`by` 改回 `'rule'` 並重套）
- Test: `tests/ledgerRulesIntegration.test.js`

**Interfaces:**
- Consumes: Task 1、Task 3
- Produces: `L.getCfg(state): {rules, lists, own}`（`rules` 前面一定有 `builtins()`，存在 state 時保留使用者對內建的開關與順序）、`L.importRulesFile(text: string)`、`L.commitRulesFile(parsed, mode)`；規則檔格式＝`{ app:'dives-ledger-rules', version:1, rules, lists, own }`。

- [ ] **Step 1: 寫失敗測試**：麻布匯入時規則優先於對應表（虛構 CSV：一筆分類「飲食」但說明屬於清單→規則的子分類，`by:'rule'`）；規則檔 merge 時同 id 覆蓋、不同 id 附加、`sys` 規則不重複；`replace` 保留 `sys`；`applyRerun` 後 `by:'user'` 不變。
- [ ] **Step 2:** 跑測試 → FAIL
- [ ] **Step 3:** 實作 `ledger.js` 部分與三個設定子頁。規則表單：條件逐列（帳戶多選、方向、金額 等於／最小／最大、摘要類型多選、對方 自己帳戶／末四碼、說明 包含／開頭／完全相同／屬於清單），動作（子分類、改名 設定／前綴；`split`、`loan` 本階段只顯示「階段 4」不可編輯）；列表可拖曳或上下移、開關、刪除（`sys` 不可刪）；底部「試跑」顯示 `rerun` 的變動清單，確認才 `applyRerun`。
- [ ] **Step 4:** `npm test` PASS；`preview_start dives-static` 手動：新增一條規則、試跑、套用、匯入一個虛構規則檔；主控台無錯誤。
- [ ] **Step 5:** commit「記帳：規則與商店清單設定、試跑、匯入規則檔」

### Task 5: 項目入帳與麻布取代（`ledger-mail.js`）

**Files:**
- Create: `js/ledger-mail.js`
- Modify: `index.html`、`sw.js`、`tests/harness.js`
- Test: `tests/ledgerMail.test.js`

**Interfaces:**
- 項目：dives-sync 格式 `{ id, src, acct, date, time?, amt, cur?, famt?, desc, cp?, hint, final, msg?, mb?, excl?, post?, raw?, mbac? }`
- Produces（`App.LedgerMail`）：
  - `FILENAME = 'dives-ledger-inbox.json'`
  - `plan(state, items): Plan` — 純函式。`Plan = { add: Rec[], update: [{id, patch}], replace: [{oldId, rec}], dup: number, keptUser: number, skipped: number, review: number }`：
    - `state.done[item.id]` 為 `'d'`（使用者刪過）→ `skipped`。
    - 已有 `ext === item.id` 的紀錄 → 內容（`final/time/cp/desc`）變了才 `update`（`d`、`time`、`n`、`cp`、`hint`；`by!=='user'` 時重套分類）；金額變了 → 不改金額、`rv:1`。
    - 有 `mbac`：算 `h = L.hash(JSON.stringify([mbac, date, amtRaw, raw]) + '|' + 次序)`（`amtRaw` 用數值、次序＝同 key 在本批出現第幾次）；找到 `src:'mb'` 且 `h` 相同的舊紀錄 → `replace`；舊紀錄 `by:'user'` 時新紀錄沿用 `c`、`memo`、`by:'user'`（`keptUser++`）。
    - 沒有 `mbac` 的信件項目：與任何 `src:'mb'` 紀錄同帳戶（經 `acctAlias`）、同金額、日期差 ≤1（`item.src` 為 `tcb-visa-bill` 或 `tcb-visa` 時 ≤7）→ `dup`。
    - 其餘 → `add`。分類：`LedgerRules.classify` → 有 `mb` 時用麻布對應表 → 未分類（`rv:1`，`review++`）。`mb === '貸款繳納'` → `skipped`（不建紀錄）。`excl:true` 而規則與對應表都沒結果 → 未分類＋`rv:1`（不猜是哪一種排除）。
    - 新紀錄：`{ id: uuid, ext: item.id, src:'mail', d: item.date, time, a: |amt|, sg, n: item.desc, ac: item.acct, cp, hint, mb?, c, by, rule?, rv?, h: L.hash('mail|' + item.id) }`＋`derive`。外幣（`cur` 非 TWD 且無台幣 `amt`）照專案 A：`k:'x'`、`rv:1`。
  - `commit(plan): { added, updated, replaced }` — 寫入 state、`state.done[ext]='i'`、記一筆 `imports`（`from/to`＝本批日期範圍、`file`）。
  - `importFile(text: string): Plan`（解析 `{items:[…]}` 或純陣列，錯誤丟 Error 訊息「不是記帳項目檔」）
  - `setFromRemote(json): boolean`（快取到 `localStorage['dives_ledger_inbox']`，內容變了回 true）、`autoImport(): {added, updated}`（對快取跑 `plan`＋`commit`，只 `add/update`，**不做 `replace`**）。
  - 刪除紀錄時（`L.deleteRecord`）若有 `ext` → `state.done[ext] = 'd'`。
  - `state.acctAlias`：`{ [麻布帳戶]: acct }`，在 `commit` 含 `mbac` 的項目時學到（程式不寫死任何真實帳戶）；去重時把 `src:'mb'` 紀錄的 `ac` 經它換成 `acct` 再比；沒學到就不做這項去重。

- [ ] **Step 1: 寫失敗測試**（虛構）：新增兩筆→`add` 2；同一批再跑一次→`add` 0；升級（`final` false→true、補 `time`）→`update` 1 且 `c` 不變（`by:'user'`時）；刪除後再匯入→`skipped`；麻布取代：同日同額同說明兩筆、舊紀錄第 2 筆 `by:'user'` → `replace` 2、`keptUser` 1 且第 2 筆沿用 `c`；`貸款繳納`→不建立；沒規則沒對應→未分類 `rv:1`。
- [ ] **Step 2:** 跑測試 → FAIL
- [ ] **Step 3:** 實作
- [ ] **Step 4:** `npm test` PASS
- [ ] **Step 5:** commit「記帳：信件／麻布轉檔項目入帳、取代舊麻布紀錄」

### Task 6: 同步收件匣、匯入項目檔畫面、移除暫時預覽、發版

**Files:**
- Modify: `js/sync.js`（讀 Gist 時同時讀 `LedgerMail.FILENAME` → `setFromRemote`；有變就 `autoImport` 並 `markDirty('ledger')`；讀不到只 `console.warn`）、`js/views-ledger-settings.js`（「匯入記帳項目檔」：選 JSON → 預覽「新增 N、取代 M、沿用手動分類 K、重複 D、略過 S、待處理 R」→ 確認 `commit`）、`js/views-ledger.js`（待處理入口顯示 `rv:1` 數量）、`js/ledger.js` 與 `js/app.js`（**刪掉** `usePreview`／`isPreview`／`syncPreviewState`／`?ledger=sync` 程式）、`js/app.js`（`App.VERSION = 'v199'`）、`sw.js`（`CACHE = 'dives-v199'`）
- Test: `tests/ledgerSync.test.js` 加一案：模擬 Gist 回應含 `dives-ledger-inbox.json` → 同步後紀錄增加、再同步一次不增加

- [ ] **Step 1:** 寫失敗測試 → **Step 2:** FAIL → **Step 3:** 實作 → **Step 4:** `npm test` PASS
- [ ] **Step 5:** 手動：`preview_start dives-static`，匯入一個虛構項目檔，預覽數字正確、確認後記帳首頁更新；主控台無錯誤
- [ ] **Step 6:** commit「v199: 記帳分類可編輯、自動分類規則、信件收支自動入帳」

### Task 7（Claude 在本機，dives-sync 私人 repo）：轉檔補欄位、初始規則草稿、實測

**Files:**
- Modify: `~/dives-sync/moneybook_convert.py`（項目加 `mbac`＝`機構名稱 帳戶名稱`、`amt` 保留整數；`id` 不變）
- Create: `~/dives-sync/ledger_rules_draft.py`（讀 `out/moneybook_items.json`＋`out/rules-overrides.json`（使用者決定，不進版本庫）→ `out/ledger-rules-draft.json`，格式＝Task 4 規則檔）、`~/dives-sync/test_rules_draft.py`（虛構資料）
- Revert: `~/dives-sync/ledger_view.py` 的 CORS（Task 6 之後不需要）

- [ ] **Step 1:** 寫 `test_rules_draft.py`（虛構：同商店 3 筆同類→產生商店規則；同商店 2:1 分歧（67%）→不產生；對方末四碼＋固定金額→產生；自己帳戶不產生個別規則）→ FAIL
- [ ] **Step 2:** 實作（學法照 spec §7：`對方末四碼＋金額`、`對方末四碼`、商店名稱；80% 門檻；套 overrides；產生 `lists`「餐廳」「一般購物平台」草稿與 `own`）→ PASS
- [ ] **Step 3:** 用真實資料執行，印筆數與留一法命中率（不印明細）
- [ ] **Step 4:** 在本機 App（`dives-static`）匯入規則草稿與 `out/moneybook_items.json`，核對：總筆數＝649 − 貸款繳納 20；各大類合計與麻布原分類換算的合計一致；重匯一次不增加；結果截圖給使用者
- [ ] **Step 5:** commit（dives-sync）「記帳：麻布轉檔帶帳戶鍵、初始規則草稿腳本」
