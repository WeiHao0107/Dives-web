/* =========================================================================
 * views-ledger.js — 記帳分頁：年度總覽、大類內頁、細項內頁、明細、編輯、匯入
 * 資料與運算一律來自 App.Ledger；版面照樣稿畫面 1、2
 * 設計：docs/superpowers/specs/2026-12-10-ledger-design.md §9、§16（年度檢視）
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
  // 磚塊上的兩字短標（樣稿同款；沒列的取前兩字）
  const SHORT = { 社區管理費: '管理', 健康醫療: '醫療', 個人照護: '照護', 日常服飾: '服飾', 運動健身: '健身', 健康保健: '保健', 高級餐廳: '餐廳', 電子產品: '3C', 家具及家電: '家電', 運動及戶外裝備: '裝備', 特殊醫療: '特醫', 電信及網路費: '電信' };

  // 畫面狀態；切到別的分頁再回來時由 reset 清掉
  const PAGE = 300;   // 明細一次畫這麼多列，「顯示更多」每次再加這麼多，免得一次塞幾千個節點
  const lv = { tab: 'overview', year: null, ymode: null, open: null, page: null, onlyPending: false,
    q: '', fg: '', kinds: ['exp', 'inc'], fac: '', root: null, n: PAGE };

  function reset() { clearImp(); lv.page = null; lv.tab = 'overview'; lv.onlyPending = false; lv.q = ''; lv.fg = ''; lv.kinds = ['exp', 'inc']; lv.fac = ''; lv.year = null; lv.ymode = null; lv.n = PAGE; }

  const mdOf = d => +d.slice(5, 7) + '/' + +d.slice(8, 10);

  // 大類 id 會進 style 屬性；只有四個已知值才組成 CSS 變數，其餘（含被竄改的備份資料）一律用未分類色
  const gvar = g => ['fixed', 'daily', 'quality', 'special'].includes(g) ? `var(--g-${g})` : 'var(--chev)';

  function groupInfo(g) {
    if (g === NONE) return { id: NONE, name: L.UNCAT, color: 'var(--chev)' };
    const x = L.GROUPS.find(k => k.id === g);
    return { id: g, name: x ? x.name : g, color: gvar(g) };
  }

  const segTop = on => `<div class="seg seg-wide">${[['overview', '總覽'], ['list', '明細'], ['stats', '統計']].map(([v, t]) => `<button class="seg-btn${on === v ? ' active' : ''}" data-act="tab" data-v="${v}">${t}</button>`).join('')}</div>`;
  const topbar = (back, title, right) => `<div class="topbar"><button class="back" data-act="back">${esc(back)}</button><span class="tb-t">${esc(title)}</span><span class="tb-r">${esc(right)}</span></div>`;

  /* ---------- 年度資料 ---------- */
  const wanNum = v => (Math.abs(v) / 10000).toFixed(1);
  const arrow = d => d > 0 ? '▲' : d < 0 ? '▼' : '';
  // 百分比或點數的年增；null → 「—」
  const yPct = (v, unit) => v === null || v === undefined ? '<span class="mut">—</span>'
    : `<span style="color:${UI.pnlColor(v)}">${arrow(v) ? arrow(v) + ' ' : ''}${Math.abs(v).toFixed(1)}${unit || '%'}</span>`;
  const yAmt = d => d === null || d === undefined ? '<span class="mut">—</span>' : `<span style="color:${UI.pnlColor(d)}">${arrow(d)} <span class="pv">${wan(Math.abs(d))}</span></span>`;
  const yDiff = d => d === null || d === undefined ? '<span class="mut">—</span>' : `<span style="color:${UI.pnlColor(d)}">${arrow(d) ? arrow(d) + ' ' : ''}<span class="pv">${fmt(Math.abs(d))}</span></span>`;
  const signed = v => (v < 0 ? '−' : '') + wanNum(v);
  // 前一年為 0 或任一邊不完整 → null
  const chg = (a, b, bad) => bad || !b ? null : (a - b) / b * 100;

  const recYears = tx => [...new Set(tx.map(t => +t.d.slice(0, 4)))].sort((a, b) => a - b);

  // 年度模型：可選年份＝有任何紀錄的年份；有統計的年份＝L.years；口徑切換只在最新的有統計年份推估中才有
  function model() {
    const st = L.getState(), cov = L.coverage(st), tx = st.tx;
    const all = recYears(tx), sel = all.indexOf(lv.year) >= 0 ? lv.year : all[all.length - 1];
    const ys = L.years(tx, cov), latest = ys[ys.length - 1];
    const live = ys.length > 0 && L.yearSummary(tx, cov, latest, 'full').estimated === true;
    const n = live ? L.yearSummary(tx, cov, latest, 'same').months : 0;
    const mode = live && lv.ymode !== 'full' ? 'same' : 'full';
    const rows = ys.map(y => L.yearSummary(tx, cov, y, mode));
    // 股息：取自投資的現金股利紀錄（C.dividendsBetween，和報表的「股息」同來源），算進收入。
    // 同期口徑只算到 N 月底；全年口徑的今年照實際累計，不推估（股息集中在某幾個月，不能照步調外推）。
    const C = App.Calc, lastDay = (y, mth) => `${y}-${pad2(mth)}-${pad2(new Date(Date.UTC(y, mth, 0)).getUTCDate())}`;
    rows.forEach((x, i) => {
      const div = C && C.dividendsBetween ? C.dividendsBetween(`${ys[i]}-01-01`, mode === 'same' && n ? lastDay(ys[i], n) : `${ys[i]}-12-31`).total : 0;
      x.div = div;
      if (div > 0) {
        x.inc += div;
        x.byInc = Object.assign({}, x.byInc, { 股息: div });
        if (x.actual) x.actual = Object.assign({}, x.actual, { inc: x.actual.inc + div });
      }
    });
    const hasDiv = rows.some(x => x.div >= 0.5);
    const idx = ys.indexOf(sel);
    return { tx, cov, all, sel, ys, latest, live, n, mode, rows, hasDiv, idx, r: idx >= 0 ? rows[idx] : null, prev: idx > 0 ? rows[idx - 1] : null };
  }
  // 兩個年度之間年增是否可比
  const badPair = m => !m.prev || m.r.incomplete || m.prev.incomplete;
  const yoyLine = (m, v) => v === null || v === undefined ? '<span class="mut">—</span>' : `${yPct(v)} <span class="mut">比 ${m.ys[m.idx - 1]}</span>`;
  const yearOf = (t, y) => +t.d.slice(0, 4) === y;

  function ringHtml(p, color) {
    const r = 17, c = 2 * Math.PI * r;
    return `<svg class="ring" viewBox="0 0 44 44"><circle class="ring-t" cx="22" cy="22" r="${r}"/><circle class="ring-v" cx="22" cy="22" r="${r}" style="stroke:${color}" stroke-dasharray="${(c * Math.min(p, 1)).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 22 22)"/><text x="22" y="26" text-anchor="middle">${Math.round(p * 100)}%</text></svg>`;
  }

  // 每列都可點（data-rid）開編輯面板；收入加 ＋ 與漲色，不計入灰掉、第二行放原因
  function txRow(t) {
    const isX = t.k === 'x', isInc = t.k === 'inc';
    const gc = isInc ? 'var(--c-inc)' : gvar(t.g);
    const meta = [t.s, t.ac, mdOf(t.d)].filter(Boolean).map(esc).join(' · ');
    const tile = isX ? '不計' : (SHORT[t.s] || String(t.s || '').slice(0, 2));
    const amt = t.a === null || t.a === undefined ? (t.cur ? esc(t.cur + ' ' + t.fa) : '—') : fmt(t.a);
    const amtHtml = isInc ? `<div class="tx-amt" style="color:${UI.pnlColor(1)}">＋<span class="pv">${amt}</span></div>` : `<div class="tx-amt pv">${amt}</div>`;
    return `<div class="tx-row${isX ? ' x' : ''}" data-rid="${esc(t.id)}" style="--gc:${gc}"><span class="tile">${esc(tile)}</span><div class="tx-main"><div class="tx-sym">${esc(L.cleanDesc(t.n))}${t.rv === 1 ? '<span class="rv">待確認</span>' : ''}</div><div class="tx-sub">${meta}</div></div>${amtHtml}</div>`;
  }
  const moreHtml = left => `<button class="btn btn-ghost more-btn" id="lg-more" data-more="1">顯示更多</button><div class="scope-line" style="text-align:center">還有 ${left} 筆</div>`;

  /* ---------- 總覽 ---------- */
  function switcherHtml(m) {
    const i = m.all.indexOf(m.sel);
    const badge = m.r && m.r.incomplete ? '<em>資料不完整</em>' : m.live && m.sel === m.latest ? `<em>至 ${mdOf(m.cov.through)}</em>` : '';
    return `<div class="nw-hero"><div style="min-width:0;flex:1">
      <div class="mon"><button class="mon-b" id="ly-prev" data-act="yr" data-d="-1" aria-label="前一年"${i > 0 ? '' : ' disabled'}>‹</button><span id="ly-year">${m.sel} 年</span><button class="mon-b" id="ly-next" data-act="yr" data-d="1" aria-label="後一年"${i < m.all.length - 1 ? '' : ' disabled'}>›</button>${badge}</div>
      <div class="nw-cap">年度收支 (TWD)${V().eyeBtnHtml('lg-eye')}</div>
    </div><div class="nw-btns">${V().addWithRefreshHtml()}</div></div>`;
  }

  /* ---------- 統計：逐年表格 ---------- */
  function statsHtml(m) {
    const { ys, rows, idx, r, prev } = m, bad = badPair(m);
    let html = '';
    // 逐年表格；年增欄只有一年時整欄不出現
    const multi = ys.length > 1;
    const cells = (get, kind) => rows.map((x, i) => `<span class="${i === idx ? 'on' : ''}"${kind === 'bal' && i === idx ? ` style="color:${UI.pnlColor(get(x))}"` : ''}><span class="pv">${kind === 'bal' ? signed(get(x)) : (get(x) / 10000).toFixed(1)}</span></span>`).join('');
    const line = (cls, lab, get, kind) => {
      let yy = '';
      if (multi) {
        if (!prev || bad) yy = '<span class="mut">—</span>';
        else if (kind === 'bal') yy = yAmt(get(r) - get(prev));
        else { const a = get(r), b = get(prev); yy = b ? yPct((a - b) / b * 100) : '<span class="mut">—</span>'; }
        yy = `<span>${yy}</span>`;
      }
      return `<div class="yt-row ${cls}"><span>${lab}</span>${cells(get, kind)}${yy}</div>`;
    };
    const incRows = [...L.INCOME_TYPES, '股息'].filter(t => rows.some(x => (x.byInc[t] || 0) > 0)).map(t => line('sub', esc(t), x => x.byInc[t] || 0)).join('');
    const grpRows = L.GROUPS.map(g => line('', `<i style="background:${gvar(g.id)}"></i>${esc(g.name)}`, x => x.byGroup[g.id] || 0)).join('');
    const noneRow = rows.some(x => (x.byGroup[NONE] || 0) > 0) ? line('', `<i style="background:var(--chev)"></i>${esc(L.UNCAT)}`, x => x.byGroup[NONE] || 0) : '';
    const head = rows.map((x, i) => `<span class="${i === idx ? 'on' : ''}">${ys[i]}${x.incomplete ? '<small class="yt-bad">資料不完整</small>' : ''}</span>`).join('');
    html += `<div class="card pad0 yt${multi ? '' : ' no-yoy'}${ys.length > 3 ? ' yt-tight' : ''}" style="--n:${ys.length}"><div class="yt-row h"><span>單位：萬</span>${head}${multi ? '<span>年增</span>' : ''}</div>`
      + `${line('b', '收入', x => x.inc)}${incRows}${line('b', '支出', x => x.exp)}${grpRows}${noneRow}${line('b', '結餘', x => x.inc - x.exp, 'bal')}</div>`;
    if (m.hasDiv) html += `<div class="hint">收入包含「股息」：取自投資分頁的現金股利紀錄（和報表的股息相同）${m.live ? '，全年口徑下今年是實際數字、不推估' : ''}。如果股息是匯進有接 Moneybook 的銀行帳戶，請把那筆入帳在分類對應改成「不計入」，否則會算兩次。</div>`;
    if (m.live) html += `<div class="hint">今年還沒過完：「同期」每年只比 1–${m.n} 月；「全年」把今年照 1–${m.n} 月的步調推估成 12 個月（圖上淺色的部分）。</div>`;
    return html;
  }

  // 今年還沒過完時的口徑切換；總覽與統計共用
  function toggleHtml(m) {
    if (!m.live) return '';
    const same = m.ys.length >= 2 ? `同期（1–${m.n}月）` : `年初至今（1–${m.n}月）`, full = m.ys.length >= 2 ? '全年' : '推估全年';
    return `<div class="seg seg-wide"><button class="seg-btn${m.mode === 'same' ? ' active' : ''}" id="ly-same" data-act="ymode" data-v="same">${same}</button><button class="seg-btn${m.mode === 'full' ? ' active' : ''}" id="ly-full" data-act="ymode" data-v="full">${full}</button></div>`;
  }

  function overviewHtml(m) {
    const nPend = L.pending().length;
    let html = nPend > 0 ? `<button class="card pend-row" data-act="pending"><span>${nPend} 筆待確認</span><span class="chev">›</span></button>` : '';
    html += switcherHtml(m);
    if (lv.tab === 'list') return html + segTop('list') + listHtml();
    if (lv.tab === 'stats') return html + segTop('stats') + (m.r ? toggleHtml(m) + statsHtml(m) : `<div class="card"><div class="empty" style="padding:24px 8px">這一年的資料不滿一個完整的月份</div></div>`);
    if (!m.r) return html + `<div class="card"><div class="empty" style="padding:24px 8px">這一年的資料不滿一個完整的月份</div></div>` + segTop('overview');

    const { ys, rows, mode, idx, r, prev } = m, bad = badPair(m);
    const y = prev ? L.yoy(r, prev) : { inc: null, exp: null, bal: null, rate: null };
    const bal = r.inc - r.exp, rate = r.inc ? bal / r.inc * 100 : null;
    const span = mode === 'same' ? `1–${m.n} 月` : '全年';
    const est = r.estimated ? '（推估）' : '';
    html += `<div class="ly-two"><div class="ly-c"><div class="ly-k">收入${est}</div><div class="ly-num pv">${fmt(r.inc)}</div><div class="ly-yoy">${yoyLine(m, y.inc)}</div></div>`
      + `<div class="ly-c"><div class="ly-k">支出${est}</div><div class="ly-num pv">${fmt(r.exp)}</div><div class="ly-yoy">${yoyLine(m, y.exp)}</div></div></div>`;
    html += toggleHtml(m);
    html += `<div class="card banner"><div class="bc"><div class="k">結餘</div><div class="v pv" style="color:${UI.pnlColor(bal)}">${(bal >= 0 ? '+' : '−') + fmt(Math.abs(bal))}</div><div class="k" style="margin-top:3px;font-weight:600">${yDiff(y.bal)}</div></div>`
      + `<div class="bc"><div class="k">儲蓄率</div><div class="v">${rate === null ? '—' : Math.round(rate) + '%'}</div><div class="k" style="margin-top:3px;font-weight:600">${yPct(y.rate, ' 點')}</div></div>`
      + (m.hasDiv ? `<div class="bc"><div class="k">股息</div><div class="v pv">${fmt(r.div)}</div><div class="k" style="margin-top:3px;font-weight:600">${yDiff(prev ? r.div - prev.div : null)}</div></div>` : '') + `</div>`;
    html += `<div class="card"><div class="card-h"><span class="card-t">每年收入 vs 支出</span><span class="mut" style="font-size:12px">${span} · 單位：萬</span></div><div id="ly-chart"></div></div>`;
    html += segTop('overview');

    // 四大類卡片
    const groups = L.GROUPS.map(g => g.id);
    if (r.byGroup[NONE] > 0) groups.push(NONE);
    html += groups.map(gid => {
      const gi = groupInfo(gid), v = r.byGroup[gid] || 0, p = r.exp ? v / r.exp : 0;
      const subs = Object.keys(r.bySub).filter(k => k.startsWith(gid + '|')).map(k => [k.slice(gid.length + 1), r.bySub[k]]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
      const open = lv.open === gid && subs.length;
      const body = open ? `<div class="g-body">${subs.map(([s, a]) => `<div class="sub-row" data-act="sub" data-g="${gid}" data-s="${esc(s)}"><span class="sub-n">${esc(s)}</span><span class="sub-bar"><i style="width:${(a / subs[0][1] * 100).toFixed(1)}%"></i></span><span class="sub-a pv">${fmt(a)}</span><span class="sub-p">${v ? Math.round(a / v * 100) : 0}%</span></div>`).join('')}<div class="g-more" data-act="grp" data-g="${gid}">看大類 ›</div></div>` : '';
      return `<div class="gcard" style="--gc:${gi.color}"><button class="g-head" data-act="open" data-g="${gid}">${ringHtml(p, gi.color)}
        <span class="g-mid"><span class="g-name">${esc(gi.name)}<small>${subs.length} 項</small></span><span class="g-sub">${subs.length ? subs.slice(0, 3).map(x => esc(x[0])).join('、') : '這一年沒有支出'}</span></span>
        <span class="g-right"><span class="g-amt pv">${fmt(v)}</span><span class="g-dl">${yPct(prev ? chg(v, prev.byGroup[gid] || 0, bad) : null)}</span></span></button>${body}</div>`;
    }).join('');

    const top = m.tx.filter(t => t.k === 'exp' && yearOf(t, m.sel)).sort((a, b) => b.a - a.a).slice(0, 5);
    html += `<div class="card pad0"><div class="list-h"><span>${m.sel} 年大筆支出</span><span></span></div>${top.map(txRow).join('') || '<div class="tx-row mut">沒有紀錄</div>'}</div>`;
    return html;
  }

  /* ---------- 大類內頁／細項內頁（同一個版型） ---------- */
  const scopeVal = (s, page) => !s ? 0 : page.type === 'sub' ? (s.bySub[page.g + '|' + page.s] || 0) : (s.byGroup[page.g] || 0);

  function scopePageHtml(m) {
    const page = lv.page, gi = groupInfo(page.g), isSub = page.type === 'sub';
    const title = isSub ? page.s : gi.name;
    let html = topbar(isSub ? '‹ ' + gi.name : '‹ 記帳', title, m.sel + ' 年');
    html += `<div style="--gc:${gi.color}">`;
    if (m.r) {
      const bad = badPair(m), v = scopeVal(m.r, page), pvv = m.prev ? scopeVal(m.prev, page) : 0;
      html += `<div class="nw-hero" style="padding-top:0"><div><div class="nw-num pv">${fmt(v)}</div>
        <div class="nw-day">${yoyLine(m, m.prev ? chg(v, pvv, bad) : null)}<span class="pill">占全年 ${m.r.exp ? Math.round(v / m.r.exp * 100) : 0}%</span></div></div></div>
        <div class="card"><div class="card-h"><span class="card-t">${esc(title)}・每年</span></div><div id="ly-chart"></div></div>`;
      if (!isSub) {
        const rows = Object.keys(m.r.bySub).filter(k => k.startsWith(page.g + '|')).map(k => [k.slice(page.g.length + 1), m.r.bySub[k], m.prev ? (m.prev.bySub[k] || 0) : 0]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
        const mx = Math.max(...rows.map(x => x[1]), 1);
        html += `<div class="card pad0"><div class="list-h"><span>細項</span><span>點一項看它的每年變化與明細</span></div>${rows.map(([s, a, pa]) => `<div class="sub2" data-act="sub" data-g="${page.g}" data-s="${esc(s)}"><div class="sub2-l"><b>${esc(s)}</b><small>${yPct(m.prev ? chg(a, pa, bad) : null)}</small></div><span class="sub-bar"><i style="width:${(a / mx * 100).toFixed(1)}%"></i></span><div class="sub2-r"><b class="pv">${fmt(a)}</b><small>${v ? Math.round(a / v * 100) : 0}%</small></div><span class="chev">›</span></div>`).join('') || '<div class="tx-row mut">沒有紀錄</div>'}</div>`;
      }
    }
    const list = m.tx.filter(t => t.k === 'exp' && yearOf(t, m.sel) && (t.g || NONE) === page.g && (!isSub || t.s === page.s))
      .sort((a, b) => a.d < b.d ? 1 : a.d > b.d ? -1 : b.a - a.a);
    const shown = list.slice(0, lv.n);
    html += `<div class="card pad0"><div class="list-h"><span>${m.sel} 年明細</span><span>${list.length} 筆</span></div>${shown.map(txRow).join('') || '<div class="tx-row mut">沒有紀錄</div>'}</div>`;
    if (list.length > lv.n) html += moreHtml(list.length - lv.n);
    return html + '</div>';
  }

  // 圖：總覽＝每年收入 vs 支出；內頁＝這個範圍每年一根
  function drawCharts(root, m) {
    const el = root.querySelector('#ly-chart');
    if (!el || !m.r || !App.Charts) return;
    const pick = y => { lv.year = y; lv.n = PAGE; draw(root, true); };
    if (!lv.page) {
      if (!App.Charts.yearPairs) return;
      const years = m.ys.map((y, i) => { const s = m.rows[i]; return { year: y, label: String(y) + (s.estimated ? ' 推估' : ''), inc: s.inc, exp: s.exp, incActual: s.estimated ? s.actual.inc : undefined, expActual: s.estimated ? s.actual.exp : undefined }; });
      App.Charts.yearPairs(el, { years, selected: m.sel, onPick: pick });
    } else if (App.Charts.yearBars) {
      const page = lv.page;
      const years = m.ys.map((y, i) => { const s = m.rows[i]; return { year: y, label: String(y) + (s.estimated ? ' 推估' : ''), value: scopeVal(s, page), actual: s.estimated ? scopeVal(s.actual, page) : undefined }; });
      App.Charts.yearBars(el, { years, color: groupInfo(page.g).color, selected: m.sel, onPick: pick });
    }
  }

  /* ---------- 明細 ---------- */
  const FUNNEL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h18l-7 8v6l-4-2v-4z"/></svg>';
  const WK = ['日', '一', '二', '三', '四', '五', '六'];
  const KIND_LABEL = { exp: '支出', inc: '收入', x: '不計入' };
  const defaultKinds = () => lv.kinds.length === 2 && lv.kinds.includes('exp') && lv.kinds.includes('inc');
  const filterOn = () => !defaultKinds() || !!lv.fac || lv.onlyPending;

  // 範圍：預設只看所選年份；搜尋或「待確認」時看全部年份（待確認不受種類限制，外幣的待確認是不計入）
  function scoped(state) {
    const q = lv.q.trim().toLowerCase(), all = !!q || lv.onlyPending, ys = recYears(state.tx), year = ys.indexOf(lv.year) >= 0 ? lv.year : ys[ys.length - 1];
    let rows = state.tx.filter(t => all || yearOf(t, year));
    rows = lv.onlyPending ? rows.filter(t => t.rv === 1) : rows.filter(t => lv.kinds.includes(t.k));
    if (lv.fac) rows = rows.filter(t => t.ac === lv.fac);
    if (q) rows = rows.filter(t => [L.cleanDesc(t.n), t.n, t.s, t.memo].some(x => String(x || '').toLowerCase().includes(q)));
    return { rows, all };
  }

  function resHtml() {
    const state = L.getState(), { rows: base, all } = scoped(state);
    let rows = lv.fg ? base.filter(t => t.g === lv.fg) : base;
    rows = rows.slice().sort((a, b) => a.d < b.d ? 1 : a.d > b.d ? -1 : (b.a || 0) - (a.a || 0));
    const total = rows.length, cut = total > lv.n;
    if (cut) rows = rows.slice(0, lv.n);
    const chips = `<div class="chips"><button class="chip${lv.fg ? '' : ' active'}" data-flt="">全部 ${base.length}</button>${L.GROUPS.map(g => `<button class="chip${lv.fg === g.id ? ' active' : ''}" data-flt="${g.id}"><i class="dot" style="background:${gvar(g.id)}"></i>${esc(g.name)}</button>`).join('')}</div>`;
    const scope = all ? `<div class="scope-line">${lv.q.trim() ? '搜尋全部年份' : '全部年份的待確認'}</div>` : '';
    const days = [];
    rows.forEach(t => { const last = days[days.length - 1]; if (last && last.d === t.d) last.list.push(t); else days.push({ d: t.d, list: [t] }); });
    const body = days.map(day => {
      const sum = day.list.filter(t => t.k === 'exp').reduce((a, t) => a + t.a, 0);
      return `<div class="day-h"><span>${+day.d.slice(5, 7)}月${+day.d.slice(8, 10)}日 週${WK[new Date(day.d + 'T00:00:00').getDay()]}</span><span class="pv">${sum ? fmt(sum) : ''}</span></div><div class="card pad0" style="margin-bottom:4px">${day.list.map(txRow).join('')}</div>`;
    }).join('') || `<div class="card"><div class="empty" style="padding:24px 8px">${lv.q.trim() || filterOn() || lv.fg ? '沒有符合的紀錄' : '這一年沒有紀錄'}</div></div>`;
    return chips + scope + body + (cut ? moreHtml(total - lv.n) : '');
  }

  function listHtml() {
    return `<div class="tx-bar"><input class="input search" id="lg-search" placeholder="搜尋說明、細項或備註" value="${esc(lv.q)}"><button class="tx-funnel${filterOn() ? ' on' : ''}" id="lg-funnel" aria-label="篩選">${FUNNEL}</button></div><div id="lg-res">${resHtml()}</div>`;
  }

  // 只重畫清單區，搜尋框不動（輸入中不會掉焦點、不會跳捲動位置）
  function refreshRes(root) {
    const res = root.querySelector('#lg-res');
    if (!res) return;
    res.innerHTML = resHtml();
    bindRes(root);
    V().maskAmounts(res);
  }
  function bindRes(root) {
    const res = root.querySelector('#lg-res');
    if (!res) return;
    res.querySelectorAll('[data-flt]').forEach(b => b.addEventListener('click', () => { lv.fg = b.dataset.flt; lv.n = PAGE; refreshRes(root); }));
    const more = res.querySelector('#lg-more');
    if (more) more.addEventListener('click', () => { lv.n += PAGE; refreshRes(root); });
  }

  function openFilter(root) {
    let kinds = lv.kinds.slice(), ac = lv.fac, pend = lv.onlyPending;
    const accts = [...new Set(L.getState().tx.map(t => t.ac).filter(Boolean))].sort();
    const chip = (attr, v, label, on) => `<span ${attr}="${esc(v)}" class="${on ? 'on' : ''}" role="button" tabindex="0">${esc(label)}</span>`;
    const body = `<div style="--gc:var(--accent)">
      <div class="fld-l" style="margin-top:0">種類</div><div class="ssel" id="ff-k">${Object.keys(KIND_LABEL).map(k => chip('data-k', k, KIND_LABEL[k], kinds.includes(k))).join('')}</div>
      <div class="fld-l">帳戶</div><div class="ssel" id="ff-a">${chip('data-a', '', '全部', !ac)}${accts.map(a => chip('data-a', a, a, ac === a)).join('')}</div>
      <div class="fld-l">其他</div><div class="ssel" id="ff-p">${chip('data-p', '1', '只看待確認', pend)}</div></div>`;
    const ov = UI.openSheet('篩選', body, '<button class="btn btn-ghost" id="ff-reset">重設</button><button class="btn btn-primary" id="ff-apply">套用</button>');
    ov.querySelectorAll('#ff-k span').forEach(el => el.addEventListener('click', () => {
      const k = el.dataset.k, i = kinds.indexOf(k);
      if (i >= 0) kinds.splice(i, 1); else kinds.push(k);
      el.classList.toggle('on', i < 0);
    }));
    ov.querySelectorAll('#ff-a span').forEach(el => el.addEventListener('click', () => {
      ac = el.dataset.a;
      ov.querySelectorAll('#ff-a span').forEach(x => x.classList.toggle('on', x === el));
    }));
    ov.querySelector('#ff-p span').addEventListener('click', e => { pend = !pend; e.currentTarget.classList.toggle('on', pend); });
    ov.querySelector('#ff-reset').addEventListener('click', () => { lv.kinds = ['exp', 'inc']; lv.fac = ''; lv.onlyPending = false; lv.n = PAGE; UI.closeSheet(); draw(root, true); });
    ov.querySelector('#ff-apply').addEventListener('click', () => {
      lv.kinds = kinds.length ? kinds : ['exp', 'inc']; lv.fac = ac; lv.onlyPending = pend; lv.n = PAGE;
      UI.closeSheet(); draw(root, true);
    });
  }

  /* ---------- 新增／編輯面板 ---------- */
  function redraw() { if (lv.root && lv.root.isConnected) draw(lv.root, true); }

  // 待確認的原因：由紀錄本身推得（沒有對應的分類、外幣、方向不符，其餘當成可能重複）
  function pendingNote(t) {
    if (t.s === L.UNCAT || (t.mb && !L.resolveMap(t.mb, L.getState().map))) return '這個 Moneybook 分類還沒對應到細項';
    if (t.cur && t.cur !== 'TWD') return '外幣交易，請確認要不要計入';
    if (t.s === '方向不符') return '金額方向和分類不符';
    return '可能和一筆手動新增的紀錄重複';
  }

  function openRecordForm(rec) {
    const edit = !!rec, foreign = edit && !!rec.cur && rec.cur !== 'TWD';
    const grpOf = id => L.GROUPS.find(g => g.id === id);
    const f = { k: edit ? rec.k : 'exp', g: null, s: '' };
    if (edit && rec.k === 'exp' && grpOf(rec.g)) { f.g = rec.g; if (grpOf(rec.g).subs.includes(rec.s)) f.s = rec.s; }
    if (edit && rec.k === 'inc' && L.INCOME_TYPES.includes(rec.s)) f.s = rec.s;
    const accts = [...new Set(L.getState().tx.map(t => t.ac).filter(Boolean))].sort();
    const span = (attr, v, label, on, gc) => `<span ${attr}="${esc(v)}" class="${on ? 'on' : ''}"${gc ? ` style="--gc:${gc}"` : ''} role="button" tabindex="0">${esc(label)}</span>`;
    const catHtml = () => {
      if (f.k === 'x') return '<div class="fld-l">不計入的紀錄不分類，也不會算進收支</div>';
      if (f.k === 'inc') return `<div class="fld-l">收入類型</div><div class="ssel" style="--gc:var(--c-inc)">${L.INCOME_TYPES.map(s => span('data-s', s, s, f.s === s)).join('')}</div>`;
      const g = grpOf(f.g);
      return `<div class="fld-l">大類</div><div class="gsel">${L.GROUPS.map(x => span('data-g', x.id, x.name, f.g === x.id, gvar(x.id))).join('')}</div>`
        + (g ? `<div class="fld-l">細項</div><div class="ssel" style="--gc:${gvar(g.id)}">${g.subs.map(s => span('data-s', s, s, f.s === s)).join('')}</div>` : '');
    };
    const val = (v) => esc(v === undefined || v === null ? '' : v);
    const body = `${edit && rec.rv === 1 ? `<div class="rf-note">${esc(pendingNote(rec))}</div>` : ''}
      <div class="seg seg-wide" id="rf-kind">${Object.keys(KIND_LABEL).map(k => `<button class="seg-btn${f.k === k ? ' active' : ''}" data-v="${k}">${KIND_LABEL[k]}</button>`).join('')}</div>
      <div class="amt-in"><small>金額 (TWD)</small>${foreign ? `<div class="rf-fx">原幣金額：${esc(rec.cur)} ${esc(rec.fa)}</div>` : ''}<input class="input amt-field" id="rf-a" type="number" inputmode="numeric" min="1" step="1" placeholder="${foreign ? '換算成台幣的金額' : '0'}" value="${foreign ? '' : val(edit ? rec.a : '')}"></div>
      <div id="rf-cat">${catHtml()}</div>
      <div class="fld-l">日期</div><input class="input" id="rf-d" type="date" value="${val(edit ? rec.d : U.isoDate())}">
      <div class="fld-l">說明</div><input class="input" id="rf-n" type="text" value="${val(edit ? L.cleanDesc(rec.n) : '')}">
      <div class="fld-l">帳戶</div><input class="input" id="rf-ac" type="text" list="rf-acl" value="${val(edit ? rec.ac : '')}"><datalist id="rf-acl">${accts.map(a => `<option value="${esc(a)}"></option>`).join('')}</datalist>
      <div class="fld-l">備註（選填）</div><input class="input" id="rf-m" type="text" value="${val(edit ? rec.memo : '')}">`;
    const foot = `${edit ? '<button class="btn btn-danger" id="rf-del">刪除</button>' : ''}<button class="btn btn-ghost" id="rf-cancel">取消</button><button class="btn btn-primary" id="rf-save">儲存</button>`;
    const ov = UI.openSheet(edit ? '編輯紀錄' : '新增紀錄', body, foot);
    const cat = ov.querySelector('#rf-cat');
    // 說明沒改就不覆寫：n 存的是原文（含卡號尾碼），顯示的是清理後的版本
    const origClean = edit ? L.cleanDesc(rec.n) : '';

    const bindCat = () => {
      cat.querySelectorAll('[data-g]').forEach(el => el.addEventListener('click', () => {
        if (f.g !== el.dataset.g) { f.g = el.dataset.g; f.s = ''; }
        cat.innerHTML = catHtml(); bindCat();
      }));
      cat.querySelectorAll('[data-s]').forEach(el => el.addEventListener('click', () => { f.s = el.dataset.s; cat.innerHTML = catHtml(); bindCat(); }));
    };
    bindCat();
    ov.querySelectorAll('#rf-kind .seg-btn').forEach(b => b.addEventListener('click', () => {
      f.k = b.dataset.v; f.s = f.k === 'exp' && grpOf(f.g) && grpOf(f.g).subs.includes(f.s) ? f.s : '';
      ov.querySelectorAll('#rf-kind .seg-btn').forEach(x => x.classList.toggle('active', x === b));
      cat.innerHTML = catHtml(); bindCat();
    }));
    ov.querySelector('#rf-cancel').addEventListener('click', UI.closeSheet);
    const err = m => UI.toast(m, 'error');

    ov.querySelector('#rf-save').addEventListener('click', () => {
      const raw = ov.querySelector('#rf-a').value.trim(), a = raw === '' ? null : Number(raw);
      const d = ov.querySelector('#rf-d').value;
      const needA = !(foreign && f.k === 'x');
      if ((needA || raw !== '') && !(a !== null && Number.isInteger(a) && a > 0)) return err(foreign ? '請填換算成台幣的金額（正整數）' : '金額要是大於 0 的整數');
      if (f.k === 'exp' && (!f.g || !f.s)) return err('請選大類和細項');
      if (f.k === 'inc' && !f.s) return err('請選收入類型');
      if (!d) return err('請選日期');
      const n0 = ov.querySelector('#rf-n').value.trim(), ac = ov.querySelector('#rf-ac').value.trim(), memo = ov.querySelector('#rf-m').value.trim();
      const g = f.k === 'exp' ? f.g : null, s = f.k === 'x' ? '已排除' : f.s;
      if (!edit) {
        const r = L.addManual({ d, a, k: f.k, g, s, n: n0, ac, memo: memo || undefined });
        if (!r) return err('儲存失敗');
        UI.closeSheet(); UI.toast('已新增', 'success'); redraw();
        return;
      }
      const patch = { d, n: n0 === origClean ? rec.n : n0, ac, rv: 0 };
      if (a !== null) patch.a = a;
      if (memo || rec.memo !== undefined) patch.memo = memo;
      // 只有種類或細項真的改了才帶 k/g/s：沒動過的匯入紀錄要維持 by:'map'，之後仍跟著對應表走
      const changed = f.k !== rec.k || (f.k === 'exp' && (g !== (rec.g || null) || s !== rec.s)) || (f.k === 'inc' && s !== rec.s);
      if (changed) { patch.k = f.k; patch.g = g; patch.s = s; }
      if (!L.updateRecord(rec.id, patch)) return err('儲存失敗');
      UI.closeSheet(); UI.toast('已儲存', 'success'); redraw();
    });
    const del = ov.querySelector('#rf-del');
    if (del) del.addEventListener('click', () => {
      // 匯入的紀錄只改成不計入（保留雜湊），否則下次重匯又會跑回來
      const imported = rec.src === 'mb';
      UI.confirmDialog(imported ? '這筆是從 Moneybook 匯入的，刪除後會改成「不計入」保留下來，之後重新匯入才不會又跑出來。確定嗎？' : '要刪除這筆紀錄嗎？刪除後無法復原。', () => {
        if (!L.deleteRecord(rec.id)) return UI.toast('刪除失敗', 'error');
        UI.toast(imported ? '已改成不計入' : '已刪除', 'success'); redraw();
      }, '刪除');
    });
  }

  function openAddMenu() {
    V().openChooser('記帳', [{ v: 'new', label: '新增紀錄' }, { v: 'imp', label: '匯入 Moneybook 明細' }], null, v => {
      if (v === 'new') openRecordForm(null);
      else openImport();
    });
  }
  /* ---------- 匯入 Moneybook、分類對應表 ---------- */
  // 預覽開著時才留檔案文字（重算預覽用）；離開頁面就丟掉
  const imp = { files: [], preview: null };
  const clearImp = () => { imp.files = []; imp.preview = null; };
  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);
  const slashDate = d => String(d || '').replace(/-/g, '/');

  function targetInfo(t) {
    if (!t) return { label: '還沒對應', color: 'var(--accent)', none: true };
    if (t.k === 'x') return { label: '不計入', color: 'var(--chev)' };
    if (t.k === 'inc') return { label: '收入 › ' + t.s, color: 'var(--c-inc)' };
    return { label: groupInfo(t.g).name + ' › ' + t.s, color: groupInfo(t.g).color };
  }

  // 一列：Moneybook 分類、筆數與金額、目前對應；整個選擇鈕可點
  function mapRowHtml(mb, n, totalHtml, target, custom) {
    const ti = targetInfo(target);
    const sub = `${n} 筆${totalHtml ? ' · ' + totalHtml : ''}`;
    const tag = ti.none ? '<span class="map-tag">還沒對應</span>' : custom ? '<span class="map-tag cus">已自訂</span>' : '';
    return `<div class="map-row" data-mb="${esc(mb)}" style="--gc:${ti.color}"><div class="map-l"><b>${esc(mb)}</b><small>${sub}</small></div>${tag}<span class="map-arrow">→</span><button class="imp-sel" data-pick="${esc(mb)}">${ti.none ? '選擇對應' : esc(ti.label)} ▾</button></div>`;
  }
  const namesHtml = list => list.map(c => `<span class="map-nm" data-pick="${esc(c.mb)}" role="button" tabindex="0">${esc(c.mb)}</span>`).join('、');

  function previewHtml() {
    const p = imp.preview, st = L.getState();
    let html = topbar('‹ 記帳', '匯入 Moneybook', '');
    html += p.files.map(f => `<div class="card"><div class="imp-name">${esc(f.name)}</div><div class="mut" style="font-size:12px;margin-top:2px">${slashDate(f.from)} – ${slashDate(f.to)}</div></div>`).join('');
    html += p.errors.map(e => `<div class="card"><div class="imp-name">${esc(e.name)}</div><div style="font-size:12.5px;margin-top:2px;color:var(--gain)">不是 Moneybook 的明細檔</div></div>`).join('');
    html += `<div class="card banner"><div class="bc"><div class="k">支出</div><div class="v">${p.counts.exp} 筆</div></div><div class="bc"><div class="k">收入</div><div class="v">${p.counts.inc} 筆</div></div><div class="bc"><div class="k">不計入</div><div class="v">${p.counts.x} 筆</div></div></div>`;
    const notes = [];
    if (p.skipped > 0) notes.push(`已匯入過而跳過 ${p.skipped} 筆`);
    if (p.bad > 0) notes.push(`格式有問題而略過 ${p.bad} 筆`);
    if (notes.length) html += `<div class="scope-line">${notes.join('・')}</div>`;
    const top = p.cats.filter(c => !c.mapped || c.k === 'exp');
    const inc = p.cats.filter(c => c.mapped && c.k === 'inc'), xs = p.cats.filter(c => c.mapped && c.k === 'x');
    if (top.length) html += `<div class="card pad0"><div class="list-h"><span>Moneybook 分類 → Dives 細項</span><span>點一列可改</span></div>${top.map(c => mapRowHtml(c.mb, c.n, `<span class="pv">${fmt(c.total)}</span>`, L.resolveMap(c.mb, st.map), hasOwn(st.map, c.mb))).join('')}</div>`;
    // 不照對應表走的列：你在 Moneybook 已排除的、外幣、金額方向和分類不符的
    const ex = p.excl || {}, exN = (ex.flagged || 0) + (ex.foreign || 0) + (ex.mismatch || 0);
    const exParts = [ex.flagged ? `你在 Moneybook 已排除的 ${ex.flagged} 筆` : '', ex.foreign ? `外幣 ${ex.foreign} 筆（待確認）` : '', ex.mismatch ? `金額方向不符 ${ex.mismatch} 筆（待確認）` : ''].filter(Boolean);
    if (inc.length || xs.length || exN) {
      const cnt = a => a.reduce((s, c) => s + c.n, 0);
      html += `<div class="card pad0">${inc.length ? `<div class="map-row"><div class="map-l"><b>收入</b><small>${cnt(inc)} 筆</small></div><span class="map-t">${namesHtml(inc)}</span></div>` : ''}${xs.length || exN ? `<div class="map-row"><div class="map-l"><b>不計入</b><small>${cnt(xs) + exN} 筆</small></div><span class="map-t">${[xs.length ? namesHtml(xs) : '', ...exParts].filter(Boolean).join('；')}</span></div>` : ''}</div>`;
    }
    html += `<div class="hint" style="margin-top:0">完全照 Moneybook 的分類來分，不看說明文字、也不猜。對應改了之後，會套用到所有沒有手動改過的紀錄。</div>`;
    html += `<div class="imp-foot"><button class="btn btn-ghost" id="imp-cancel">取消</button><button class="btn btn-primary" id="imp-go"${p.add.length ? '' : ' disabled'}>匯入</button></div>`;
    return html;
  }

  function mappingPageHtml() {
    const st = L.getState(), cnt = {};
    st.tx.forEach(t => { if (t.mb) cnt[t.mb] = (cnt[t.mb] || 0) + 1; });
    const keys = [...new Set([...Object.keys(L.DEFAULT_MAP), ...Object.keys(st.map || {}), ...Object.keys(cnt)])];
    const rows = keys.map(mb => ({ mb, n: cnt[mb] || 0, t: L.resolveMap(mb, st.map), custom: hasOwn(st.map, mb) }))
      .sort((a, b) => Number(!!a.t) - Number(!!b.t) || b.n - a.n || (a.mb < b.mb ? -1 : 1));
    return topbar('‹ 記帳', '分類對應', '') + `<div class="card pad0"><div class="list-h"><span>Moneybook 分類 → Dives 細項</span><span>點一列可改</span></div>${rows.map(r => mapRowHtml(r.mb, r.n, '', r.t, r.custom)).join('')}</div>`
      + `<div class="hint" style="margin-top:0">完全照 Moneybook 的分類來分。改了對應，會套用到所有沒有手動改過的紀錄。</div>`;
  }

  // 選擇面板：四大類細項、收入類型、不計入、還原預設
  function openMapPicker(mb, onDone) {
    const st = L.getState(), cur = L.resolveMap(mb, st.map);
    const sp = (attrs, label, on, gc) => `<span ${attrs} class="${on ? 'on' : ''}" style="--gc:${gc}" role="button" tabindex="0">${esc(label)}</span>`;
    const body = `<div>${L.GROUPS.map(g => `<div class="fld-l" style="margin-top:${g === L.GROUPS[0] ? 0 : 14}px">${esc(g.name)}</div><div class="ssel">${g.subs.map(s => sp(`data-k="exp" data-g="${g.id}" data-s="${esc(s)}"`, s, cur && cur.k === 'exp' && cur.g === g.id && cur.s === s, gvar(g.id))).join('')}</div>`).join('')}
      <div class="fld-l">收入</div><div class="ssel">${L.INCOME_TYPES.map(s => sp(`data-k="inc" data-s="${esc(s)}"`, s, cur && cur.k === 'inc' && cur.s === s, 'var(--c-inc)')).join('')}</div>
      <div class="fld-l">其他</div><div class="ssel">${sp('data-k="x"', '不計入', cur && cur.k === 'x', 'var(--chev)')}</div></div>`;
    const foot = hasOwn(st.map, mb) ? '<button class="btn btn-ghost" id="mp-reset">還原預設</button>' : '';
    const ov = UI.openSheet('「' + esc(mb) + '」對應到', body, foot);
    const done = (target) => {
      const r = L.setMapping(mb, target);
      UI.closeSheet();
      if (!r || !r.ok) return UI.toast('儲存失敗', 'error');
      onDone();
    };
    ov.querySelectorAll('.ssel span').forEach(el => el.addEventListener('click', () => {
      const d = el.dataset;
      done(d.k === 'x' ? { k: 'x' } : d.k === 'inc' ? { k: 'inc', s: d.s } : { k: 'exp', g: d.g, s: d.s });
    }));
    const rs = ov.querySelector('#mp-reset');
    if (rs) rs.addEventListener('click', () => done(null));
  }

  // 對應改了就立刻重算預覽（commitImport 只收最新一次 previewImport 回傳的物件）
  function recompute() { imp.preview = L.previewImport(imp.files); }

  function bindSubPage(root) {
    const back = root.querySelector('[data-act="back"]');
    if (back) back.addEventListener('click', () => { clearImp(); lv.page = null; draw(root, false); });
    root.querySelectorAll('[data-pick]').forEach(el => el.addEventListener('click', () => openMapPicker(el.dataset.pick, () => {
      if (lv.page && lv.page.type === 'import') recompute();
      draw(root, true);
    })));
    const cancel = root.querySelector('#imp-cancel');
    if (cancel) cancel.addEventListener('click', () => { clearImp(); lv.page = null; draw(root, false); });
    const go = root.querySelector('#imp-go');
    if (go) go.addEventListener('click', () => {
      if (!imp.preview) return;
      const r = L.commitImport(imp.preview);
      if (!r.ok) return UI.toast('匯入失敗，資料沒有變動', 'error');
      UI.toast('已匯入 ' + r.added + ' 筆', 'success');
      clearImp(); lv.page = null; lv.tab = 'overview'; lv.year = null; lv.n = PAGE;
      draw(root, false);
    });
  }

  // 問 zip 密碼的面板。密碼只留在這個函式的區域變數，解完就丟；回傳 Promise<Uint8Array|null>（取消 → null）
  function askZipBytes(zip, name) {
    return new Promise(resolve => {
      const body = '<input class="input" id="zp-pw" type="password" autocomplete="off" placeholder="密碼">'
        + '<div class="hint" id="zp-err" style="color:var(--accent);margin-top:8px;display:none">密碼不對</div>'
        + '<div class="hint" style="margin-top:8px">Moneybook 匯出檔的密碼。只在這次解壓縮使用，不會儲存。</div>';
      const ov = UI.openSheet('輸入壓縮檔密碼', body,
        '<button class="btn btn-ghost" id="zp-cancel">取消</button><button class="btn btn-primary" id="zp-go">解開</button>');
      const pw = ov.querySelector('#zp-pw'), err = ov.querySelector('#zp-err');
      let busy = false, settled = false;
      const finish = v => { if (settled) return; settled = true; pw.value = ''; UI.closeSheet(); resolve(v); };
      const go = async () => {
        if (busy) return;
        busy = true;
        try {
          finish(await App.ZipAes.extract(zip, name, pw.value));
        } catch (e) {
          busy = false;
          if (e && e.message === 'bad-password') { err.style.display = ''; pw.select(); pw.focus(); return; }
          UI.toast('不支援這種壓縮檔格式', 'error'); finish(null);
        }
      };
      ov.querySelector('#zp-go').addEventListener('click', go);
      ov.querySelector('#zp-cancel').addEventListener('click', () => finish(null));
      ov.querySelector('.sheet-close').addEventListener('click', () => finish(null));
      ov.addEventListener('click', e => { if (e.target === ov) finish(null); });
      pw.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
      setTimeout(() => pw.focus(), 50);
    });
  }

  // 一個 zip → 裡面所有「明細」CSV 的 { name, text }；取消或失敗回 []
  async function readZip(f) {
    let zip = new Uint8Array(await f.arrayBuffer());
    const out = [];
    try {
      let ents;
      try { ents = App.ZipAes.list(zip).filter(e => e.name.indexOf('明細') >= 0 && /\.csv$/i.test(e.name)); }
      catch (e) { UI.toast('不支援這種壓縮檔格式', 'error'); return out; }
      if (!ents.length) { UI.toast('壓縮檔裡找不到明細檔', 'error'); return out; }
      for (const e of ents) {
        let bytes;
        if (e.encrypted) bytes = await askZipBytes(zip, e.name);
        else { try { bytes = await App.ZipAes.extract(zip, e.name, ''); } catch (x) { UI.toast('不支援這種壓縮檔格式', 'error'); bytes = null; } }
        if (bytes) out.push({ name: e.name, text: new TextDecoder('utf-8').decode(bytes) });
      }
    } finally { zip = null; }
    return out;
  }

  // 選檔 → 讀成文字 → 預覽頁。檔案選擇器一定要在點擊當下開，所以 input 同步建立
  function openImport() {
    const old = document.getElementById('lg-file');
    if (old) old.remove();
    const inp = document.createElement('input');
    inp.type = 'file'; inp.id = 'lg-file'; inp.accept = '.csv,.zip,text/csv,application/zip,application/x-zip-compressed'; inp.multiple = true; inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.addEventListener('change', async () => {
      const picked = [...inp.files];
      inp.remove();
      if (!picked.length) return;
      const read = f => new Promise(res => {
        const fr = new FileReader();
        fr.onload = () => res({ name: f.name, text: String(fr.result || '') });
        fr.onerror = () => res(null);
        fr.readAsText(f, 'UTF-8');
      });
      const isZip = f => /\.zip$/i.test(f.name) || /zip/.test(f.type || '');
      const files = (await Promise.all(picked.filter(f => !isZip(f)).map(read))).filter(Boolean);
      for (const f of picked.filter(isZip)) {
        try { files.push(...await readZip(f)); } catch (e) { UI.toast('讀不到檔案', 'error'); }
      }
      if (!files.length) { if (!picked.some(isZip)) UI.toast('讀不到檔案', 'error'); return; }
      imp.files = files; recompute();
      lv.page = { type: 'import' };
      if (lv.root && lv.root.isConnected) draw(lv.root, false);
    });
    inp.click();
  }

  function openMapping() {
    lv.page = { type: 'mapping' };
    if (lv.root && lv.root.isConnected) draw(lv.root, false);
  }

  /* ---------- 設定 › 記帳 ---------- */
  function settingsPage(root, onBack) {
    const st = L.getState(), cov = L.coverage(st);
    const ymd = t => { const d = new Date(t); return d.getFullYear() + '/' + pad2(d.getMonth() + 1) + '/' + pad2(d.getDate()); };
    const row = (id, label) => `<button class="s-row" id="${id}"><span class="s-label">${label}</span><span class="s-chev">›</span></button>`;
    const info = (label, val) => `<div class="s-row s-info"><span class="s-label">${label}</span>${val ? `<span class="s-val">${val}</span>` : ''}</div>`;
    const imps = (st.imports || []).slice().sort((a, b) => b.at - a.at);
    let status = `記帳資料：${st.tx.length} 筆${cov.through ? '，涵蓋到 ' + slashDate(cov.through) : ''}`;
    let html = `<div class="gd-head"><button class="gd-back" aria-label="返回">‹</button><div class="gd-title">記帳</div><div class="gd-actions"></div></div>
      <div class="s-list">${row('lgs-import', '匯入 Moneybook 明細')}${row('lgs-map', '分類對應表')}</div>
      <div class="s-head">匯入紀錄</div>
      <div class="s-list">${imps.length ? imps.map(m => `<div class="s-row s-info"><span class="s-label" style="min-width:0"><span style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(m.file)}</span><small class="mut">${ymd(m.at)}</small></span><span class="s-val">新增 ${m.added}・跳過 ${m.skipped}</span></div>`).join('') : info('還沒有匯入紀錄', '')}</div>
      <div class="s-head">狀態</div>
      <div class="s-list">${info(status, '')}`;
    if (App.Sync && App.Sync.enabled()) html += info(App.Sync.docStatus('ledger').dirty ? '有變更尚未同步' : '已同步', '');
    html += `</div><div class="s-list" style="margin-top:16px"><button class="s-row s-danger" id="lgs-clear"><span class="s-label">清除全部記帳資料</span></button></div><div style="height:16px"></div>`;
    root.innerHTML = `<div class="page-full">${html}</div>`;
    V().maskAmounts(root);
    root.querySelector('.gd-back').addEventListener('click', onBack);
    root.querySelector('#lgs-import').addEventListener('click', () => { V().resetSettingsNav(); App.switchTab('ledger'); openImport(); });
    root.querySelector('#lgs-map').addEventListener('click', () => { V().resetSettingsNav(); App.switchTab('ledger'); openMapping(); });
    root.querySelector('#lgs-clear').addEventListener('click', () => {
      UI.confirmDialog('要清除全部記帳資料嗎？紀錄、分類對應、匯入紀錄都會被刪除。', () => {
        UI.confirmDialog('再確認一次：清除後無法復原，確定要刪除全部記帳資料嗎？', () => {
          if (!L.clearAll()) return UI.toast('清除失敗', 'error');
          clearImp(); lv.page = null; lv.year = null;
          UI.toast('已清除全部記帳資料', 'success');
          settingsPage(root, onBack);
        }, '全部清除');
      }, '繼續');
    });
  }

  /* ---------- 繪製與事件 ---------- */
  function draw(root, keep) {
    const old = root.querySelector('.page-full'), top = keep && old ? old.scrollTop : 0;
    const state = L.getState(), cov = L.coverage(state);
    // 匯入預覽與對應表不需要已有資料，也不放 ＋
    if (lv.page && (lv.page.type === 'mapping' || (lv.page.type === 'import' && imp.preview))) {
      const old2 = root.querySelector('.page-full'), top2 = keep && old2 ? old2.scrollTop : 0;
      root.innerHTML = `<div class="page"><div class="page-full">${lv.page.type === 'import' ? previewHtml() : mappingPageHtml()}</div></div>`;
      if (top2) root.querySelector('.page-full').scrollTop = top2;
      bindSubPage(root);
      V().maskAmounts(root);
      return;
    }
    if (lv.page && lv.page.type === 'import') lv.page = null;   // 預覽已丟掉（例如切分頁後回來）
    if (!state.tx.length || !cov.through) {
      root.innerHTML = `<div class="page"><div class="page-full"><div class="empty" style="padding:48px 16px">還沒有記帳資料<br><span style="font-size:13px">按右下角的 ＋ 新增，或直接匯入 Moneybook 明細</span><div style="margin-top:16px"><button class="btn btn-primary" id="lg-imp">匯入 Moneybook 明細</button></div></div></div>${V().fabHtml('lg-add', '新增')}</div>`;
      const ib = root.querySelector('#lg-imp');
      if (ib) ib.addEventListener('click', openImport);
      bindCommon(root);
      return;
    }
    const m = model();
    lv.year = m.sel;
    const page = lv.page;
    const body = page && (page.type === 'group' || page.type === 'sub') ? scopePageHtml(m) : overviewHtml(m);
    const fab = !page ? V().fabHtml('lg-add', '新增') : '';   // 內頁不放 ＋
    root.innerHTML = `<div class="page"><div class="page-full">${body}</div>${fab}</div>`;
    const full = root.querySelector('.page-full');
    if (top) full.scrollTop = top;

    drawCharts(root, m);
    const more = root.querySelector('#lg-more');
    if (more && !root.querySelector('#lg-res')) more.addEventListener('click', () => { lv.n += PAGE; draw(root, true); });
    bind(root);
    bindCommon(root);
    bindRes(root);
    V().maskAmounts(root);
  }

  // ＋ 鈕、搜尋框、漏斗、每一列的點擊（開編輯面板）
  function bindCommon(root) {
    const add = root.querySelector('#lg-add');
    if (add) add.addEventListener('click', openAddMenu);
    const fn = root.querySelector('#lg-funnel');
    if (fn) fn.addEventListener('click', () => openFilter(root));
    const q = root.querySelector('#lg-search');
    if (q) q.addEventListener('input', () => { lv.q = q.value; lv.n = PAGE; refreshRes(root); });
    root.addEventListener('click', onRowClick);
  }
  function onRowClick(e) {
    const row = e.target.closest && e.target.closest('.tx-row[data-rid]');
    if (!row) return;
    const rec = L.getState().tx.find(r => r.id === row.dataset.rid);
    if (rec) openRecordForm(rec);
  }

  function bind(root) {
    V().bindRefresh(root);
    const eye = root.querySelector('#lg-eye');
    if (eye) eye.addEventListener('click', () => { S.setPrivacy(!S.getPrivacy()); draw(root, true); });
    root.querySelectorAll('[data-act]').forEach(el => el.addEventListener('click', () => {
      const a = el.dataset.act, d = el.dataset;
      let keep = false;
      if (a === 'yr') {
        const all = recYears(L.getState().tx), i = all.indexOf(lv.year) + +d.d;
        if (i < 0 || i >= all.length) return;
        lv.year = all[i]; lv.n = PAGE; keep = true;
      }
      else if (a === 'tab') { lv.tab = d.v; lv.n = PAGE; if (d.v === 'overview') lv.onlyPending = false; }
      else if (a === 'pending') { lv.tab = 'list'; lv.onlyPending = true; lv.n = PAGE; }
      else if (a === 'open') { lv.open = lv.open === d.g ? null : d.g; keep = true; }
      else if (a === 'grp') { lv.page = { type: 'group', g: d.g }; lv.n = PAGE; }
      else if (a === 'sub') { lv.page = { type: 'sub', g: d.g, s: d.s }; lv.n = PAGE; }
      else if (a === 'ymode') { lv.ymode = d.v; keep = true; }
      else if (a === 'back') { lv.page = lv.page && lv.page.type === 'sub' ? { type: 'group', g: lv.page.g } : null; lv.n = PAGE; }
      else return;
      draw(root, keep);
    }));
  }

  function render(root) {
    if (lv.root && lv.root !== root) lv.root.removeEventListener('click', onRowClick);
    lv.root = root;
    draw(root, false);
  }

  return { render, reset, openRecordForm, openImport, openMapping, settingsPage };
})();

