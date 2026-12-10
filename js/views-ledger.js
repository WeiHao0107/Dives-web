/* =========================================================================
 * views-ledger.js — 記帳分頁（第一版外殼：空狀態／筆數占位，後續 task 補上總覽、明細、匯入）
 * 資料與運算一律來自 App.Ledger
 * 設計：docs/superpowers/specs/2026-12-10-ledger-design.md §10
 * ======================================================================= */
window.App = window.App || {};

App.ViewsLedger = (function () {
  // 分頁內的子頁狀態（之後的 task 會用到）；切到別的分頁再回來時由 reset 清掉
  function reset() {}

  function render(root) {
    const n = App.Ledger.getState().tx.length;
    const body = n === 0
      ? `<div class="empty" style="padding:48px 16px">還沒有記帳資料<br><span style="font-size:13px">之後可以在這裡匯入 Moneybook 明細</span></div>`
      : `<div class="card" style="padding:16px">共 ${n} 筆紀錄</div>`;
    root.innerHTML = `<div class="page"><div class="page-full">${body}</div></div>`;
  }

  return { render, reset };
})();
