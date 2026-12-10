# 記帳改為年度檢視（v187）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 記帳分頁從「以月份為主」改成「以年度為主」：主畫面就是每年的收入與支出、年增率、四大類與細項的年度金額；拿掉所有按月的統計畫面。

**Architecture:** 資料層不變。`App.Ledger.yearSummary` 補上細項層級；`App.Charts` 加一個單一數列的年度長條圖；`js/views-ledger.js` 的總覽、大類／細項內頁、明細改用年度範圍，原本獨立的年度比較頁併入總覽。

**Tech Stack:** 原生 JS、`node --test`、內嵌 SVG。

**Spec:** `docs/superpowers/specs/2026-12-10-ledger-design.md` §16（取代 §9 的 1、2、3、6 項）。

## Global Constraints

- 只動記帳的呈現與 `yearSummary` 的回傳內容；匯入、分類對應、新增／編輯面板、設定、同步、備份的行為都不可改變。
- 歸類只看 Moneybook 的「分類」欄（不變）。金額顯示帶 `pv` class 並呼叫 `App.Views.maskAmounts(root)`；紀錄文字一律 `App.Util.esc`；大類顏色一律經過現有的 `gvar()`。
- 年增與口徑：有前一個年度可比才顯示；任一邊 `incomplete` 顯示「—」；漲跌用 `App.UI.pnlColor`。
- 版號 `App.VERSION = 'v187'`、`sw.js` 的 `CACHE = 'dives-v187'`。
- 現有測試（377 個）全過；不改既有測試的斷言。
- commit 訊息中文，結尾附 `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`。

## Review Focus

1. **只有一年、而且還沒過完**（使用者目前的實際狀況）：顯示年初至今的實際數字，年增全部「—」，切換文字是「年初至今（1–N月）｜推估全年」，不可丟例外。
2. **所選年份沒有過完的月份**（使用者的檔案裡 2025 年只有 12/31 兩筆）：總覽顯示說明文字，明細看得到那兩筆。
3. **完全沒有資料**：空狀態與「匯入 Moneybook 明細」入口照舊。
4. **某一年資料不完整**（明細從年中才開始）：標示「資料不完整」，它和下一年的年增顯示「—」。
5. **一年幾百筆明細**：明細先畫 300 筆，「顯示更多」可以繼續；375px 寬、並排的兩個七位數金額不可造成水平捲動。

---

### Task 1: 年度檢視

**Files:**
- Modify: `js/ledger.js`（`yearSummary`）
- Modify: `js/charts.js`（新增 `yearBars`）
- Modify: `js/views-ledger.js`（總覽、內頁、明細、狀態）
- Modify: `css/style.css`（記帳區塊）、`js/app.js` 與 `sw.js`（版號）
- Test: `tests/ledgerAgg.test.js`（新增一個測試）

**Interfaces:**
- `App.Ledger.yearSummary(tx, cov, year, mode)` 的回傳多兩樣：`bySub: { 'g|s': 金額 }`（推估時和 `byGroup` 一樣放大）；有 `actual` 時它變成 `{ exp, inc, byGroup, bySub, byInc }`。其餘欄位不變。
- `App.Charts.yearBars(container, { years: [{ year, label, value, actual }], color, selected, onPick(year) })`：每年一根（寬 26）；`actual < value` 時超出的部分 35% 不透明；選取年份的長條上方標金額（≥ 1 萬用「x.x萬」）；未選取的 40% 不透明；有推估部分時圖例顯示「淺色＝今年推估的部分」。
- `js/views-ledger.js` 的狀態改成 `lv = { tab, year, ymode, open, page, …篩選欄位 }`，`page` 只剩 `null | { type:'group', g } | { type:'sub', g, s } | { type:'import' } | { type:'mapping' }`；`ym`、`mode`、`{ type:'year' }` 移除。匯出的函式不變（`render, reset, openRecordForm, openImport, openMapping, settingsPage`）。

- [ ] **Step 1: 寫失敗的測試**（加在 `tests/ledgerAgg.test.js` 結尾，沿用檔案裡的 `R` 與 `L`）

```js
test('yearSummary：bySub 與 actual 的分項；推估時同比例放大', () => {
  const tx = [];
  for (let m = 1; m <= 11; m++) { const mm = String(m).padStart(2, '0'); tx.push(R(`2026-${mm}-05`, 1000, 'daily', '飲食'), R(`2026-${mm}-06`, 500, 'special', '旅遊'), R(`2026-${mm}-05`, 3000, null, '薪資', 'inc')); }
  tx.push(R('2026-12-02', 200, 'daily', '飲食'));
  const c = L.coverage({ tx: [], imports: [{ from: '2026-01-01', to: '2026-12-08' }] });
  const s = L.yearSummary(tx, c, 2026, 'same');
  assert.deepEqual(s.bySub, { 'daily|飲食': 11000, 'special|旅遊': 5500 });
  const f = L.yearSummary(tx, c, 2026, 'full');
  assert.deepEqual(f.bySub, { 'daily|飲食': 12000, 'special|旅遊': 6000 });
  assert.deepEqual(f.actual.bySub, { 'daily|飲食': 11200, 'special|旅遊': 5500 });
  assert.deepEqual([f.actual.byGroup.daily, f.actual.byGroup.special, f.actual.byInc.薪資, f.actual.exp, f.actual.inc], [11200, 5500, 33000, 16700, 33000]);
});
```

- [ ] **Step 2: 跑測試確認失敗** — `node --test tests/ledgerAgg.test.js`。
- [ ] **Step 3: 實作 `yearSummary` 的新增欄位**，跑 `npm test` 全過。
- [ ] **Step 4: 實作 `App.Charts.yearBars`**（畫法參考同檔的 `yearPairs`）。
- [ ] **Step 5: 改寫 `js/views-ledger.js` 的總覽、大類／細項內頁、明細**，照 spec §16：
  - 可選年份＝有任何紀錄的年份（由小到大）；預設最新的一個。‹ › 在可選年份間移動。
  - 「有統計」的年份＝`L.years(tx, cov)` 裡有的；所選年份不在其中時，總覽只顯示「這一年的資料不滿一個完整的月份」，明細照常。
  - 切換只在最新的有統計年份是推估中（`yearSummary(…,'full').estimated`）時出現；有兩個以上有統計年份時預設 `same`、文字「同期（1–N月）｜全年」；只有一個時文字「年初至今（1–N月）｜推估全年」、預設 `same`。
  - 前一個年度＝有統計年份清單中的前一個；年增用 `L.yoy`；大類與細項的年增＝該項金額相對前一年度同口徑的百分比，前一年為 0 或任一邊 `incomplete` 顯示「—」。
  - 兩個大數字：收入、支出並排（字級比現在的 `nw-num` 小，約 26px），下方各一行年增。
  - 圖表：`App.Charts.yearPairs`（總覽）與 `App.Charts.yearBars`（內頁，顏色用該大類的顏色）。
  - 明細：預設列出所選年份的紀錄；搜尋或只看待確認時跨所有年份並顯示一行說明；先畫 300 筆，底部「顯示更多」每次再加 300 筆。
  - 移除不再使用的月份相關函式與 CSS（`.mon*` 可留作年份切換的樣式）。
- [ ] **Step 6: 版號改 v187**，跑 `npm test` 全過。
- [ ] **Step 7: 瀏覽器驗證**（由主控者在獨立的驗證位址做）：兩年示範資料、只有一年且未過完、起始於 12/31 的資料、沒有資料、資料不完整的年度；375px、深色、隱私遮罩；匯入與新增後總覽正確更新。
- [ ] **Step 8: Commit** — 訊息 `v187: 記帳改為年度檢視`。
