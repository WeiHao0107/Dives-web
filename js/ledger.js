/* =========================================================================
 * ledger.js — Moneybook 明細解析、分類對應與匯入紀錄（純運算，無 DOM）
 * 設計：docs/superpowers/specs/2026-12-10-ledger-design.md §4 §7 附錄 A
 * 歸類只依原分類、排除旗標、幣別與金額方向；不依說明或金額大小猜測。
 * ======================================================================= */
window.App = window.App || {};

App.Ledger = (function () {
  const GROUPS = [
    { id: 'need', name: '必要支出', subs: ['居住', '水電通訊', '飲食', '交通', '家用與個人', '醫療保健', '保險', '稅金與規費', '現金消費'] },
    { id: 'want', name: '非必要支出', subs: ['美食', '旅遊', '購物', '3C 與家電', '運動', '訂閱', '娛樂', '學習與興趣', '贈禮'] },
    { id: 'debt', name: '負債還款', subs: ['貸款'] },
  ];
  const INCOME_TYPES = ['薪資', '獎金', '利息', '其他'];
  const UNCAT = '未分類';
  const DEFAULT_MAP = {
    '貸款': { k: 'exp', g: 'debt', s: '貸款' },
    '住家': { k: 'exp', g: 'need', s: '居住' },
    '稅金': { k: 'exp', g: 'need', s: '稅金與規費' },
    '保險': { k: 'exp', g: 'need', s: '保險' },
    '飲食': { k: 'exp', g: 'need', s: '飲食' },
    '生活用品': { k: 'exp', g: 'need', s: '家用與個人' },
    '交通': { k: 'exp', g: 'need', s: '交通' },
    '電子票證加值': { k: 'exp', g: 'need', s: '交通' },
    '現金消費': { k: 'exp', g: 'need', s: '現金消費' },
    '費用/手續費': { k: 'exp', g: 'need', s: '稅金與規費' },
    '健康': { k: 'exp', g: 'need', s: '醫療保健' },
    '訂閱': { k: 'exp', g: 'want', s: '訂閱' },
    '休閒娛樂': { k: 'exp', g: 'want', s: '娛樂' },
    '運動': { k: 'exp', g: 'want', s: '運動' },
    '購物': { k: 'exp', g: 'want', s: '購物' },
    '旅遊': { k: 'exp', g: 'want', s: '旅遊' },
    '贈禮': { k: 'exp', g: 'want', s: '贈禮' },
    '薪資': { k: 'inc', s: '薪資' },
    '獎金': { k: 'inc', s: '獎金' },
    '利息所得': { k: 'inc', s: '利息' },
    '其他': { k: 'inc', s: '其他' },
    '帳戶互轉': { k: 'x' },
    '繳信用卡費': { k: 'x' },
    '信用卡刷退': { k: 'x' },
    '代墊支出': { k: 'x' },
    '代墊費用': { k: 'x' },
    '貸款繳納': { k: 'x' },
    '借款': { k: 'x' },
    '尚未分類': { k: 'x' },
  };

  // 舊大類／細項 → 新標籤；依已存分類遷移，不能重跑 Moneybook 對應而蓋掉手動改判。
  const OLD_GROUPS = {
    fixed: { 貸款: ['debt', '貸款'], 房租: ['need', '居住'], 社區管理費: ['need', '居住'], 稅金: ['need', '稅金與規費'], 保險: ['need', '保險'], 電信及網路費: ['need', '水電通訊'] },
    daily: { 飲食: ['need', '飲食'], 家用採購: ['need', '家用與個人'], 個人照護: ['need', '家用與個人'], 日常服飾: ['need', '家用與個人'], 交通: ['need', '交通'], 維修保養: ['need', '交通'], 水電瓦斯: ['need', '水電通訊'], 健康醫療: ['need', '醫療保健'], 健康保健: ['need', '醫療保健'], 規費及罰單: ['need', '稅金與規費'], 現金消費: ['need', '現金消費'] },
    quality: { 訂閱費用: ['want', '訂閱'], 娛樂費用: ['want', '娛樂'], 運動健身: ['want', '運動'], 學習進修: ['want', '學習與興趣'], 興趣活動: ['want', '學習與興趣'] },
    special: { 高級餐廳: ['want', '美食'], 旅遊: ['want', '旅遊'], 電子產品: ['want', '3C 與家電'], 家具及家電: ['want', '3C 與家電'], 購物: ['want', '購物'], 搬家及裝潢: ['want', '購物'], 運動及戶外裝備: ['want', '運動'], 報名費: ['want', '運動'], 贈禮: ['want', '贈禮'], 特殊醫療: ['need', '醫療保健'] },
  };

  function migrateState(state) {
    if (!state) return state;
    let changed = state.v !== 2;
    const migrate = r => {
      if (!r || r.k !== 'exp' || !r.g || GROUPS.some(g => g.id === r.g)) return r;
      const old = Object.prototype.hasOwnProperty.call(OLD_GROUPS, r.g) ? OLD_GROUPS[r.g] : null;
      const pair = old && Object.prototype.hasOwnProperty.call(old, r.s) ? old[r.s] : [null, UNCAT];
      changed = true;
      return { ...r, g: pair[0], s: pair[1] };
    };
    // v2 也逐筆檢查：舊裝置可能把舊分類帶回來。未變動時保留物件，避免每次讀取都重寫。
    const tx = state.tx.map(migrate), map = Object.fromEntries(Object.entries(state.map || {}).map(([mb, t]) => [mb, migrate(t)]));
    return changed ? { ...state, v: 2, tx, map } : state;
  }

  function parseCsv(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    const rows = [];
    let row = [], field = '', quoted = false, started = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else quoted = false;
        } else field += c;
      } else if (c === '"' && field === '') {
        quoted = true;
        started = true;
      } else if (c === ',') {
        row.push(field);
        field = '';
        started = true;
      } else if (c === '\r' || c === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
        started = false;
        if (c === '\r' && text[i + 1] === '\n') i++;
      } else {
        field += c;
        started = true;
      }
    }
    if (started) { row.push(field); rows.push(row); }
    return rows;
  }

  // 手動驗證曆日，避免 Date 把 2/30 自動進位成三月而悄悄匯入錯誤日期。
  function parseDate(value) {
    const m = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(value);
    if (!m) return null;
    const y = +m[1], month = +m[2], day = +m[3];
    const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (y < 1 || month < 1 || month > 12 || day < 1 || day > days[month - 1]) return null;
    return m[1] + '-' + m[2] + '-' + m[3];
  }

  function parseMoneybook(text, fileName) {
    const table = parseCsv(text);
    const header = (table[0] || []).map(x => x.trim());
    const required = ['分類', '明細描述', '幣別', '金額', '消費日', '是否排除收支'];
    if (required.some(name => !header.includes(name))) return { error: 'not-moneybook' };
    // 只讀要保留的欄位，身分證字號不放進 Row 或後續去重的輸入。
    const index = {};
    for (const name of [...required, '機構名稱', '帳戶名稱']) index[name] = header.indexOf(name);
    const rows = [];
    let from = null, last = null, bad = 0;
    for (const cells of table.slice(1)) {
      if (cells.every(x => x.trim() === '')) continue;
      const get = name => cells[index[name]] || '';
      const d = parseDate(get('消費日').trim());
      const amount = get('金額').trim(), amt = Number(amount);
      // 不把千分位、空字串或部分合法的數字截成另一個金額。
      if (cells.length !== header.length || !d || !/^[+-]?\d+(?:\.\d+)?$/.test(amount) || !Number.isFinite(amt)) {
        bad++;
        continue;
      }
      rows.push({
        d, amt, cur: get('幣別').trim(), n: get('明細描述'),
        ac: [get('機構名稱').trim(), get('帳戶名稱').trim()].filter(Boolean).join(' '),
        mb: get('分類').trim(), excl: get('是否排除收支').trim() === '是',
      });
      if (from === null || d < from) from = d;
      if (last === null || d > last) last = d;
    }
    const stamp = /Moneybook_明細_(\d{4})(\d{2})(\d{2})(?=_|\.|$)/.exec(fileName || '');
    const exported = stamp && parseDate(stamp[1] + '/' + stamp[2] + '/' + stamp[3]);
    // 匯出日只在「最後消費日起 31 天內」才當涵蓋終點：今天匯出一份舊區間，不能讓中間幾個月看起來涵蓋了卻沒花費；
    // 檔名日期比最後一筆還早（改過檔名）也不能把紀錄藏在涵蓋範圍外。
    const gap = exported && last ? (Date.UTC(+exported.slice(0, 4), +exported.slice(5, 7) - 1, +exported.slice(8)) - Date.UTC(+last.slice(0, 4), +last.slice(5, 7) - 1, +last.slice(8))) / 864e5 : -1;
    return { rows, from, to: gap >= 0 && gap <= 31 ? exported : last, bad };
  }

  function resolveMap(mb, userMap) {
    // 分類名稱來自檔案，不可把物件繼承的 constructor 等屬性當成對應。
    if (userMap && Object.prototype.hasOwnProperty.call(userMap, mb)) return userMap[mb];
    if (Object.prototype.hasOwnProperty.call(DEFAULT_MAP, mb)) return DEFAULT_MAP[mb];
    for (const group of GROUPS) {
      if (group.subs.includes(mb)) return { k: 'exp', g: group.id, s: mb };
    }
    if (INCOME_TYPES.includes(mb)) return { k: 'inc', s: mb };
    return null;
  }

  function classify(row, userMap) {
    const foreign = row.cur !== 'TWD';
    const result = { k: 'x', g: null, s: '', a: foreign ? null : Math.round(Math.abs(row.amt)), rv: 0 };
    // 已排除的外幣也保留原幣金額，之後改判時才不會誤當成台幣。
    if (foreign) { result.cur = row.cur; result.fa = Math.abs(row.amt); }
    if (row.excl) return Object.assign(result, { s: '已排除' });
    if (foreign) return Object.assign(result, { s: '外幣', rv: 1 });
    const target = resolveMap(row.mb, userMap);
    if (target && target.k === 'x') return Object.assign(result, { s: row.mb });
    if (target) {
      if (target.k === 'exp' && row.amt < 0) return Object.assign(result, { k: 'exp', g: target.g, s: target.s });
      if (target.k === 'inc' && row.amt > 0) return Object.assign(result, { k: 'inc', s: target.s });
      return Object.assign(result, { s: '方向不符', rv: 1 });
    }
    if (row.amt < 0) return Object.assign(result, { k: 'exp', s: UNCAT, rv: 1 });
    if (row.amt > 0) return Object.assign(result, { k: 'inc', s: '其他', rv: 1 });
    // 零元沒有流入或流出方向；保留待確認，不默默捨棄或算成收入。
    return Object.assign(result, { s: '方向不符', rv: 1 });
  }

  // 64 位元 FNV-1a（UTF-16 位元組）：同步產生穩定的去重值，不儲存組合原字串。
  function hash(value) {
    let h = 0xcbf29ce484222325n;
    for (let i = 0; i < value.length; i++) {
      const c = value.charCodeAt(i);
      h = ((h ^ BigInt(c & 255)) * 0x100000001b3n) & 0xffffffffffffffffn;
      h = ((h ^ BigInt(c >>> 8)) * 0x100000001b3n) & 0xffffffffffffffffn;
    }
    return h.toString(16).padStart(16, '0');
  }

  function buildRecords(rows, userMap) {
    const counts = new Map();
    return rows.map(row => {
      // 使用原始帶符號金額；分類或顯示清理改變時，不該讓同筆明細變成新紀錄。
      const key = JSON.stringify([row.ac, row.d, row.amt, row.n]);
      const occurrence = (counts.get(key) || 0) + 1;
      counts.set(key, occurrence);
      return Object.assign({}, classify(row, userMap), {
        id: App.Store.uuid(), d: row.d, n: row.n, ac: row.ac, mb: row.mb,
        src: 'mb', by: 'map', sg: Math.sign(row.amt), h: hash(key + '|' + occurrence),
      });
    });
  }

  function cleanDesc(n) {
    // Moneybook 會在說明結尾加「 - 卡號末四碼」或「 - 轉帳帳號」（純數字）。只在顯示時去掉；原文仍存在 n，搜尋與去重不受影響。
    return String(n || '').replace(/\s+-\s+(?:卡號(?:尾碼|末四碼)\s*[:：]?\s*\d{4}|[*＊xX•●]{2,}\d{4}|\d{4,})\s*$/, '').trim();
  }

  function getState() {
    const state = App.Store.getLedger(), next = migrateState(state);
    if (next !== state) App.Store.setLedger(next);   // 寫入失敗仍可讀新分類，下次載入再試
    return next || { v: 2, tx: [], map: {}, imports: [] };
  }

  function save(state) {
    const ok = App.Store.setLedger(state);
    if (ok) App.Sync && App.Sync.markDirty('ledger');
    return ok;
  }

  // 各檔的去重統計只跟著預覽存活；不額外把檔案來源塞進每筆永久紀錄。
  const importBatches = new WeakMap();

  function previewImport(files) {
    const state = getState();
    const seen = new Set(state.tx.filter(r => r.h).map(r => r.h));
    const manual = new Set(state.tx.filter(r => r.src === 'manual').map(r => r.d + '|' + r.a));
    const preview = { add: [], skipped: 0, bad: 0, counts: { exp: 0, inc: 0, x: 0 }, rv: 0, cats: [], files: [], errors: [], excl: { flagged: 0, foreign: 0, mismatch: 0 } };
    const cats = new Map(), batches = [];
    for (const file of files) {
      const parsed = parseMoneybook(file.text, file.name);
      if (parsed.error) { preview.errors.push({ name: file.name, error: parsed.error }); continue; }
      preview.bad += parsed.bad;
      preview.files.push({ name: file.name, from: parsed.from, to: parsed.to });
      const batch = { hashes: [], skipped: 0 };
      batches.push(batch);
      // 相同列的序號以各檔為單位；跨檔則共用 seen，重疊區間才不會多匯一次。
      for (const r of buildRecords(parsed.rows, state.map)) {
        if (seen.has(r.h)) { preview.skipped++; batch.skipped++; continue; }
        seen.add(r.h);
        batch.hashes.push(r.h);
        if (r.a !== null && manual.has(r.d + '|' + r.a)) r.rv = 1;
        preview.add.push(r);
        preview.counts[r.k]++;
        preview.rv += r.rv;
        // 分類那一列要呈現「對應表把這個分類分到哪」，不能取第一筆碰巧的結果：
        // 被 Moneybook 排除、外幣、方向不符的列不照對應表走，另外計數，不算進該分類的筆數與金額。
        const off = r.k === 'x' && (r.s === '已排除' ? 'flagged' : r.s === '外幣' ? 'foreign' : r.s === '方向不符' ? 'mismatch' : null);
        if (off) { preview.excl[off]++; continue; }
        if (!cats.has(r.mb)) {
          const t = resolveMap(r.mb, state.map);
          cats.set(r.mb, t ? { mb: r.mb, k: t.k, g: t.g || null, s: t.s || r.mb, n: 0, total: 0, mapped: true }
            : { mb: r.mb, k: r.k, g: r.g, s: r.s, n: 0, total: 0, mapped: false });
        }
        const cat = cats.get(r.mb);
        cat.n++;
        cat.total += r.a || 0;
      }
    }
    preview.cats = [...cats.values()].sort((a, b) => Number(a.mapped) - Number(b.mapped) || b.total - a.total);
    importBatches.set(preview, batches);
    return preview;
  }

  function commitImport(preview) {
    const batches = importBatches.get(preview);
    if (!batches) return { ok: false, added: 0 };
    if (!preview.files.length) return { ok: true, added: 0 };
    const state = getState(), seen = new Set(state.tx.filter(r => r.h).map(r => r.h));
    const added = new Set(), at = Date.now();
    // 預覽開著時可能已有另一次匯入；寫入前再確認，避免覆蓋或重複新增。
    for (const r of preview.add) {
      if (seen.has(r.h)) continue;
      seen.add(r.h);
      added.add(r.h);
      state.tx.push(r);
    }
    preview.files.forEach((file, i) => {
      const batch = batches[i], count = batch.hashes.filter(h => added.has(h)).length;
      state.imports.push({ at, file: file.name, from: file.from, to: file.to, added: count, skipped: batch.skipped + batch.hashes.length - count });
    });
    return save(state) ? { ok: true, added: added.size } : { ok: false, added: 0 };
  }

  function setMapping(mb, target) {
    const state = getState(), oldMap = { ...state.map };
    if (target === null) delete state.map[mb];
    else state.map = { ...state.map, [mb]: { ...target } };
    let changed = 0;
    for (const r of state.tx) {
      if (r.mb !== mb || r.by !== 'map') continue;
      const cur = r.cur === undefined ? 'TWD' : r.cur, amount = cur === 'TWD' ? r.a : r.fa;
      // 四捨五入成 0 元仍保有原方向；此處只取分類結果，金額不跟著改寫。
      const row = { mb: r.mb, amt: r.sg * (amount || 1), cur, excl: r.k === 'x' && r.s === '已排除' };
      // 「可能重複」旗標不是分類造成的（舊對應下沒有待確認）→ 重新分類後要保留
      const dup = r.rv === 1 && classify(row, oldMap).rv === 0;
      const c = classify(row, state.map);
      Object.assign(r, { k: c.k, g: c.g, s: c.s, rv: dup ? 1 : c.rv });
      changed++;
    }
    return save(state) ? { ok: true, changed } : { ok: false, changed: 0 };
  }

  function addManual({ d, a, k, g, s, n, ac, memo }) {
    a = Math.round(a);
    if (!Number.isFinite(a) || a <= 0) return null;
    const state = getState();
    const record = { id: App.Store.uuid(), d, a, k, g: k === 'exp' ? g || null : null, s, n: n || '', ac: ac || '', src: 'manual', by: 'user', rv: 0 };
    if (memo !== undefined) record.memo = memo;
    state.tx.push(record);
    return save(state) ? record : null;
  }

  function updateRecord(id, patch) {
    const state = getState(), record = state.tx.find(r => r.id === id);
    if (!record) return null;
    const next = { ...record };
    // 編輯只改可編輯欄位；原始來源、方向與雜湊必須保留，重匯才不會新增第二筆。
    for (const key of ['d', 'a', 'k', 'g', 's', 'n', 'ac', 'memo', 'rv']) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) next[key] = patch[key];
    }
    const foreign = record.cur !== undefined && record.cur !== 'TWD';
    if (foreign && (next.k === 'exp' || next.k === 'inc') && (!Number.isInteger(next.a) || next.a <= 0)) return null;
    if (next.a === null && (!foreign || next.k !== 'x')) return null;
    if (Object.prototype.hasOwnProperty.call(patch, 'a') && next.a !== null) {
      if (!Number.isFinite(next.a) || next.a <= 0) return null;
      next.a = Math.round(next.a);
      if (next.a <= 0) return null;
    }
    if (['k', 'g', 's'].some(key => Object.prototype.hasOwnProperty.call(patch, key))) {
      next.by = 'user';
      next.rv = 0;
      if (next.k !== 'exp') next.g = null;
    }
    Object.assign(record, next);
    return save(state) ? record : null;
  }

  function deleteRecord(id) {
    const state = getState(), index = state.tx.findIndex(r => r.id === id);
    if (index < 0) return false;
    const record = state.tx[index];
    // 匯入的紀錄不能真的刪掉：雜湊還在，重匯才會被略過；改成不計入保留下來
    if (record.src === 'mb') Object.assign(record, { k: 'x', g: null, s: '已刪除', by: 'user', rv: 0 });
    else state.tx.splice(index, 1);
    return save(state);
  }

  function clearAll() { return save({ v: 2, tx: [], map: {}, imports: [] }); }
  function pending() { return getState().tx.filter(r => r.rv === 1); }

  function demoState(year) {
    const state = { v: 2, tx: [], map: {}, imports: [] };
    let seed = year >>> 0;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const add = (ym, day, mb, n, base, spread, sg) => {
      const id = 'demo-' + year + '-' + (state.tx.length + 1), a = base + Math.floor(random() * spread);
      const row = { d: ym + '-' + String(day).padStart(2, '0'), amt: sg * a, cur: 'TWD', mb };
      state.tx.push(Object.assign({}, classify(row, {}), { id, d: row.d, n, ac: '示範帳戶', mb, src: 'mb', by: 'map', sg, h: hash(id) }));
    };
    // 名稱全是虛構；固定種子、識別碼與時間，讓截圖及測試可以重現同一份全年資料。
    for (let month = 1; month <= 12; month++) {
      const ym = String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0');
      add(ym, 1, '住家', '示範寓所', 15000, 1000, -1);
      add(ym, 2, '貸款', '示範貸款', 8000, 1000, -1);
      add(ym, 3, '保險', '示範保障', 1800, 300, -1);
      add(ym, 5, '薪資', '示範工作室', 72000, 5000, 1);
      add(ym, 8, '利息所得', '示範存款', 100, 300, 1);
      add(ym, 10, '生活用品', '示範雜貨舖', 600, 1500, -1);
      add(ym, 12, '交通', '示範車站', 100, 500, -1);
      add(ym, 15, '訂閱', '示範影音館', 200, 200, -1);
      add(ym, 18, '休閒娛樂', '示範遊藝館', 300, 700, -1);
      add(ym, 23, '購物', '示範選物舖', 1000, 8000, -1);
      for (let day = 1; day <= 20; day++) add(ym, day, '飲食', '示範小食堂', 80, 250, -1);
    }
    state.imports.push({ at: Date.UTC(year, 0, 1), file: '示範資料.csv', from: year + '-01-01', to: year + '-12-31', added: state.tx.length, skipped: 0 });
    return state;
  }

  // 以年月與曆日直接運算，避免時區或夏令時間改變月份邊界。
  function shiftMonth(ym, offset) {
    const n = +ym.slice(0, 4) * 12 + +ym.slice(5, 7) - 1 + offset;
    return String(Math.floor(n / 12)).padStart(4, '0') + '-' + String(n % 12 + 1).padStart(2, '0');
  }

  function monthEnd(ym) {
    const year = +ym.slice(0, 4), month = +ym.slice(5, 7);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return ym + '-' + days[month - 1];
  }

  function nextDay(d) {
    const ym = d.slice(0, 7);
    return d === monthEnd(ym) ? shiftMonth(ym, 1) + '-01' : ym + '-' + String(+d.slice(8, 10) + 1).padStart(2, '0');
  }

  function coverage(state) {
    const source = (state.imports || []).filter(x => x.from && x.to && x.from <= x.to).map(x => [x.from, x.to]);
    const manual = (state.tx || []).filter(x => x.src === 'manual').map(x => x.d).sort();
    if (manual.length) source.push([manual[0], manual[manual.length - 1]]);
    source.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    const ranges = [];
    for (const [from, to] of source) {
      const last = ranges[ranges.length - 1];
      // 日期區間包含首尾；相鄰的兩天之間沒有資料缺口。
      if (last && from <= nextDay(last[1])) {
        if (to > last[1]) last[1] = to;
      } else ranges.push([from, to]);
    }
    return { ranges, through: ranges.length ? ranges[ranges.length - 1][1] : null };
  }

  function monthHasData(ym, cov) {
    return cov.ranges.some(([from, to]) => from <= monthEnd(ym) && to >= ym + '-01');
  }

  function monthComplete(ym, cov) {
    return cov.ranges.some(([from, to]) => from <= ym + '-01' && to >= monthEnd(ym));
  }

  function coveredMonths(cov) {
    const months = new Set();
    for (const [from, to] of cov.ranges) {
      for (let ym = from.slice(0, 7); ym <= to.slice(0, 7); ym = shiftMonth(ym, 1)) months.add(ym);
    }
    return [...months].sort();
  }

  function summarize(tx) {
    const result = { exp: 0, inc: 0, count: 0, byGroup: { need: 0, want: 0, debt: 0, none: 0 }, bySub: {}, byInc: {} };
    for (const t of tx) {
      if (t.k === 'exp') {
        const group = t.g || 'none', sub = group + '|' + t.s;
        result.exp += t.a;
        result.byGroup[group] += t.a;
        result.bySub[sub] = (result.bySub[sub] || 0) + t.a;
      } else if (t.k === 'inc') {
        result.inc += t.a;
        result.byInc[t.s] = (result.byInc[t.s] || 0) + t.a;
      } else continue;
      result.count++;
    }
    return result;
  }

  function monthSummary(tx, ym) {
    return summarize(tx.filter(t => t.d.slice(0, 7) === ym));
  }

  // 區間實際收支（含首尾日）：沿用記帳分類，不加投資股息；涵蓋內沒有紀錄才回 null。
  function rangeSummary(tx, cov, from, to) {
    const rows = tx.filter(t => (!from || t.d >= from) && (!to || t.d <= to) && cov.ranges.some(([a, b]) => a <= t.d && t.d <= b));
    if (!rows.length) return null;
    const s = summarize(rows);
    return { inc: s.inc, exp: s.exp };
  }

  function monthCompare(tx, ym, cov) {
    const partial = !monthComplete(ym, cov);
    const throughDay = partial && cov.through ? +cov.through.slice(8, 10) : null;
    const prevMonth = shiftMonth(ym, -1);
    const prev = summarize(tx.filter(t => t.d.slice(0, 7) === prevMonth && (!partial || (throughDay !== null && +t.d.slice(8, 10) <= throughDay)))).exp;
    return { prev, partial, throughDay };
  }

  function monthlyAverage(tx, cov) {
    const months = coveredMonths(cov).filter(ym => monthComplete(ym, cov)).slice(-12);
    return months.length ? months.reduce((total, ym) => total + monthSummary(tx, ym).exp, 0) / months.length : null;
  }

  function years(tx, cov) {
    return [...new Set(coveredMonths(cov).filter(ym => monthComplete(ym, cov)).map(ym => +ym.slice(0, 4)))];
  }

  function yearSummary(tx, cov, year, mode) {
    const currentYear = cov.through ? +cov.through.slice(0, 4) : null;
    const allMonths = coveredMonths(cov);
    const complete = allMonths.filter(ym => monthComplete(ym, cov));
    const currentComplete = complete.filter(ym => +ym.slice(0, 4) === currentYear);
    const lastComplete = currentComplete.length ? +currentComplete[currentComplete.length - 1].slice(5, 7) : 0;
    // 今年還沒有任何過完的月份（例如一月初）時，沒有「同期」可比 → 其他年度照整年算，不可變成 0。
    const limit = mode === 'same' && lastComplete > 0 ? lastComplete : 12;
    const months = allMonths.filter(ym => +ym.slice(0, 4) === year && +ym.slice(5, 7) <= limit);
    const completed = months.filter(ym => monthComplete(ym, cov));
    const currentFull = year === currentYear && mode === 'full';
    const selected = new Set(currentFull ? completed : months);
    const coveredTx = tx.filter(t => +t.d.slice(0, 4) === year && cov.ranges.some(([from, to]) => from <= t.d && t.d <= to));
    const sum = summarize(coveredTx.filter(t => selected.has(t.d.slice(0, 7))));
    let expected = limit;
    if (currentFull) {
      const throughMonth = cov.through.slice(0, 7);
      expected = +throughMonth.slice(5, 7) - (monthComplete(throughMonth, cov) ? 0 : 1);
    }
    const result = {
      year, exp: sum.exp, inc: sum.inc, byGroup: sum.byGroup, bySub: sum.bySub, byInc: sum.byInc,
      months: completed.length, estimated: currentFull && completed.length > 0 && completed.length < 12,
      incomplete: completed.length === 0 || completed.length < expected,
    };
    if (currentFull) {
      const actual = summarize(coveredTx);
      // 實際累計（含沒過完的月份）連同分項一起帶出去：圖表要用它畫「已發生」的部分
      result.actual = { exp: actual.exp, inc: actual.inc, byGroup: actual.byGroup, bySub: actual.bySub, byInc: actual.byInc };
      // 只用完整月份推估；實際累計另含未過完月份，沒有完整月份時不除以零。
      if (result.estimated) {
        result.exp = result.exp / completed.length * 12;
        result.inc = result.inc / completed.length * 12;
        for (const key of Object.keys(result.byGroup)) result.byGroup[key] = result.byGroup[key] / completed.length * 12;
        for (const key of Object.keys(result.bySub)) result.bySub[key] = result.bySub[key] / completed.length * 12;
        for (const key of Object.keys(result.byInc)) result.byInc[key] = result.byInc[key] / completed.length * 12;
      }
    }
    return result;
  }

  function yearTable(tx, cov) {
    const ys = years(tx, cov);
    const live = ys.length > 0 && yearSummary(tx, cov, ys[ys.length - 1], 'full').estimated === true;
    return ys.map((year, i) => {
      const partial = live && i === ys.length - 1, mode = partial ? 'same' : 'full';
      const s = yearSummary(tx, cov, year, mode);
      const cmp = i === 0 ? null : yearSummary(tx, cov, ys[i - 1], mode);
      return { year, s, cmp, partial, months: s.months };
    });
  }

  function yoy(cur, prev) {
    if (cur.incomplete || prev.incomplete) return { exp: null, inc: null, bal: null, rate: null };
    const curBalance = cur.inc - cur.exp, prevBalance = prev.inc - prev.exp;
    return {
      exp: prev.exp === 0 ? null : (cur.exp - prev.exp) / prev.exp * 100,
      inc: prev.inc === 0 ? null : (cur.inc - prev.inc) / prev.inc * 100,
      bal: curBalance - prevBalance,
      rate: cur.inc === 0 || prev.inc === 0 ? null : (curBalance / cur.inc - prevBalance / prev.inc) * 100,
    };
  }

  return { GROUPS, INCOME_TYPES, UNCAT, DEFAULT_MAP, parseCsv, parseMoneybook, resolveMap, classify, buildRecords, cleanDesc,
    migrateState, getState, previewImport, commitImport, setMapping, addManual, updateRecord, deleteRecord, clearAll, pending, demoState,
    coverage, monthHasData, monthComplete, monthSummary, rangeSummary, monthCompare, monthlyAverage, years, yearSummary, yearTable, yoy };
})();
