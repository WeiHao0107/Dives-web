/* 記帳設定子頁：目前只有「分類」（五大類的子分類管理）。需要 DOM。 */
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

  function open(root, page, onBack) {
    if (page === 'cats') return catsPage(root, onBack);
    throw new Error('未知的設定頁：' + page);
  }

  return { open };
})();
