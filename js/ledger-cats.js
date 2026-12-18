/* 五大類、可編輯子分類與 v2 → v3 轉換（純運算，無 DOM）。 */
window.App = window.App || {};

App.LedgerCats = (function () {
  const BIG = [
    { id: 'inc', name: '收入' }, { id: 'need', name: '必要' },
    { id: 'want', name: '非必要' }, { id: 'debt', name: '債務' }, { id: 'excl', name: '排除' },
  ];
  const NAMES = {
    inc: ['薪資', '獎金', '股息利息', '其他'],
    need: ['居住', '生活', '飲食', '交通', '健康', '保險', '稅金', '現金消費', '必要支出', '共用基金', '其他'],
    want: ['美食', '旅遊', '購物', '運動', '訂閱', '娛樂', '學習', '贈禮'],
    debt: ['貸款'], excl: ['帳戶互轉', '繳卡費', '刷退', '退款', '代墊支出', '借款'],
  };
  const MB_DEFAULT = {
    '飲食': 'need.飲食', '生活用品': 'need.生活', '住家': 'need.居住',
    '交通': 'need.交通', '電子票證加值': 'need.交通', '健康': 'need.健康',
    '保險': 'need.保險', '稅金': 'need.稅金', '現金消費': 'need.現金消費', '費用/手續費': 'need.其他',
    '訂閱': 'want.訂閱', '購物': 'want.購物', '運動': 'want.運動', '旅遊': 'want.旅遊',
    '休閒娛樂': 'want.娛樂', '贈禮': 'want.贈禮', '貸款': 'debt.貸款',
    '薪資': 'inc.薪資', '獎金': 'inc.獎金', '利息所得': 'inc.股息利息', '其他': 'inc.其他',
    '帳戶互轉': 'excl.帳戶互轉', '繳信用卡費': 'excl.繳卡費', '信用卡刷退': 'excl.刷退',
    '代墊支出': 'excl.代墊支出', '代墊費用': 'excl.代墊支出', '借款': 'excl.借款',
    '貸款繳納': 'skip', '尚未分類': null,
  };
  const V2_TO_V3 = {
    'need|水電通訊': 'need.生活', 'need|家用與個人': 'need.生活',
    'need|醫療保健': 'need.健康', 'need|稅金與規費': 'need.稅金',
    'want|3C 與家電': 'want.購物', 'want|學習與興趣': 'want.學習', 'inc|利息': 'inc.股息利息',
  };
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  function defaultCats() {
    return BIG.flatMap(b => NAMES[b.id].map((name, order) => ({ id: b.id + '.' + name, g: b.id, name, order })));
  }

  // sg：紀錄方向（正為流入）。未分類的流入算在收入那側，不可灌進支出。
  function derive(c, cats, sg) {
    const cat = cats.find(cat => cat.id === c);
    if (!cat) return { k: sg > 0 ? 'inc' : 'exp', g: null, s: '未分類' };
    return { k: cat.g === 'inc' ? 'inc' : cat.g === 'excl' ? 'x' : 'exp',
      g: cat.g === 'inc' || cat.g === 'excl' ? null : cat.g, s: cat.name };
  }

  function group(g) {
    if (!BIG.some(b => b.id === g)) throw new Error('找不到大類');
  }
  function find(state, id) {
    const cat = state.cats.find(c => c.id === id);
    if (!cat) throw new Error('找不到子分類');
    return cat;
  }
  function nameOf(name) {
    if (typeof name !== 'string' || !name.trim()) throw new Error('請輸入子分類名稱');
    return name.trim();
  }
  function ordered(state, g) { return state.cats.filter(c => c.g === g).sort((a, b) => a.order - b.order); }
  function renumber(state, g) { ordered(state, g).forEach((c, i) => { c.order = i; }); }
  function refresh(state, id) {
    for (const r of state.tx || []) if (r.c === id) Object.assign(r, derive(id, state.cats));
  }

  function add(state, g, name) {
    group(g); name = nameOf(name);
    const cats = ordered(state, g), id = App.Store.uuid();
    state.cats.push({ id, g, name, order: cats.length ? cats[cats.length - 1].order + 1 : 0 });
    return id;
  }
  function rename(state, id, name) {
    const cat = find(state, id);
    cat.name = nameOf(name);
    refresh(state, id);
  }
  function remove(state, id, moveTo = null) {
    const cat = find(state, id);
    if (moveTo !== null) {
      find(state, moveTo);
      if (moveTo === id) throw new Error('不能移到要刪除的子分類');
    }
    state.cats.splice(state.cats.indexOf(cat), 1);
    renumber(state, cat.g);
    for (const r of state.tx || []) if (r.c === id) {
      Object.assign(r, { c: moveTo }, derive(moveTo, state.cats, r.sg));
      if (moveTo === null) r.rv = 1;
    }
    for (const rule of state.rules || []) {
      if (!rule.then) continue;
      if (rule.then.c === id) { rule.then.c = null; rule.on = false; }
      for (const part of rule.then.split || []) if (part.c === id) { part.c = null; rule.on = false; }
    }
    // 不留下失效的對應，後續匯入明確回到未分類。
    for (const mb of Object.keys(state.map || {})) if (state.map[mb] === id) state.map[mb] = null;
  }
  function move(state, id, g) {
    group(g);
    const cat = find(state, id), old = cat.g;
    if ((old === 'inc') !== (g === 'inc')) throw new Error('收入子分類不能與其他大類互移');
    if (old === g) return;
    const dest = ordered(state, g);
    cat.g = g; cat.order = dest.length ? dest[dest.length - 1].order + 1 : 0;
    renumber(state, old);
    refresh(state, id);
  }
  function reorder(state, g, ids) {
    group(g);
    const cats = ordered(state, g);
    if (ids.length !== cats.length || new Set(ids).size !== ids.length || ids.some(id => !cats.some(c => c.id === id))) {
      throw new Error('排序必須包含這個大類的所有子分類');
    }
    ids.forEach((id, order) => { find(state, id).order = order; });
  }

  function oldCat(r, cats) {
    if (!r) return null;
    if (r.k === 'x') {
      const mapped = has(MB_DEFAULT, r.s) ? MB_DEFAULT[r.s] : null;
      return (cats.find(c => c.g === 'excl' && (c.id === mapped || c.name === r.s)) || {}).id || null;
    }
    const g = r.k === 'inc' ? 'inc' : r.g, key = g + '|' + r.s;
    const id = has(V2_TO_V3, key) ? V2_TO_V3[key] : g + '.' + r.s;
    return cats.some(c => c.id === id) ? id : r.k === 'inc' ? 'inc.其他' : null;
  }
  function migrate(state) {
    if (!state || state.v === 3) return state;
    if (state.v === 1) return App.Ledger.migrateState(state);
    const cats = defaultCats();
    const map = Object.fromEntries(Object.entries(state.map || {}).map(([mb, target]) => {
      if (typeof target === 'string') return [mb, target];
      const c = oldCat(target && target.k === 'x' && !target.s ? { ...target, s: mb } : target, cats);
      if (target && target.k === 'x' && c === null) {
        if (mb === '貸款繳納' && (!target.s || target.s === mb)) return [mb, 'skip'];
        // 舊「不計入」對應不能變成支出；遷移用穩定 id，重試結果相同。
        const id = 'excl.已排除';
        if (!cats.some(cat => cat.id === id)) cats.push({ id, g: 'excl', name: '已排除', order: NAMES.excl.length });
        return [mb, id];
      }
      return [mb, c];
    }));
    const tx = state.tx.map(r => {
      const c = oldCat(r, cats);
      // 舊的排除原因沒有子分類：維持不計入，避免遷移時讓支出暴增。
      if (r.k === 'x' && (c === null || ['已排除', '外幣', '方向不符', '已刪除'].includes(r.s))) {
        return { ...r, c, k: 'x', g: null, rv: 1 };
      }
      return { ...r, c, ...derive(c, cats, r.sg), ...(c === null ? { rv: 1 } : {}) };
    });
    return { ...state, v: 3, cats, tx, map, rules: [], lists: [], own: [], done: {} };
  }

  return { BIG, defaultCats, derive, add, rename, remove, move, reorder, MB_DEFAULT, migrate };
})();
