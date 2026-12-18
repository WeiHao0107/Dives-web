/* =========================================================================
 * views-ledger.js — 記帳分頁：首頁、年度頁、大類內頁、細項內頁、明細、編輯、匯入
 * 資料與運算一律來自 App.Ledger；版面照樣稿畫面 1、2
 * 設計：docs/superpowers/specs/2026-12-10-ledger-design.md §9、§16（年度檢視）
 * ======================================================================= */
window.App = window.App || {};

App.ViewsLedger = (function () {
  const L = App.Ledger, U = App.Util, UI = App.UI, S = App.Store;
  const V = () => App.Views;
  const esc = U.esc;
  const fmt = v => U.fmtWhole(v);
  const wanStr = v => {
    const a = Math.abs(v);
    if (a < 50) return '0';
    return (v < 0 ? '−' : '') + (a / 10000).toLocaleString('en-US', {
      minimumFractionDigits: a >= 10000000 ? 0 : 1, maximumFractionDigits: a >= 10000000 ? 0 : 1,
    }) + '萬';
  };
  const pad2 = n => String(n).padStart(2, '0');
  const NONE = 'none';
  // 磚塊上的兩字短標（樣稿同款；沒列的取前兩字）
  const SHORT = { 水電通訊: '水電', 家用與個人: '家用', 醫療保健: '醫療', 稅金與規費: '稅費', 現金消費: '現金', '3C 與家電': '3C', 學習與興趣: '學習' };

  // 畫面狀態；切到別的分頁再回來時由 reset 清掉
  const PAGE = 300;   // 明細一次畫這麼多列，「顯示更多」每次再加這麼多，免得一次塞幾千個節點
  const lv = { tab: 'overview', year: null, sort: 'date', page: null, onlyPending: false,
    q: '', fg: '', hideX: false, fac: '', root: null, n: PAGE, month: null, mcats: null, micats: null, mkind: 'exp', fs: '',
    lkind: 'exp', lview: 'items' };   // 明細頁：lkind 選收入或支出；lview 分類／明細

  function reset() { clearImp(); lv.mkind = 'exp'; lv.page = null; lv.tab = 'overview'; lv.onlyPending = false; lv.q = ''; lv.fg = ''; lv.fs = ''; lv.hideX = false; lv.lkind = 'exp'; lv.lview = 'items'; lv.fac = ''; lv.year = null; lv.sort = 'date'; lv.n = PAGE; lv.month = null; lv.mcats = null; lv.micats = null; }

  function openYear(year) {
    lv.page = { type: 'year' }; lv.year = year; lv.tab = 'overview'; lv.n = PAGE;
    lv.onlyPending = false; lv.q = ''; lv.fg = ''; lv.fs = ''; lv.hideX = false; lv.lkind = 'exp'; lv.lview = 'items'; lv.fac = ''; lv.month = null; lv.mcats = null; lv.micats = null;
  }

  // 大類 id 會進 style 屬性；只有已知值才組成 CSS 變數，其餘（含被竄改的備份資料）一律用未分類色
  const gvar = g => L.GROUPS.some(x => x.id === g) || g === 'excl' ? `var(--g-${g})` : 'var(--chev)';

  function groupInfo(g) {
    if (g === NONE) return { id: NONE, name: L.UNCAT, color: 'var(--chev)' };
    const x = L.GROUPS.find(k => k.id === g);
    return { id: g, name: x ? x.name : g, color: gvar(g) };
  }

  // 總覽的支出圖：必要、非必要後面加「支出」（債務、未分類照原名）
  const spendName = g => groupInfo(g).name + (g === 'need' || g === 'want' ? '支出' : '');
  const segTop = on => `<div class="seg seg-wide">${[['overview', '總覽'], ['list', '明細']].map(([v, t]) => `<button class="seg-btn${on === v ? ' active' : ''}" data-act="tab" data-v="${v}">${t}</button>`).join('')}</div>`;
  const topbar = (back, title, right, act = 'back') => `<div class="topbar"><button class="back" data-act="${act}">${esc(back)}</button><span class="tb-t">${esc(title)}</span><span class="tb-r">${esc(right)}</span></div>`;

  /* ---------- 年度資料 ---------- */
  const arrow = d => d > 0 ? '▲' : d < 0 ? '▼' : '';
  // 百分比或點數的年增；null → 「—」
  const yPct = (v, unit) => v === null || v === undefined ? '<span class="mut">—</span>'
    : `<span style="color:${UI.pnlColor(v)}">${arrow(v) ? arrow(v) + ' ' : ''}${Math.abs(v).toFixed(1)}${unit || '%'}</span>`;
  const yAmt = d => d === null || d === undefined ? '<span class="mut">—</span>' : `<span style="color:${UI.pnlColor(d)}">${arrow(d)} <span class="pv">${wanStr(Math.abs(d))}</span></span>`;

  const recYears = tx => [...new Set(tx.map(t => +t.d.slice(0, 4)))].sort((a, b) => a - b);

  // 往年全年、最新未完年度取完整月份；每列各自保留同口徑的比較年。
  function model() {
    const st = L.getState(), cov = L.coverage(st), tx = st.tx;
    const table = L.yearTable(tx, cov), ys = table.map(x => x.year);
    const all = recYears(tx), sel = all.includes(lv.year) || ys.includes(lv.year) ? lv.year : all[all.length - 1];
    const rows = table.map(x => x.s), cmps = table.map(x => x.cmp);
    const C = App.Calc, dn = divName(), lastDay = (y, mth) => `${y}-${pad2(mth)}-${pad2(new Date(Date.UTC(y, mth, 0)).getUTCDate())}`;
    table.forEach(x => {
      // months 是完整月份的個數；資料有缺口時不能拿它當曆月編號。
      const endMonth = x.partial ? Math.max(...Array.from({ length: 12 }, (_, i) => i + 1)
        .filter(month => L.monthComplete(`${x.year}-${pad2(month)}`, cov))) : 12;
      x.endMonth = endMonth;
      [x.s, x.cmp].filter(Boolean).forEach(s => {
        const to = lastDay(s.year, endMonth);
        const div = C && C.dividendsBetween ? C.dividendsBetween(`${s.year}-01-01`, to).total : 0;
        s.inc += div;
        s.byInc = Object.assign({}, s.byInc, { [dn]: (s.byInc[dn] || 0) + div });
      });
    });
    const idx = ys.indexOf(sel), r = idx >= 0 ? rows[idx] : null;
    return { tx, cov, all, sel, ys, rows, cmps, table, idx, r, prev: cmps[idx] || null,
      partial: idx >= 0 && table[idx].partial, endMonth: idx >= 0 ? table[idx].endMonth : 0, n: r ? r.months : 0 };
  }
  const yearOf = (t, y) => +t.d.slice(0, 4) === y;

  const moreHtml = left => `<button class="btn btn-ghost more-btn" id="lg-more" data-more="1">顯示更多</button><div class="scope-line" style="text-align:center">還有 ${left} 筆</div>`;

  /* ---------- 共用外框、首頁與年度頁 ---------- */
  const addHtml = () => '<button class="ref-btn" id="lg-add" aria-label="新增"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round"><path d="M12 5.5v13M5.5 12h13"/></svg></button>';
  const frameHtml = content => `<div class="lg-top">${content || ''}${addHtml()}</div>`;
  const periodLabel = (x, short) => x.s.incomplete ? (short ? '不完整' : '資料不完整') : x.partial ? `1–${x.months}月` : '';
  const yearCell = x => `<span class="lg-year-cell">${x.year}<small>${periodLabel(x, true)}</small></span>`;
  const yearChange = (r, prev) => prev ? L.yoy(r, prev) : { inc: null, exp: null, bal: null };
  const tileHtml = (label, value) => `<div><div class="lg-tile-label">${label}</div><div class="lg-tile-amount"><span class="pv">${wanStr(value)}</span></div></div>`;
  const homeYears = m => [...new Set([...m.ys, ...m.all])].sort((a, b) => a - b);

  function summaryHtml(m) {
    const cell = (v, yy) => `<span class="lg-money"><b><span class="pv">${wanStr(v)}</span></b><small>${yy}</small></span>`;
    const summary = homeYears(m).reverse().map(year => {
      const x = m.table.find(row => row.year === year);
      const attrs = `class="lg-year-row" data-act="year" data-year="${year}"`;
      if (!x) return `<button ${attrs}><span class="lg-year-cell">${year}<small>不完整</small></span>${'<span>—</span>'.repeat(4)}</button>`;
      const r = x.s, bal = r.inc - r.exp, y = yearChange(r, x.cmp);
      return `<button ${attrs}>${yearCell(x)}${cell(r.inc, yPct(y.inc))}${cell(r.exp, yPct(y.exp))}${cell(bal, yAmt(y.bal))}<span>${r.inc ? Math.round(bal / r.inc * 100) + '%' : '—'}</span></button>`;
    }).join('');
    return `<div class="card pad0 lg-table lg-summary"><div class="lg-table-head"><span>年</span><span>收入</span><span>支出</span><span>結餘</span><span>結餘率</span></div><div class="lg-table-body">${summary}</div></div>`;
  }

  function homeHtml(m) {
    const years = homeYears(m), range = years.length === 1 ? years[0] : `${years[0]}–${years[years.length - 1]}`;
    let html = frameHtml(`<span class="lg-title">${range} 累計</span>` + V().eyeBtnHtml('lg-eye') + V().addWithRefreshHtml());
    const inc = m.rows.reduce((sum, r) => sum + r.inc, 0), exp = m.rows.reduce((sum, r) => sum + r.exp, 0);
    html += `<div class="lg-tiles">${tileHtml('累計總收入', inc)}${tileHtml('累計總支出', exp)}${tileHtml('總淨累積', inc - exp)}</div>`;
    html += '<div class="card lg-chart"><div class="card-h"><span class="card-t">每年收入 vs 支出</span></div><div id="ly-chart"></div></div>';
    return html + summaryHtml(m);
  }

  const ALL_CATS = () => [...L.GROUPS.map(g => g.id), NONE];
  // 每月支出的分類鈕：三大類，有未分類金額時多一顆；至少一顆被選
  const visCats = r => ALL_CATS().filter(g => g !== NONE || (r && r.byGroup[NONE] > 0));
  // 收入各段的配色跟每月支出一樣：依序用三大類的顏色，「其他」用未分類的灰（收入卡與每月收入圖共用）
  // 投資的現金股利併進收入的「股息利息」子分類（改名後用新名稱）；那個子分類被刪掉才單獨列「股息」
  function divName() {
    const cat = L.getState().cats.find(c => c.id === 'inc.股息利息');
    return cat ? cat.name : '股息';
  }
  const INC_COLORS = [...L.GROUPS.map(g => gvar(g.id)), 'var(--nw-oth)'];
  const incColor = (x, i) => x.name === '其他' ? 'var(--chev)' : INC_COLORS[Math.min(i, INC_COLORS.length - 1)];
  const pctStr = (v, total) => { const p = total ? Math.round(v / total * 100) : 0; return (p === 0 && v > 0 ? '<1' : p) + '%'; };

  // 收入：占比不到 2% 的類型（與本來就叫「其他」的）併成最後一段「其他」；股息利息再小也單獨列
  function incomeItems(r) {
    const dn = divName();
    const all = [...new Set([...L.INCOME_TYPES, dn])].map(t => ({ name: t, value: r.byInc[t] || 0 })).filter(x => x.value > 0).sort((a, b) => b.value - a.value);
    const total = all.reduce((a, x) => a + x.value, 0);
    const big = all.filter(x => x.name !== '其他' && (x.name === dn || x.value / total >= 0.02));
    const rest = all.filter(x => !big.includes(x)).reduce((a, x) => a + x.value, 0);
    if (rest >= 500) big.push({ name: '其他', value: rest });
    return { items: big, total };
  }
  function incomeCardHtml(r) {
    const { items, total } = incomeItems(r);
    if (!items.length) return '';
    const color = i => incColor(items[i], i);
    const bar = items.map((x, i) => `<span style="flex:${x.value};background:${color(i)}"></span>`).join('');
    const legend = items.map((x, i) => `<span class="lg-leg"><i style="background:${color(i)}"></i>${esc(x.name)} <span class="pv">${wanStr(x.value)}</span> ${pctStr(x.value, total)}</span>`).join('');
    return `<div class="card lg-incbar"><div class="card-h"><span class="card-t">收入</span></div><div class="lg-incbar-bar">${bar}</div><div class="lg-incbar-leg">${legend}</div></div>`;
  }

  function pieCardHtml(r) {
    const groups = L.GROUPS.map(g => g.id);
    if (r.byGroup[NONE] > 0) groups.push(NONE);
    const items = groups.map(g => ({ ...groupInfo(g), name: spendName(g), value: r.byGroup[g] || 0 }));
    const donut = App.Charts && App.Charts.donutSvg ? App.Charts.donutSvg(items.map(x => ({ value: x.value, color: x.color })), { size: 104, width: 16, gap: 2 }) : '';
    const rows = items.map(x => `<button class="lg-pie-row" data-act="grp" data-g="${x.id}" style="--gc:${x.color}"><i></i><b>${esc(x.name)}</b><small>${pctStr(x.value, r.exp)}</small><span class="pv">${wanStr(x.value)}</span></button>`).join('');
    return `<div class="card lg-pie"><div class="lg-donut">${donut}<div class="lg-donut-c"><small>支出</small><b><span class="pv">${wanStr(r.exp)}</span></b></div></div><div class="lg-pie-leg">${rows}</div></div>`;
  }

  // 每月圖的系列：支出＝大類（可複選）；收入＝收入卡的那幾段。至少一個被選
  function monthSeries(m) {
    const inc = lv.mkind === 'inc';
    const all = inc ? incomeItems(m.r).items.map((x, i) => ({ id: x.name, name: x.name, color: incColor(x, i) }))
      : visCats(m.r).map(g => ({ id: g, name: spendName(g), color: groupInfo(g).color }));
    const sel = inc ? lv.micats : lv.mcats, on = all.filter(x => !sel || sel.includes(x.id));
    return { inc, all, on: on.length ? on : all };
  }
  // 每月支出／收入：12 個月，只有「算進這一年」的月份有資料
  function monthData(m) {
    const sr = monthSeries(m), C = App.Calc, dn = divName(), named = sr.all.map(x => x.id).filter(id => id !== '其他');
    let total = 0;
    const months = Array.from({ length: 12 }, (_, i) => {
      const ym = `${m.sel}-${pad2(i + 1)}`, label = String(i + 1);
      if (i + 1 > m.endMonth || !L.monthComplete(ym, m.cov)) return { ym, label, values: null };
      const sum = L.monthSummary(m.tx, ym);
      let by = sum.byGroup;
      if (sr.inc) {
        // 股息取自投資的現金股利；沒有單獨成段的類型都算進「其他」
        by = Object.assign({}, sum.byInc);
        const end = `${ym}-${pad2(new Date(Date.UTC(m.sel, i + 1, 0)).getUTCDate())}`;
        const div = C && C.dividendsBetween ? C.dividendsBetween(`${ym}-01`, end).total : 0;
        if (div) by[dn] = (by[dn] || 0) + div;
        const all = Object.keys(by).reduce((a, k) => a + by[k], 0);
        by['其他'] = all - named.reduce((a, id) => a + (by[id] || 0), 0);
      }
      const values = sr.on.map(x => by[x.id] || 0);
      total += values.reduce((a, b) => a + b, 0);
      return { ym, label, values };
    });
    // 月均：只算有資料（算進這一年）的月份
    const n = months.filter(x => x.values).length;
    return { sr, months, total, avg: n ? total / n : 0 };
  }
  function monthsCardHtml(m) {
    const { sr, total, avg } = monthData(m);
    const chips = sr.all.map(x => `<button class="chip${sr.on.includes(x) ? ' active' : ''}" data-act="mcat" data-g="${esc(x.id)}" style="--gc:${x.color}"><i class="dot"></i>${esc(x.name)}</button>`).join('');
    const kind = `<span class="seg lg-mkind">${[['exp', '每月支出'], ['inc', '每月收入']].map(([v, t]) => `<button class="seg-btn${(sr.inc ? 'inc' : 'exp') === v ? ' active' : ''}" data-act="mkind" data-v="${v}">${t}</button>`).join('')}</span>`;
    return `<div class="card lg-months"><div class="card-h">${kind}<span class="lg-mtotal">月均 <span class="pv">${wanStr(avg)}</span> · 合計 <span class="pv">${wanStr(total)}</span></span></div><div class="lg-mcats">${chips}</div><div id="lg-mchart"></div></div>`;
  }

  function yearPageHtml(m) {
    let html = topbar('‹ 記帳', `${m.sel} 年`, m.r ? periodLabel(m.table[m.idx], false) : '資料不完整', 'home');
    html += frameHtml(segTop(lv.tab));
    if (lv.tab === 'list') return html + listHtml();
    if (!m.r) return html + '<div class="card empty">這一年的資料不滿一個完整的月份</div>';
    const r = m.r, bal = r.inc - r.exp;
    html += `<div class="lg-tiles">${tileHtml('收入', r.inc)}${tileHtml('支出', r.exp)}${tileHtml('結餘' + (r.inc ? ' ' + Math.round(bal / r.inc * 100) + '%' : ''), bal)}</div>`;
    return html + incomeCardHtml(r) + pieCardHtml(r) + monthsCardHtml(m);
  }

  /* ---------- 大類內頁／細項內頁（同一個版型） ---------- */
  const scopeVal = (s, page) => !s ? 0 : page.type === 'sub' ? (s.bySub[page.g + '|' + page.s] || 0) : (s.byGroup[page.g] || 0);

  // 一個畫面：金額＋占比 → 每年長條圖 → 細項表（只有它內部捲動）→ 帶條件跳到明細的按鈕
  function scopePageHtml(m) {
    const page = lv.page, gi = groupInfo(page.g), isSub = page.type === 'sub';
    const title = isSub ? page.s : gi.name;
    let html = topbar(isSub ? `‹ ${gi.name}` : `‹ ${m.sel} 年`, title, m.sel + ' 年');
    if (m.r) {
      const v = scopeVal(m.r, page);
      html += `<div class="lg-scope-hero"><span class="nw-num"><span class="pv">${fmt(v)}</span></span><span class="pill">占${m.partial ? '同期' : '全年'} ${m.r.exp ? Math.round(v / m.r.exp * 100) : 0}%</span></div>
        <div class="card lg-scope-chart"><div class="card-h"><span class="card-t">${esc(title)}・每年</span></div><div id="ly-chart"></div></div>`;
      if (!isSub) {
        const rows = Object.keys(m.r.bySub).filter(k => k.startsWith(page.g + '|')).map(k => [k.slice(page.g.length + 1), m.r.bySub[k]]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
        const mx = Math.max(...rows.map(x => x[1]), 1);
        html += `<div class="card pad0 lg-subs" style="--gc:${gi.color}"><div class="list-h"><span>細項</span><span>${rows.length} 項</span></div><div class="lg-subs-body">${rows.map(([s, a]) => `<div class="sub2" data-act="sub" data-g="${page.g}" data-s="${esc(s)}"><div class="sub2-l"><b>${esc(s)}</b></div><span class="sub-bar"><i style="width:${(a / mx * 100).toFixed(1)}%"></i></span><div class="sub2-r"><b><span class="pv">${fmt(a)}</span></b><small>${v ? Math.round(a / v * 100) : 0}%</small></div><span class="chev">›</span></div>`).join('') || '<div class="tx-row mut">沒有紀錄</div>'}</div></div>`;
      }
    }
    const count = m.tx.filter(t => !t.split && t.k === 'exp' && yearOf(t, m.sel) && (t.g || NONE) === page.g && (!isSub || t.s === page.s)).length;
    return html + `<button class="btn btn-ghost lg-tolist" data-act="tolist">看 ${m.sel} 年明細（${count} 筆）›</button>`;
  }

  // 圖：首頁＝每年收入 vs 支出；大類／細項內頁＝這個範圍每年一根
  function drawCharts(root, m) {
    if (!App.Charts) return;
    const mel = root.querySelector('#lg-mchart');
    if (mel && App.Charts.stackedMonths && m.r) {
      const d = monthData(m);
      App.Charts.stackedMonths(mel, { months: d.months, colors: d.sr.on.map(x => x.color), allOn: true, totals: true, avg: d.avg, avgLabel: true, width: mel.clientWidth, height: Math.max(120, mel.clientHeight),
        onPick: ym => { const x = d.months.find(k => k.ym === ym); if (!x || !x.values) return; lv.tab = 'list'; lv.month = ym.slice(5, 7); lv.n = PAGE; draw(root, false); } });
    }
    const el = root.querySelector('#ly-chart');
    if (!el) return;
    if (!lv.page) {
      if (!App.Charts.yearPairs) return;
      const years = m.ys.map((y, i) => ({ year: y, label: String(y), inc: m.rows[i].inc, exp: m.rows[i].exp }));
      App.Charts.yearPairs(el, { years, allOn: true, onPick: y => { openYear(y); draw(root, false); }, width: el.clientWidth, height: Math.max(120, el.clientHeight - 22) });
    } else if (m.r && App.Charts.yearBars) {
      const page = lv.page;
      const years = m.ys.map((y, i) => ({ year: y, label: String(y), value: scopeVal(m.rows[i], page) }));
      App.Charts.yearBars(el, { years, color: groupInfo(page.g).color, selected: m.sel, width: el.clientWidth, height: 124, onPick: y => { if (y !== lv.year) { lv.month = null; lv.mcats = null; lv.micats = null; } lv.year = y; lv.n = PAGE; draw(root, true); } });
    }
  }

  /* ---------- 明細 ---------- */
  const FUNNEL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h18l-7 8v6l-4-2v-4z"/></svg>';
  const KIND_LABEL = { exp: '支出', inc: '收入', x: '不計入' };
  const NOSUB = '__nosub__';   // 「沒有細項」的篩選值
  const filterOn = () => !!lv.fac || lv.onlyPending || lv.hideX;
  const monthKey = t => t.d.slice(0, 7);
  const ymLabel = ym => `${ym.slice(0, 4)}年${+ym.slice(5, 7)}月`;
  const sumOf = (rows, k) => rows.filter(t => t.k === k).reduce((a, t) => a + (t.a || 0), 0);

  // 所選期間（一個月或全年）的紀錄；不受搜尋、篩選影響
  function periodRows(state) {
    const ys = recYears(state.tx), year = lv.year === null ? ys[ys.length - 1] : lv.year;
    return state.tx.filter(t => !t.split && yearOf(t, year) && (!lv.month || t.d.slice(5, 7) === lv.month));
  }
  function periodDividends() {
    const C = App.Calc;
    if (!C || !C.dividendsBetween || lv.year === null) return 0;
    const y = lv.year, m = lv.month;
    const from = m ? `${y}-${m}-01` : `${y}-01-01`;
    const to = m ? `${y}-${m}-${pad2(new Date(Date.UTC(y, +m, 0)).getUTCDate())}` : `${y}-12-31`;
    return C.dividendsBetween(from, to).total || 0;
  }

  // 往前（-1）或往後（+1）一期；沒有可去的地方回 null。月份模式跨年時接到前後一個有紀錄的年份
  function stepTarget(dir) {
    const ys = recYears(L.getState().tx), i = ys.indexOf(lv.year);
    if (!ys.length) return null;
    if (!lv.month) { const y = ys[i + dir]; return y === undefined ? null : { year: y, month: null }; }
    const m = +lv.month + dir;
    if (m >= 1 && m <= 12) return { year: lv.year, month: pad2(m) };
    const y = ys[i + dir];
    return y === undefined ? null : { year: y, month: dir > 0 ? '01' : '12' };
  }
  // 從總覽切到明細時，沒選月份就預設該年最後一個有紀錄的月份
  function defaultMonth() {
    const ms = periodRows(L.getState()).map(t => t.d.slice(5, 7)).sort();
    return ms.length ? ms[ms.length - 1] : null;
  }

  function periodBarHtml() {
    const btn = (dir, ch, label) => `<button class="lg-pstep" data-act="pstep" data-d="${dir}" aria-label="${label}"${stepTarget(dir) ? '' : ' disabled'}>${ch}</button>`;
    return `<div class="lg-period">${btn(-1, '‹', '上一期')}<button class="lg-plabel" data-act="month">${lv.month ? ymLabel(lv.year + '-' + lv.month) : lv.year + '年'}</button>${btn(1, '›', '下一期')}</div>`;
  }
  function totalsHtml() {
    const rows = periodRows(L.getState()), inc = sumOf(rows, 'inc') + periodDividends(), exp = sumOf(rows, 'exp');
    const tile = (k, label, v, color) => `<button class="lg-sumt${lv.lkind === k ? ' on' : ''}" data-act="lkind" data-v="${k}" style="--gc:${color}"><small>${label}</small><b><span class="pv">${fmt(v)}</span></b></button>`;
    return `<div class="lg-sum">${tile('inc', '收入', inc, 'var(--c-inc)')}${tile('exp', '支出', exp, 'var(--g-need)')}</div>`;
  }
  // 標題列：左邊「支出分類／支出明細」，右邊小的分類／明細切換
  const viewSegHtml = () => `<div class="lg-vh"><span class="lg-ch">${lv.lkind === 'inc' ? '收入' : '支出'}${lv.lview === 'cats' ? '分類' : '明細'}</span><div class="seg seg-sm">${[['cats', '分類'], ['items', '明細']].map(([v, t]) => `<button class="seg-btn${lv.lview === v ? ' active' : ''}" data-act="lview" data-v="${v}">${t}</button>`).join('')}</div></div>`;

  // 分類：每個細項一列（依金額大到小）；收入多一列不可點的投資股利
  function catsHtml() {
    const inc = lv.lkind === 'inc', rows = periodRows(L.getState()).filter(t => t.k === lv.lkind), by = {};
    rows.forEach(t => {
      const hasS = !!t.s, key = hasS ? (inc ? '' : (t.g || NONE)) + '|' + t.s : '|';
      const c = by[key] || (by[key] = { g: inc || !hasS ? '' : (t.g || NONE), s: hasS ? t.s : NOSUB, name: hasS ? t.s : '未分類', color: !hasS ? 'var(--chev)' : inc ? 'var(--c-inc)' : gvar(t.g), n: 0, v: 0 });
      c.n++; c.v += t.a || 0;
    });
    const list = Object.values(by);
    const div = inc ? periodDividends() : 0;
    if (div > 0) list.push({ div: true, name: '投資股利', color: 'var(--c-inc)', v: div });
    list.sort((a, b) => b.v - a.v);
    const total = list.reduce((a, c) => a + c.v, 0), mx = Math.max(...list.map(c => c.v), 1);
    // 清單自己捲動（跟明細一樣），上面的期間、收支卡和標題列固定不動
    if (!list.length) return '<div class="lg-scroll"><div class="card"><div class="empty" style="padding:24px 8px">這段期間沒有紀錄</div></div></div>';
    const row = c => {
      const tile = c.div ? '股利' : c.s === NOSUB ? '未分' : (SHORT[c.s] || String(c.s).slice(0, 2));
      const sub = c.div ? '現金股利' : `${c.n} 筆明細`;
      const attrs = c.div ? 'class="cat-row"' : `class="cat-row go" data-act="cat" data-g="${esc(c.g)}" data-s="${esc(c.s)}"`;
      return `<div ${attrs} style="--gc:${c.color}"><span class="tile">${esc(tile)}</span><div class="cat-main"><div class="cat-top"><b>${esc(c.name)}</b><small>${sub}</small></div><div class="cat-bar"><i style="width:${(c.v / mx * 100).toFixed(1)}%"></i></div></div><div class="cat-r"><b><span class="pv">${fmt(c.v)}</span></b><small>${pctStr(c.v, total)}</small></div></div>`;
    };
    return `<div class="lg-scroll"><div class="card pad0">${list.map(row).join('')}</div></div>`;
  }

  // 範圍：預設只看所選期間；搜尋或「待確認」時看全部年份（待確認不受種類限制，外幣的待確認是不計入）
  const sideOf = t => t.k === 'x' ? ((t.sg || -1) > 0 ? 'inc' : 'exp') : t.k;
  function scoped(state) {
    const q = lv.q.trim().toLowerCase(), all = !!q || lv.onlyPending;
    // 拆分原紀錄不列出（只算子紀錄）；只有金額變動被標待確認的原紀錄要留在待確認清單
    let rows = all ? state.tx.filter(t => !t.split || (lv.onlyPending && t.rv === 1)) : periodRows(state);
    // 排除（不計入）的紀錄也列出，流出放支出明細、流入放收入明細；篩選可隱藏
    rows = lv.onlyPending ? rows.filter(t => t.rv === 1) : rows.filter(t => (all || sideOf(t) === lv.lkind) && !(lv.hideX && t.k === 'x'));
    if (lv.fac) rows = rows.filter(t => t.ac === lv.fac);
    if (q) rows = rows.filter(t => [L.cleanDesc(t.n), t.n, t.s, t.memo].some(x => String(x || '').toLowerCase().includes(q)));
    return { rows, all };
  }

  // 每列：左日期、中間（細項／說明／帳戶）、右金額（支出 −、收入 ＋）
  function itemRow(t) {
    const isX = t.k === 'x', isInc = t.k === 'inc';
    const gc = isInc ? 'var(--c-inc)' : isX ? 'var(--chev)' : gvar(t.g);
    const amt = t.a === null || t.a === undefined ? (t.cur ? esc(t.cur + ' ' + t.fa) : '—') : fmt(t.a);
    const sign = isX ? ((t.sg || -1) > 0 ? '+' : '-') : isInc ? '+' : '-';
    const amtHtml = `<div class="tx-amt"${isInc ? ` style="color:${UI.pnlColor(1)}"` : ''}>${sign}<span class="pv">${amt}</span></div>`;
    const ac = String(t.ac || ''), i = ac.indexOf(' ');
    const intHtml = t.loan && t.loan.i > 0 ? `<span class="ac-rest">其中利息 <span class="pv">${fmt(t.loan.i)}</span></span>` : '';
    const acHtml = ac || intHtml ? `<div class="it-ac">${ac ? `<span class="ac-chip">${esc(i < 0 ? ac : ac.slice(0, i))}</span>${i < 0 ? '' : `<span class="ac-rest">${esc(ac.slice(i + 1))}</span>`}` : ''}${intHtml}</div>` : '';
    return `<div class="tx-row it-row${isX ? ' x' : ''}" data-rid="${esc(t.id)}" style="--gc:${gc}"><div class="it-date"><small>${+t.d.slice(5, 7)}月</small><b>${+t.d.slice(8, 10)}</b></div><div class="tx-main"><div class="it-s">${isX ? `<span class="x-tag">不計入</span>${t.s && t.s !== '已排除' && t.s !== '未分類' ? esc(t.s) : ''}` : esc(t.s || '未分類')}</div><div class="tx-sym">${esc(L.cleanDesc(t.n))}${t.parent ? '<span class="rv tag-split">拆</span>' : t.split ? '<span class="rv tag-split">已拆分</span>' : ''}${t.rv === 1 ? '<span class="rv">待確認</span>' : ''}</div>${acHtml}</div>${amtHtml}</div>`;
  }

  function resHtml() {
    const state = L.getState(), { rows: base, all } = scoped(state), exp = lv.lkind === 'exp';
    // 大類條件（只在支出）：未分類＝沒有大類的支出；細項條件由分類列、大類／細項內頁帶入
    let rows = !lv.fg || !exp ? base : base.filter(t => lv.fg === NONE ? t.k === 'exp' && !t.g : lv.fg === 'x' ? t.k === 'x' : t.g === lv.fg);
    if (lv.fs) rows = rows.filter(t => lv.fs === NOSUB ? !t.s : t.s === lv.fs);
    rows = rows.slice().sort((a, b) => lv.sort === 'amt' ? (b.a || 0) - (a.a || 0) || b.d.localeCompare(a.d) : b.d.localeCompare(a.d) || (b.a || 0) - (a.a || 0));
    const total = rows.length, cut = total > lv.n;
    if (cut) rows = rows.slice(0, lv.n);
    const scope = all ? `<div class="scope-line">${lv.q.trim() ? '搜尋全部年份' : '全部年份的待確認'}</div>` : '';
    const months = [];
    rows.forEach(t => { const last = months[months.length - 1]; if (last && last.ym === monthKey(t)) last.list.push(t); else months.push({ ym: monthKey(t), list: [t] }); });
    const body = (lv.sort === 'amt' && rows.length ? `<div class="card pad0">${rows.map(itemRow).join('')}</div>` : months.map(mo => {
      const sum = sumOf(mo.list, lv.lkind);
      return `<div class="lg-mh"><span>${ymLabel(mo.ym)}</span><span class="pv">${sum ? fmt(sum) : ''}</span></div><div class="card pad0" style="margin-bottom:4px">${mo.list.map(itemRow).join('')}</div>`;
    }).join('')) || `<div class="card"><div class="empty" style="padding:24px 8px">${lv.q.trim() || filterOn() || lv.fg || lv.fs ? '沒有符合的紀錄' : lv.month ? '這個月沒有紀錄' : '這一年沒有紀錄'}</div></div>`;
    return scope + body + (cut ? moreHtml(total - lv.n) : '');
  }

  function listControlsHtml() {
    const { rows } = scoped(L.getState());
    const sub = lv.fs ? `<button class="chip active" data-act="clearsub">${esc(lv.fs === NOSUB ? '未分類' : lv.fs)} ✕</button>` : '';
    // 未分類（沒有大類的支出）有幾筆就多一顆，方便一次找出要手動分類的
    const nUncat = rows.filter(t => t.k === 'exp' && !t.g).length;
    const uncat = nUncat || lv.fg === NONE ? `<button class="chip${lv.fg === NONE ? ' active' : ''}" data-flt="${NONE}"><i class="dot" style="background:var(--chev)"></i>未分類 ${nUncat}</button>` : '';
    const nX = rows.filter(t => t.k === 'x').length;
    const xChip = nX || lv.fg === 'x' ? `<button class="chip${lv.fg === 'x' ? ' active' : ''}" data-flt="x"><i class="dot dot-x"></i>排除 ${nX}</button>` : '';
    const groups = lv.lkind === 'exp' ? `<button class="chip${lv.fg ? '' : ' active'}" data-flt="">全部 ${rows.length}</button>${L.GROUPS.map(g => `<button class="chip${lv.fg === g.id ? ' active' : ''}" data-flt="${g.id}"><i class="dot" style="background:${gvar(g.id)}"></i>${esc(g.name)}</button>`).join('')}${uncat}${xChip}` : '';
    return `${sub}${groups}<button class="chip${lv.sort === 'amt' ? ' active' : ''}" data-act="sort">${lv.sort === 'amt' ? '金額' : '日期'}</button>`;
  }

  function listHtml() {
    const top = periodBarHtml() + totalsHtml() + viewSegHtml();
    if (lv.lview === 'cats') return top + catsHtml();
    return top + `<div class="tx-bar"><input class="input search" id="lg-search" placeholder="搜尋說明、細項或備註" value="${esc(lv.q)}"><button class="tx-funnel${filterOn() ? ' on' : ''}" id="lg-funnel" aria-label="篩選">${FUNNEL}</button></div><div class="chips" id="lg-controls">${listControlsHtml()}</div><div id="lg-res">${resHtml()}</div>`;
  }

  // 只重畫清單區，搜尋框不動（輸入中不會掉焦點、不會跳捲動位置）
  function refreshRes(root) {
    const res = root.querySelector('#lg-res');
    if (!res) return;
    const top = res.scrollTop;
    root.querySelector('#lg-controls').innerHTML = listControlsHtml();
    res.innerHTML = resHtml();
    res.scrollTop = top;
    bindActions(root);
    bindRes(root);
    V().maskAmounts(res);
  }
  function bindRes(root) {
    const res = root.querySelector('#lg-res');
    if (!res) return;
    root.querySelectorAll('[data-flt]').forEach(b => b.addEventListener('click', () => { lv.fg = b.dataset.flt; lv.fs = ''; lv.n = PAGE; refreshRes(root); }));
    const more = res.querySelector('#lg-more');
    if (more) more.addEventListener('click', () => { lv.n += PAGE; refreshRes(root); });
  }

  function openFilter(root) {
    let ac = lv.fac, pend = lv.onlyPending, hideX = lv.hideX;
    const accts = [...new Set(L.getState().tx.map(t => t.ac).filter(Boolean))].sort();
    const chip = (attr, v, label, on) => `<span ${attr}="${esc(v)}" class="${on ? 'on' : ''}" role="button" tabindex="0">${esc(label)}</span>`;
    const body = `<div style="--gc:var(--accent)">
      <div class="fld-l" style="margin-top:0">帳戶</div><div class="ssel" id="ff-a">${chip('data-a', '', '全部', !ac)}${accts.map(a => chip('data-a', a, a, ac === a)).join('')}</div>
      <div class="fld-l">其他</div><div class="ssel" id="ff-p">${chip('data-p', '1', '只看待確認', pend)}${chip('data-x', '1', '隱藏排除項目', hideX)}</div></div>`;
    const ov = UI.openSheet('篩選', body, '<button class="btn btn-ghost" id="ff-reset">重設</button><button class="btn btn-primary" id="ff-apply">套用</button>');
    ov.querySelectorAll('#ff-a span').forEach(el => el.addEventListener('click', () => {
      ac = el.dataset.a;
      ov.querySelectorAll('#ff-a span').forEach(x => x.classList.toggle('on', x === el));
    }));
    ov.querySelector('#ff-p span[data-p]').addEventListener('click', e => { pend = !pend; e.currentTarget.classList.toggle('on', pend); });
    ov.querySelector('#ff-p span[data-x]').addEventListener('click', e => { hideX = !hideX; e.currentTarget.classList.toggle('on', hideX); });
    ov.querySelector('#ff-reset').addEventListener('click', () => { lv.hideX = false; lv.fac = ''; lv.onlyPending = false; lv.n = PAGE; UI.closeSheet(); draw(root, true); });
    ov.querySelector('#ff-apply').addEventListener('click', () => {
      lv.hideX = hideX; lv.fac = ac; lv.onlyPending = pend; lv.n = PAGE;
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
    if (edit && rec.k === 'x' && L.EXCL.includes(rec.s)) f.s = rec.s;
    const accts = [...new Set(L.getState().tx.map(t => t.ac).filter(Boolean))].sort();
    const span = (attr, v, label, on, gc) => `<span ${attr}="${esc(v)}" class="${on ? 'on' : ''}"${gc ? ` style="--gc:${gc}"` : ''} role="button" tabindex="0">${esc(label)}</span>`;
    const catHtml = () => {
      if (f.k === 'x') return `<div class="fld-l">排除類型（不會算進收支）</div><div class="ssel" style="--gc:var(--g-excl)">${L.EXCL.map(s => span('data-s', s, s, f.s === s)).join('')}</div>`;
      if (f.k === 'inc') return `<div class="fld-l">收入類型</div><div class="ssel" style="--gc:var(--c-inc)">${L.INCOME_TYPES.map(s => span('data-s', s, s, f.s === s)).join('')}</div>`;
      const g = grpOf(f.g);
      return `<div class="fld-l">大類</div><div class="gsel">${L.GROUPS.map(x => span('data-g', x.id, x.name, f.g === x.id, gvar(x.id))).join('')}</div>`
        + (g ? `<div class="fld-l">細項</div><div class="ssel" style="--gc:${gvar(g.id)}">${g.subs.map(s => span('data-s', s, s, f.s === s)).join('')}</div>` : '');
    };
    const val = (v) => esc(v === undefined || v === null ? '' : v);
    const srcNote = () => {
      if (!edit || rec.src === 'manual' && rec.by === 'user') return edit ? '<div class="hint" style="margin-bottom:6px">分類來源：手動</div>' : '';
      const rl = rec.by === 'rule' ? L.getCfg(L.getState()).rules.find(x => x.id === rec.rule) : null;
      const label = rec.by === 'user' ? '手動' : rec.by === 'rule' ? '規則：' + (rl ? rl.name || '未命名規則' : '（已刪除的規則）') : '麻布對應';
      return `<div class="hint" style="margin-bottom:6px">分類來源：${esc(label)}${rec.by === 'user' ? ' <button class="btn btn-ghost" id="rf-restore">恢復成規則判斷</button>' : ''}</div>`;
    };
    const body = `${srcNote()}${edit && rec.rv === 1 ? `<div class="rf-note">${esc(pendingNote(rec))}</div>` : ''}
      <div class="seg seg-wide" id="rf-kind">${Object.keys(KIND_LABEL).map(k => `<button class="seg-btn${f.k === k ? ' active' : ''}" data-v="${k}">${KIND_LABEL[k]}</button>`).join('')}</div>
      <div class="amt-in"><small>金額 (TWD)</small>${foreign ? `<div class="rf-fx">原幣金額：<span class="pv">${esc(rec.cur)} ${esc(rec.fa)}</span></div>` : ''}<input class="input amt-field" id="rf-a" type="number"${edit && (rec.parent || rec.split) ? ' disabled' : ''} inputmode="numeric" min="1" step="1" placeholder="${foreign ? '換算成台幣的金額' : '0'}" value="${foreign ? '' : val(edit ? rec.a : '')}"></div>
      <div id="rf-cat">${catHtml()}</div>
      <div class="fld-l">日期</div><input class="input" id="rf-d" type="date" value="${val(edit ? rec.d : U.isoDate())}">
      <div class="fld-l">說明</div><input class="input" id="rf-n" type="text" value="${val(edit ? L.cleanDesc(rec.n) : '')}">
      <div class="fld-l">帳戶</div><input class="input" id="rf-ac" type="text" list="rf-acl" value="${val(edit ? rec.ac : '')}"><datalist id="rf-acl">${accts.map(a => `<option value="${esc(a)}"></option>`).join('')}</datalist>
      <div class="fld-l">備註（選填）</div><input class="input" id="rf-m" type="text" value="${val(edit ? rec.memo : '')}">
      ${edit && !rec.parent && !rec.split && !foreign && rec.k === 'exp' ? loanFormHtml(rec) : ''}`;
    const isKid = edit && !!rec.parent, isParent = edit && !!rec.split;
    const canSplit = edit && !isKid && !isParent && !foreign && Number.isInteger(rec.a) && rec.a > 1 && (rec.k === 'exp' || rec.k === 'inc');
    const splitBtns = isKid || isParent ? '<button class="btn btn-ghost" id="rf-esplit">編輯拆分</button><button class="btn btn-ghost" id="rf-unsplit">取消拆分</button>'
      : canSplit ? '<button class="btn btn-ghost" id="rf-split">拆分</button>' : '';
    const foot = `${edit && !isKid ? '<button class="btn btn-danger" id="rf-del">刪除</button>' : ''}${splitBtns}<button class="btn btn-ghost" id="rf-cancel">取消</button><button class="btn btn-primary" id="rf-save">儲存</button>`;
    const ov = UI.openSheet(edit ? '編輯紀錄' : '新增紀錄', body, foot);
    V().maskAmounts(ov);
    const loanSt = bindLoan(ov, rec);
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
      f.k = b.dataset.v; f.s = (f.k === 'exp' && grpOf(f.g) && grpOf(f.g).subs.includes(f.s)) || (f.k === 'x' && L.EXCL.includes(f.s)) ? f.s : '';
      ov.querySelectorAll('#rf-kind .seg-btn').forEach(x => x.classList.toggle('active', x === b));
      cat.innerHTML = catHtml(); bindCat();
    }));
    const rst = ov.querySelector('#rf-restore');
    if (rst) rst.addEventListener('click', () => {
      if (!L.restoreRule(rec.id)) return err('恢復失敗');
      UI.closeSheet(); UI.toast('已恢復成規則判斷', 'success'); redraw();
    });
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
      const g = f.k === 'exp' ? f.g : null, s = f.k === 'x' && !f.s ? '已排除' : f.s;
      // 排除子分類用 id 存（c）；沒選的舊式「不計入」仍走 k/g/s
      const exc = f.k === 'x' && f.s ? L.catByName(L.getState(), 'excl', f.s) : null;
      if (f.k === 'x' && f.s && !exc) return err('找不到這個排除類型');
      if (!edit) {
        const r = L.addManual(exc ? { d, a, c: exc.id, n: n0, ac, memo: memo || undefined } : { d, a, k: f.k, g, s, n: n0, ac, memo: memo || undefined });
        if (!r) return err('儲存失敗');
        UI.closeSheet(); UI.toast('已新增', 'success'); redraw();
        return;
      }
      const patch = { d, n: n0 === origClean ? rec.n : n0, ac, rv: 0 };
      if (a !== null) patch.a = a;
      if (memo || rec.memo !== undefined) patch.memo = memo;
      // 只有種類或細項真的改了才帶 k/g/s：沒動過的匯入紀錄要維持 by:'map'，之後仍跟著對應表走
      const changed = f.k !== rec.k || (f.k === 'exp' && (g !== (rec.g || null) || s !== rec.s)) || (f.k === 'inc' && s !== rec.s) || (exc && s !== rec.s);
      if (changed) { if (exc) patch.c = exc.id; else { patch.k = f.k; patch.g = g; patch.s = s; } }
      if (!L.updateRecord(rec.id, patch)) return err('儲存失敗');
      const warn = saveLoan(rec, loanSt, a);
      UI.closeSheet(); UI.toast('已儲存', 'success'); redraw();
      if (warn) UI.toast('這筆負債有定期繳款，建議停用避免重複扣款', 'info');
    });
    const parentOf = () => isKid ? L.getState().tx.find(r => r.id === rec.parent) : rec;
    const sp = ov.querySelector('#rf-split');
    if (sp) sp.addEventListener('click', () => { UI.closeSheet(); openSplitSheet(rec); });
    const esp = ov.querySelector('#rf-esplit');
    if (esp) esp.addEventListener('click', () => { const par = parentOf(); if (!par) return err('找不到原紀錄'); UI.closeSheet(); openSplitSheet(par); });
    const usp = ov.querySelector('#rf-unsplit');
    if (usp) usp.addEventListener('click', () => UI.confirmDialog('要取消拆分嗎？子紀錄會刪除，原紀錄恢復成一筆（要重新分類）。', () => {
      const par = parentOf();
      if (!par || !L.unsplit(par.id)) return UI.toast('取消失敗', 'error');
      UI.toast('已取消拆分', 'success'); redraw();
    }, '取消拆分'));
    const del = ov.querySelector('#rf-del');
    if (del) del.addEventListener('click', () => {
      // 匯入的紀錄只改成不計入（保留雜湊），否則下次重匯又會跑回來
      const imported = rec.src === 'mb';
      UI.confirmDialog(isParent ? '這筆已拆分，刪除會連子紀錄一起刪除，無法復原。確定嗎？' : imported ? '這筆是從 Moneybook 匯入的，刪除後會改成「不計入」保留下來，之後重新匯入才不會又跑出來。確定嗎？' : '要刪除這筆紀錄嗎？刪除後無法復原。', () => {
        if (!L.deleteRecord(rec.id)) return UI.toast('刪除失敗', 'error');
        UI.toast(imported ? '已改成不計入' : '已刪除', 'success'); redraw();
      }, '刪除');
    });
  }

  // 連到負債：選負債（或不連動）；連動後可改本金，利息＝金額 − 本金
  function loanFormHtml(rec) {
    const libs = App.Store.getLiabilities().filter(l => !l.currency || l.currency === 'TWD');
    if (!libs.length && !rec.loan) return '';
    const cur = rec.loan ? rec.loan.lid : '';
    return `<div class="fld-l">連到負債</div><select class="input" id="rf-loan"><option value="">不連動</option>${libs.map(l => `<option value="${esc(l.id)}"${l.id === cur ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select>
      <div id="rf-loanbox"></div>`;
  }
  function bindLoan(ov, rec) {
    const sel = ov.querySelector('#rf-loan');
    const st = { lid: rec && rec.loan ? rec.loan.lid : '', p: rec && rec.loan ? rec.loan.p : null, touched: false };
    if (!sel) return st;
    const box = ov.querySelector('#rf-loanbox');
    const draw = () => {
      if (!st.lid) { box.innerHTML = ''; return; }
      const liab = App.Store.getLiabilities().find(l => l.id === st.lid);
      const a = rec.a, p = st.p === null ? L.loanSplit(rec, liab).p : Math.min(st.p, a);
      const plans = L.activeLoanPlans(st.lid);
      box.innerHTML = `<div class="fld-l">本金</div><input class="input" id="rf-lp" type="number" inputmode="numeric" min="0" max="${a}" step="1" value="${p}">
        <div class="hint" id="rf-li" style="margin-top:4px">利息 ${fmt(a - p)}${liab && liab.rate ? '（年利率 ' + esc(liab.rate) + '%）' : ''}</div>
        ${plans.length ? '<div class="rf-note" style="margin-top:6px">這筆負債有定期繳款，建議停用避免重複扣款。<button class="btn btn-ghost" id="rf-stopplan">停用計畫</button></div>' : ''}`;
      const inp = box.querySelector('#rf-lp');
      inp.addEventListener('input', () => {
        const v = Math.min(a, Math.max(0, Math.round(Number(inp.value) || 0)));
        st.p = v; st.touched = true;
        box.querySelector('#rf-li').firstChild.textContent = '利息 ' + fmt(a - v);
      });
      const stop = box.querySelector('#rf-stopplan');
      if (stop) stop.addEventListener('click', () => {
        const all = App.Store.getRecurringPlans();
        for (const pl of all) if (pl.kind === 'liability' && pl.liabilityId === st.lid) pl.enabled = false;
        App.Store.setRecurringPlans(all);
        if (App.Sync) App.Sync.markDirty();
        UI.toast('已停用定期繳款計畫', 'success'); draw();
      });
    };
    sel.addEventListener('change', () => { st.lid = sel.value; st.p = null; st.touched = false; draw(); });
    draw();
    return st;
  }
  // 儲存後把連動狀態套到紀錄；回傳 true＝連到有定期繳款的負債（要提醒）
  function saveLoan(rec, st, newA) {
    if (!st) return false;
    const now = L.getState().tx.find(r => r.id === rec.id);
    if (!now || now.parent || now.split) return false;
    if (!st.lid) { if (now.loan) L.unlinkLoan(now.id); return false; }
    const same = now.loan && now.loan.lid === st.lid;
    if (same && !st.touched) return false;   // 沒改本金；金額／日期變動已由 updateRecord 重算
    const out = L.linkLoan(now.id, st.lid, st.touched ? { p: st.p } : {});
    if (!out) UI.toast('連動負債失敗', 'error');
    return !!out && !same && L.activeLoanPlans(st.lid).length > 0;
  }

  // 拆分畫面：2～6 份，每份子分類、金額、名稱；合計等於原金額才能儲存
  function openSplitSheet(rec) {
    const st = L.getState(), total = rec.a;
    const groups = (rec.k === 'inc' ? ['inc'] : ['need', 'want', 'debt']).map(id => ({ id, name: (App.LedgerCats.BIG.find(b => b.id === id) || {}).name || id,
      subs: st.cats.filter(c => c.g === id).sort((a, b) => a.order - b.order) }));
    const usable = id => groups.some(g => g.subs.some(c => c.id === id));
    const kids = rec.split ? L.children(st, rec.id) : [];
    const rows = kids.length ? kids.map(k => ({ c: k.c, amt: String(k.a), name: k.n === rec.n ? '' : k.n }))
      : [{ c: usable(rec.c) ? rec.c : '', amt: '', name: '' }, { c: '', amt: '', name: '' }];
    const opts = sel => `<option value=""${sel ? '' : ' selected'}>選子分類</option>` + groups.map(g => g.subs.length ? `<optgroup label="${esc(g.name)}">${g.subs.map(c => `<option value="${esc(c.id)}"${c.id === sel ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</optgroup>` : '').join('');
    const rowHtml = (r, i) => `<div class="sp-row" data-i="${i}"><div class="sp-top"><select class="input sp-c">${opts(r.c)}</select><input class="input sp-a" type="number" inputmode="numeric" min="1" step="1" placeholder="金額" value="${esc(r.amt)}">${rows.length > 2 ? '<button class="btn btn-ghost sp-x" aria-label="刪除這份">✕</button>' : ''}</div><input class="input sp-n" type="text" maxlength="40" placeholder="名稱（不填＝${esc(L.cleanDesc(rec.n) || '原說明')}）" value="${esc(r.name)}"></div>`;
    const body = `<div class="rf-fx">原金額：<span class="pv">${fmt(total)}</span>　<b id="sp-left"></b></div><div id="sp-rows"></div>${'' }<button class="btn btn-ghost" id="sp-add" style="margin-top:8px">＋ 加一份</button>`;
    const ov = UI.openSheet(rec.split ? '編輯拆分' : '拆分', body, '<button class="btn btn-ghost" id="sp-cancel">取消</button><button class="btn btn-primary" id="sp-save" disabled>儲存</button>');
    const box = ov.querySelector('#sp-rows');
    const sync = () => {
      const sum = rows.reduce((a, r) => a + (Number(r.amt) > 0 ? Math.round(Number(r.amt)) : 0), 0), left = total - sum;
      ov.querySelector('#sp-left').textContent = '剩餘 ' + left.toLocaleString('en-US');
      const ok = left === 0 && rows.every(r => r.c && Number.isInteger(Number(r.amt)) && Number(r.amt) > 0);
      ov.querySelector('#sp-save').disabled = !ok;
      ov.querySelector('#sp-add').style.display = rows.length >= 6 ? 'none' : '';
    };
    const draw2 = () => {
      box.innerHTML = rows.map(rowHtml).join('');
      box.querySelectorAll('.sp-row').forEach(el => {
        const i = +el.dataset.i;
        el.querySelector('.sp-c').addEventListener('change', e => { rows[i].c = e.target.value; sync(); });
        el.querySelector('.sp-a').addEventListener('input', e => { rows[i].amt = e.target.value; sync(); });
        el.querySelector('.sp-n').addEventListener('input', e => { rows[i].name = e.target.value; });
        const x = el.querySelector('.sp-x');
        if (x) x.addEventListener('click', () => { rows.splice(i, 1); draw2(); });
      });
      sync();
    };
    draw2();
    ov.querySelector('#sp-add').addEventListener('click', () => { if (rows.length < 6) { rows.push({ c: '', amt: '', name: '' }); draw2(); } });
    ov.querySelector('#sp-cancel').addEventListener('click', UI.closeSheet);
    ov.querySelector('#sp-save').addEventListener('click', () => {
      const parts = rows.map(r => ({ c: r.c, amt: Math.round(Number(r.amt)), ...(r.name.trim() ? { name: r.name.trim() } : {}) }));
      if (!L.splitRecord(rec.id, parts)) return UI.toast('拆分失敗，請確認金額合計', 'error');
      UI.closeSheet(); UI.toast('已拆分', 'success'); redraw();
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
    if (!L.GROUPS.some(k => k.id === t.g)) return { label: t.s || L.UNCAT, color: 'var(--chev)' };   // 舊版對不到的分類 → 未分類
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

  // 選擇面板：三大類細項、收入類型、不計入、還原預設
  function openMapPicker(mb, onDone) {
    const st = L.getState(), cur = L.resolveMap(mb, st.map);
    const sp = (attrs, label, on, gc) => `<span ${attrs} class="${on ? 'on' : ''}" style="--gc:${gc}" role="button" tabindex="0">${esc(label)}</span>`;
    const body = `<div>${L.GROUPS.map(g => `<div class="fld-l" style="margin-top:${g === L.GROUPS[0] ? 0 : 14}px">${esc(g.name)}</div><div class="ssel">${g.subs.map(s => sp(`data-k="exp" data-g="${g.id}" data-s="${esc(s)}"`, s, cur && cur.k === 'exp' && cur.g === g.id && cur.s === s, gvar(g.id))).join('')}</div>`).join('')}
      <div class="fld-l">收入</div><div class="ssel">${L.INCOME_TYPES.map(s => sp(`data-k="inc" data-s="${esc(s)}"`, s, cur && cur.k === 'inc' && cur.s === s, 'var(--c-inc)')).join('')}</div>
      <div class="fld-l">排除</div><div class="ssel">${L.EXCL.map(s => sp(`data-k="x" data-s="${esc(s)}"`, s, cur && cur.k === 'x' && cur.s === s, 'var(--g-excl)')).join('')}${sp('data-k="x"', '不計入', cur && cur.k === 'x' && !L.EXCL.includes(cur.s), 'var(--chev)')}</div></div>`;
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
      done(d.k === 'x' ? (d.s ? { k: 'x', s: d.s } : { k: 'x' }) : d.k === 'inc' ? { k: 'inc', s: d.s } : { k: 'exp', g: d.g, s: d.s });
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
      <div class="s-list">${row('lgs-import', '匯入 Moneybook 明細')}${row('lgs-map', '分類對應表')}${row('lgs-cats', '分類')}${row('lgs-rules', '自動分類規則')}${row('lgs-lists', '商店清單')}${row('lgs-own', '自己的帳戶')}${row('lgs-irules', '匯入規則檔')}${row('lgs-iitems', '匯入記帳項目檔')}</div>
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
    root.querySelector('#lgs-cats').addEventListener('click', () => App.ViewsLedgerSettings.open(root, 'cats', () => settingsPage(root, onBack)));
    const sub = (id, page) => root.querySelector('#' + id).addEventListener('click', () => App.ViewsLedgerSettings.open(root, page, () => settingsPage(root, onBack)));
    sub('lgs-rules', 'rules'); sub('lgs-lists', 'lists'); sub('lgs-own', 'own'); sub('lgs-irules', 'import-rules'); sub('lgs-iitems', 'import-items');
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
      root.innerHTML = `<div class="page"><div class="page-full lg-fit">${frameHtml()}<div class="empty" style="padding:48px 16px">還沒有記帳資料<br><span style="font-size:13px">按右上角的 ＋ 新增，或直接匯入 Moneybook 明細</span><div style="margin-top:16px"><button class="btn btn-primary" id="lg-imp">匯入 Moneybook 明細</button></div></div></div></div>`;
      const ib = root.querySelector('#lg-imp');
      if (ib) ib.addEventListener('click', openImport);
      bindCommon(root);
      return;
    }
    const m = model();
    lv.year = m.sel;
    const page = lv.page;
    const inner = page && (page.type === 'group' || page.type === 'sub');
    const body = inner ? scopePageHtml(m) : page && page.type === 'year' ? yearPageHtml(m) : homeHtml(m);
    const listTop = keep && root.querySelector('#lg-res') ? root.querySelector('#lg-res').scrollTop : 0;
    root.innerHTML = `<div class="page"><div class="page-full lg-fit">${body}</div></div>`;
    const res = root.querySelector('#lg-res');
    if (res) res.scrollTop = listTop;
    const full = root.querySelector('.page-full');
    if (top) full.scrollTop = top;

    drawCharts(root, m);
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
    bindActions(root);
  }

  function bindActions(root) {
    root.querySelectorAll('[data-act]').forEach(el => { el.onclick = () => {
      const a = el.dataset.act, d = el.dataset;
      if (a === 'year') openYear(+d.year);
      else if (a === 'home') { lv.page = null; lv.n = PAGE; }
      else if (a === 'mcat') {
        const sr = monthSeries(model()), on = sr.on.map(x => x.id);
        if (on.includes(d.g) && on.length === 1) return;
        const next = on.includes(d.g) ? on.filter(g => g !== d.g) : [...on, d.g];
        if (sr.inc) lv.micats = next; else lv.mcats = next;
      }
      else if (a === 'mkind') { lv.mkind = d.v === 'inc' ? 'inc' : 'exp'; }
      else if (a === 'month') {
        const ym = new Set(L.getState().tx.filter(t => yearOf(t, lv.year)).map(t => t.d.slice(5, 7)));
        V().openChooser('月份', [{ v: '', label: '全年' }, ...[...ym].sort().reverse().map(k => ({ v: k, label: +k + '月' }))], lv.month || '', v => { lv.month = v || null; lv.n = PAGE; draw(root, true); });
        return;
      }
      else if (a === 'pstep') { const to = stepTarget(+d.d); if (!to) return; lv.year = to.year; lv.month = to.month; lv.n = PAGE; }
      else if (a === 'lkind') { if (d.v === lv.lkind) return; lv.lkind = d.v === 'inc' ? 'inc' : 'exp'; lv.fg = ''; lv.fs = ''; lv.n = PAGE; }
      else if (a === 'lview') { lv.lview = d.v === 'cats' ? 'cats' : 'items'; lv.n = PAGE; }
      else if (a === 'cat') { lv.fg = d.g; lv.fs = d.s; lv.lview = 'items'; lv.n = PAGE; }
      else if (a === 'sort') { lv.sort = lv.sort === 'date' ? 'amt' : 'date'; lv.n = PAGE; }
      else if (a === 'tab') {
        if (d.v === 'list' && lv.tab === 'overview' && !lv.month) lv.month = defaultMonth();
        lv.tab = d.v; lv.n = PAGE; if (d.v === 'overview') lv.onlyPending = false;
      }
      else if (a === 'grp') { lv.page = { type: 'group', g: d.g }; lv.n = PAGE; }
      else if (a === 'sub') { lv.page = { type: 'sub', g: d.g, s: d.s }; lv.n = PAGE; }
      else if (a === 'back') {
        if (lv.page && lv.page.type === 'sub') lv.page = { type: 'group', g: lv.page.g };
        else { lv.page = { type: 'year' }; lv.tab = 'overview'; }
        lv.n = PAGE;
      }
      else if (a === 'tolist') {
        // 帶著這一頁的大類（與細項）條件跳到該年的明細
        const p = lv.page;
        lv.page = { type: 'year' }; lv.tab = 'list'; lv.fg = p.g; lv.fs = p.type === 'sub' ? p.s : '';
        lv.hideX = false; lv.lkind = 'exp'; lv.lview = 'items'; lv.fac = ''; lv.q = ''; lv.onlyPending = false; lv.month = null; lv.sort = 'date'; lv.n = PAGE;
      }
      else if (a === 'clearsub') { lv.fs = ''; lv.n = PAGE; }
      else return;
      draw(root, false);
    }; });
  }

  // 從右上角通知點「記帳待確認」：開最新年度的明細，只看待確認（涵蓋所有年份）
  function openPending() {
    const ys = homeYears(model());
    if (!ys.length) return;
    openYear(Math.max(...ys)); lv.tab = 'list'; lv.onlyPending = true; lv.lview = 'items';
    if (App.switchTab) App.switchTab('ledger'); else if (lv.root) draw(lv.root, false);
  }
  // 通知面板的說明：未分類幾筆、外幣幾筆、其他原因幾筆
  function pendingSummary() {
    const rows = L.pending(), parts = [];
    const nCur = rows.filter(t => t.cur && t.cur !== 'TWD').length;
    const nUn = rows.filter(t => !(t.cur && t.cur !== 'TWD') && (t.c === null || t.c === undefined)).length;
    if (nUn) parts.push('未分類 ' + nUn);
    if (nCur) parts.push('外幣 ' + nCur);
    if (rows.length - nUn - nCur) parts.push('其他 ' + (rows.length - nUn - nCur));
    return { n: rows.length, text: parts.join(' · ') };
  }

  function render(root) {
    if (lv.root && lv.root !== root) lv.root.removeEventListener('click', onRowClick);
    lv.root = root;
    draw(root, false);
  }

  return { render, reset, openRecordForm, openImport, openMapping, settingsPage, openPending, pendingSummary };
})();

