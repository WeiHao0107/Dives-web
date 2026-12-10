/* =========================================================================
 * ledger.js — Moneybook 明細解析、分類對應與匯入紀錄（純運算，無 DOM）
 * 設計：docs/superpowers/specs/2026-12-10-ledger-design.md §4 §7 附錄 A
 * 歸類只依原分類、排除旗標、幣別與金額方向；不依說明或金額大小猜測。
 * ======================================================================= */
window.App = window.App || {};

App.Ledger = (function () {
  const GROUPS = [
    { id: 'fixed', name: '固定支出', subs: ['貸款', '房租', '稅金', '保險', '電信及網路費', '社區管理費'] },
    { id: 'daily', name: '日常生活', subs: ['飲食', '家用採購', '交通', '水電瓦斯', '健康醫療', '健康保健', '個人照護', '維修保養', '規費及罰單', '日常服飾', '現金消費'] },
    { id: 'quality', name: '生活品質', subs: ['訂閱費用', '娛樂費用', '運動健身', '學習進修', '興趣活動'] },
    { id: 'special', name: '特殊消費', subs: ['高級餐廳', '旅遊', '電子產品', '家具及家電', '購物', '運動及戶外裝備', '贈禮', '報名費', '特殊醫療', '搬家及裝潢'] },
  ];
  const INCOME_TYPES = ['薪資', '獎金', '利息', '其他'];
  const UNCAT = '未分類';
  const DEFAULT_MAP = {
    '貸款': { k: 'exp', g: 'fixed', s: '貸款' },
    '住家': { k: 'exp', g: 'fixed', s: '房租' },
    '稅金': { k: 'exp', g: 'fixed', s: '稅金' },
    '保險': { k: 'exp', g: 'fixed', s: '保險' },
    '飲食': { k: 'exp', g: 'daily', s: '飲食' },
    '生活用品': { k: 'exp', g: 'daily', s: '家用採購' },
    '交通': { k: 'exp', g: 'daily', s: '交通' },
    '電子票證加值': { k: 'exp', g: 'daily', s: '交通' },
    '現金消費': { k: 'exp', g: 'daily', s: '現金消費' },
    '費用/手續費': { k: 'exp', g: 'daily', s: '規費及罰單' },
    '健康': { k: 'exp', g: 'daily', s: '健康保健' },
    '訂閱': { k: 'exp', g: 'quality', s: '訂閱費用' },
    '休閒娛樂': { k: 'exp', g: 'quality', s: '娛樂費用' },
    '運動': { k: 'exp', g: 'quality', s: '運動健身' },
    '購物': { k: 'exp', g: 'special', s: '購物' },
    '旅遊': { k: 'exp', g: 'special', s: '旅遊' },
    '贈禮': { k: 'exp', g: 'special', s: '贈禮' },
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
    return { rows, from, to: exported || last, bad };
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

  return { GROUPS, INCOME_TYPES, UNCAT, DEFAULT_MAP, parseCsv, parseMoneybook, resolveMap, classify, buildRecords, cleanDesc };
})();
