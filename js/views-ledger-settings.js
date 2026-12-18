/* 記帳設定子頁：分類、自動分類規則、商店清單、自己的帳戶、匯入規則檔。需要 DOM。 */
window.App = window.App || {};

App.ViewsLedgerSettings = (function () {
  const U = App.Util, UI = App.UI, L = App.Ledger, C = App.LedgerCats;
  const esc = U.esc;
  const gcolor = g => g === 'inc' ? 'var(--c-inc)' : `var(--g-${g})`;

  // 取出狀態 → 改 → 存；失敗時提示並回傳 false
  function mutate(fn) {
    const st = L.getState();
    try { fn(st); } catch (e) { UI.toast(e.message || '操作失敗', 'error'); return false; }
    if (!L.save(st)) { UI.toast('儲存失敗', 'error'); return false; }
    return true;
  }

  function nameSheet(title, init, onOk) {
    const ov = UI.openSheet(esc(title), `<input class="input" id="vc-name" type="text" maxlength="20" value="${esc(init)}">`,
      '<button class="btn btn-ghost" id="vc-no">取消</button><button class="btn btn-primary" id="vc-ok">確定</button>');
    const inp = ov.querySelector('#vc-name');
    ov.querySelector('#vc-no').addEventListener('click', UI.closeSheet);
    const go = () => {
      const v = inp.value.trim();
      if (!v) return UI.toast('請輸入名稱', 'error');
      UI.closeSheet(); onOk(v);
    };
    ov.querySelector('#vc-ok').addEventListener('click', go);
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    inp.focus();
  }

  function catsPage(root, onBack) {
    const st = L.getState();
    const used = id => st.tx.filter(r => r.c === id).length;
    const sections = C.BIG.map(b => {
      const subs = st.cats.filter(c => c.g === b.id).sort((a, c) => a.order - c.order);
      const rows = subs.map((c, i) => `<div class="s-row s-info" data-id="${esc(c.id)}">
        <button class="s-label" data-act="menu" style="flex:1;min-width:0;text-align:left;background:none">${esc(c.name)} <small class="mut">${used(c.id)} 筆</small></button>
        <button class="btn btn-ghost" data-act="up" aria-label="上移"${i === 0 ? ' disabled' : ''}>↑</button>
        <button class="btn btn-ghost" data-act="down" aria-label="下移"${i === subs.length - 1 ? ' disabled' : ''}>↓</button>
        <button class="btn btn-ghost" data-act="menu" aria-label="更多">⋯</button></div>`).join('');
      return `<div class="s-head" style="display:flex;align-items:center;gap:6px"><i class="dot" style="background:${gcolor(b.id)}"></i>${esc(b.name)}${b.id === 'excl' ? '<small class="mut">（不計入收支）</small>' : ''}</div>
        <div class="s-list" data-g="${b.id}">${rows || '<div class="s-row s-info"><span class="s-label mut">沒有子分類</span></div>'}
        <button class="s-row" data-act="add"><span class="s-label" style="color:var(--accent)">＋ 新增子分類</span></button></div>`;
    }).join('');
    root.innerHTML = `<div class="page-full"><div class="gd-head"><button class="gd-back" aria-label="返回">‹</button><div class="gd-title">分類</div><div class="gd-actions"></div></div>
      ${sections}<div class="hint" style="margin:12px 8px">改名、刪除、移動後，已記錄的收支會跟著更新；排除大類不計入任何收支統計。</div><div style="height:16px"></div></div>`;
    root.querySelector('.gd-back').addEventListener('click', onBack);
    const redraw = () => catsPage(root, onBack);

    root.querySelectorAll('[data-g]').forEach(list => {
      const g = list.dataset.g;
      list.querySelector('[data-act="add"]').addEventListener('click', () => nameSheet('新增子分類', '', name => {
        if (mutate(s => C.add(s, g, name))) redraw();
      }));
      list.querySelectorAll('.s-row[data-id]').forEach(row => {
        const id = row.dataset.id;
        const shift = d => {
          const ids = L.getState().cats.filter(c => c.g === g).sort((a, c) => a.order - c.order).map(c => c.id);
          const i = ids.indexOf(id), j = i + d;
          if (j < 0 || j >= ids.length) return;
          [ids[i], ids[j]] = [ids[j], ids[i]];
          if (mutate(s => C.reorder(s, g, ids))) redraw();
        };
        row.querySelector('[data-act="up"]').addEventListener('click', () => shift(-1));
        row.querySelector('[data-act="down"]').addEventListener('click', () => shift(1));
        row.querySelectorAll('[data-act="menu"]').forEach(b => b.addEventListener('click', () => menu(id, redraw)));
      });
    });
  }

  // 單一子分類的操作選單：改名、移到別的大類、刪除
  function menu(id, redraw) {
    const cat = L.getState().cats.find(c => c.id === id);
    if (!cat) return;
    const targets = C.BIG.filter(b => b.id !== cat.g && (cat.g === 'inc' ? b.id === 'inc' : b.id !== 'inc'));
    const body = `<div class="s-list"><button class="s-row" data-do="rename"><span class="s-label">改名</span></button>
      ${targets.map(b => `<button class="s-row" data-do="move" data-to="${b.id}"><span class="s-label">移到「${esc(b.name)}」</span></button>`).join('')}
      <button class="s-row s-danger" data-do="del"><span class="s-label">刪除</span></button></div>`;
    const ov = UI.openSheet(esc(cat.name), body);
    ov.querySelector('[data-do="rename"]').addEventListener('click', () => {
      UI.closeSheet();
      nameSheet('改名', cat.name, name => { if (mutate(s => C.rename(s, id, name))) redraw(); });
    });
    ov.querySelectorAll('[data-do="move"]').forEach(b => b.addEventListener('click', () => {
      UI.closeSheet();
      if (mutate(s => C.move(s, id, b.dataset.to))) redraw();
    }));
    ov.querySelector('[data-do="del"]').addEventListener('click', () => { UI.closeSheet(); deleteSheet(cat, redraw); });
  }

  // 刪除前先問紀錄要移到哪個子分類；預設未分類（c = null）
  function deleteSheet(cat, redraw) {
    const st = L.getState(), n = st.tx.filter(r => r.c === cat.id).length;
    const others = st.cats.filter(c => c.id !== cat.id);
    const opts = ['<option value="">未分類</option>'].concat(C.BIG.map(b => {
      const subs = others.filter(c => c.g === b.id).sort((a, c) => a.order - c.order);
      return subs.length ? `<optgroup label="${esc(b.name)}">${subs.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</optgroup>` : '';
    })).join('');
    const body = `<p style="padding:4px 2px 10px">「${esc(cat.name)}」有 ${n} 筆紀錄。刪除後這些紀錄要移到：</p><select class="input" id="vc-to">${opts}</select>
      <div class="hint" style="margin-top:8px">用到這個分類的規則會改成未分類並停用。</div>`;
    const ov = UI.openSheet('刪除子分類', body, '<button class="btn btn-ghost" id="vc-no">取消</button><button class="btn btn-danger" id="vc-ok">刪除</button>');
    ov.querySelector('#vc-no').addEventListener('click', UI.closeSheet);
    ov.querySelector('#vc-ok').addEventListener('click', () => {
      const to = ov.querySelector('#vc-to').value || null;
      UI.closeSheet();
      if (mutate(s => C.remove(s, cat.id, to))) { UI.toast('已刪除', 'success'); redraw(); }
    });
  }

  /* ---------- 規則 ---------- */
  // 連動負債選單：值是負債名稱；舊規則存 lid 或名稱對不到時保留原設定
  function loanOptions(loan) {
    const libs = App.Store.getLiabilities(), cur = loan && App.Ledger.findLiability(loan, libs);
    const sel = cur ? cur.name : '';
    let h = `<option value=""${!loan ? ' selected' : ''}>不連動</option>` + libs.map(l => `<option value="${esc(l.name)}"${l.name === sel ? ' selected' : ''}>${esc(l.name)}</option>`).join('');
    if (loan && !cur) h += `<option value="__keep__" selected>（找不到：${esc(loan.name || '已刪除的負債')}，保留原設定）</option>`;
    return h;
  }
  const HINTS = [['card', '刷卡'], ['transfer', '轉帳'], ['fee', '手續費'], ['cardpay', '繳卡費'], ['loan', '貸款'],
    ['refund', '退款'], ['interest', '利息'], ['salary', '薪資'], ['atm', 'ATM'], ['other', '其他']];
  const catName = (st, id) => { const c = st.cats.find(x => x.id === id); return c ? c.name : '未分類'; };
  const csv = v => (v || []).join('、');
  const parseCsv = t => String(t || '').split(/[,，、\n]/).map(x => x.trim()).filter(Boolean);

  function describe(st, r) {
    const w = r.when || {}, p = [];
    if (w.acct) p.push('帳戶 ' + csv(w.acct));
    if (w.dir) p.push(w.dir === 'in' ? '收入' : '支出');
    if (w.amt) {
      if (w.amt.eq !== undefined) p.push('金額 = ' + w.amt.eq);
      if (w.amt.min !== undefined) p.push('≥ ' + w.amt.min);
      if (w.amt.max !== undefined) p.push('≤ ' + w.amt.max);
    }
    if (w.hint) p.push('類型 ' + w.hint.map(h => (HINTS.find(x => x[0] === h) || [, h])[1]).join('／'));
    if (w.cp) {
      if (w.cp.own) p.push('對方是自己的帳戶');
      if (w.cp.last4) p.push('對方末四碼 ' + csv(w.cp.last4));
    }
    if (w.text) {
      if (w.text.has) p.push('含 ' + csv(w.text.has));
      if (w.text.start) p.push('開頭 ' + csv(w.text.start));
      if (w.text.eq) p.push('等於 ' + csv(w.text.eq));
      if (w.text.list) p.push('屬於清單 ' + w.text.list.map(id => ((st.lists || []).find(l => l.id === id) || { name: id }).name).join('／'));
    }
    return (p.join('，') || '（無條件）') + ' → ' + (r.then && r.then.split ? '拆成 ' + r.then.split.length + ' 份' : catName(st, r.then && r.then.c));
  }

  function catOptions(st, sel) {
    return `<option value=""${sel ? '' : ' selected'}>未分類</option>` + C.BIG.map(b => {
      const subs = st.cats.filter(c => c.g === b.id).sort((a, c) => a.order - c.order);
      return subs.length ? `<optgroup label="${esc(b.name)}">${subs.map(c => `<option value="${esc(c.id)}"${c.id === sel ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</optgroup>` : '';
    }).join('');
  }

  function rulesPage(root, onBack) {
    const st = L.getState(), cfg = L.getCfg(st), rules = cfg.rules;
    const rows = rules.map((r, i) => `<div class="s-row s-info" data-i="${i}" style="flex-wrap:wrap">
      <div style="flex:1;min-width:0"><div class="s-label" style="${r.on === false ? 'opacity:.5' : ''}">${esc(r.name || '規則 ' + (i + 1))}${r.sys ? ' <small class="mut">內建</small>' : ''}</div>
        <small class="mut">${esc(describe(st, r))}</small></div>
      <button class="btn btn-ghost" data-act="toggle" aria-label="開關">${r.on === false ? '關' : '開'}</button>
      <button class="btn btn-ghost" data-act="up" aria-label="上移"${i === 0 ? ' disabled' : ''}>↑</button>
      <button class="btn btn-ghost" data-act="down" aria-label="下移"${i === rules.length - 1 ? ' disabled' : ''}>↓</button>
      ${r.sys ? '' : '<button class="btn btn-ghost" data-act="edit">編輯</button><button class="btn btn-ghost" data-act="del" aria-label="刪除">✕</button>'}</div>`).join('');
    root.innerHTML = `<div class="page-full"><div class="gd-head"><button class="gd-back" aria-label="返回">‹</button><div class="gd-title">自動分類規則</div><div class="gd-actions"></div></div>
      <div class="s-list">${rows}<button class="s-row" data-act="add"><span class="s-label" style="color:var(--accent)">＋ 新增規則</span></button></div>
      <div class="s-list" style="margin-top:12px"><button class="s-row" data-act="dry"><span class="s-label">試跑（看會改哪些紀錄）</span><span class="s-chev">›</span></button></div>
      <div class="hint" style="margin:12px 8px">由上而下，第一條符合的規則生效。手動改過分類的紀錄不會被規則更動。</div><div style="height:16px"></div></div>`;
    const redraw = () => rulesPage(root, onBack);
    root.querySelector('.gd-back').addEventListener('click', onBack);
    const save = fn => { if (mutate(s => { const list = L.getCfg(s).rules.map(r => r); fn(list); L.setRules(s, list); })) redraw(); };
    root.querySelector('[data-act="add"]').addEventListener('click', () => ruleForm(null, redraw));
    root.querySelector('[data-act="dry"]').addEventListener('click', () => dryRunPage(root, () => rulesPage(root, onBack)));
    root.querySelectorAll('.s-row[data-i]').forEach(row => {
      const i = +row.dataset.i, on = (a, f) => { const b = row.querySelector(`[data-act="${a}"]`); if (b) b.addEventListener('click', f); };
      on('toggle', () => save(l => { l[i] = { ...l[i], on: l[i].on === false }; }));
      on('up', () => save(l => { [l[i - 1], l[i]] = [l[i], l[i - 1]]; }));
      on('down', () => save(l => { [l[i + 1], l[i]] = [l[i], l[i + 1]]; }));
      on('edit', () => ruleForm(rules[i], redraw));
      on('del', () => UI.confirmDialog('要刪除這條規則嗎？', () => save(l => { if (l[i].sys) return; l.splice(i, 1); }), '刪除'));
    });
  }

  function chips(attr, items, selected) {
    return `<div class="ssel">${items.map(([v, label]) => `<span ${attr}="${esc(v)}" class="${selected.includes(v) ? 'on' : ''}" role="button" tabindex="0">${esc(label)}</span>`).join('')}</div>`;
  }
  function bindChips(ov, attr) {
    ov.querySelectorAll(`[${attr}]`).forEach(el => el.addEventListener('click', () => el.classList.toggle('on')));
  }
  const picked = (ov, attr) => [...ov.querySelectorAll(`[${attr}].on`)].map(el => el.getAttribute(attr));

  function ruleForm(rule, redraw) {
    const st = L.getState(), w = (rule && rule.when) || {}, t = (rule && rule.then) || {};
    const accts = [...new Set([...st.tx.map(x => x.ac).filter(Boolean), ...(w.acct || [])])].sort();
    const cpMode = w.cp && w.cp.own ? 'own' : w.cp && w.cp.last4 ? 'last4' : '';
    const tx = w.text || {}, am = w.amt || {};
    const nameMode = t.name && t.name.set !== undefined ? 'set' : t.name && t.name.prefix !== undefined ? 'prefix' : '';
    const num = v => v === undefined ? '' : v;
    const body = `<div class="fld-l">規則名稱</div><input class="input" id="rf-name" maxlength="30" value="${esc(rule ? rule.name || '' : '')}">
      <div class="fld-l">帳戶（不選＝全部）</div>${accts.length ? chips('data-ac', accts.map(a => [a, a]), w.acct || []) : '<small class="mut">還沒有帳戶</small>'}
      <div class="fld-l">方向</div><select class="input" id="rf-dir"><option value="">不限</option><option value="out"${w.dir === 'out' ? ' selected' : ''}>支出</option><option value="in"${w.dir === 'in' ? ' selected' : ''}>收入</option></select>
      <div class="fld-l">金額（等於／最小／最大）</div><div style="display:flex;gap:6px"><input class="input" id="rf-eq" type="number" placeholder="等於" value="${num(am.eq)}"><input class="input" id="rf-min" type="number" placeholder="最小" value="${num(am.min)}"><input class="input" id="rf-max" type="number" placeholder="最大" value="${num(am.max)}"></div>
      <div class="fld-l">摘要類型</div>${chips('data-hint', HINTS, w.hint || [])}
      <div class="fld-l">對方</div><select class="input" id="rf-cp"><option value="">不限</option><option value="own"${cpMode === 'own' ? ' selected' : ''}>自己的帳戶</option><option value="last4"${cpMode === 'last4' ? ' selected' : ''}>指定末四碼</option></select>
      <input class="input" id="rf-last4" placeholder="末四碼，以逗號分隔" value="${esc(csv(w.cp && w.cp.last4).replace(/、/g, ','))}" style="margin-top:6px">
      <div class="fld-l">說明包含（逗號分隔）</div><input class="input" id="rf-has" value="${esc(csv(tx.has).replace(/、/g, ','))}">
      <div class="fld-l">說明開頭</div><input class="input" id="rf-start" value="${esc(csv(tx.start).replace(/、/g, ','))}">
      <div class="fld-l">說明完全相同</div><input class="input" id="rf-teq" value="${esc(csv(tx.eq).replace(/、/g, ','))}">
      <div class="fld-l">說明屬於商店清單</div>${(st.lists || []).length ? chips('data-list', st.lists.map(l => [l.id, l.name]), tx.list || []) : '<small class="mut">還沒有清單</small>'}
      <div class="fld-l">分到子分類</div><select class="input" id="rf-c">${catOptions(st, t.c)}</select>
      <div class="fld-l">改名</div><select class="input" id="rf-nm"><option value="">不改</option><option value="set"${nameMode === 'set' ? ' selected' : ''}>設定為</option><option value="prefix"${nameMode === 'prefix' ? ' selected' : ''}>加前綴</option></select>
      <input class="input" id="rf-nv" value="${esc(nameMode ? t.name[nameMode] : '')}" style="margin-top:6px">
      <div class="fld-l">拆分（選填；2～6 份，金額留空＝剩下的，只能有一份留空；設了拆分就不用上面的子分類）</div><div id="rf-sp"></div><button class="btn btn-ghost" id="rf-spadd" style="margin-top:6px">＋ 加一份</button>
      <div class="fld-l">連動負債（還款紀錄的本金自負債餘額扣除）</div><select class="input" id="rf-loan">${loanOptions(t.loan)}</select>`;
    const ov = UI.openSheet(rule ? '編輯規則' : '新增規則', body, '<button class="btn btn-ghost" id="rf-no">取消</button><button class="btn btn-primary" id="rf-ok">儲存</button>');
    ['data-ac', 'data-hint', 'data-list'].forEach(a => bindChips(ov, a));
    const sp = (t.split || []).map(p => ({ c: p.c || '', amt: p.amt === undefined ? '' : String(p.amt), name: p.name || '' }));
    const spBox = ov.querySelector('#rf-sp');
    const drawSp = () => {
      spBox.innerHTML = sp.map((r, i) => `<div data-i="${i}" style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap"><select class="input sp-c" style="flex:1 1 40%;min-width:0">${catOptions(st, r.c)}</select><input class="input sp-a" type="number" placeholder="金額（留空＝剩下）" style="flex:1 1 30%;min-width:0" value="${esc(r.amt)}"><input class="input sp-n" placeholder="名稱（選填）" style="flex:1 1 100%" value="${esc(r.name)}"><button class="btn btn-ghost sp-x">移除</button></div>`).join('');
      spBox.querySelectorAll('[data-i]').forEach(el => {
        const i = +el.dataset.i;
        el.querySelector('.sp-c').addEventListener('change', e => { sp[i].c = e.target.value; });
        el.querySelector('.sp-a').addEventListener('input', e => { sp[i].amt = e.target.value; });
        el.querySelector('.sp-n').addEventListener('input', e => { sp[i].name = e.target.value; });
        el.querySelector('.sp-x').addEventListener('click', () => { sp.splice(i, 1); drawSp(); });
      });
      ov.querySelector('#rf-spadd').style.display = sp.length >= 6 ? 'none' : '';
    };
    drawSp();
    ov.querySelector('#rf-spadd').addEventListener('click', () => { if (sp.length < 6) { sp.push({ c: '', amt: '', name: '' }); drawSp(); } });
    ov.querySelector('#rf-no').addEventListener('click', UI.closeSheet);
    ov.querySelector('#rf-ok').addEventListener('click', () => {
      const val = id => ov.querySelector(id).value.trim();
      const when = {}, then = { c: val('#rf-c') || null };
      const ac = picked(ov, 'data-ac'); if (ac.length) when.acct = ac;
      if (val('#rf-dir')) when.dir = val('#rf-dir');
      const amt = {};
      for (const [k, id] of [['eq', '#rf-eq'], ['min', '#rf-min'], ['max', '#rf-max']]) if (val(id) !== '') amt[k] = Number(val(id));
      if (Object.values(amt).some(v => !Number.isFinite(v))) return UI.toast('金額格式不對', 'error');
      if (Object.keys(amt).length) when.amt = amt;
      const hint = picked(ov, 'data-hint'); if (hint.length) when.hint = hint;
      if (val('#rf-cp') === 'own') when.cp = { own: true };
      else if (val('#rf-cp') === 'last4') {
        const l4 = parseCsv(val('#rf-last4'));
        if (!l4.length) return UI.toast('請填末四碼', 'error');
        when.cp = { last4: l4 };
      }
      const text = {};
      if (parseCsv(val('#rf-has')).length) text.has = parseCsv(val('#rf-has'));
      if (parseCsv(val('#rf-start')).length) text.start = parseCsv(val('#rf-start'));
      if (parseCsv(val('#rf-teq')).length) text.eq = parseCsv(val('#rf-teq'));
      const lists = picked(ov, 'data-list'); if (lists.length) text.list = lists;
      if (Object.keys(text).length) when.text = text;
      if (!Object.keys(when).length) return UI.toast('至少要有一個條件', 'error');
      if (val('#rf-nm')) {
        if (!val('#rf-nv')) return UI.toast('請填改名的文字', 'error');
        then.name = { [val('#rf-nm')]: ov.querySelector('#rf-nv').value };
      }
      if (sp.length) {
        if (sp.length < 2) return UI.toast('拆分至少要 2 份', 'error');
        if (sp.some(r => !r.c)) return UI.toast('每一份都要選子分類', 'error');
        if (sp.filter(r => r.amt.trim() === '').length > 1) return UI.toast('金額留空的只能有一份', 'error');
        if (sp.some(r => r.amt.trim() !== '' && !(Number.isInteger(Number(r.amt)) && Number(r.amt) > 0))) return UI.toast('金額要是正整數', 'error');
        then.c = null;
        then.split = sp.map(r => ({ c: r.c, ...(r.amt.trim() !== '' ? { amt: Number(r.amt) } : {}), ...(r.name.trim() ? { name: r.name.trim() } : {}) }));
      }
      const lv = val('#rf-loan');
      if (lv === '__keep__') then.loan = t.loan;
      else if (lv) then.loan = { name: lv };
      const next = { id: rule ? rule.id : App.Store.uuid(), on: rule ? rule.on !== false : true, name: val('#rf-name') || '未命名規則', when, then };
      UI.closeSheet();
      if (mutate(s => {
        const list = L.getCfg(s).rules.slice(), i = list.findIndex(r => r.id === next.id);
        if (i >= 0) list[i] = next; else list.push(next);
        L.setRules(s, list);
      })) redraw();
    });
  }

  function dryRunPage(root, onBack) {
    const st = L.getState(), res = App.LedgerRules.rerun(st, L.getCfg(st)), ch = res.changes;
    const byId = new Map(st.tx.map(r => [r.id, r]));
    const rows = ch.map(c => { const r = byId.get(c.id) || {};
      return `<div class="s-row s-info"><span class="s-label" style="min-width:0"><span style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.d || '')}　${esc(L.cleanDesc(r.n))}</span><small class="mut">${esc(catName(st, c.from))} → ${esc(catName(st, c.to))}</small></span></div>`; }).join('');
    root.innerHTML = `<div class="page-full"><div class="gd-head"><button class="gd-back" aria-label="返回">‹</button><div class="gd-title">試跑結果</div><div class="gd-actions"></div></div>
      <div class="s-head">將變動 ${ch.length} 筆</div><div class="s-list">${rows || '<div class="s-row s-info"><span class="s-label mut">沒有需要變動的紀錄</span></div>'}</div>
      ${ch.length ? '<div class="s-list" style="margin-top:16px"><button class="s-row" id="dr-ok"><span class="s-label" style="color:var(--accent)">套用這些變動</span></button></div>' : ''}<div style="height:16px"></div></div>`;
    root.querySelector('.gd-back').addEventListener('click', onBack);
    const ok = root.querySelector('#dr-ok');
    if (ok) ok.addEventListener('click', () => UI.confirmDialog(`要套用 ${ch.length} 筆變動嗎？`, () => {
      let n = 0;
      if (mutate(s => { n = App.LedgerRules.applyRerun(s, ch); })) { UI.toast(`已套用 ${n} 筆`, 'success'); onBack(); }
    }, '套用'));
  }

  /* ---------- 商店清單 ---------- */
  function listsPage(root, onBack, openId) {
    const st = L.getState(), redraw = () => listsPage(root, onBack, openId);
    if (openId) {
      const l = (st.lists || []).find(x => x.id === openId);
      if (!l) return listsPage(root, onBack);
      root.innerHTML = `<div class="page-full"><div class="gd-head"><button class="gd-back" aria-label="返回">‹</button><div class="gd-title">${esc(l.name)}</div><div class="gd-actions"></div></div>
        <div class="s-list">${l.items.map((it, i) => `<div class="s-row s-info"><span class="s-label">${esc(it)}</span><button class="btn btn-ghost" data-rm="${i}" aria-label="移除">✕</button></div>`).join('')}
        <button class="s-row" id="li-add"><span class="s-label" style="color:var(--accent)">＋ 新增項目</span></button></div>
        <div class="s-list" style="margin-top:12px"><button class="s-row" id="li-ren"><span class="s-label">改名</span></button><button class="s-row s-danger" id="li-del"><span class="s-label">刪除這個清單</span></button></div><div style="height:16px"></div></div>`;
      root.querySelector('.gd-back').addEventListener('click', () => listsPage(root, onBack));
      const edit = fn => { if (mutate(s => { L.setLists(s, (s.lists || []).map(x => x.id === openId ? fn({ ...x, items: [...x.items] }) : x).filter(Boolean)); })) redraw(); };
      root.querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', () => edit(x => { x.items.splice(+b.dataset.rm, 1); return x; })));
      root.querySelector('#li-add').addEventListener('click', () => nameSheet('新增項目', '', v => edit(x => { if (!x.items.includes(v)) x.items.push(v); return x; })));
      root.querySelector('#li-ren').addEventListener('click', () => nameSheet('清單改名', l.name, v => edit(x => { x.name = v; return x; })));
      root.querySelector('#li-del').addEventListener('click', () => UI.confirmDialog('要刪除這個清單嗎？用到它的規則會失效。', () => {
        if (mutate(s => L.setLists(s, (s.lists || []).filter(x => x.id !== openId)))) listsPage(root, onBack);
      }, '刪除'));
      return;
    }
    root.innerHTML = `<div class="page-full"><div class="gd-head"><button class="gd-back" aria-label="返回">‹</button><div class="gd-title">商店清單</div><div class="gd-actions"></div></div>
      <div class="s-list">${(st.lists || []).map(l => `<button class="s-row" data-id="${esc(l.id)}"><span class="s-label">${esc(l.name)} <small class="mut">${l.items.length} 項</small></span><span class="s-chev">›</span></button>`).join('')}
      <button class="s-row" id="li-new"><span class="s-label" style="color:var(--accent)">＋ 新增清單</span></button></div><div style="height:16px"></div></div>`;
    root.querySelector('.gd-back').addEventListener('click', onBack);
    root.querySelectorAll('[data-id]').forEach(b => b.addEventListener('click', () => listsPage(root, onBack, b.dataset.id)));
    root.querySelector('#li-new').addEventListener('click', () => nameSheet('新增清單', '', v => {
      if (mutate(s => L.setLists(s, [...(s.lists || []), { id: App.Store.uuid(), name: v, items: [] }]))) redraw();
    }));
  }

  /* ---------- 自己的帳戶 ---------- */
  function ownPage(root, onBack) {
    const st = L.getState(), own = st.own || [];
    root.innerHTML = `<div class="page-full"><div class="gd-head"><button class="gd-back" aria-label="返回">‹</button><div class="gd-title">自己的帳戶</div><div class="gd-actions"></div></div>
      <div class="s-list">${own.map((o, i) => `<div class="s-row s-info"><span class="s-label">${esc(o.name)} <small class="mut">末四碼 ${esc(o.last4)}</small></span><button class="btn btn-ghost" data-rm="${i}" aria-label="移除">✕</button></div>`).join('')}
      <button class="s-row" id="ow-add"><span class="s-label" style="color:var(--accent)">＋ 新增帳戶</span></button></div>
      <div class="hint" style="margin:12px 8px">對方帳戶末四碼在這裡的轉帳，會自動歸為「帳戶互轉」。</div><div style="height:16px"></div></div>`;
    const redraw = () => ownPage(root, onBack);
    root.querySelector('.gd-back').addEventListener('click', onBack);
    root.querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', () => {
      if (mutate(s => L.setOwn(s, (s.own || []).filter((_, i) => i !== +b.dataset.rm)))) redraw();
    }));
    root.querySelector('#ow-add').addEventListener('click', () => {
      const ov = UI.openSheet('新增帳戶', '<div class="fld-l">名稱</div><input class="input" id="ow-n" maxlength="20"><div class="fld-l">末四碼</div><input class="input" id="ow-l" inputmode="numeric" maxlength="4">',
        '<button class="btn btn-ghost" id="ow-no">取消</button><button class="btn btn-primary" id="ow-ok">確定</button>');
      ov.querySelector('#ow-no').addEventListener('click', UI.closeSheet);
      ov.querySelector('#ow-ok').addEventListener('click', () => {
        const name = ov.querySelector('#ow-n').value.trim(), last4 = ov.querySelector('#ow-l').value.trim();
        if (!name || !/^\d{4}$/.test(last4)) return UI.toast('請填名稱與四位數字', 'error');
        UI.closeSheet();
        if (mutate(s => L.setOwn(s, [...(s.own || []).filter(o => o.last4 !== last4), { last4, name }]))) redraw();
      });
    });
  }

  /* ---------- 匯入規則檔 ---------- */
  function importRulesPage(root, onBack) {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json,application/json';
    inp.addEventListener('change', async () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      let parsed;
      try { parsed = L.importRulesFile(await f.text()); } catch (e) { return UI.toast(e.message || '讀取失敗', 'error'); }
      const ov = UI.openSheet('匯入規則檔', `<div class="s-list"><div class="s-row s-info"><span class="s-label">規則</span><span class="s-val">${parsed.rules.length}</span></div>
        <div class="s-row s-info"><span class="s-label">商店清單</span><span class="s-val">${parsed.lists.length}</span></div>
        <div class="s-row s-info"><span class="s-label">自己的帳戶</span><span class="s-val">${parsed.own.length}</span></div>
        <div class="s-row s-info"><span class="s-label">與現有規則同 id（合併時會覆蓋）</span><span class="s-val">${parsed.conflicts.length}</span></div></div>
        <div class="hint" style="margin-top:8px">合併：同 id 覆蓋、其餘附加。取代：換成檔案內容（內建規則保留）。</div>`,
        '<button class="btn btn-ghost" id="ir-no">取消</button><button class="btn btn-ghost" id="ir-rep">取代</button><button class="btn btn-primary" id="ir-mer">合併</button>');
      ov.querySelector('#ir-no').addEventListener('click', UI.closeSheet);
      const go = mode => () => {
        UI.closeSheet();
        const ok = L.commitRulesFile(parsed, mode);
        UI.toast(ok ? '已匯入規則' : '儲存失敗', ok ? 'success' : 'error');
        onBack();
      };
      ov.querySelector('#ir-rep').addEventListener('click', go('replace'));
      ov.querySelector('#ir-mer').addEventListener('click', go('merge'));
    });
    inp.click();
  }

  /* ---------- 匯入記帳項目檔 ---------- */
  function importItemsPage(root, onBack) {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json,application/json';
    inp.addEventListener('change', async () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      let plan;
      try { plan = App.LedgerMail.importFile(await f.text()); } catch (e) { return UI.toast(e.message || '讀取失敗', 'error'); }
      const row = (label, n) => `<div class="s-row s-info"><span class="s-label">${label}</span><span class="s-val">${n}</span></div>`;
      const range = plan.from && plan.to ? `${esc(plan.from)} ～ ${esc(plan.to)}` : '—';
      const ov = UI.openSheet('匯入記帳項目檔', `<div class="s-list">${row('新增', plan.add.length)}${row('取代舊麻布', plan.replace.length)}${row('保留手動分類', plan.keptUser)}${row('更新', plan.update.length)}${row('重複', plan.dup)}${row('略過', plan.skipped)}${row('待確認', plan.review)}${row('日期範圍', range)}</div>`,
        '<button class="btn btn-ghost" id="ii-no">取消</button><button class="btn btn-primary" id="ii-ok">匯入</button>');
      ov.querySelector('#ii-no').addEventListener('click', UI.closeSheet);
      ov.querySelector('#ii-ok').addEventListener('click', () => {
        UI.closeSheet();
        try {
          const r = App.LedgerMail.commit(plan);
          UI.toast(`已匯入：新增 ${r.added}、取代 ${r.replaced}、更新 ${r.updated}`, 'success');
          if (r.loanWarn) setTimeout(() => UI.toast('連動的負債有啟用中的定期繳款，建議到「定期定額・定期繳款」停用，避免同一期扣兩次', 'error'), 2600);
        } catch (e) { UI.toast(e.message || '匯入失敗', 'error'); }
        onBack();
      });
    });
    inp.click();
  }

  function open(root, page, onBack) {
    if (page === 'cats') return catsPage(root, onBack);
    if (page === 'rules') return rulesPage(root, onBack);
    if (page === 'lists') return listsPage(root, onBack);
    if (page === 'own') return ownPage(root, onBack);
    if (page === 'import-items') return importItemsPage(root, onBack);
    if (page === 'import-rules') return importRulesPage(root, onBack);
    throw new Error('未知的設定頁：' + page);
  }

  return { open };
})();
