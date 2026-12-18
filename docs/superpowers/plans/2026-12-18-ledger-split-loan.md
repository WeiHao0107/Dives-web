# 記帳階段 4：拆分與貸款連動 實作計畫

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development 或 superpowers:executing-plans。步驟用 `- [ ]` 追蹤。

**Goal:** 規則與手動都能把一筆拆成多份入帳；還款紀錄可連到負債，拆出本金／利息、本金扣負債餘額。

**Architecture:** 拆分與貸款都存在記帳紀錄上（`dives_ledger`）。拆分＝原紀錄 `split:true` 不計入，子紀錄 `parent` 指向它。貸款＝紀錄存 `loan`，負債餘額只在紀錄日期晚於負債的 `asOf` 時才扣，避免歷史資料把現在的餘額再扣一次。

**Tech Stack:** 瀏覽器 JS（window.App 模組，無建置）、localStorage、node:test（tests/harness.js）。

**Spec:** `docs/superpowers/specs/2026-12-18-ledger-rules-design.md` §9（本計畫補上 spec 沒寫死的決定，見下方「決定」）

## Global Constraints

- 公開 repo：程式、測試、文件只用虛構資料（虛構商店、帳戶、末四碼、負債名稱）。
- 不改 `dives-sync`；不 git commit（由主代理審查後提交）。
- `npm test` 全綠；每個改到的 js 檔 `node --check` 通過。
- 介面文字用繁體中文，沿用現有樣式（.card、.seg、.chip、sheet、toast、色彩變數）。
- 發版時 `App.VERSION`（js/app.js）與 `sw.js` 的 CACHE 一起改成 v200。

## 決定（spec 沒寫死的部分）

1. 拆分原紀錄保留 c／k／g／s（顯示用），加 `split: true`；`summarize`、年表、月統計、明細清單與分類檢視都略過 `split:true` 的紀錄，只算子紀錄。
2. 子紀錄：`{ id, parent, d, a, sg, c, k, g, s, n, ac, src, by, rule? }`，沒有 `ext`、`h`；`sg` 同原紀錄。明細列顯示小標「拆」。
3. 規則 `split` 每份 `{ c, amt?, name? }`，`name` 是字串（子紀錄名稱）；沒寫就用原紀錄名稱。沒寫 `amt` 的那一份＝剩下的金額（至多一份）。合計必須等於原金額，否則整筆未分類 `rv:1`（沿用 Task 3 的 `bad:'split'`）。
4. 刪原紀錄＝連子紀錄一起刪；子紀錄不能單獨刪（表單改成「編輯拆分」「取消拆分」）。取消拆分＝刪子紀錄、原紀錄拿掉 `split`。
5. 重新匯入（LedgerMail.plan 的 update）遇到已拆分的原紀錄：金額變了就把原紀錄標 `rv:1`，子紀錄不動。
6. 規則 `loan` 可寫 `{ lid }` 或 `{ name }`（負債名稱，執行時對到同名負債；對不到就只分類不連動）。dives-sync 產的規則檔不知道 App 的負債 id，所以用名稱。
7. 負債新增選填 `rate`（年利率 %）與 `asOf`（餘額的基準日 YYYY-MM-DD）。使用者在負債表單改餘額時 `asOf` 設成今天；舊負債沒有 `asOf` 的，第一次載入時補成今天。只有紀錄日期 `> asOf` 才扣餘額。
8. 紀錄的 `loan`：`{ lid, p, i, paid }`；`paid`＝實際從餘額扣掉的本金（日期不晚於 asOf 或超過餘額時可能是 0 或少於 p），取消／刪除／改本金時用 `paid` 精確加回再重算。
9. 本金與利息的來源（依序）：(a) 同一批項目裡，貸款帳戶同一天有麻布「貸款繳納」的「本金」「利息」兩列且相加＝還款金額 → 採用；(b) 負債有 `rate` → 利息＝round(餘額 × rate ÷ 100 ÷ 12)；(c) 都沒有 → 利息 0。本金＝金額 − 利息。
10. 統計照舊：整筆計入原本的子分類（通常債務 › 貸款）；明細列第三行加「其中利息 X」。
11. 連動的負債有啟用中的「定期繳款」計畫時，連動當下 toast 提醒「這筆負債有定期繳款，建議停用避免重複扣款」，並在連動設定的表單顯示同樣的提醒與「停用計畫」按鈕。

## Review Focus

1. 匯入過去一年的還款（日期都早於 asOf）→ 負債餘額完全不變，但每筆都有 p／i。
2. 同一筆還款被試跑重套、重新匯入、改分類 → 餘額只扣一次（靠 `paid`）。
3. 拆分後的年度、月份、分類合計＝拆分前（原紀錄不再重複計入）。
4. 刪掉已拆分的原紀錄 → 子紀錄一起消失，統計回到沒有這筆。
5. 規則 `loan.name` 對不到負債 → 只套分類，不報錯、不產生 `loan`。

---

### Task A：拆分

**Files:**
- Modify: `js/ledger.js`（`splitRecord`、`unsplit`、`deleteRecord` 連子紀錄、統計略過 `split`）、`js/ledger-mail.js`（新項目命中拆分規則時建立原紀錄＋子紀錄；update 規則 5）、`js/ledger-rules.js`（`applyRerun` 遇到含 split 的變更時建立子紀錄）、`js/views-ledger.js`（明細／分類略過 split 原紀錄、子紀錄的「拆」標、紀錄表單的拆分畫面）、`js/views-ledger-settings.js`（規則表單可編輯 split）、`css/style.css`
- Test: `tests/ledgerSplit.test.js`（新）

**Interfaces（Produces）:**
- `App.Ledger.splitRecord(id, parts, by = 'user') -> { parent, children } | null`：`parts=[{ c, amt?, name? }]`，2～6 份；驗證失敗回 null。已拆分的先取消再拆。
- `App.Ledger.unsplit(parentId) -> boolean`
- `App.Ledger.splitParts(state, rec, parts) -> children[] | null`（純函式，供 ledger-mail／applyRerun 共用）
- `App.Ledger.children(state, parentId) -> rec[]`

- [ ] Step 1：寫測試 `tests/ledgerSplit.test.js`：拆成固定＋剩餘三份，子紀錄金額 12,500／10,000／2,500、各自子分類與名稱、`parent` 正確；合計不符回 null；`summarize` 拆分前後支出合計相同、原紀錄不重複；取消拆分後回到原狀；刪原紀錄連子紀錄；LedgerMail 新項目命中拆分規則 → 產生 1 原＋3 子，再匯一次不增加；試跑後套用含拆分的規則 → 建立子紀錄、再套一次不重複；重新匯入金額改變 → 原紀錄 rv:1、子紀錄不動；Review Focus 3、4。
- [ ] Step 2：跑測試確認失敗。
- [ ] Step 3：實作上面介面與決定 1～5；紀錄表單：一般紀錄有「拆分」，原紀錄或子紀錄改成「編輯拆分」「取消拆分」；拆分畫面 2～6 列（子分類選擇、金額、名稱），顯示「剩餘 X」，合計不等時「儲存」不能按；規則表單的動作可設定拆分各份。
- [ ] Step 4：`npm test` 全綠、`node --check`。

### Task B：貸款連動

**Files:**
- Modify: `js/ledger.js`（`linkLoan`、`unlinkLoan`、`loanSplit`、刪除／改金額時退回 `paid`）、`js/ledger-mail.js`（命中 `loan` 規則時連動；同批「貸款繳納」本金／利息列當來源）、`js/ledger-rules.js`（`classify` 回傳的 `loan` 支援 `name`）、`js/views.js` 或負債表單所在檔（`rate`、`asOf`）、`js/store.js`（負債載入時補 `asOf`）、`js/views-ledger.js`（明細列「其中利息」、表單「連到負債」與本金／利息可改、定期繳款提醒）、`js/views-ledger-settings.js`（規則表單可選連動負債）
- Test: `tests/ledgerLoan.test.js`（新）

**Interfaces（Produces）:**
- `App.Ledger.loanSplit(rec, liab, source?) -> { p, i }`（純函式，決定 9）
- `App.Ledger.linkLoan(id, lid, { p?, i? } = {}) -> rec | null`：計算或採用給定的 p／i，日期 > asOf 才扣餘額並記 `paid`；已連動的先退回再重算。
- `App.Ledger.unlinkLoan(id) -> boolean`：把 `paid` 加回餘額、移除 `loan`。
- `App.Ledger.findLiability(ref) -> liab | null`：`ref` 是 `{ lid }` 或 `{ name }`。

- [ ] Step 1：寫測試 `tests/ledgerLoan.test.js`：來源本金＋利息相加等於還款 → 採用；有 rate → 利息＝round(餘額×rate÷1200)；都沒有 → 利息 0；日期晚於 asOf 扣餘額、`paid` 正確、不超扣；日期不晚於 asOf 不扣；取消連動加回；改本金重算差額；刪紀錄加回；規則 `loan.name` 對到負債、對不到只分類；LedgerMail 同批貸款帳戶本金／利息列當來源；有啟用的定期繳款計畫時回傳提醒旗標；Review Focus 1、2、5。
- [ ] Step 2：跑測試確認失敗。
- [ ] Step 3：實作介面與決定 6～11；負債表單加「年利率（選填）」，改餘額時更新 asOf；紀錄表單「連到負債」（選負債或不連）、已連動時顯示並可改本金／利息；明細列「其中利息 X」；規則表單動作可選「連動負債」（列出現有負債名稱，存 `{ name }`）。
- [ ] Step 4：`npm test` 全綠、`node --check`；版本改 v200（App.VERSION 與 sw.js CACHE）。

### Task C（主代理，本機）：用真實資料驗證

- [ ] 在 dives-sync 的 `out/rules-overrides.json` 加「信貸還款 → 債務 › 貸款、連動到對應負債」規則，重產規則草稿（真實資料不進公開 repo）。
- [ ] 本機 App 重匯：25,000 那筆拆成 3 份；信貸還款都有本金／利息且與麻布本金／利息一致；負債餘額不變（都早於 asOf）；統計與拆分前一致。
- [ ] 截圖給使用者，提交。
