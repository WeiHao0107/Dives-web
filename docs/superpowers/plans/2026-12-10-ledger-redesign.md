# 記帳三個分頁重新設計（v188）Implementation Plan

**Goal:** 記帳的「總覽｜明細｜統計」重新設計：每個分頁在 iPhone 18 Pro（402×874，主畫面開啟時內容區約 402×720）剛好一個畫面；金額以「萬」顯示；不再推估全年；修掉分類按鈕列的捲軸白線。

**Spec:** `docs/superpowers/specs/2026-12-10-ledger-design.md` §17（本檔是它的細節）。

**Tech:** 原生 JS（IIFE 掛在 `window.App`）、無建置、無第三方套件。測試：`npm test`（`node --test tests/*.test.js`，目前 378 個全過）。

## Global Constraints

- 只動 `js/ledger.js`、`js/views-ledger.js`、`js/charts.js`、`css/style.css`、`js/app.js`（版號）、`sw.js`（快取名）、`tests/`。不動同步、匯入、備份、其他分頁的行為。
- 介面文字一律繁體中文；不加說明性的長句（使用者先前要求移除過）。
- 金額一律包在 `<span class="pv">`（隱私模式遮罩靠它）；顏色用既有 CSS 變數（`--g-fixed/--g-daily/--g-quality/--g-special`、`--c-inc`、`--c-exp`、`UI.pnlColor`：漲紅跌綠）。
- 深色與淺色主題都要正常（`:root[data-theme="dark"]`）。
- 不用 `position: fixed` 做新東西；不新增相依套件；不 push、不合併。
- 每個 Task 結束跑 `npm test` 全過後 commit（訊息用繁體中文，結尾不加任何署名行）。

## 定案的設計

**口徑（不推估）**：往年＝整年實際數字；今年（還沒過完）＝已過完月份 1–N 月的實際累計，標「1–N月」。今年的年增和去年同期（1–N 月）比，往年的年增和前一年整年比。「同期／全年」切換整個拿掉。

**共用外框**（三個分頁都一樣，取代現在的 `nw-hero` 年份列與右下角懸浮 ＋）：

```
[ 總覽 | 明細 | 統計 ]              (眼睛)(通知)(＋)
```

- 分頁列在最上方（`flex:1`），右邊三顆 34px 圓鈕：隱私眼睛 `#lg-eye`、通知（沿用 `V().addWithRefreshHtml()` 裡的鈕）、新增 `#lg-add`（沿用 `bindCommon` 的綁定；主頁不再呼叫 `V().fabHtml`）。
- 頁面容器：`.page-full` 加 class `lg-fit` → `display:flex; flex-direction:column; padding:12px 14px 12px; overflow-y:auto`。內容放得下時不捲動，放不下（小螢幕）才捲。大類／細項內頁、匯入預覽、對應表維持原本可捲的 `.page-full`。

**年份選擇**：不再是頁首的 ‹ 年 ›。改成一顆小標籤 `<button class="yr-pill" id="ly-year" data-act="yearpick">2026 年 ▾</button>`，點了用 `V().openChooser('年份', [...], 目前值, cb)` 選（選項＝有任何紀錄的年份，新到舊）。位置：總覽在三格數字上方那一列的左邊（右邊放「1–11月」或「資料不完整」小字）；明細是分類按鈕列的第一顆；統計不放（點表格的列就是選年份）。

**總覽**（由上到下；`待確認` 列有才出現）：

1. 年份列：`yr-pill` ＋ 右側小字。
2. 三格並排 `.lg-tiles`（等寬、`--soft` 底、置中）：`收入`、`支出`、`存下 35%`（標題後面接儲蓄率，沒有收入時不接）。每格：標題 12px、金額 17px 粗體（`84.4萬`）、年增 11.5px（收入與支出用百分比 `▲ 4.8%`，存下用金額差 `▲ 1.4萬`；不可比時「—」）。
3. 圖表卡 `.lg-chart`（`flex:1; min-height:150px`）：標題「每年收入 vs 支出」，`App.Charts.yearPairs` 畫每年兩根，選到的年份實色、其他淡色；點某一年切到那一年。圖要填滿卡片剩餘高度（見 Task 2 的 `height` 選項）。不再有「推估」字樣與淺色推估段。
4. 「支出花在哪」卡 `.lg-where`：標題列右邊小字「黑線＝去年同期」（選到的不是今年時寫「黑線＝前一年」；沒有可比年份時不顯示）。四大類各一列（有未分類金額時多一列）：色點、名稱、金額（萬）、年增％；下面一條橫條，長度＝金額 ÷（今年與比較年所有大類金額的最大值），同一刻度上用 2px 直線標出比較年的金額。整列可點 → 進該大類內頁（`data-act="grp"`）。

總覽不再有：四張大類卡片與展開的細項、結餘／儲蓄率／股息橫幅、大筆支出前五名。

**明細**：外框 → 搜尋列（照舊）→ 按鈕列：`yr-pill`、`全部 N`、四大類、最後一顆排序鈕 `data-act="sort"`（`日期` ⇄ `金額`，目前是金額時 active）→ 清單 `#lg-res`（`flex:1; min-height:0; overflow-y:auto`，只有它捲）。金額排序時不分日期標題，整個是一張卡、金額大到小。搜尋或只看待確認時跨所有年份（照舊）。`.chips` 的橫向捲軸要藏起來（`scrollbar-width:none` 與 `::-webkit-scrollbar{display:none}`），這條規則是全站共用的 `.chips`。

**統計**：外框 → 表 A → 切換 `[ 支出分類 | 收入來源 ]`（`lv.sview`，預設支出分類）→ 表 B。兩張表都是「一年一列、新到舊」，點一列＝選那一年（該列加重顯示，留在統計分頁）。

- 表 A 欄位：`年｜收入｜支出｜存下｜儲蓄率`。金額格兩行：金額（`84.4萬`，13.5px 粗體）＋年增（11px；收入／支出用％，存下用金額差；儲蓄率格只有一行）。年份格：年份，下面小字「1–11月」或「不完整」。列高約 44px。
- 表 B：支出分類＝四大類（有未分類才多一欄）；收入來源＝`[...L.INCOME_TYPES, '股息']` 中任一年有金額的。每格一行金額（萬），列高約 34px。超過四欄時字級降到 12px。
- 六年以內不捲；更多時靠 `lg-fit` 的捲動。

**金額格式** `wanStr(v)`：`|v| < 50` → `0`；`|v| ≥ 1000 萬` → 不帶小數（`1,234萬`）；其餘一位小數（`84.4萬`）。負數前面加 `−`。

**股息**：照現在的做法由畫面層從 `App.Calc.dividendsBetween(from,to).total` 加進收入與 `byInc['股息']`；往年取整年，今年取到 N 月底；比較年同口徑。

## Task 1：`L.yearTable`（不推估的逐年資料）

**Files:** `js/ledger.js`、`tests/ledgerAgg.test.js`

**Produces:** `App.Ledger.yearTable(tx, cov) → Array<{ year, s, cmp, partial, months }>`（舊到新）

- `ys = years(tx, cov)`；`live = ys.length > 0 && yearSummary(tx, cov, 最後一年, 'full').estimated === true`。
- 第 i 年：`partial = live && i === 最後`；`mode = partial ? 'same' : 'full'`；`s = yearSummary(tx, cov, ys[i], mode)`；`cmp = i === 0 ? null : yearSummary(tx, cov, ys[i-1], mode)`；`months = s.months`。
- 任何一列的 `s.estimated` 都必須是 `false`。

**Tests（加在 `tests/ledgerAgg.test.js`，沿用該檔既有的建資料寫法）：**

1. 三個年度、今年過完 5 個月：前兩年 `partial === false` 且 `s.exp` 等於整年實際總和；今年 `partial === true`、`months === 5`、`s.exp` 等於 1–5 月實際總和（不是 ×12/5）；今年的 `cmp.exp` 等於去年 1–5 月總和；第二年的 `cmp.exp` 等於第一年整年總和；第一年 `cmp === null`。
2. 今年一個完整月份都沒有（一月初）：回傳只到去年，全部 `partial === false`。
3. 涵蓋期間剛好到 12/31（最後一年 12 個月都完整）：最後一年 `partial === false`。
4. 沒有資料：回傳 `[]`。

先寫測試確認失敗，再實作，`npm test` 全過後 commit：「記帳：新增不推估的逐年資料 yearTable」。

## Task 2：三個分頁改版

**Files:** `js/views-ledger.js`、`js/charts.js`、`css/style.css`、`js/app.js`、`sw.js`、`tests/ledgerCharts.test.js`

- `model()` 改用 `L.yearTable`：`rows = table.map(x => x.s)`、`cmps = table.map(x => x.cmp)`，股息照「定案的設計」加進 `s` 與 `cmp`；回傳 `{ tx, cov, all, sel, ys, rows, cmps, table, idx, r, prev(=cmps[idx]), partial, n }`。移除 `lv.ymode`、`toggleHtml`、`ymode` 動作、所有「推估」字樣。年增一律用 `r` 對 `cmps[idx]`（任一邊 `incomplete` → 不可比）。大類／細項內頁同樣改用這組資料（`yearBars` 不再傳 `actual`，標籤不加「推估」）。
- 新增 `lv.sort`（`'date'|'amt'`）、`lv.sview`（`'exp'|'inc'`），`reset()` 一併歸零；`lv.open` 不再使用可刪。
- `App.Charts.yearPairs(container, opts)` 加選項 `opts.height`（數字，預設 196）取代寫死的 `H`；畫面層在卡片進 DOM 後用圖表容器的 `clientHeight`（下限 120）傳入。其餘畫法不變。`tests/ledgerCharts.test.js` 加一個測試：傳 `height: 260` 時 `viewBox` 是 `0 0 319 260`，不傳時仍是 `0 0 319 196`。
- `css/style.css`：新增 `lg-fit`、`lg-top`、`yr-pill`、`lg-tiles`、`lg-chart`、`lg-where`、統計兩張表（可沿用或取代 `.yt*`）的樣式；刪掉不再使用的 `.gcard/.g-head/.ring*/.g-*`、`.ly-two/.ly-c/.ly-k/.ly-num/.ly-yoy`、`.yt*` 等（先 grep 確認沒有其他地方用）；`.chips` 藏捲軸。
- `js/app.js`：`App.VERSION = 'v188'`；`sw.js`：`CACHE = 'dives-v188'`。
- 沒有資料時的空畫面：保留原文字與匯入按鈕，＋ 改成畫面上方外框右邊的那顆（沒有分頁列時只放 ＋）。

**檢查方式（寫在回報裡）：** `npm test` 全過；用 `node -e` 或 grep 確認 `views-ledger.js` 內不再出現「推估」「ymode」「fabHtml」。commit：「v188: 記帳三個分頁重新設計（年份標籤、三格收支、一年一列的統計、不推估）」。

## Review Focus

1. 只有一個年度：所有年增顯示「—」，「黑線」說明不出現，統計表只有一列。
2. 選到的年份沒有任何完整月份（只在 `all` 不在 `ys`）：總覽顯示「這一年的資料不滿一個完整的月份」，明細仍可看。
3. 某大類今年 0、去年有金額：橫條長度 0、黑線仍在；年增顯示 ▼ 100.0%。
4. 金額超過一千萬與負的存下：`wanStr` 不溢出格子（`1,234萬`、`−3.2萬`）。
5. 隱私模式：新畫面所有金額都在 `.pv` 內。

---

## 修訂二：首頁＋年度頁（取代上面的「三個分頁」架構，仍是 v188）

使用者看過 v188 第一版後改了架構：**拿掉「總覽｜明細｜統計」三個分頁**。記帳進來是「首頁」（累計與逐年），點某一年才進「年度頁」（總覽｜明細兩個分頁）。金額格式、不推估的口徑、`L.yearTable`、`.chips` 藏捲軸、`lg-fit` 一個畫面的做法全部照舊。

**導覽狀態**：`lv.page === null` → 首頁；`{ type: 'year' }` → 年度頁（年份在 `lv.year`，分頁在 `lv.tab`：`'overview' | 'list'`）；`group`／`sub` 內頁照舊，返回鍵文字改成「‹ 2026 年」並回到年度頁。`reset()` 回到首頁。移除：`lv.sview`、`yearpick` 動作、`yr-pill`、年份選擇面板、統計的表 B 與它的切換、`lg-year-line`。

**首頁**（`.page-full.lg-fit`，由上到下）：

1. `lg-top`：左邊小標 `<span class="lg-title">2022–2026 累計</span>`（只有一年時「2026 累計」；年份範圍＝表格裡最舊到最新），右邊眼睛 `#lg-eye`、通知、＋ `#lg-add`。
2. 有待確認時的 `pend-row`（點了＝進最新年份的年度頁、明細分頁、只看待確認）。
3. `lg-tiles` 三格：`累計總收入`、`累計總支出`、`總淨累積`。金額＝`yearTable` 每一列 `s`（含股息）的加總，用 `wanStr`；每格只有標題與金額兩行，沒有年增。
4. 圖表卡 `lg-chart`（`flex:1; min-height:150px`）：「每年收入 vs 支出」，`yearPairs` 傳 `allOn: true`（每一年都用實色並標金額），點某一年＝進那一年的年度頁（總覽分頁）。
5. 逐年表 `lg-table lg-summary`（就是原本統計的表 A）：`年｜收入｜支出｜存下｜儲蓄率`，新到舊，金額格帶年增。每列 `data-act="year" data-year="2026"`，點了進那一年的年度頁。沒有任何一列加重顯示。有紀錄但不在 `yearTable` 裡的年份（沒有任何完整月份）也要列出來：年份下小字「不完整」，其餘格子「—」，一樣可點。

**年度頁**（`.page-full.lg-fit`）：

1. `topbar('‹ 記帳', '2026 年', 右側小字)`：右側是「1–11月」或「資料不完整」或空白；返回＝回首頁（`data-act="home"`）。
2. `lg-top`：分頁列 `[ 總覽 | 明細 ]` ＋ 右邊 ＋ `#lg-add`（這裡不放眼睛與通知）。
3. 總覽分頁（沒有長條圖）：
   - `lg-tiles`：`收入`、`支出`、`存下 35%`，各帶年增（和第一版相同）。
   - 「收入來源」卡（`lg-where lg-income`）：`[...L.INCOME_TYPES, '股息']` 中今年或比較年有金額的，各一列：色點（`var(--c-inc)`）、名稱、金額（萬）、年增％、橫條＋比較年黑線（刻度＝這張卡裡的最大值）。列不可點（用 `div`）。
   - 「支出花在哪」卡（和第一版相同，列可點進大類內頁）。
   - 「黑線＝去年同期／前一年」的小字只放在第一張有黑線的卡片標題右邊。
   - 這一年沒有完整月份時，三格與兩張卡改成一張「這一年的資料不滿一個完整的月份」。
4. 明細分頁：搜尋列 → 按鈕列（`全部 N`、四大類、排序鈕；不再有年份鈕）→ 清單 `#lg-res` 內部捲動。搜尋或只看待確認時仍跨所有年份。

**圖表**：`yearPairs` 新增 `opts.allOn`（true 時每一年都當成選取：實色、標金額、X 軸年份不加粗）。`tests/ledgerCharts.test.js` 加測試：`allOn: true` 且三個年度時，輸出裡有 6 個 `class="vl"`。

**測試**：`tests/ledgerCharts.test.js` 裡針對舊分頁（`click('tab','v','stats')`、`yearpick`、年份標籤）的畫面測試改寫成新架構，至少涵蓋：首頁三格的累計金額；點逐年表的列進年度頁；年度頁沒有 `#ly-chart`；年度頁明細只列該年；從大類內頁返回是年度頁；有紀錄但沒有完整月份的年份出現在首頁逐年表。

**完成條件**：`npm test` 0 失敗；`grep -n "yearpick\|yr-pill\|sview\|lg-breakdown\|lg-year-line" js/views-ledger.js css/style.css` 沒有輸出。

---

## 修訂三：年度頁重排（首頁不動，仍是 v188）

使用者看過「修訂二」後對**年度頁**的要求：收入改成一條長條（利息太少不單獨列）；支出用圓餅圖顯示比例；新增「每月支出」長條圖，可選要加總哪些分類（預設四個全選）並顯示合計；**年度頁內一律不顯示和前一年的比較**；明細可依月份篩選。首頁（累計三格、每年長條圖、逐年表與它的年增）不動。

**年度頁・總覽分頁**（`lg-fit`，由上到下；沒有完整月份的年份仍只顯示那一句訊息）：

1. `lg-tiles`：`收入`、`支出`、`存下 35%`——只有標題與金額兩行，**沒有年增**。
2. 「收入」卡 `lg-incbar`：一條橫向堆疊長條（高 14px、圓角 7px、段間 2px 空隙），下面一行圖例（色點、名稱、金額萬、占比％）。資料＝`[...L.INCOME_TYPES, '股息']` 中有金額的類型，大到小；**占收入不到 2% 的類型合併成一段「其他」放最後**（合併後金額四捨五入不到 0.1 萬就整段不顯示；本來就叫「其他」的類型也併進去）。顏色用同一色相由深到淺：第 i 段 `color-mix(in srgb, var(--c-inc) P%, var(--card))`，P 依序 100、60、35、20。沒有任何收入時整張卡不顯示。
3. 「支出」卡 `lg-pie`：左邊環形圓餅圖（`App.Charts.donutSvg`，直徑約 104px，中央兩行字：小字「支出」＋金額萬），右邊圖例四列（有未分類金額時五列）：色點、名稱、占比％、金額（萬）；每列是 `button`，`data-act="grp" data-g="..."` 進大類內頁。金額為 0 的大類也列出（0%）。
4. 「每月支出」卡 `lg-months`（`flex:1; min-height:170px`）：
   - 標題列：左「每月支出」，右「合計 <金額萬>」（＝目前選取分類在圖上所有月份的加總）。
   - 分類鈕一排 `.lg-mcats`（小型 chip，`data-act="mcat" data-g="fixed"`…）：四大類（有未分類金額時多一顆「未分類」），可複選，預設全選；至少要留一顆（只剩一顆時再點它不動作）。狀態 `lv.mcats`（陣列；`reset()` 與進入另一個年份時回到全選）。
   - 圖：`App.Charts.stackedMonths`，12 個月（標籤 `1`…`12`），每月依選取的分類由下往上堆疊，顏色＝各大類顏色。只畫「算進這一年的月份」：整年的年份畫有涵蓋的月份；今年（`partial`）只畫已過完的 1–N 月，其餘月份 `values: null`（只留標籤）。用 `L.monthSummary(tx, ym).byGroup`。傳 `allOn: true`、`height`＝容器高度（下限 120）。不畫月均線、不要圖例（分類鈕就是圖例）。
   - 點某個月的長條 → 切到明細分頁並把月份篩選設成那個月。

**年度頁內拿掉所有和前一年的比較**：三格的年增、黑線與「黑線＝…」說明、`whereHtml`／`lg-where*`（整個移除，連同 CSS）、大類／細項內頁的「▲ x% 比 2025」與細項列的年增小字。大類／細項內頁的「每年」長條圖保留（它是逐年金額，不是比較比例），「占全年／占同期 x%」保留。

**明細的月份篩選**：按鈕列第一顆 `<button class="chip" data-act="month">全年 ▾</button>`（選了月份時顯示「3月 ▾」並加 `active`），點了用 `V().openChooser('月份', 選項, 目前值, cb)`，選項＝「全年」＋該年有紀錄的月份（新到舊，`{ v: '03', label: '3月' }`）。狀態 `lv.month`（`null` 或 `'01'`…`'12'`）；換年份、`reset()` 時清掉。搜尋或只看待確認（跨年份）時月份篩選不套用。`全部 N` 的 N 跟著月份變。

**圖表函式**（`js/charts.js`，純 SVG、標籤用 `<text>`，不可用 `foreignObject`）：

- `stackedMonths` 加 `opts.allOn`（true 時每個月不淡化、X 軸標籤不加粗）與 `opts.height`（數字，預設 178）。其餘不變。
- 新增 `donutSvg(items, opts) → string`：`items = [{ value, color }]`，`opts = { size = 104, width = 16, gap = 2 }`。用 `<circle>` 加 `stroke-dasharray`／`stroke-dashoffset` 從 12 點鐘方向順時針畫；值為 0 的不畫；全部為 0 時只畫一圈 `var(--soft)`；只有一段時不留空隙。中央文字由畫面層用 HTML 疊上去（方便套 `.pv`）。export 進 `App.Charts`。

**測試**（`tests/ledgerCharts.test.js`）：

1. `donutSvg`：兩段 3:1 → 兩個資料 `<circle>`，弧長比 3:1（容許空隙）；全 0 → 沒有資料弧；單段 → 弧長等於整圈。
2. `stackedMonths`：`allOn: true` 時輸出不含 `opacity="0.36"`；`height: 220` 時 `viewBox="0 0 319 220"`。
3. 年度頁：不出現 `▲`、`▼`、「黑線」、`lg-where`；收入卡把占比不到 2% 的類型併成「其他」；取消一個分類鈕後「合計」變小且只剩一顆時不能再取消；點某月長條後進明細且只列該月；月份鈕選「全年」後恢復。
4. 既有因為拿掉年增而失效的年度頁斷言一併更新（首頁逐年表的年增斷言保留）。

**完成條件**：`npm test` 0 失敗；`grep -n "lg-where\|黑線\|foreignObject" js/views-ledger.js js/charts.js css/style.css` 沒有輸出。
