/* =========================================================================
 * views-ledger.js — 記帳分頁：總覽、大類內頁、細項內頁（明細、年度比較、編輯、匯入在後續 task）
 * 資料與運算一律來自 App.Ledger；版面照樣稿畫面 1、2
 * 設計：docs/superpowers/specs/2026-12-10-ledger-design.md §9
 * ======================================================================= */
window.App = window.App || {};

App.ViewsLedger = (function () {
  const L = App.Ledger, U = App.Util, UI = App.UI, S = App.Store;
  const V = () => App.Views;
  const esc = U.esc;
  const fmt = v => U.fmtWhole(v);
  const wan = v => (v / 10000).toFixed(1) + '萬';
  const pad2 = n => String(n).padStart(2, '0');
  const NONE = 'none';
  const COLORS = ['var(--g-fixed)', 'var(--g-daily)', 'var(--g-quality)', 'var(--g-special)'];
  // 磚塊上的兩字短標（樣稿同款；沒列的取前兩字）
  const SHORT = { 社區管理費: '管理', 健康醫療: '醫療', 個人照護: '照護', 日常服飾: '服飾', 運動健身: '健身', 健康保健: '保健', 高級餐廳: '餐廳', 電子產品: '3C', 家具及家電: '家電', 運動及戶外裝備: '裝備', 特殊醫療: '特醫', 電信及網路費: '電信' };

  // 畫面狀態；切到別的分頁再回來時由 reset 清掉
  const lv = { tab: 'overview', ym: null, mode: 'amt', open: null, page: null, onlyPending: false };

  const thruYm = () => { const c = L.coverage(L.getState()); return c.through ? c.through.slice(0, 7) : null; };
  function reset() { lv.page = null; lv.tab = 'overview'; lv.onlyPending = false; lv.ym = thruYm(); }

  // 以年月直接運算（Ledger 的 shiftMonth 沒有匯出）
  function shift(ym, off) {
    const n = +ym.slice(0, 4) * 12 + +ym.slice(5, 7) - 1 + off;
    return String(Math.floor(n / 12)).padStart(4, '0') + '-' + pad2(n % 12 + 1);
  }
  const monthNum = ym => +ym.slice(5, 7);
  const mdOf = d => +d.slice(5, 7) + '/' + +d.slice(8, 10);

  function groupInfo(g) {
    if (g === NONE) return { id: NONE, name: L.UNCAT, color: 'var(--chev)' };
    const x = L.GROUPS.find(k => k.id === g);
    return { id: g, name: x ? x.name : g, color: `var(--g-${g})` };
  }

  // 漲跌文字：上期為 0 顯示「上月無」；紅漲綠跌沿用 UI.pnlColor
  function dl(cur, prev) {
    if (!prev) return cur ? '<span class="mut">上月無</span>' : '';
    const d = cur - prev;
    if (!d) return '<span class="mut">持平</span>';
    return `<span style="color:${UI.pnlColor(d)}">${d > 0 ? '▲' : '▼'} <span class="pv">${fmt(Math.abs(d))}</span> (${Math.abs(d / prev * 100).toFixed(1)}%)</span>`;
  }

  // 本月、上期、是否「至 M/D」；只有資料涵蓋到的最後一個月才算沒過完，其他月份和上月整月比
  function context(tx, cov, ym) {
    const cmp = L.monthCompare(tx, ym, cov);
    const partial = !!(cmp.partial && cov.through && ym === cov.through.slice(0, 7));
    const prevYm = shift(ym, -1);
    const prev = L.monthSummary(tx.filter(t => !partial || +t.d.slice(8, 10) <= cmp.throughDay), prevYm);
    return { cur: L.monthSummary(tx, ym), prev, partial, through: cov.through, prevYm };
  }
  const scopeVal = (s, scope) => !scope ? s.exp : scope.type === 'group' ? (s.byGroup[scope.g] || 0) : (s.bySub[scope.g + '|' + scope.s] || 0);

  function ringHtml(p, color) {
    const r = 17, c = 2 * Math.PI * r;
    return `<svg class="ring" viewBox="0 0 44 44"><circle class="ring-t" cx="22" cy="22" r="${r}"/><circle class="ring-v" cx="22" cy="22" r="${r}" style="stroke:${color}" stroke-dasharray="${(c * Math.min(p, 1)).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 22 22)"/><text x="22" y="26" text-anchor="middle">${Math.round(p * 100)}%</text></svg>`;
  }

  function txRow(t) {
    const gc = t.g ? `var(--g-${t.g})` : 'var(--chev)';
    const meta = [t.s, t.ac, mdOf(t.d)].filter(Boolean).map(esc).join(' · ');
    return `<div class="tx-row" style="--gc:${gc}"><span class="tile">${esc(SHORT[t.s] || String(t.s || '').slice(0, 2))}</span><div class="tx-main"><div class="tx-sym">${esc(L.cleanDesc(t.n))}${t.rv === 1 ? '<span class="rv">待確認</span>' : ''}</div><div class="tx-sub">${meta}</div></div><div class="tx-amt pv">${fmt(t.a)}</div></div>`;
  }

  // 近 6 個過完的月份（不含所選月份）；往回最多找 36 個月
  function prior6(ym, cov) {
    const out = [];
    for (let i = 1; i <= 36 && out.length < 6; i++) { const m = shift(ym, -i); if (L.monthComplete(m, cov)) out.push(m); }
    return out;
  }

  // 12 個月走勢的輸入；scope 為 null 是總覽（四大類堆疊），否則單色
  function chartOpts(tx, cov, ym, scope) {
    const year = ym.slice(0, 4), months = [], sums = [];
    for (let i = 1; i <= 12; i++) {
      const m = year + '-' + pad2(i);
      sums.push(L.monthHasData(m, cov) ? L.monthSummary(tx, m) : null);
    }
    const hasNone = !scope && sums.some(s => s && s.byGroup[NONE] > 0);
    sums.forEach((s, i) => {
      let values = null;
      if (s) {
        if (scope) values = [scopeVal(s, scope)];
        else {
          values = L.GROUPS.map(g => s.byGroup[g.id] || 0);
          if (hasNone) values.push(s.byGroup[NONE] || 0);
        }
      }
      months.push({ ym: year + '-' + pad2(i + 1), label: String(i + 1), values });
    });
    let avg;
    if (scope) {
      const done = sums.map((s, i) => s && L.monthComplete(year + '-' + pad2(i + 1), cov) ? scopeVal(s, scope) : null).filter(v => v !== null);
      if (done.length) avg = done.reduce((a, b) => a + b, 0) / done.length;
    } else {
      const a = L.monthlyAverage(tx, cov);
      if (a !== null) avg = a;
    }
    const colors = scope ? [groupInfo(scope.g).color] : COLORS.concat(hasNone ? ['var(--chev)'] : []);
    const legend = scope ? [] : L.GROUPS.map((g, i) => ({ label: g.name, color: COLORS[i] })).concat(hasNone ? [{ label: L.UNCAT, color: 'var(--chev)' }] : []);
    return { months, colors, legend, avg, mode: scope ? 'amt' : lv.mode, selected: ym };
  }

  /* ---------- 共用片段 ---------- */
  function heroHtml(ym, ctx, cov) {
    const tx = L.getState().tx, avg = L.monthlyAverage(tx, cov);
    const prevOk = L.monthHasData(shift(ym, -1), cov), nextOk = L.monthHasData(shift(ym, 1), cov);
    return `<div class="nw-hero"><div style="min-width:0;flex:1">
      <div class="mon"><button class="mon-b" data-act="mon" data-d="-1" aria-label="上個月"${prevOk ? '' : ' disabled'}>‹</button><span>${ym.slice(0, 4)}年${monthNum(ym)}月</span><button class="mon-b" data-act="mon" data-d="1" aria-label="下個月"${nextOk ? '' : ' disabled'}>›</button>${ctx.partial ? `<em>至 ${mdOf(ctx.through)}</em>` : ''}</div>
      <div class="nw-cap">支出 (TWD)${V().eyeBtnHtml('lg-eye')}</div>
      <div class="nw-num">${fmt(ctx.cur.exp)}</div>
      <div class="nw-day">${dl(ctx.cur.exp, ctx.prev.exp)}<span class="mut">${ctx.partial ? '比上月同期' : '比上月'}</span>${avg !== null ? `<span class="pill pv">月均 ${wan(avg)}</span>` : ''}</div>
    </div><div class="nw-btns">${V().addWithRefreshHtml()}</div></div>`;
  }
  const segTop = on => `<div class="seg seg-wide"><button class="seg-btn${on === 'overview' ? ' active' : ''}" data-act="tab" data-v="overview">總覽</button><button class="seg-btn${on === 'list' ? ' active' : ''}" data-act="tab" data-v="list">明細</button></div>`;
  const topbar = (back, title, right) => `<div class="topbar"><button class="back" data-act="back">${esc(back)}</button><span class="tb-t">${esc(title)}</span><span class="tb-r">${esc(right)}</span></div>`;

  /* ---------- 總覽 ---------- */
  function overviewHtml(ym, ctx, cov) {
    const tx = L.getState().tx, cur = ctx.cur, inc = cur.inc, bal = inc - cur.exp;
    const nPend = L.pending().length;
    let html = nPend > 0 ? `<button class="card pend-row" data-act="pending"><span>${nPend} 筆待確認</span><span class="chev">›</span></button>` : '';
    html += heroHtml(ym, ctx, cov) + segTop(lv.tab);
    if (lv.tab === 'list') return html + `<div class="card"><div class="empty" style="padding:24px 8px">明細在下一版提供</div></div>`;

    html += `<div class="card banner" data-act="year" role="button" tabindex="0"><div class="bc"><div class="k">收入</div><div class="v pv">${inc ? fmt(inc) : '—'}</div></div><div class="bc"><div class="k">結餘</div><div class="v pv" style="color:${UI.pnlColor(bal)}">${inc ? (bal >= 0 ? '+' : '−') + fmt(Math.abs(bal)) : '—'}</div></div><div class="bc"><div class="k">儲蓄率</div><div class="v">${inc ? Math.round(bal / inc * 100) + '%' : '—'}</div></div><span class="bn-chev">›</span></div>`;
    html += `<div class="card"><div class="card-h"><span class="card-t">每月走勢</span><span class="seg"><button class="seg-btn${lv.mode === 'amt' ? ' active' : ''}" data-act="mode" data-v="amt">金額</button><button class="seg-btn${lv.mode === 'pct' ? ' active' : ''}" data-act="mode" data-v="pct">比例</button></span></div><div id="lg-chart"></div></div>`;

    const groups = L.GROUPS.map(g => g.id);
    if (cur.byGroup[NONE] > 0) groups.push(NONE);
    html += groups.map(gid => {
      const gi = groupInfo(gid), v = cur.byGroup[gid] || 0, p = cur.exp ? v / cur.exp : 0;
      const subs = Object.keys(cur.bySub).filter(k => k.startsWith(gid + '|')).map(k => [k.slice(gid.length + 1), cur.bySub[k]]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
      const open = lv.open === gid && subs.length;
      const body = open ? `<div class="g-body">${subs.map(([s, a]) => `<div class="sub-row" data-act="sub" data-g="${gid}" data-s="${esc(s)}"><span class="sub-n">${esc(s)}</span><span class="sub-bar"><i style="width:${(a / subs[0][1] * 100).toFixed(1)}%"></i></span><span class="sub-a pv">${fmt(a)}</span><span class="sub-p">${v ? Math.round(a / v * 100) : 0}%</span></div>`).join('')}<div class="g-more" data-act="grp" data-g="${gid}">看大類 ›</div></div>` : '';
      return `<div class="gcard" style="--gc:${gi.color}"><button class="g-head" data-act="open" data-g="${gid}">${ringHtml(p, gi.color)}
        <span class="g-mid"><span class="g-name">${esc(gi.name)}<small>${subs.length} 項</small></span><span class="g-sub">${subs.length ? subs.slice(0, 3).map(x => esc(x[0])).join('、') : '這個月沒有支出'}</span></span>
        <span class="g-right"><span class="g-amt pv">${fmt(v)}</span><span class="g-dl">${dl(v, ctx.prev.byGroup[gid] || 0)}</span></span></button>${body}</div>`;
    }).join('');

    const top = tx.filter(t => t.k === 'exp' && t.d.slice(0, 7) === ym).sort((a, b) => b.a - a.a).slice(0, 5);
    html += `<div class="card pad0"><div class="list-h"><span>${monthNum(ym)}月大筆支出</span><span></span></div>${top.map(txRow).join('') || '<div class="tx-row mut">沒有紀錄</div>'}</div>`;
    return html;
  }

  /* ---------- 大類內頁／細項內頁（同一個版型） ---------- */
  function scopePageHtml(ym, ctx, cov) {
    const tx = L.getState().tx, page = lv.page, scope = page;
    const gi = groupInfo(page.g), isSub = page.type === 'sub';
    const title = isSub ? page.s : gi.name;
    const v = scopeVal(ctx.cur, scope), pv = scopeVal(ctx.prev, scope);
    let html = topbar(isSub ? '‹ ' + gi.name : '‹ 記帳', title, ym.slice(0, 4) + '年' + monthNum(ym) + '月');
    html += `<div style="--gc:${gi.color}"><div class="nw-hero" style="padding-top:0"><div><div class="nw-num">${fmt(v)}</div>
      <div class="nw-day">${dl(v, pv)}<span class="mut">${ctx.partial ? '比上月同期' : '比上月'}</span><span class="pill">占本月 ${ctx.cur.exp ? Math.round(v / ctx.cur.exp * 100) : 0}%</span></div></div></div>
      <div class="card"><div class="card-h"><span class="card-t">${esc(title)}・每月走勢</span></div><div id="lg-chart"></div></div>`;

    if (!isSub) {
      const six = prior6(ym, cov).map(m => L.monthSummary(tx, m));
      const names = new Set();
      Object.keys(ctx.cur.bySub).forEach(k => k.startsWith(page.g + '|') && names.add(k.slice(page.g.length + 1)));
      six.forEach(s => Object.keys(s.bySub).forEach(k => k.startsWith(page.g + '|') && names.add(k.slice(page.g.length + 1))));
      const rows = [...names].map(s => [s, ctx.cur.bySub[page.g + '|' + s] || 0, six.length ? six.reduce((a, x) => a + (x.bySub[page.g + '|' + s] || 0), 0) / six.length : 0]).filter(x => x[1] > 0 || x[2] > 0).sort((a, b) => b[1] - a[1]);
      const mx = Math.max(...rows.map(x => x[1]), 1);
      html += `<div class="card pad0"><div class="list-h"><span>細項</span><span>點一項看它的走勢與明細</span></div>${rows.map(([s, a, av]) => `<div class="sub2" data-act="sub" data-g="${page.g}" data-s="${esc(s)}"><div class="sub2-l"><b>${esc(s)}</b><small>近6月均 <span class="pv">${fmt(av)}</span></small></div><span class="sub-bar"><i style="width:${(a / mx * 100).toFixed(1)}%"></i></span><div class="sub2-r"><b class="pv">${fmt(a)}</b><small>${v ? Math.round(a / v * 100) : 0}%</small></div><span class="chev">›</span></div>`).join('') || '<div class="tx-row mut">沒有紀錄</div>'}</div>`;
    }
    const list = tx.filter(t => t.k === 'exp' && t.d.slice(0, 7) === ym && (t.g || NONE) === page.g && (!isSub || t.s === page.s))
      .sort((a, b) => a.d < b.d ? 1 : a.d > b.d ? -1 : b.a - a.a);
    html += `<div class="card pad0"><div class="list-h"><span>${monthNum(ym)}月明細</span><span>${list.length} 筆</span></div>${list.map(txRow).join('') || '<div class="tx-row mut">沒有紀錄</div>'}</div></div>`;
    return html;
  }

  function yearPageHtml(ym) {
    return topbar('‹ 記帳', '年度收支比較', '') + `<div class="card"><div class="empty" style="padding:24px 8px">年度收支比較在下一版提供</div></div>`;
  }

  /* ---------- 繪製與事件 ---------- */
  function draw(root, keep) {
    const old = root.querySelector('.page-full'), top = keep && old ? old.scrollTop : 0;
    const state = L.getState(), cov = L.coverage(state);
    if (!state.tx.length || !cov.through) {
      root.innerHTML = `<div class="page"><div class="page-full"><div class="empty" style="padding:48px 16px">還沒有記帳資料<br><span style="font-size:13px">之後可以在這裡匯入 Moneybook 明細</span></div></div></div>`;
      return;
    }
    if (!lv.ym || !L.monthHasData(lv.ym, cov)) lv.ym = cov.through.slice(0, 7);
    const ym = lv.ym, ctx = context(state.tx, cov, ym), page = lv.page;
    let body;
    if (page && page.type === 'year') body = yearPageHtml(ym);
    else if (page && (page.type === 'group' || page.type === 'sub')) body = scopePageHtml(ym, ctx, cov);
    else body = overviewHtml(ym, ctx, cov);
    root.innerHTML = `<div class="page"><div class="page-full">${body}</div></div>`;
    const full = root.querySelector('.page-full');
    if (top) full.scrollTop = top;

    const chart = root.querySelector('#lg-chart');
    if (chart && App.Charts && App.Charts.stackedMonths) {
      const o = chartOpts(state.tx, cov, ym, page && page.type !== 'year' ? page : null);
      o.onPick = m => { if (L.monthHasData(m, cov)) { lv.ym = m; draw(root, true); } };
      App.Charts.stackedMonths(chart, o);
    }
    bind(root);
    V().maskAmounts(root);
  }

  function bind(root) {
    V().bindRefresh(root);
    const eye = root.querySelector('#lg-eye');
    if (eye) eye.addEventListener('click', () => { S.setPrivacy(!S.getPrivacy()); draw(root, true); });
    root.querySelectorAll('[data-act]').forEach(el => el.addEventListener('click', () => {
      const a = el.dataset.act, d = el.dataset;
      let keep = false;
      if (a === 'mon') { lv.ym = shift(lv.ym, +d.d); keep = true; }
      else if (a === 'tab') { lv.tab = d.v; if (d.v === 'overview') lv.onlyPending = false; }
      else if (a === 'pending') { lv.tab = 'list'; lv.onlyPending = true; }
      else if (a === 'mode') { lv.mode = d.v; keep = true; }
      else if (a === 'open') { lv.open = lv.open === d.g ? null : d.g; keep = true; }
      else if (a === 'grp') lv.page = { type: 'group', g: d.g };
      else if (a === 'sub') lv.page = { type: 'sub', g: d.g, s: d.s };
      else if (a === 'year') lv.page = { type: 'year' };
      else if (a === 'back') lv.page = lv.page && lv.page.type === 'sub' ? { type: 'group', g: lv.page.g } : null;
      else return;
      draw(root, keep);
    }));
  }

  function render(root) {
    if (!lv.ym) lv.ym = thruYm();
    draw(root, false);
  }

  return { render, reset };
})();
