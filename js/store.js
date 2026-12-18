/* =========================================================================
 * store.js — 本機資料持久層（localStorage），取代 iOS 的 SwiftData
 * 實體：transactions / meta / realized / snapshots / account / pricesCache
 * ======================================================================= */
window.App = window.App || {};

App.Store = (function () {
  const K = {
    tx: 'dives_transactions',
    meta: 'dives_meta',
    realized: 'dives_realized',
    snapshots: 'dives_snapshots',
    account: 'dives_account',
    prices: 'dives_prices_cache',
    pricesTs: 'dives_prices_ts',
    fxRate: 'dives_fx_rate',
    fxTs: 'dives_fx_ts',
    twUniverse: 'dives_tw_universe',
    twUniverseTs: 'dives_tw_universe_ts',
    proxy: 'dives_cors_proxy',
    cash: 'dives_cash_accounts',
    liab: 'dives_liabilities',
    groups: 'dives_groups',
    groupMap: 'dives_group_map',
    recurring: 'dives_recurring',
    dividends: 'dives_dividends',
    notif: 'dives_notifications',
    autoDiv: 'dives_auto_div',
    autoDivAcct: 'dives_auto_div_acct',
    autoDivUs: 'dives_auto_div_us',
    autoDivAcctUs: 'dives_auto_div_acct_us',
    autoDivUsTax: 'dives_auto_div_us_tax',
    pctBasis: 'dives_pct_basis',
    dayMode: 'dives_day_mode',
    leverage: 'dives_leverage',
    privacy: 'dives_privacy',
    chartRange: 'dives_chart_range',
    allocUi: 'dives_alloc_ui',
    theme: 'dives_theme',
    futures: 'dives_futures',
    ledger: 'dives_ledger',
    fxHist: 'dives_fx_hist',
    histCache: 'dives_hist_cache',
    inbox: 'dives_inbox',
    inboxDone: 'dives_inbox_done',
    inboxCfg: 'dives_inbox_cfg',
  };

  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  // 寫入失敗（多半是儲存空間已滿）不可靜默：提示使用者匯出備份（每分鐘最多一次）
  let lastWriteWarn = 0;
  function write(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; }
    catch (e) {
      console.error('localStorage write failed', key, e);
      if (Date.now() - lastWriteWarn > 60000 && window.App && App.UI && App.UI.toast) {
        lastWriteWarn = Date.now();
        App.UI.toast('⚠️ 資料未能儲存（裝置儲存空間不足？）請立即匯出備份', 'error');
      }
      return false;
    }
  }

  function uuid() {
    if (crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  // ---- Transactions ----  {id, symbol, type, shares, price, fee, time(ms)}
  function getTransactions() { return read(K.tx, []); }
  function setTransactions(arr) { write(K.tx, arr); }

  // ---- Meta ----  {code, name, market}
  function getMeta() { return read(K.meta, []); }
  function setMeta(arr) { write(K.meta, arr); }
  // 讀取時補齊市場：market 缺漏或 unknown（舊備份匯出 unknown、iOS 匯出不認得的市場字串）
  // 就依代碼格式猜（字母=美股、數字=台股），否則美股會被當台股：不換匯率、報價走錯來源、顯示名稱。
  // upsertMeta / setAlias 以此結果寫回 → 資料下次寫入時自動修復。
  function resolveMarket(x) {
    const U = App.Util;
    const mk = U.normalizeMarketKey(x.market);
    return mk === U.Market.unknown ? U.guessMarketBySymbol(x.code) : mk;
  }
  function metaMap() {
    const m = {};
    for (const x of getMeta()) m[x.code] = Object.assign({}, x, { market: resolveMarket(x) });
    return m;
  }
  function upsertMeta(list) {
    const map = metaMap();
    for (const it of list) {
      if (map[it.code]) { map[it.code].name = it.name; map[it.code].market = it.market; }
      else map[it.code] = { code: it.code, name: it.name, market: it.market };
    }
    setMeta(Object.values(map));
  }
  // 自訂顯示名稱（存於 meta.alias；留空＝清除，回到市場預設）
  function setAlias(code, alias) {
    const map = metaMap();
    if (map[code]) { if (alias) map[code].alias = alias; else delete map[code].alias; }
    else if (alias) map[code] = { code, name: code, market: '', alias };
    else return;
    setMeta(Object.values(map));
  }

  // ---- 期貨（設定 + 交易；結構見 App.Futures.DEFAULTS）----
  function getFutures() { return read(K.futures, null); }
  function setFutures(o) { write(K.futures, o); }

  // 記帳需回報寫入結果，空間不足時不能把預覽當成已匯入。
  function getLedger() { return read(K.ledger, null); }
  function setLedger(o) { return write(K.ledger, o); }

  // ---- Realized ----  {id, symbol, shares, sellPrice, avgCost, realizedPnl, time(ms)}
  function getRealized() { return read(K.realized, []); }
  function setRealized(arr) { write(K.realized, arr); }

  // ---- Snapshots ----  {date 'YYYY-MM-DD', ...metrics}
  function getSnapshots() { return read(K.snapshots, []); }
  function setSnapshots(arr) { write(K.snapshots, arr); }

  // ---- Account ----  {initialCash: number|null}
  function getAccount() { return read(K.account, { initialCash: null }); }
  function setAccount(a) { write(K.account, a); }

  // ---- Prices cache ----  {code: {price, dailyChange, prevClose}}
  function getPrices() { return read(K.prices, {}); }
  function setPrices(p) { write(K.prices, p); localStorage.setItem(K.pricesTs, String(Date.now())); }
  function getPricesTs() { const t = +localStorage.getItem(K.pricesTs); return t || null; }

  // ---- FX ----
  function getFxRate() { return read(K.fxRate, null); }
  function setFxRate(r) { write(K.fxRate, r); localStorage.setItem(K.fxTs, String(Date.now())); }
  function getFxTs() { const t = +localStorage.getItem(K.fxTs); return t || null; }

  // ---- TW universe（代碼→{name,market,price,change}）----
  function getTwUniverse() { return read(K.twUniverse, null); }
  function setTwUniverse(u) { write(K.twUniverse, u); localStorage.setItem(K.twUniverseTs, App.Util.isoDate()); }
  function twUniverseFresh() { return localStorage.getItem(K.twUniverseTs) === App.Util.isoDate(); }

  // ---- CORS proxy ----
  // 預設不設代理（失敗時 api.fetchText 直接改走 r.jina.ai）；corsproxy.io 現需金鑰、一律 401 → 視為未設定
  function getProxy() {
    const v = localStorage.getItem(K.proxy) || '';
    return v.startsWith('https://corsproxy.io') ? '' : v;
  }
  function setProxy(p) { localStorage.setItem(K.proxy, p || ''); }

  // ---- 現金帳戶 ----  {id, name, currency('TWD'|'USD'), balance}
  function getCashAccounts() { return read(K.cash, []); }
  function setCashAccounts(a) { write(K.cash, a); }
  function adjustCashBalance(id, delta) {
    const list = getCashAccounts();
    const a = list.find(x => x.id === id);
    if (!a) return false;
    a.balance = Math.round(((a.balance || 0) + delta) * 100) / 100;   // 金額到分；直接相加會累積浮點誤差（…0700000003）
    setCashAccounts(list);
    return true;
  }

  // ---- 負債 ----  {id, name, currency, balance}
  function getLiabilities() { return read(K.liab, []); }
  function setLiabilities(a) { write(K.liab, a); }
  // 貸款連動只扣日期晚於 asOf 的紀錄；舊負債沒有 asOf，第一次補成今天（只寫一次）
  function ensureLiabilityAsOf() {
    const list = getLiabilities();
    if (!list.some(l => l && !l.asOf)) return false;
    const today = App.Util.isoDate(new Date());
    for (const l of list) if (l && !l.asOf) l.asOf = today;
    setLiabilities(list);
    return true;
  }

  // ---- 股利帳本 ----  {id, symbol, market, amount(淨額,原幣別), date, accountId?, note?, createdAt}
  function getDividends() { return read(K.dividends, []); }
  function setDividends(a) { write(K.dividends, a); }

  // ---- 通知中心（本機，不上雲）----  {id, type, key?, title, body, time(ms), read}
  function getNotifications() { return read(K.notif, []); }
  function setNotifications(a) { write(K.notif, a); }
  // 推播一則通知；key 已存在則略過(去重)；最多保留 50 則
  function pushNotification({ type, key, title, body }) {
    const list = getNotifications();
    if (key && list.some(n => n.key === key)) return false;
    list.unshift({ id: uuid(), type: type || 'info', key: key || undefined, title, body: body || '', time: Date.now(), read: false });
    setNotifications(list.slice(0, 50));
    return true;
  }
  function unreadNotifCount() { return getNotifications().filter(n => !n.read).length; }
  function markNotificationsRead() { setNotifications(getNotifications().map(n => n.read ? n : Object.assign({}, n, { read: true }))); }

  // ---- 本機快取（不同步）：歷史匯率、個股頁的歷史股價 ----
  //   fxHist：{ day(抓取日), from, rows:[{date, rate}] }
  //   histCache：{ 代號: { day(抓取日), from, rows:[[date, close], ...] } }，最多留 40 檔（最久沒抓的先丟）
  function getFxHist() { const r = read(K.fxHist, null); return r && Array.isArray(r.rows) ? r : null; }
  function setFxHist(v) { write(K.fxHist, v); }
  function getHistCache(sym) {
    const all = read(K.histCache, null) || {};
    const e = all[sym];
    return e && Array.isArray(e.rows) ? { day: e.day, from: e.from, rows: e.rows.map(r => ({ date: r[0], close: r[1] })) } : null;
  }
  function setHistCache(sym, from, rows, day) {
    const all = read(K.histCache, null) || {};
    all[sym] = { day, from, rows: rows.map(r => [r.date, r.close]) };
    const keys = Object.keys(all);
    if (keys.length > 40) keys.sort((x, y) => (all[x].day || '') < (all[y].day || '') ? -1 : 1).slice(0, keys.length - 40).forEach(k2 => { delete all[k2]; });
    write(K.histCache, all);
  }

  // ---- 待確認交易（見 inbox.js）----
  //   inbox：Gist 收件匣檔的本機快取；inboxDone：{ id: [狀態, 時間] }；inboxCfg：{ acct: { 券商: 現金帳戶 id } }
  function getInbox() { const r = read(K.inbox, null); return r && Array.isArray(r.items) ? { updatedAt: r.updatedAt || 0, items: r.items, balances: Array.isArray(r.balances) ? r.balances : [] } : { updatedAt: 0, items: [], balances: [] }; }
  function setInbox(v) { write(K.inbox, v); }
  function getInboxDone() { const r = read(K.inboxDone, null); return r && typeof r === 'object' && !Array.isArray(r) ? r : {}; }
  function setInboxDone(v) { write(K.inboxDone, v); }
  function getInboxCfg() { const r = read(K.inboxCfg, null); return r && typeof r === 'object' ? r : { acct: {} }; }
  function setInboxCfg(v) { write(K.inboxCfg, v); }

  // ---- 自動匯入台股股利（預設開啟；入帳帳戶選填）----
  function getAutoDivImport() { return localStorage.getItem(K.autoDiv) !== '0'; }
  function setAutoDivImport(v) { localStorage.setItem(K.autoDiv, v ? '1' : '0'); }
  function getAutoDivAcct() { return localStorage.getItem(K.autoDivAcct) || ''; }
  function setAutoDivAcct(id) { if (id) localStorage.setItem(K.autoDivAcct, id); else localStorage.removeItem(K.autoDivAcct); }

  // ---- 自動匯入美股股利（需 Finnhub 金鑰才生效；預設開啟）----
  function getAutoDivUs() { return localStorage.getItem(K.autoDivUs) !== '0'; }
  function setAutoDivUs(v) { localStorage.setItem(K.autoDivUs, v ? '1' : '0'); }
  function getAutoDivAcctUs() { return localStorage.getItem(K.autoDivAcctUs) || ''; }
  function setAutoDivAcctUs(id) { if (id) localStorage.setItem(K.autoDivAcctUs, id); else localStorage.removeItem(K.autoDivAcctUs); }
  // 美股股息預扣稅率 %（預設 30；Finnhub 給稅前,入帳存稅後淨額）
  function getAutoDivUsTax() { const v = localStorage.getItem(K.autoDivUsTax); const n = v == null ? 30 : +v; return isFinite(n) && n >= 0 && n <= 100 ? n : 30; }
  function setAutoDivUsTax(p) { localStorage.setItem(K.autoDivUsTax, String(p)); }

  // ---- 定期定額 / 定期繳款計畫 ----
  // {id, kind:'dca'|'liability', enabled, freq:'monthly'|'biweekly'|'weekly', day,
  //  startDate, endDate|null, lastRun|null, createdAt,
  //  dca: symbol,market,name,amount,priceBasis:'close'|'open',accountId,feeMode,feeVal
  //  liability: liabilityId,amount,accountId}
  function getRecurringPlans() { return read(K.recurring, []); }
  function setRecurringPlans(a) { write(K.recurring, a); }

  // ---- 投資群組（一層）----  groups: [{id, name}]；groupMap: {symbol: groupId}
  function getGroups() { return read(K.groups, []); }
  function setGroups(g) { write(K.groups, g); }
  function getGroupMap() { return read(K.groupMap, {}); }
  function setGroupMap(m) { write(K.groupMap, m); }

  // ---- 佔比基準：'group' | 'invest' | 'net' ----
  function getPctBasis() { return localStorage.getItem(K.pctBasis) || 'invest'; }
  function setPctBasis(b) { localStorage.setItem(K.pctBasis, b); }

  // 外觀主題：auto(跟隨系統) | light | dark
  function getTheme() { const t = localStorage.getItem(K.theme); return (t === 'light' || t === 'dark') ? t : 'auto'; }
  function setTheme(t) { localStorage.setItem(K.theme, (t === 'light' || t === 'dark') ? t : 'auto'); }
  // 當日漲跌計算方式：native=各市場當日(預設) | twday=以台股開盤起算(美股凌晨算昨天)
  function getDayMode() { return localStorage.getItem(K.dayMode) === 'twday' ? 'twday' : 'native'; }
  function setDayMode(m) { localStorage.setItem(K.dayMode, m === 'twday' ? 'twday' : 'native'); }
  // ---- 槓桿倍率：{show, futures:'notional'|'none', liab:'net'|'gross', mult:{SYMBOL:倍數}} ----
  // 預設關閉；持股 × 自訂倍數（未列出＝1），期貨計契約值，負債從淨資產扣除
  const LEV_DEFAULT = { show: false, futures: 'notional', liab: 'net', mult: {} };
  function getLeverage() { return Object.assign({}, LEV_DEFAULT, read(K.leverage, {}), { mult: Object.assign({}, (read(K.leverage, {}) || {}).mult || {}) }); }
  function setLeverage(patch) { write(K.leverage, Object.assign(getLeverage(), patch)); }
  // ---- 隱藏金額（本機偏好，不上雲同步）----
  function getPrivacy() { return localStorage.getItem(K.privacy) === '1'; }
  function setPrivacy(v) { localStorage.setItem(K.privacy, v ? '1' : '0'); }
  // ---- 走勢圖時間區間（所有走勢圖共用、持久化；本機偏好，不上雲）----
  //   結束日不保存：to = null 代表「到今天」，每次開啟都是今天（選過去的結束日只在這次使用期間有效）。
  //   以前存下來的結束日會停在過去某一天，圖就不再更新到今天 → 讀取時一律丟掉
  //   預設「年初至今」；lastFrom＝上次「選擇日期」用的起始日（切回全部／年初至今也保留，下次打開對話框預填）
  const RANGES = ['all', 'ytd', 'custom'];
  function getChartRange() {
    const r = read(K.chartRange, null) || {};
    const range = RANGES.includes(r.range) ? r.range : 'ytd';
    const from = range === 'custom' ? (r.from || null) : null;
    return { range: range === 'custom' && !from ? 'ytd' : range, from, to: null, lastFrom: r.lastFrom || r.from || null };
  }
  // ---- 倉位頁持股分布卡：{open, by}（本機偏好，不上雲）----
  // groupOpen：群組詳情頁「組內分布」卡的開合（與倉位頁分開記）
  function getAllocUi() { const r = read(K.allocUi, null) || {}; return { open: r.open !== false, groupOpen: r.groupOpen !== false, by: ['symbol', 'market', 'group'].includes(r.by) ? r.by : 'symbol' }; }
  function setAllocUi(patch) { write(K.allocUi, Object.assign(getAllocUi(), patch)); }
  function setChartRange(r) { r = r || {}; write(K.chartRange, { range: RANGES.includes(r.range) ? r.range : 'ytd', from: r.range === 'custom' ? (r.from || null) : null, lastFrom: r.lastFrom || r.from || null }); }

  // ---- 清空所有資料（同步清除快照與資產頁資料）----
  function clearAll() {
    setTransactions([]);
    setRealized([]);
    setSnapshots([]);
    setAccount({ initialCash: null });
    setPrices({});
    setCashAccounts([]);
    setLiabilities([]);
    setGroups([]);
    setGroupMap({});
    setRecurringPlans([]);
    setDividends([]);
    setNotifications([]);
    setFutures(null);
    setLedger(null);
    setInbox({ updatedAt: 0, items: [] }); setInboxDone({}); setInboxCfg({ acct: {} });
  }

  return {
    uuid,
    getTransactions, setTransactions,
    getMeta, setMeta, metaMap, upsertMeta, setAlias,
    getFutures, setFutures,
    getLedger, setLedger,
    getRealized, setRealized,
    getSnapshots, setSnapshots,
    getAccount, setAccount,
    getPrices, setPrices, getPricesTs,
    getFxRate, setFxRate, getFxTs,
    getTwUniverse, setTwUniverse, twUniverseFresh,
    getProxy, setProxy,
    getCashAccounts, setCashAccounts, adjustCashBalance,
    getLiabilities, setLiabilities, ensureLiabilityAsOf,
    getRecurringPlans, setRecurringPlans,
    getDividends, setDividends,
    getNotifications, setNotifications, pushNotification, unreadNotifCount, markNotificationsRead,
    getInbox, setInbox, getInboxDone, setInboxDone, getInboxCfg, setInboxCfg, getFxHist, setFxHist, getHistCache, setHistCache,
    getAutoDivImport, setAutoDivImport, getAutoDivAcct, setAutoDivAcct,
    getAutoDivUs, setAutoDivUs, getAutoDivAcctUs, setAutoDivAcctUs, getAutoDivUsTax, setAutoDivUsTax,
    getGroups, setGroups, getGroupMap, setGroupMap,
    getPctBasis, setPctBasis, getDayMode, setDayMode, getTheme, setTheme, getLeverage, setLeverage,
    getPrivacy, setPrivacy, getChartRange, setChartRange, getAllocUi, setAllocUi,
    clearAll,
  };
})();
