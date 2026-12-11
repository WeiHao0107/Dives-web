/* =========================================================================
 * charts.js — 輕量 SVG 圖表（走勢面積圖 + 長條圖），無外部相依
 * ======================================================================= */
window.App = window.App || {};

App.Charts = (function () {
  const NS = 'http://www.w3.org/2000/svg';

  // 漂亮刻度（含 0）
  function niceTicks(min, max, count) {
    count = count || 4;
    if (min === max) { min -= 1; max += 1; }
    if (min > 0) min = 0;
    if (max < 0) max = 0;
    const span = max - min;
    const raw = span / count;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    let step = (norm >= 5 ? 10 : norm >= 2 ? 5 : norm >= 1 ? 2 : 1) * mag;
    const lo = Math.floor(min / step) * step;
    const hi = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step * 0.5; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
    return ticks;
  }

  // 走勢圖用動態刻度：不強制含 0（波動才看得出來），步距取 1/2/2.5/5 × 10ⁿ；
  // 資料最低點離 0 不遠（< 範圍的一半）時仍從 0 起，免得一點點起伏被誇大成斷崖
  function niceRange(min, max, count) {
    count = count || 4;
    if (!isFinite(min) || !isFinite(max)) { min = 0; max = 1; }
    if (min > max) { const t = min; min = max; max = t; }
    if (min === max) { const pad = Math.abs(min) * 0.05 || 1; min -= pad; max += pad; }
    if (min > 0 && min <= (max - min) * 0.5) min = 0;
    if (max < 0 && -max <= (max - min) * 0.5) max = 0;
    const raw = (max - min) / count;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
    const lo = Math.floor(min / step + 1e-9) * step;
    const hi = Math.ceil(max / step - 1e-9) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step * 0.5; v += step) ticks.push(Math.round(v / step) * step);
    return ticks.map(v => Math.round(v * 1e6) / 1e6);
  }
  // 刻度標籤：同一軸統一單位（億/萬/元），小數位數依步距決定 → 不會四捨五入成重複
  function axisLabels(ticks) {
    const maxAbs = Math.max(...ticks.map(Math.abs));
    const unit = maxAbs >= 1e8 ? 1e8 : maxAbs >= 1e4 ? 1e4 : 1, suf = unit === 1e8 ? '億' : unit === 1e4 ? '萬' : '';
    const step = ticks.length > 1 ? Math.abs(ticks[1] - ticks[0]) / unit : 1;
    let d = 0; while (d < 4 && Math.abs(Math.round(step * Math.pow(10, d)) - step * Math.pow(10, d)) > 1e-6) d++;
    return ticks.map(v => {
      const x = v / unit;
      if (v === 0) return '0';
      if (unit === 1) return Math.round(x).toLocaleString('en-US');
      return (+x.toFixed(d)).toString() + suf;
    });
  }

  // 序列的最高／最低點索引（供折線圖標記）；不足兩點或全部相同 → null
  function extremes(vals) {
    if (!vals || vals.length < 2) return null;
    let hi = 0, lo = 0;
    for (let i = 1; i < vals.length; i++) { if (vals[i] > vals[hi]) hi = i; if (vals[i] < vals[lo]) lo = i; }
    return vals[hi] - vals[lo] > 1e-9 ? { hi, lo } : null;
  }

  function fmtAxis(v) {
    const av = Math.abs(v);
    if (av >= 1e8) return (v / 1e8).toFixed(1) + '億';
    if (av >= 1e4) return Math.round(v / 1e4) + '萬';
    return String(Math.round(v));
  }

  // 圖表互動：拖曳掃描即時顯示 tooltip；單擊「釘選」（放開手指仍保留），再次單擊即消失
  function attachInteractive(container, svgEl, cursor, tip, handle) {
    let pinned = false, downX = 0, moved = false;
    const hide = () => { cursor.setAttribute('visibility', 'hidden'); tip.style.display = 'none'; };
    svgEl.addEventListener('pointerdown', e => { downX = e.clientX; moved = false; handle(e.clientX); });
    svgEl.addEventListener('pointermove', e => { if (e.buttons) { if (Math.abs(e.clientX - downX) > 6) moved = true; handle(e.clientX); } });
    svgEl.addEventListener('pointerup', () => { if (!moved) { pinned = !pinned; if (!pinned) hide(); } });
    container.addEventListener('pointerleave', () => { if (!pinned) hide(); });
  }

  /* ---- 台股/美股 堆疊區域折線圖（對齊 iOS TwUsFillChart）----
   * 台股(橙)在下、美股(藍)疊上，台股+美股 = 總資產（藍線頂端）
   * points: [{date:Date, values:{tw, us}}]
   * opts: {twKey,usKey,twLabel,usLabel, xLabels:[{idx,label}], valueFmt, height}
   */
  // 顏色走 CSS 變數（淺／深色主題各自定義於 css/style.css）；填色用 color-mix 保持原本透明度
  const TW_LINE = 'var(--ch-tw)', TW_FILL = 'color-mix(in srgb, var(--ch-tw) 22%, transparent)';
  const US_LINE = 'var(--ch-us)', US_FILL = 'color-mix(in srgb, var(--ch-us) 18%, transparent)';
  const CR_LINE = 'var(--ch-crypto)', CR_FILL = 'color-mix(in srgb, var(--ch-crypto) 20%, transparent)';

  function trend(container, points, opts) {
    container.innerHTML = '';
    if (!points || !points.length) {
      container.innerHTML = '<div class="chart-empty">暫無歷史資料</div>';
      return;
    }
    opts = opts || {};
    const twKey = opts.twKey || 'tw', usKey = opts.usKey || 'us', crKey = opts.cryptoKey || null;
    const twLabel = opts.twLabel || '台股', usLabel = opts.usLabel || '美股', crLabel = opts.cryptoLabel || '加密';
    const valueFmt = opts.valueFmt || (v => App.Util.fmtKMBB(v));
    const H = opts.height || 200;
    const W = container.clientWidth || 340;
    const padL = 46, padR = 10, padT = 10, padB = 22;
    const chartW = W - padL - padR, chartH = H - padT - padB;

    const extras = opts.extraLines || []; // [{key,label,color,dash}] 疊加線（不堆疊）
    const rows = points.map(p => {
      const tw = p.values[twKey] || 0, us = p.values[usKey] || 0;
      const cr = crKey ? (p.values[crKey] || 0) : 0;
      const ex = extras.map(e => p.values[e.key] || 0);
      return { date: p.date, tw, us, cr, ex, total: tw + us + cr };
    });
    const hasCr = rows.some(r => r.cr > 0.5); // 有加密部位才畫第三層
    let lo = Infinity, hi = -Infinity;
    for (const r of rows) { lo = Math.min(lo, r.tw, r.total); hi = Math.max(hi, r.total, r.tw); for (const v of r.ex) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
    const ticks = niceRange(lo, hi, 4), labels = axisLabels(ticks);
    const yLo = ticks[0], yHi = ticks[ticks.length - 1], ySpan = Math.max(yHi - yLo, 1);
    const n = rows.length;
    const xAt = i => padL + (n > 1 ? (i / (n - 1)) * chartW : chartW / 2);
    const yAt = v => padT + (1 - (v - yLo) / ySpan) * chartH;
    const y0 = yAt(Math.max(yLo, Math.min(0, yHi))); // 面積底：0 在軸內用 0，否則用軸底

    let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" class="trend-svg">`;
    ticks.forEach((t, ti) => {
      const y = yAt(t);
      svg += `<line x1="${padL}" y1="${y}" x2="${padL + chartW}" y2="${y}" stroke="${t === 0 ? '#d6d3d1' : '#eee'}" stroke-width="1" ${t === 0 ? '' : 'stroke-dasharray="3 3"'}/>`;
      svg += `<text x="${padL - 6}" y="${y + 3}" text-anchor="end" font-size="9" fill="#78716c">${labels[ti]}</text>`;
    });
    const twPts = rows.map((r, i) => [xAt(i), yAt(r.tw)]);
    const usTopPts = rows.map((r, i) => [xAt(i), yAt(r.tw + r.us)]); // 台股+美股 頂
    const totPts = rows.map((r, i) => [xAt(i), yAt(r.total)]);
    const fwd = pts => pts.map((p, i) => (i === 0 ? 'M' : 'L') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    const bwd = pts => pts.slice().reverse().map(p => 'L' + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');

    if (n > 0) {
      // 加密 band（台股+美股 → 總資產）紫色填充
      if (hasCr) svg += `<path d="${fwd(totPts)} ${bwd(usTopPts)} Z" style="fill:${CR_FILL}"/>`;
      // 美股 band（台股 → 台股+美股）藍色填充
      svg += `<path d="${fwd(usTopPts)} ${bwd(twPts)} Z" style="fill:${US_FILL}"/>`;
      // 台股 band（0→台股）橙色填充
      svg += `<path d="${fwd(twPts)} L${twPts[n - 1][0].toFixed(1)},${y0} L${twPts[0][0].toFixed(1)},${y0} Z" style="fill:${TW_FILL}"/>`;
      // 線：總資產（有加密=紫、否則藍）、美股頂（有加密時另畫藍線）、台股橙
      svg += `<path d="${fwd(totPts)}" fill="none" style="stroke:${hasCr ? CR_LINE : US_LINE}" stroke-width="1.8" stroke-linejoin="round"/>`;
      if (hasCr) svg += `<path d="${fwd(usTopPts)}" fill="none" style="stroke:${US_LINE}" stroke-width="1.5" stroke-linejoin="round"/>`;
      svg += `<path d="${fwd(twPts)}" fill="none" style="stroke:${TW_LINE}" stroke-width="1.8" stroke-linejoin="round"/>`;
      // 疊加線（例：淨資產）
      extras.forEach((e, ei) => {
        const pts = rows.map((r, i) => [xAt(i), yAt(r.ex[ei])]);
        svg += `<path d="${fwd(pts)}" fill="none" style="stroke:${e.color}" stroke-width="1.8" ${e.dash ? 'stroke-dasharray="5 3"' : ''} stroke-linejoin="round"/>`;
      });
    }
    if (opts.xLabels) for (const e of opts.xLabels)
      svg += `<text x="${xAt(e.idx)}" y="${H - 6}" text-anchor="middle" font-size="9" fill="#78716c">${e.label}</text>`;

    svg += `<line class="cursor-line" x1="0" y1="${padT}" x2="0" y2="${padT + chartH}" stroke="#a8a29e" stroke-width="1" stroke-dasharray="3 2" visibility="hidden"/>`;
    svg += `</svg>`;

    const legend = `<div class="chart-legend">
      <span class="lg"><i style="background:${TW_LINE}"></i>${twLabel}</span>
      <span class="lg"><i style="background:${US_LINE}"></i>${usLabel}</span>
      ${hasCr ? `<span class="lg"><i style="background:${CR_LINE}"></i>${crLabel}</span>` : ''}
      <span class="lg"><i style="background:${hasCr ? CR_LINE : US_LINE};opacity:.5"></i>總資產</span>
      ${extras.map(e => `<span class="lg"><i style="background:${e.color}"></i>${e.label}</span>`).join('')}
    </div>`;
    container.innerHTML = legend + svg;

    const svgEl = container.querySelector('svg');
    const cursor = container.querySelector('.cursor-line');
    const tip = document.createElement('div'); tip.className = 'chart-tip'; tip.style.display = 'none';
    container.appendChild(tip);
    function handle(clientX) {
      const rect = svgEl.getBoundingClientRect();
      const sx = (clientX - rect.left) / rect.width * W;
      let idx = Math.round((sx - padL) / (chartW || 1) * (n - 1));
      idx = Math.max(0, Math.min(n - 1, idx));
      const r = rows[idx];
      cursor.setAttribute('x1', xAt(idx)); cursor.setAttribute('x2', xAt(idx));
      cursor.setAttribute('visibility', 'visible');
      tip.innerHTML = `<div class="tip-date">${App.Util.isoDate(r.date)}</div>
        <div><i style="background:${TW_LINE}"></i>${twLabel} <b>${valueFmt(r.tw)}</b></div>
        <div><i style="background:${US_LINE}"></i>${usLabel} <b>${valueFmt(r.us)}</b></div>
        ${hasCr ? `<div><i style="background:${CR_LINE}"></i>${crLabel} <b>${valueFmt(r.cr)}</b></div>` : ''}
        <div><i style="background:${hasCr ? CR_LINE : US_LINE};opacity:.5"></i>總資產 <b>${valueFmt(r.total)}</b></div>
        ${extras.map((e, ei) => `<div><i style="background:${e.color}"></i>${e.label} <b>${valueFmt(r.ex[ei])}</b></div>`).join('')}`;
      tip.style.display = 'block';
      const tipW = tip.offsetWidth || 132;
      const cxPx = xAt(idx) / W * rect.width;
      const left = Math.min(Math.max(cxPx - tipW / 2, 4), Math.max(4, rect.width - tipW - 4));
      tip.style.left = left + 'px'; tip.style.top = '4px';
    }
    attachInteractive(container, svgEl, cursor, tip, handle);
  }

  /* ---- 長條圖（報表用）----
   * items: [{label, value}]
   * opts: {height, colorFn(value)->color, valueFmt, taiwanColor}
   */
  function bars(container, items, opts) {
    container.innerHTML = '';
    if (!items || !items.length) { container.innerHTML = '<div class="chart-empty">暫無資料</div>'; return; }
    opts = opts || {};
    const H = opts.height || 200;
    const W = container.clientWidth || 340;
    const padL = 44, padR = 10, padT = 10, padB = 24;
    const chartW = W - padL - padR, chartH = H - padT - padB;
    const valueFmt = opts.valueFmt || (v => App.Util.fmtKMBB(v));

    let lo = 0, hi = 0;
    for (const it of items) { lo = Math.min(lo, it.value); hi = Math.max(hi, it.value); }
    const ticks = niceTicks(lo, hi, 4);
    const yLo = ticks[0], yHi = ticks[ticks.length - 1], ySpan = Math.max(yHi - yLo, 1);
    const yAt = v => padT + (1 - (v - yLo) / ySpan) * chartH;
    const bw = Math.min(28, chartW / items.length * 0.6);
    const step = chartW / items.length;

    let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}">`;
    for (const t of ticks) {
      const y = yAt(t);
      svg += `<line x1="${padL}" y1="${y}" x2="${padL + chartW}" y2="${y}" stroke="${t === 0 ? '#d6d3d1' : '#eee'}" stroke-width="1" ${t === 0 ? '' : 'stroke-dasharray="3 3"'}/>`;
      svg += `<text x="${padL - 6}" y="${y + 3}" text-anchor="end" font-size="9" fill="#78716c">${fmtAxis(t)}</text>`;
    }
    const y0 = yAt(0);
    items.forEach((it, i) => {
      const cx = padL + step * (i + 0.5);
      const y = yAt(it.value);
      const top = Math.min(y, y0), h = Math.abs(y - y0);
      const color = opts.colorFn ? opts.colorFn(it.value) : 'var(--ch-rep)';
      svg += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(h, 0.5).toFixed(1)}" rx="2" style="fill:${color}" opacity="0.78"><title>${it.label}: ${valueFmt(it.value)}</title></rect>`;
      svg += `<text x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="9" fill="#78716c">${it.label}</text>`;
    });
    svg += `</svg>`;
    container.innerHTML = svg;
  }

  /* ---- 報表欄位長條圖（對齊 iOS columnBarChart）----
   * items: [{label, netAsset, newInvestment, periodPnl, periodRealizedPnl, unrealizedPnl}]
   * col: 'netAsset' | 'newInvestment' | 'periodPnl' | 'realizedUnrealized'
   * 顏色：淨資產/本期投入=--ch-rep；本期損益=正紅負綠（台股慣例，--gain/--loss）；已實現/未實現=台股慣例(正紅負綠)
   */
  const C_BLUE = 'var(--ch-rep)', C_GREEN = '#3DAA6A', C_RED = '#D95555';
  function reportColumn(container, items, col) {
    container.innerHTML = '';
    if (!items || !items.length) { container.innerHTML = '<div class="chart-empty">暫無資料</div>'; return; }
    const H = 200, W = container.clientWidth || 340;
    const padL = 46, padR = 10, padT = 10, padB = 24;
    const chartW = W - padL - padR, chartH = H - padT - padB;

    // 取值範圍
    let lo = 0, hi = 0;
    const vals = it => col === 'realizedUnrealized' ? [it.periodRealizedPnl, it.unrealizedPnl]
      : col === 'netAsset' ? [it.netAsset]
        : col === 'newInvestment' ? [it.newInvestment] : [it.periodPnl];
    for (const it of items) for (const v of vals(it)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const ticks = niceTicks(lo, hi, 4);
    const yLo = ticks[0], yHi = ticks[ticks.length - 1], ySpan = Math.max(yHi - yLo, 1);
    const yAt = v => padT + (1 - (v - yLo) / ySpan) * chartH;
    const step = chartW / items.length;
    const bw = Math.min(26, step * 0.55);
    const y0 = yAt(0);

    let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" class="trend-svg">`;
    for (const t of ticks) {
      const y = yAt(t);
      svg += `<line x1="${padL}" y1="${y}" x2="${padL + chartW}" y2="${y}" stroke="${t === 0 ? '#d6d3d1' : '#eee'}" stroke-width="1" ${t === 0 ? '' : 'stroke-dasharray="3 3"'}/>`;
      svg += `<text x="${padL - 6}" y="${y + 3}" text-anchor="end" font-size="9" fill="#78716c">${fmtAxis(t)}</text>`;
    }
    function rect(cx, v, color, opacity) {
      const y = yAt(v), top = Math.min(y, y0), h = Math.max(Math.abs(y - y0), 0.5);
      return `<rect x="${(cx - bw / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="2" style="fill:${color}" opacity="${opacity}"/>`;
    }
    function dashRect(cx, v, color) {
      const y = yAt(v), top = Math.min(y, y0), h = Math.max(Math.abs(y - y0), 0.5);
      return `<rect x="${(cx - bw / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="none" style="stroke:${color}" stroke-width="1.3" stroke-dasharray="3 2"/>`;
    }
    items.forEach((it, i) => {
      const cx = padL + step * (i + 0.5);
      if (col === 'netAsset') svg += rect(cx, it.netAsset, C_BLUE, 0.72);
      else if (col === 'newInvestment') svg += rect(cx, it.newInvestment, C_BLUE, 0.72);
      else if (col === 'periodPnl') svg += rect(cx, it.periodPnl, it.periodPnl >= 0 ? 'var(--gain)' : 'var(--loss)', 0.74);
      else {
        // 已實現(實心) + 未實現(虛線外框)，台股慣例
        svg += rect(cx, it.periodRealizedPnl, it.periodRealizedPnl >= 0 ? C_RED : C_GREEN, 0.7);
        svg += dashRect(cx, it.unrealizedPnl, it.unrealizedPnl >= 0 ? C_RED : C_GREEN);
      }
      svg += `<text x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="9" fill="#78716c">${it.label}</text>`;
    });
    svg += `<line class="cursor-line" x1="0" y1="${padT}" x2="0" y2="${padT + chartH}" stroke="#a8a29e" stroke-width="1" stroke-dasharray="3 2" visibility="hidden"/>`;
    svg += `</svg>`;
    container.innerHTML = svg;

    // 點擊顯示 tooltip
    const svgEl = container.querySelector('svg');
    const cursor = container.querySelector('.cursor-line');
    const tip = document.createElement('div'); tip.className = 'chart-tip'; tip.style.display = 'none';
    container.appendChild(tip);
    const U = App.Util, UI = App.UI;
    function handle(clientX) {
      const rect2 = svgEl.getBoundingClientRect();
      const sx = (clientX - rect2.left) / rect2.width * W;
      let idx = Math.floor((sx - padL) / step);
      idx = Math.max(0, Math.min(items.length - 1, idx));
      const it = items[idx];
      const cx = padL + step * (idx + 0.5);
      cursor.setAttribute('x1', cx); cursor.setAttribute('x2', cx); cursor.setAttribute('visibility', 'visible');
      let body;
      if (col === 'realizedUnrealized') body =
        `<div><i style="background:${it.unrealizedPnl >= 0 ? C_RED : C_GREEN}"></i>未實現 <b>${U.fmtBannerSigned(it.unrealizedPnl)}</b></div>
         <div><i style="background:${it.periodRealizedPnl >= 0 ? C_RED : C_GREEN}"></i>已實現 <b>${U.fmtBannerSigned(it.periodRealizedPnl)}</b></div>`;
      else {
        const v = col === 'netAsset' ? it.netAsset : col === 'newInvestment' ? it.newInvestment : it.periodPnl;
        const lbl = col === 'netAsset' ? '總倉位' : col === 'newInvestment' ? '本期投入' : '本期損益';
        const txt = col === 'netAsset' ? U.fmtBanner(v) : U.fmtBannerSigned(v);
        body = `<div><b>${txt}</b> ${lbl}</div>`;
      }
      tip.innerHTML = `<div class="tip-date">${it.label}</div>${body}`;
      tip.style.display = 'block';
      const tipW = tip.offsetWidth || 132;
      const cxPx = cx / W * rect2.width;
      const left = Math.min(Math.max(cxPx - tipW / 2, 4), Math.max(4, rect2.width - tipW - 4));
      tip.style.left = left + 'px'; tip.style.top = '4px';
    }
    attachInteractive(container, svgEl, cursor, tip, handle);
  }

  /* ---- 通用多序列折線圖（淨資產 / 流動資金 / 負債等）----
   * points: [{date, values:{...}}]
   * opts: {series: [{key,label,color,fill}], xLabels, valueFmt, height}
   */
  function lineChart(container, points, opts) {
    container.innerHTML = '';
    if (!points || !points.length) { container.innerHTML = '<div class="chart-empty">暫無歷史資料</div>'; return; }
    opts = opts || {};
    const series = opts.series || [];
    const valueFmt = opts.valueFmt || (v => App.Util.fmtKMBB(v));
    const H = opts.height || 200;
    const W = container.clientWidth || 340;
    const padL = 46, padR = 10, padT = 18, padB = 22;   // 上方留白給最高點標籤
    const chartW = W - padL - padR, chartH = H - padT - padB;

    const rows = points.map(p => ({ date: p.date, vals: series.map(s => p.values[s.key] || 0) }));
    let lo = Infinity, hi = -Infinity;
    for (const r of rows) for (const v of r.vals) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const ticks = niceRange(lo, hi, 4), labels = axisLabels(ticks);
    const yLo = ticks[0], yHi = ticks[ticks.length - 1], ySpan = Math.max(yHi - yLo, 1e-9);
    const n = rows.length;
    const xAt = i => padL + (n > 1 ? (i / (n - 1)) * chartW : chartW / 2);
    const yAt = v => padT + (1 - (v - yLo) / ySpan) * chartH;
    const y0 = yAt(Math.max(yLo, Math.min(0, yHi))); // 面積底：0 在軸內用 0，否則用軸底
    const fwd = pts => pts.map((p, i) => (i === 0 ? 'M' : 'L') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');

    let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" class="trend-svg">`;
    ticks.forEach((t, ti) => {
      const y = yAt(t);
      svg += `<line x1="${padL}" y1="${y}" x2="${padL + chartW}" y2="${y}" stroke="${t === 0 ? '#d6d3d1' : '#eee'}" stroke-width="1" ${t === 0 ? '' : 'stroke-dasharray="3 3"'}/>`;
      svg += `<text x="${padL - 6}" y="${y + 3}" text-anchor="end" font-size="9" fill="#78716c">${labels[ti]}</text>`;
    });
    series.forEach((s, si) => {
      const pts = rows.map((r, i) => [xAt(i), yAt(r.vals[si])]);
      if (s.fill && n > 0) {
        svg += `<path d="${fwd(pts)} L${pts[n - 1][0].toFixed(1)},${y0} L${pts[0][0].toFixed(1)},${y0} Z" style="fill:${s.color}" opacity="0.14"/>`;
      }
      svg += `<path d="${fwd(pts)}" fill="none" style="stroke:${s.color}" stroke-width="1.8" ${s.dash ? 'stroke-dasharray="4 3"' : ''} stroke-linejoin="round"/>`;
    });
    if (opts.xLabels) for (const e of opts.xLabels)
      svg += `<text x="${xAt(e.idx)}" y="${H - 6}" text-anchor="middle" font-size="9" fill="#78716c">${e.label}</text>`;
    // 最高／最低點標記（第一條線）：圓點＋「高／低 數字」；標籤靠邊時改靠左／靠右對齊，放不下就換到點的另一側
    const ex = opts.marks === false || !series.length ? null : extremes(rows.map(r => r.vals[0]));
    if (ex) {
      const mfmt = opts.markFmt || (v => App.Util.fmtKMBB(v));
      const mark = (i, isHi) => {
        const v = rows[i].vals[0], x = xAt(i), y = yAt(v);
        const above = isHi ? (y - 16 >= 0) : (y + 15 > padT + chartH);
        const anchor = x < padL + 36 ? 'start' : x > padL + chartW - 36 ? 'end' : 'middle';
        const tx = anchor === 'start' ? x - 3 : anchor === 'end' ? x + 3 : x;
        return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.4" style="fill:${series[0].color};stroke:var(--card)" stroke-width="1.6"/>`
          + `<text class="ch-mark" x="${tx.toFixed(1)}" y="${(above ? y - 7 : y + 14).toFixed(1)}" text-anchor="${anchor}">${isHi ? '高' : '低'} ${mfmt(v)}</text>`;
      };
      svg += mark(ex.hi, true) + mark(ex.lo, false);
    }
    svg += `<line class="cursor-line" x1="0" y1="${padT}" x2="0" y2="${padT + chartH}" stroke="#a8a29e" stroke-width="1" stroke-dasharray="3 2" visibility="hidden"/>`;
    svg += `</svg>`;

    const legend = `<div class="chart-legend">${series.map(s => `<span class="lg"><i style="background:${s.color}"></i>${s.label}</span>`).join('')}</div>`;
    container.innerHTML = legend + svg;

    const svgEl = container.querySelector('svg');
    const cursor = container.querySelector('.cursor-line');
    const tip = document.createElement('div'); tip.className = 'chart-tip'; tip.style.display = 'none';
    container.appendChild(tip);
    function handle(clientX) {
      const rect = svgEl.getBoundingClientRect();
      const sx = (clientX - rect.left) / rect.width * W;
      let idx = Math.round((sx - padL) / (chartW || 1) * (n - 1));
      idx = Math.max(0, Math.min(n - 1, idx));
      const r = rows[idx];
      cursor.setAttribute('x1', xAt(idx)); cursor.setAttribute('x2', xAt(idx));
      cursor.setAttribute('visibility', 'visible');
      tip.innerHTML = `<div class="tip-date">${App.Util.isoDate(r.date)}</div>` +
        series.map((s, si) => `<div><i style="background:${s.color}"></i>${s.label} <b>${valueFmt(r.vals[si])}</b></div>`).join('');
      tip.style.display = 'block';
      const tipW = tip.offsetWidth || 132;
      const cxPx = xAt(idx) / W * rect.width;
      const left = Math.min(Math.max(cxPx - tipW / 2, 4), Math.max(4, rect.width - tipW - 4));
      tip.style.left = left + 'px'; tip.style.top = '4px';
    }
    attachInteractive(container, svgEl, cursor, tip, handle);
  }

  /* ---- 通用長條圖（淨資產 / 漲幅；支援負值基線、依值上色）----
   * items: [{label, fullLabel?, value}]
   * opts: {valueFmt, colorOf(value)->color, height}
   */
  function barChart(container, items, opts) {
    container.innerHTML = '';
    if (!items || !items.length) { container.innerHTML = '<div class="chart-empty">暫無資料</div>'; return; }
    opts = opts || {};
    const valueFmt = opts.valueFmt || (v => App.Util.fmtKMBB(v));
    const colorOf = opts.colorOf || (() => C_BLUE);
    const H = opts.height || 220, W = container.clientWidth || 340;
    const padL = 46, padR = 10, padT = 12, padB = 26;
    const chartW = W - padL - padR, chartH = H - padT - padB;
    let lo = 0, hi = 0;
    for (const it of items) { lo = Math.min(lo, it.value); hi = Math.max(hi, it.value); }
    const ticks = niceTicks(lo, hi, 4);
    const yLo = ticks[0], yHi = ticks[ticks.length - 1], ySpan = Math.max(yHi - yLo, 1);
    const yAt = v => padT + (1 - (v - yLo) / ySpan) * chartH;
    const step = chartW / items.length;
    const bw = Math.min(30, step * 0.6);
    const y0 = yAt(0);

    let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" class="trend-svg">`;
    for (const t of ticks) {
      const y = yAt(t);
      svg += `<line x1="${padL}" y1="${y}" x2="${padL + chartW}" y2="${y}" stroke="${t === 0 ? '#d6d3d1' : '#eee'}" stroke-width="1" ${t === 0 ? '' : 'stroke-dasharray="3 3"'}/>`;
      svg += `<text x="${padL - 6}" y="${y + 3}" text-anchor="end" font-size="9" fill="#78716c">${fmtAxis(t)}</text>`;
    }
    items.forEach((it, i) => {
      const cx = padL + step * (i + 0.5);
      const y = yAt(it.value), top = Math.min(y, y0), h = Math.max(Math.abs(y - y0), 0.5);
      svg += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="2" style="fill:${colorOf(it.value)}" opacity="0.82"/>`;
      svg += `<text x="${cx.toFixed(1)}" y="${H - 9}" text-anchor="middle" font-size="9" fill="#78716c">${it.label}</text>`;
    });
    svg += `<line class="cursor-line" x1="0" y1="${padT}" x2="0" y2="${padT + chartH}" stroke="#a8a29e" stroke-width="1" stroke-dasharray="3 2" visibility="hidden"/>`;
    svg += `</svg>`;
    container.innerHTML = svg;

    const svgEl = container.querySelector('svg');
    const cursor = container.querySelector('.cursor-line');
    const tip = document.createElement('div'); tip.className = 'chart-tip'; tip.style.display = 'none';
    container.appendChild(tip);
    function handle(clientX) {
      const rect2 = svgEl.getBoundingClientRect();
      const sx = (clientX - rect2.left) / rect2.width * W;
      let idx = Math.floor((sx - padL) / step);
      idx = Math.max(0, Math.min(items.length - 1, idx));
      const it = items[idx];
      const cx = padL + step * (idx + 0.5);
      cursor.setAttribute('x1', cx); cursor.setAttribute('x2', cx); cursor.setAttribute('visibility', 'visible');
      tip.innerHTML = `<div class="tip-date">${it.fullLabel || it.label}</div><div><b style="color:${colorOf(it.value)}">${valueFmt(it.value)}</b></div>`;
      tip.style.display = 'block';
      const tipW = tip.offsetWidth || 132;
      const cxPx = cx / W * rect2.width;
      const left = Math.min(Math.max(cxPx - tipW / 2, 4), Math.max(4, rect2.width - tipW - 4));
      tip.style.left = left + 'px'; tip.style.top = '4px';
    }
    attachInteractive(container, svgEl, cursor, tip, handle);
  }

  /* ---- 雙序列疊長條（投入 寬/後 + 損益 窄/前，對齊參考「帳戶改變＋持倉盈虧」）----
   * items: [{label, fullLabel?, a, b}]；opts: {colorA,colorB,labelA,labelB,valueFmt,height}
   */
  function dualBars(container, items, opts) {
    container.innerHTML = '';
    if (!items || !items.length) { container.innerHTML = '<div class="chart-empty">暫無資料</div>'; return; }
    opts = opts || {};
    const valueFmt = opts.valueFmt || (v => App.Util.fmtKMBB(v));
    const cA = opts.colorA || 'var(--ch-in)', cB = opts.colorB || 'var(--ch-pl)';
    const labelA = opts.labelA || 'A', labelB = opts.labelB || 'B';
    const H = opts.height || 220, W = container.clientWidth || 340;
    const padL = 46, padR = 10, padT = 12, padB = 26;
    const chartW = W - padL - padR, chartH = H - padT - padB;
    let lo = 0, hi = 0;
    for (const it of items) { lo = Math.min(lo, it.a, it.b); hi = Math.max(hi, it.a, it.b); }
    const ticks = niceTicks(lo, hi, 4);
    const yLo = ticks[0], yHi = ticks[ticks.length - 1], ySpan = Math.max(yHi - yLo, 1);
    const yAt = v => padT + (1 - (v - yLo) / ySpan) * chartH;
    const step = chartW / items.length;
    const wideW = Math.min(30, step * 0.62), narrowW = Math.min(15, step * 0.30);
    const y0 = yAt(0);

    let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" class="trend-svg">`;
    for (const t of ticks) {
      const y = yAt(t);
      svg += `<line x1="${padL}" y1="${y}" x2="${padL + chartW}" y2="${y}" stroke="${t === 0 ? '#d6d3d1' : '#eee'}" stroke-width="1" ${t === 0 ? '' : 'stroke-dasharray="3 3"'}/>`;
      svg += `<text x="${padL - 6}" y="${y + 3}" text-anchor="end" font-size="9" fill="#78716c">${fmtAxis(t)}</text>`;
    }
    const rect = (cx, v, w, color, op) => {
      const y = yAt(v), top = Math.min(y, y0), h = Math.max(Math.abs(y - y0), 0.5);
      return `<rect x="${(cx - w / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="2" style="fill:${color}" opacity="${op}"/>`;
    };
    items.forEach((it, i) => {
      const cx = padL + step * (i + 0.5);
      svg += rect(cx, it.a, wideW, cA, 0.9);    // 投入：寬、後
      svg += rect(cx, it.b, narrowW, cB, 0.95); // 損益：窄、前
      svg += `<text x="${cx.toFixed(1)}" y="${H - 9}" text-anchor="middle" font-size="9" fill="#78716c">${it.label}</text>`;
    });
    svg += `<line class="cursor-line" x1="0" y1="${padT}" x2="0" y2="${padT + chartH}" stroke="#a8a29e" stroke-width="1" stroke-dasharray="3 2" visibility="hidden"/>`;
    svg += `</svg>`;
    const legend = `<div class="chart-legend"><span class="lg"><i style="background:${cA}"></i>${labelA}</span><span class="lg"><i style="background:${cB}"></i>${labelB}</span></div>`;
    container.innerHTML = legend + svg;

    const svgEl = container.querySelector('svg');
    const cursor = container.querySelector('.cursor-line');
    const tip = document.createElement('div'); tip.className = 'chart-tip'; tip.style.display = 'none';
    container.appendChild(tip);
    function handle(clientX) {
      const rect2 = svgEl.getBoundingClientRect();
      const sx = (clientX - rect2.left) / rect2.width * W;
      let idx = Math.floor((sx - padL) / step);
      idx = Math.max(0, Math.min(items.length - 1, idx));
      const it = items[idx];
      const cx = padL + step * (idx + 0.5);
      cursor.setAttribute('x1', cx); cursor.setAttribute('x2', cx); cursor.setAttribute('visibility', 'visible');
      tip.innerHTML = `<div class="tip-date">${it.fullLabel || it.label}</div>
        <div><i style="background:${cA}"></i>${labelA} <b>${valueFmt(it.a)}</b></div>
        <div><i style="background:${cB}"></i>${labelB} <b>${valueFmt(it.b)}</b></div>`;
      tip.style.display = 'block';
      const tipW = tip.offsetWidth || 132;
      const cxPx = cx / W * rect2.width;
      const left = Math.min(Math.max(cxPx - tipW / 2, 4), Math.max(4, rect2.width - tipW - 4));
      tip.style.left = left + 'px'; tip.style.top = '4px';
    }
    attachInteractive(container, svgEl, cursor, tip, handle);
  }

  /* ---- 兩線比較圖（個股頁）：主線 a（市值／股價）對 成本線 b（成本／均價，階梯虛線）----
   * 兩線之間上色：a 在 b 上方＝賺（紅）、下方＝賠（綠）；買進／賣出各一個圓點
   * points: [{ date:'YYYY-MM-DD', a:number, b:number|null }]（b 為 null＝當時沒有持股，成本線中斷）
   * opts: { aLabel, bLabel, color, valueFmt, height, xLabels:[{idx,label}], marks:[{idx, type:'BUY'|'SELL', text}],
   *         extremeFmt?(v) → 有給就標出主線的最高／最低點與數值 }
   */
  let cmpSeq = 0;
  function compareChart(container, points, opts) {
    container.innerHTML = '';
    if (!points || points.length < 2) { container.innerHTML = '<div class="chart-empty">資料不足，還畫不出走勢</div>'; return; }
    opts = opts || {};
    const valueFmt = opts.valueFmt || (v => App.Util.fmtKMBB(v));
    const color = opts.color || 'var(--ch-mv)', GAIN = '#E53935', LOSS = '#43A047';
    const H = opts.height || 210, W = container.clientWidth || 340;
    const padL = 46, padR = 10, padT = opts.extremeFmt ? 20 : 12, padB = 22;   // 有最高點標籤時上方多留一點
    const chartW = W - padL - padR, chartH = H - padT - padB, n = points.length;
    let lo = Infinity, hi = -Infinity;
    for (const p of points) { lo = Math.min(lo, p.a); hi = Math.max(hi, p.a); if (p.b != null) { lo = Math.min(lo, p.b); hi = Math.max(hi, p.b); } }
    const ticks = niceRange(lo, hi, 4), labels = axisLabels(ticks);
    const yLo = ticks[0], yHi = ticks[ticks.length - 1], ySpan = Math.max(yHi - yLo, 1e-9);
    const xAt = i => padL + (i / (n - 1)) * chartW;
    const yAt = v => padT + (1 - (v - yLo) / ySpan) * chartH;
    const f = v => v.toFixed(1);
    const bOf = i => points[i].b != null ? points[i].b : points[i].a;   // 沒持股的區段：成本線貼著主線（中間不上色）

    const aPath = points.map((p, i) => (i ? 'L' : 'M') + f(xAt(i)) + ',' + f(yAt(p.a))).join(' ');
    // 成本線：階梯（先橫後直）；null 區段斷開
    let bPath = '', pen = false;
    points.forEach((p, i) => {
      if (p.b == null) { pen = false; return; }
      if (!pen) { bPath += ` M${f(xAt(i))},${f(yAt(p.b))}`; pen = true; }
      else bPath += ` L${f(xAt(i))},${f(yAt(points[i - 1].b != null ? points[i - 1].b : p.b))} L${f(xAt(i))},${f(yAt(p.b))}`;
    });
    // 上色用的成本邊界（含 null 區段，連續）與兩線之間的面積
    let bEdge = `M${f(xAt(0))},${f(yAt(bOf(0)))}`;
    for (let i = 1; i < n; i++) bEdge += ` L${f(xAt(i))},${f(yAt(bOf(i - 1)))} L${f(xAt(i))},${f(yAt(bOf(i)))}`;
    let back = '';
    for (let i = n - 1; i >= 1; i--) back += ` L${f(xAt(i))},${f(yAt(bOf(i)))} L${f(xAt(i))},${f(yAt(bOf(i - 1)))}`;
    const area = `${aPath}${back} L${f(xAt(0))},${f(yAt(bOf(0)))} Z`;
    const id = 'cmp' + (++cmpSeq);

    let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" class="trend-svg">`;
    svg += `<defs><clipPath id="${id}u"><path d="${bEdge} L${f(xAt(n - 1))},0 L${f(xAt(0))},0 Z"/></clipPath><clipPath id="${id}d"><path d="${bEdge} L${f(xAt(n - 1))},${H} L${f(xAt(0))},${H} Z"/></clipPath></defs>`;
    ticks.forEach((t, ti) => {
      const y = yAt(t);
      svg += `<line x1="${padL}" y1="${y}" x2="${padL + chartW}" y2="${y}" stroke="${t === 0 ? '#d6d3d1' : '#eee'}" stroke-width="1" ${t === 0 ? '' : 'stroke-dasharray="3 3"'}/>`;
      svg += `<text x="${padL - 6}" y="${y + 3}" text-anchor="end" font-size="9" fill="#78716c">${labels[ti]}</text>`;
    });
    svg += `<path d="${area}" fill="${GAIN}" opacity="0.13" clip-path="url(#${id}u)"/><path d="${area}" fill="${LOSS}" opacity="0.17" clip-path="url(#${id}d)"/>`;
    if (bPath) svg += `<path d="${bPath}" fill="none" stroke="#78716c" stroke-width="1.5" stroke-dasharray="5 3"/>`;
    svg += `<path d="${aPath}" fill="none" style="stroke:${color}" stroke-width="2" stroke-linejoin="round"/>`;
    for (const m of opts.marks || []) {
      if (m.idx == null || m.idx < 0 || m.idx >= n) continue;
      svg += `<circle cx="${f(xAt(m.idx))}" cy="${f(yAt(points[m.idx].a))}" r="4" style="fill:var(--card)" stroke="${m.type === 'SELL' ? LOSS : GAIN}" stroke-width="2"/>`;
    }
    svg += `<circle cx="${f(xAt(n - 1))}" cy="${f(yAt(points[n - 1].a))}" r="3.2" style="fill:${color}"/>`;
    // 主線的最高／最低點：圓點＋「高／低 數值」；靠邊時改靠左／靠右對齊，放不下就換到點的另一側
    const ex = opts.extremeFmt ? extremes(points.map(p => p.a)) : null;
    if (ex) {
      const mark = (i, isHi) => {
        const x = xAt(i), y = yAt(points[i].a);
        const above = isHi ? (y - 16 >= 0) : (y + 15 > padT + chartH);
        const anchor = x < padL + 40 ? 'start' : x > padL + chartW - 40 ? 'end' : 'middle';
        const tx = anchor === 'start' ? x - 3 : anchor === 'end' ? x + 3 : x;
        return `<circle cx="${f(x)}" cy="${f(y)}" r="3.2" style="fill:${color};stroke:var(--card)" stroke-width="1.5"/>`
          + `<text class="ch-mark" x="${f(tx)}" y="${f(above ? y - 7 : y + 14)}" text-anchor="${anchor}">${isHi ? '高' : '低'} ${opts.extremeFmt(points[i].a)}</text>`;
      };
      svg += mark(ex.hi, true) + mark(ex.lo, false);
    }
    if (opts.xLabels) for (const e of opts.xLabels)
      svg += `<text x="${xAt(e.idx)}" y="${H - 6}" text-anchor="middle" font-size="9" fill="#78716c">${e.label}</text>`;
    svg += `<line class="cursor-line" x1="0" y1="${padT}" x2="0" y2="${padT + chartH}" stroke="#a8a29e" stroke-width="1" stroke-dasharray="3 2" visibility="hidden"/></svg>`;
    container.innerHTML = svg;

    const svgEl = container.querySelector('svg'), cursor = container.querySelector('.cursor-line');
    const tip = document.createElement('div'); tip.className = 'chart-tip'; tip.style.display = 'none';
    container.appendChild(tip);
    const marksAt = {};
    for (const m of opts.marks || []) (marksAt[m.idx] = marksAt[m.idx] || []).push(m);
    function handle(clientX) {
      const rect = svgEl.getBoundingClientRect();
      const sx = (clientX - rect.left) / rect.width * W;
      const idx = Math.max(0, Math.min(n - 1, Math.round((sx - padL) / (chartW || 1) * (n - 1))));
      const p = points[idx];
      cursor.setAttribute('x1', xAt(idx)); cursor.setAttribute('x2', xAt(idx)); cursor.setAttribute('visibility', 'visible');
      const diff = p.b != null ? p.a - p.b : null;
      tip.innerHTML = `<div class="tip-date">${p.date}</div>`
        + `<div><i style="background:${color}"></i>${opts.aLabel || ''} <b>${valueFmt(p.a)}</b></div>`
        + (p.b != null ? `<div><i style="background:#78716c"></i>${opts.bLabel || ''} <b>${valueFmt(p.b)}</b></div>` : '')
        + (diff != null && p.b ? `<div style="color:${diff >= 0 ? GAIN : LOSS}">${diff >= 0 ? '賺' : '賠'} <b>${(diff >= 0 ? '+' : '') + (diff / p.b * 100).toFixed(2)}%</b></div>` : '')
        + (marksAt[idx] || []).map(m => `<div style="color:${m.type === 'SELL' ? LOSS : GAIN}">${m.text}</div>`).join('');
      tip.style.display = 'block';
      const tipW = tip.offsetWidth || 132, cxPx = xAt(idx) / W * rect.width;
      tip.style.left = Math.min(Math.max(cxPx - tipW / 2, 4), Math.max(4, rect.width - tipW - 4)) + 'px'; tip.style.top = '4px';
    }
    attachInteractive(container, svgEl, cursor, tip, handle);
  }

  // ---- 記帳圖表（堆疊月長條、年度收支並排長條）-------------------------------
  // 顏色一律由呼叫端傳 CSS 變數字串（var(--g-need)），淺色／深色主題才會跟著換
  function escHtml(v) {
    return String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  // 圖上的金額：≥ 1 萬寫成「x.x萬」（整數不帶 .0），其餘千分位
  function wanLabel(v) {
    const a = Math.abs(v);
    if (a >= 10000) return (v < 0 ? '−' : '') + (+(a / 10000).toFixed(1)).toString() + '萬';
    return Math.round(v).toLocaleString('en-US');
  }
  // 由基準線往上堆；y 是距繪圖區頂端的位置，第二段起（前面已有段）每段底部留 gap
  function stackSegments(values, max, height, gap) {
    let cum = 0, seen = false;
    return values.map(v => {
      const px = max > 0 && v > 0 ? v / max * height : 0;
      if (!px) return { y: height - cum, h: 0 };
      cum += px;
      const h = Math.max(px - (seen ? gap : 0), 1);
      seen = true;
      return { y: height - cum, h };
    });
  }
  // 外端圓角、靠基準線那端直角
  function roundedBar(x, y, w, h, r) {
    r = Math.min(r, h, w / 2);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }
  function niceAmtStep(mx, steps) {
    return steps.find(s => mx / s <= 4.6) || Math.pow(10, Math.ceil(Math.log10(mx / 4.6)));
  }
  function legendHtml(items) {
    return items.length ? `<div class="chart-legend wrap">${items.join('')}</div>` : '';
  }

  // 每月堆疊長條。months：12 格，values 為 null 的月份只留 x 軸標籤
  function stackedMonths(container, opts) {
    const W = chartW(opts), H = typeof opts.height === 'number' ? opts.height : 178, T = 14, B = 20, L = 30, ph = H - T - B, gap = 2;
    const months = opts.months || [], colors = opts.colors || [], pct = opts.mode === 'pct';
    const slot = (W - L) / Math.max(months.length, 1), bw = Math.round(slot * 0.74);
    const totals = months.map(m => m.values ? m.values.reduce((a, b) => a + b, 0) : 0);
    const raw = Math.max(1, ...totals);
    // opts.totals：每根上方標合計（單位萬，一位小數），上方多留一點空間
    const max = pct ? 1 : raw * (opts.totals ? 1.12 : 1.06), step = pct ? 0.5 : niceAmtStep(raw, [2000, 5000, 10000, 20000, 50000, 100000, 200000]);
    const Y = v => T + ph - v / max * ph;
    let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="每月支出走勢">`;
    for (let v = 0; v <= max + 1e-9; v += step)
      s += `<line class="grid" x1="${L}" x2="${W}" y1="${Y(v)}" y2="${Y(v)}"/><text class="ax" x="${L - 6}" y="${Y(v) + 3}" text-anchor="end">${pct ? Math.round(v * 100) + '%' : v ? wanLabel(v) : '0'}</text>`;
    months.forEach((m, i) => {
      const on = opts.allOn || m.ym === opts.selected, x = L + i * slot + (slot - bw) / 2;
      if (m.values) {
        const vals = pct ? m.values.map(v => totals[i] ? v / totals[i] : 0) : m.values;
        const segs = stackSegments(vals, max, ph, gap);
        let last = -1; segs.forEach((g, j) => { if (g.h > 0) last = j; });
        s += `<g opacity="${on ? 1 : 0.36}">`;
        segs.forEach((g, j) => {
          if (!g.h) return;
          const fill = `style="fill:${colors[j] || 'var(--chev)'}"`;
          s += j === last ? `<path d="${roundedBar(x, T + g.y, bw, g.h, 4)}" ${fill}/>` : `<rect x="${x}" y="${T + g.y}" width="${bw}" height="${g.h}" ${fill}/>`;
        });
        s += '</g>';
        if (opts.totals && !pct && totals[i] >= 500) s += `<text class="vl${on ? '' : ' off'}" x="${x + bw / 2}" y="${Y(totals[i]) - 4}">${+(totals[i] / 10000).toFixed(1)}</text>`;
      }
      s += `<text class="xl${on && !opts.allOn ? ' on' : ''}" x="${x + bw / 2}" y="${H - 5}">${escHtml(m.label)}</text>`;
    });
    const showAvg = !pct && typeof opts.avg === 'number';
    if (showAvg) s += `<line class="avg" x1="${L}" x2="${W}" y1="${Y(opts.avg)}" y2="${Y(opts.avg)}"/>`;
    // 平均線右端標數字（萬，一位小數），壓在線上方
    if (showAvg && opts.avgLabel && opts.avg > 0) s += `<text class="avg-t" x="${W - 2}" y="${Y(opts.avg) - 4}">均 ${+(opts.avg / 10000).toFixed(1)}</text>`;
    months.forEach((m, i) => { s += `<rect class="hit" data-ym="${escHtml(m.ym)}" x="${L + i * slot}" y="0" width="${slot}" height="${H}" fill="transparent"/>`; });
    const items = (opts.legend || []).map(l => `<span class="lg"><i style="background:${l.color}"></i>${escHtml(l.label)}</span>`);
    if (showAvg && !opts.avgLabel) items.push(`<span class="lg avgk"><i></i>月均 ${wanLabel(opts.avg)}</span>`);
    container.innerHTML = s + '</svg>' + legendHtml(items);
    // 用 onclick 屬性而非 addEventListener：重畫時不會疊出多個監聽
    container.onclick = e => {
      const hit = e.target && e.target.closest ? e.target.closest('[data-ym]') : null;
      if (hit && opts.onPick) opts.onPick(hit.getAttribute('data-ym'));
    };
  }

  // 圖寬：呼叫端傳容器寬度，viewBox 才會剛好填滿（固定 319 時高的容器會在左右留白）
  // 年份多、格子窄時 X 軸改寫成「'14」，避免四位數年份互相重疊
  const yearLabel = (label, slot) => slot < 34 && /^\d{4}$/.test(String(label)) ? "'" + String(label).slice(2) : String(label);
  function chartW(opts) { return typeof opts.width === 'number' && opts.width > 0 ? Math.max(240, Math.round(opts.width)) : 319; }

  // 環形圓餅。items：[{ value, color }]，從 12 點鐘方向順時針；中央文字由呼叫端用 HTML 疊上去
  function donutSvg(items, opts) {
    opts = opts || {};
    const size = opts.size || 104, width = opts.width || 16, gap = opts.gap === undefined ? 2 : opts.gap;
    const r = (size - width) / 2, c = 2 * Math.PI * r, mid = size / 2;
    const live = (items || []).filter(x => x.value > 0), total = live.reduce((a, x) => a + x.value, 0);
    let s = `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="支出占比">`;
    const ring = (len, off, color) => `<circle cx="${mid}" cy="${mid}" r="${r}" fill="none" stroke-width="${width}" style="stroke:${color}" stroke-dasharray="${len.toFixed(2)} ${(c - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 ${mid} ${mid})"/>`;
    if (!total) return s + `<circle cx="${mid}" cy="${mid}" r="${r}" fill="none" stroke-width="${width}" style="stroke:var(--soft)"/></svg>`;
    let off = 0;
    live.forEach(x => {
      const part = x.value / total * c;
      s += ring(live.length === 1 ? c : Math.max(part - gap, 0.5), off, x.color);
      off += part;
    });
    return s + '</svg>';
  }

  // 年度收入／支出並排長條。inc/exp 是（推估）全年，incActual/expActual 是已發生的部分
  function yearPairs(container, opts) {
    const W = chartW(opts), H = typeof opts.height === 'number' ? opts.height : 196, T = 18, B = 22, L = 32, ph = H - T - B, gap = 2;
    const years = opts.years || [], slot = (W - L) / Math.max(years.length, 1), bw = Math.round(Math.min(44, (slot - gap) * 0.42));
    const act = (v, a) => (typeof a === 'number' ? a : v);
    const mx = Math.max(0, ...years.flatMap(r => [r.inc, r.exp]));
    const step = niceAmtStep(mx || 1, [200000, 500000, 1000000, 2000000, 5000000]), max = mx > 0 ? mx * 1.08 : 1;
    const Y = v => T + ph - v / max * ph, y0 = Y(0);
    let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="各年度收入與支出">`;
    for (let v = 0; v <= max; v += step)
      s += `<line class="grid" x1="${L}" x2="${W}" y1="${Y(v)}" y2="${Y(v)}"/><text class="ax" x="${L - 6}" y="${Y(v) + 3}" text-anchor="end">${v ? wanLabel(v) : '0'}</text>`;
    let anyEst = false;
    years.forEach((r, i) => {
      const on = opts.allOn || r.year === opts.selected, x0 = L + i * slot + (slot - bw * 2 - gap) / 2;
      s += `<g opacity="${on ? 1 : 0.4}">`;
      [['inc', r.inc, act(r.inc, r.incActual)], ['exp', r.exp, act(r.exp, r.expActual)]].forEach(([k, v, a], j) => {
        const x = x0 + j * (bw + gap), fill = `style="fill:var(--c-${k})"`;
        if (a < v) {
          anyEst = true;
          // 已發生的部分實色（直角），推估多出來的部分淡色並圓外端
          s += `<rect x="${x}" y="${Y(a)}" width="${bw}" height="${Math.max(y0 - Y(a), 0)}" ${fill}/>`
            + `<path d="${roundedBar(x, Y(v), bw, Math.max(Y(a) - Y(v) - gap, 1), 4)}" ${fill} opacity=".35"/>`;
        } else if (v > 0) s += `<path d="${roundedBar(x, Y(v), bw, y0 - Y(v), 4)}" ${fill}/>`;
        if (on) s += `<text class="vl" x="${x + bw / 2}" y="${Y(v) - 5}">${Math.round(v / 10000)}</text>`;
      });
      s += `</g><text class="xl${on && !opts.allOn ? ' on' : ''}" x="${x0 + bw + gap / 2}" y="${H - 6}">${escHtml(yearLabel(r.label, slot))}</text>`;
      s += `<rect class="hit" data-year="${escHtml(r.year)}" x="${L + i * slot}" y="0" width="${slot}" height="${H}" fill="transparent"/>`;
    });
    const items = ['<span class="lg"><i style="background:var(--c-inc)"></i>收入</span>', '<span class="lg"><i style="background:var(--c-exp)"></i>支出</span>'];
    if (anyEst) items.push('<span class="lg est"><i style="background:var(--text)"></i>淺色＝今年推估的部分</span>');
    container.innerHTML = s + '</svg>' + legendHtml(items);
    container.onclick = e => {
      const hit = e.target && e.target.closest ? e.target.closest('[data-year]') : null;
      if (!hit || !opts.onPick) return;
      const raw = hit.getAttribute('data-year'), y = years.find(r => String(r.year) === raw);
      opts.onPick(y ? y.year : raw);
    };
  }

  // 單一數列的年度長條（大類／細項內頁）。value 是（推估）全年，actual 是已發生的部分
  function yearBars(container, opts) {
    const W = chartW(opts), H = typeof opts.height === 'number' ? opts.height : 170, T = 20, B = 22, L = 32, ph = H - T - B;
    const years = opts.years || [], slot = (W - L) / Math.max(years.length, 1), bw = Math.round(Math.min(56, slot * 0.62)), color = opts.color || 'var(--accent)';
    const mx = Math.max(0, ...years.map(r => r.value));
    const step = niceAmtStep(mx || 1, [10000, 20000, 50000, 100000, 200000, 500000, 1000000, 2000000]), max = mx > 0 ? mx * 1.08 : 1;
    const Y = v => T + ph - v / max * ph, y0 = Y(0);
    let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="各年度金額">`;
    for (let v = 0; v <= max; v += step)
      s += `<line class="grid" x1="${L}" x2="${W}" y1="${Y(v)}" y2="${Y(v)}"/><text class="ax" x="${L - 6}" y="${Y(v) + 3}" text-anchor="end">${v ? wanLabel(v) : '0'}</text>`;
    let anyEst = false;
    years.forEach((r, i) => {
      const on = r.year === opts.selected, x = L + i * slot + (slot - bw) / 2, v = r.value, a = typeof r.actual === 'number' ? r.actual : v;
      const fill = `style="fill:${color}"`;
      s += `<g opacity="${on ? 1 : 0.4}">`;
      if (a < v) {
        anyEst = true;
        s += `<rect x="${x}" y="${Y(a)}" width="${bw}" height="${Math.max(y0 - Y(a), 0)}" ${fill}/>`
          + `<path d="${roundedBar(x, Y(v), bw, Math.max(Y(a) - Y(v) - 2, 1), 4)}" ${fill} opacity=".35"/>`;
      } else if (v > 0) s += `<path d="${roundedBar(x, Y(v), bw, y0 - Y(v), 4)}" ${fill}/>`;
      s += '</g>';
      // 長條上的數字一律以萬為單位、不加「萬」字（左側刻度有單位）
      const vt = String(+(v / 10000).toFixed(v >= 1000000 ? 0 : 1));
      if (v >= 500) s += `<text class="vl${on ? '' : ' off'}" x="${x + bw / 2}" y="${Y(v) - 5}">${vt}</text>`;
      s += `<text class="xl${on ? ' on' : ''}" x="${x + bw / 2}" y="${H - 6}">${escHtml(yearLabel(r.label, slot))}</text>`;
      s += `<rect class="hit" data-year="${escHtml(r.year)}" x="${L + i * slot}" y="0" width="${slot}" height="${H}" fill="transparent"/>`;
    });
    const items = anyEst ? ['<span class="lg est"><i style="background:var(--text)"></i>淺色＝今年推估的部分</span>'] : [];
    container.innerHTML = s + '</svg>' + legendHtml(items);
    container.onclick = e => {
      const hit = e.target && e.target.closest ? e.target.closest('[data-year]') : null;
      if (!hit || !opts.onPick) return;
      const raw = hit.getAttribute('data-year'), y = years.find(r => String(r.year) === raw);
      opts.onPick(y ? y.year : raw);
    };
  }

  // 淨資產年度正負堆疊：收支結餘／投資／其他各自往零線兩側累加，段間留 1px。
  function yearStack(container, opts) {
    opts = opts || {};
    const rows = opts.rows || [];
    if (!rows.length) { container.innerHTML = '<div class="chart-empty">資料不足</div>'; return; }
    const W = chartW(opts), H = opts.height || 240, T = 42, B = 24, L = 16, R = 16, ph = H - T - B;
    const slot = (W - L - R) / rows.length, bw = Math.round(Math.min(36, slot * 0.62)), compact = slot < 34;
    const keys = ['sav', 'inv', 'oth'], colors = opts.colors || {};
    const values = rows.map(r => keys.map(k => { const p = (r.parts || []).find(p => p.key === k); return p ? p.value : 0; }));
    const pos = values.map(vs => vs.reduce((s, v) => s + Math.max(v, 0), 0));
    const neg = values.map(vs => vs.reduce((s, v) => s + Math.min(v, 0), 0));
    const hi = Math.max(0, ...pos), lo = Math.min(0, ...neg), scale = ph / (hi - lo || 1);
    const Y = v => T + (hi - v) * scale, zero = Y(0);
    const sign = v => v < 0 ? '−' : '+', color = v => v > 0 ? 'var(--gain)' : v < 0 ? 'var(--loss)' : 'var(--sub)';
    let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="group" aria-label="每年淨資產漲跌">`;
    s += `<line class="zero" x1="${L}" x2="${W - R}" y1="${zero}" y2="${zero}"/>`;
    rows.forEach((r, i) => {
      const on = String(r.year) === String(opts.sel), x = L + i * slot + (slot - bw) / 2, cx = x + bw / 2;
      let up = 0, down = 0;
      s += `<g class="ys-bar${on ? '' : ' off'}" data-year="${escHtml(r.year)}" role="button" tabindex="0" aria-label="${escHtml(r.year)} 年" aria-pressed="${on}">`;
      values[i].forEach((v, j) => {
        if (!v) return;
        const before = v > 0 ? up : down, gap = before ? 1 : 0;
        const y = v > 0 ? Y(up + v) : Y(down) + gap, h = Math.max(0, Math.abs(v) * scale - gap);
        s += `<rect x="${x}" y="${y}" width="${bw}" height="${h}" rx="2" style="fill:${colors[keys[j]] || 'var(--nw-' + keys[j] + ')'}"/>`;
        if (v > 0) up += v; else down += v;
      });
      const total = sign(r.total) + (Math.abs(r.total) / 10000).toFixed(Math.abs(r.total) < 100000 ? 1 : 0);
      s += `<text class="ys-total pv" x="${cx}" y="${Y(pos[i]) - (compact ? 8 : 22)}" style="fill:${compact ? color(r.total) : 'var(--text)'}">${total}</text>`;
      if (!compact && r.pct != null) s += `<text class="ys-pct" x="${cx}" y="${Y(pos[i]) - 8}" style="fill:${color(r.pct)}">${sign(r.pct)}${Math.abs(r.pct).toFixed(0)}%</text>`;
      s += `<text class="xl${on ? ' on' : ''}" x="${cx}" y="${H - 6}">${escHtml(yearLabel(r.year, slot))}</text>`;
      s += `<rect class="hit" x="${L + i * slot}" y="0" width="${slot}" height="${H}" fill="transparent"/></g>`;
    });
    container.innerHTML = s + '</svg>';
  }

  return { trend, bars, reportColumn, lineChart, compareChart, barChart, dualBars, niceTicks, niceRange, axisLabels, extremes, stackSegments, stackedMonths, donutSvg, yearPairs, yearBars, yearStack };
})();
