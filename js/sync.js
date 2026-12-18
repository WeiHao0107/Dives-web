/* =========================================================================
 * sync.js — GitHub Gist 雲端自動同步
 *
 * 機制：投資與記帳各存一份 JSON，放在使用者自己 GitHub 的同一個「私人 Gist」。
 *   - 開啟 / 回到前景：自動 pull（遠端較新則覆蓋本機）
 *   - 資料變動：自動 push（延遲 2 秒去抖動）
 *   - 記住「上次同步時的雲端版本」(remoteTs) 與本機是否有未上傳變更 (dirty)，不靠各裝置時鐘比新舊：
 *       雲端沒變 + 本機有改 → 上傳；雲端有變 + 本機沒改 → 套用雲端；
 *       兩邊都改（衝突）→ 不覆蓋雲端：套用雲端版本，本機版本另存，設定頁可「改用本機版本」
 *   - 上傳前一定先讀雲端比對（避免一直開著的舊分頁蓋掉別台裝置的新資料）
 *   - 同一個 Gist 另有 dives-inbox.json（待確認交易，排程腳本寫入）：每次同步順便讀進來，App 不會寫這個檔
 *
 * Token：classic personal access token，需勾選 `gist` scope。
 *   各裝置貼同一組 token 即同步同一份資料（透過固定檔名搜尋同一個 Gist）。
 *   Token 只存本機，不會寫進 Gist 內容。
 * ======================================================================= */
window.App = window.App || {};

App.Sync = (function () {
  // 會同步的資料 key（不含裝置本機快取與密鑰）
  const DATA_KEYS = ['dives_transactions', 'dives_meta', 'dives_realized', 'dives_snapshots', 'dives_account',
    'dives_cash_accounts', 'dives_liabilities', 'dives_groups', 'dives_group_map', 'dives_recurring', 'dives_dividends', 'dives_futures', 'dives_leverage',
    'dives_inbox_done', 'dives_inbox_cfg'];   // 待確認交易的處理紀錄與設定（收件匣內容本身在 Gist 的另一個檔，見 inbox.js）
  const FILENAME = 'dives-portfolio.json';
  const LEDGER_FILE = 'dives-ledger.json';
  const K = { token: 'dives_sync_token', gist: 'dives_sync_gist', localTs: 'dives_sync_local_ts',
    remoteTs: 'dives_sync_remote_ts', dirty: 'dives_sync_dirty', conflict: 'dives_sync_conflict' };
  const LEDGER_K = { localTs: 'dives_sync_ledger_local_ts', remoteTs: 'dives_sync_ledger_remote_ts',
    dirty: 'dives_sync_ledger_dirty', conflict: 'dives_sync_ledger_conflict' };
  const PORTFOLIO = { keys: K, filename: FILENAME, app: 'dives', getData, applyData, hasLocal: hasLocalData };
  const LEDGER = { keys: LEDGER_K, filename: LEDGER_FILE, app: 'dives-ledger', getData: getLedgerData,
    applyData: applyLedgerData, hasLocal: hasLocalLedger };
  function documentFor(doc) { return doc === 'ledger' ? LEDGER : PORTFOLIO; }

  let statusCb = null;
  function onStatus(cb) { statusCb = cb; }
  function setStatus(s) { if (statusCb) statusCb(s); }

  function token() { return localStorage.getItem(K.token) || ''; }
  function enabled() { return !!token(); }
  function setToken(t) { if (t) localStorage.setItem(K.token, t); else localStorage.removeItem(K.token); }
  function gistId() { return localStorage.getItem(K.gist) || ''; }
  function setGistId(id) { if (id) localStorage.setItem(K.gist, id); else localStorage.removeItem(K.gist); }
  function localTs(doc = PORTFOLIO) { return +localStorage.getItem(doc.keys.localTs) || 0; }
  function setLocalTs(t, doc = PORTFOLIO) { localStorage.setItem(doc.keys.localTs, String(t)); }
  function lastRemote(doc = PORTFOLIO) { const v = localStorage.getItem(doc.keys.remoteTs); return v == null ? null : +v; }
  function setLastRemote(t, doc = PORTFOLIO) { localStorage.setItem(doc.keys.remoteTs, String(t)); }
  function isDirty(doc = PORTFOLIO) { return localStorage.getItem(doc.keys.dirty) === '1'; }
  function setDirty(v, doc = PORTFOLIO) { if (v) localStorage.setItem(doc.keys.dirty, '1'); else localStorage.removeItem(doc.keys.dirty); }

  // 決策（純函式，可測）：remoteTs=雲端 updatedAt（無雲端=null）；last=上次同步時的雲端版本（舊版裝置=null）
  function decide({ remoteTs, last, dirty, localTs, hasLocal }) {
    if (remoteTs == null) return (dirty || hasLocal) ? 'push' : 'none';
    if (last == null) return remoteTs > localTs ? 'apply' : (localTs > remoteTs ? 'push' : 'none'); // 舊版遷移：沿用時間比較一次
    const remoteChanged = remoteTs !== last;
    if (remoteChanged && dirty) return 'conflict';
    if (remoteChanged) return 'apply';
    return dirty ? 'push' : 'none';
  }

  function getData() {
    const data = {};
    for (const k of DATA_KEYS) { const v = localStorage.getItem(k); if (v != null) data[k] = v; }
    return data;
  }
  function applyData(data) {
    if (!data) return;
    for (const k of DATA_KEYS) { if (data[k] != null) localStorage.setItem(k, data[k]); }
  }
  function hasLocalData() {
    try { return (JSON.parse(localStorage.getItem('dives_transactions') || '[]')).length > 0; }
    catch (e) { return false; }
  }

  // 記帳格式錯誤不能當成「雲端沒有檔案」；舊分類先遷移，未變動的 v3 保留原始 JSON 字串。
  function parseLedgerData(data) {
    if (typeof data !== 'string') throw new Error('Invalid ledger data');
    const state = JSON.parse(data);
    if (state != null && (![1, 2, 3].includes(state.v) || !Array.isArray(state.tx))) throw new Error('Invalid ledger state');
    if (state && state.v === 3 && !Array.isArray(state.cats)) throw new Error('Invalid ledger categories');
    return state;
  }
  function migrateLedgerData(data) {
    const state = parseLedgerData(data), next = App.Ledger.migrateState(state);
    return next === state ? data : JSON.stringify(next);
  }
  function getLedgerData() {
    const data = localStorage.getItem('dives_ledger'), next = migrateLedgerData(data);
    if (next !== data) localStorage.setItem('dives_ledger', next);
    return next;
  }
  function applyLedgerData(data) { localStorage.setItem('dives_ledger', migrateLedgerData(data)); }
  function hasLocalLedger() {
    const data = localStorage.getItem('dives_ledger');
    const state = data == null ? null : parseLedgerData(data);
    return !!state && state.tx.length > 0;
  }

  // ---- GitHub API（直連，CORS 支援）----
  async function gh(path, opts) {
    opts = opts || {};
    const r = await fetch('https://api.github.com' + path, {
      method: opts.method || 'GET',
      headers: Object.assign({
        'Authorization': 'Bearer ' + token(),
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      }, opts.body ? { 'Content-Type': 'application/json' } : {}),
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    if (!r.ok) { const t = await r.text(); throw new Error('GitHub ' + r.status + ' ' + t.slice(0, 100)); }
    return r.status === 204 ? null : r.json();
  }

  async function findGist() {
    const id = gistId();
    if (id) { try { return await gh('/gists/' + id); } catch (e) { /* 失效則改用搜尋 */ } }
    const list = await gh('/gists?per_page=100');
    // 保留原有投資 Gist 的搜尋優先序；只有記帳的使用者也能換裝置同步。
    const g = (list || []).find(g => g.files && g.files[FILENAME]) || (list || []).find(g => g.files && g.files[LEDGER_FILE]);
    if (g) { setGistId(g.id); return await gh('/gists/' + g.id); }
    return null;
  }

  async function readGistContent(g, name, strict = false) {
    const f = g.files && g.files[name || FILENAME];
    if (!f) return null;
    let content = f.content;
    if (f.truncated && f.raw_url) {
      const r = await fetch(f.raw_url);
      if (strict && !r.ok) throw new Error('Ledger read failed: HTTP ' + r.status);
      content = await r.text();
    }
    if (strict) {
      const remote = JSON.parse(content);
      if (!remote || remote.app !== 'dives-ledger' || remote.version !== 1 || !Number.isFinite(remote.updatedAt)) throw new Error('Invalid ledger document');
      remote.data = migrateLedgerData(remote.data);
      return remote;
    }
    try { return JSON.parse(content); } catch (e) { return null; }
  }

  // ---- 讀雲端：回傳 { g, remote }（無 Gist → g=null）----
  async function readRemote() {
    const g = await findGist();
    return { g, remote: g ? await readGistContent(g) : null };
  }
  async function writeRemote(id, doc = PORTFOLIO) {
    const ts = Math.max(Date.now(), (lastRemote(doc) || 0) + 1);
    const sent = doc.getData();
    const content = JSON.stringify({ app: doc.app, version: 1, updatedAt: ts, data: sent });
    const files = {}; files[doc.filename] = { content };
    if (id) await gh('/gists/' + id, { method: 'PATCH', body: { files } });
    else { const g = await gh('/gists', { method: 'POST', body: { description: 'Dives 投資追蹤同步資料', public: false, files } }); setGistId(g.id); }
    setLastRemote(ts, doc); setLocalTs(ts, doc);
    // 記帳上傳途中又被編輯：這次上傳不含新改的內容，要保持 dirty 並再排一次
    let edited = false;
    if (doc === LEDGER) { try { edited = doc.getData() !== sent; } catch (e) { edited = false; } }
    if (edited) { setDirty(true, doc); schedulePush(); } else setDirty(false, doc);
    return ts;
  }
  function applyRemote(remote, doc = PORTFOLIO) {
    doc.applyData(remote.data);
    const rTs = remote.updatedAt || 0;
    setLastRemote(rTs, doc); setLocalTs(rTs, doc); setDirty(false, doc);
  }
  // 衝突：本機版本另存（設定頁可改用），套用雲端
  function keepConflict(remote, doc = PORTFOLIO) {
    try { localStorage.setItem(doc.keys.conflict, JSON.stringify({ savedAt: Date.now(), data: doc.getData() })); } catch (e) { if (doc === LEDGER) throw e; }
    applyRemote(remote, doc);
    if (App.Store && App.Store.pushNotification) App.Store.pushNotification({ type: 'sync', title: '同步衝突', body: '另一台裝置也改過資料，已採用雲端版本；本機版本已另存，可到 設定 › 雲端同步 改用。' });
    if (App.UI) App.UI.toast('另一台裝置也改過資料，已採用雲端版本（本機版本已另存）', 'error');
  }

  async function syncDocument(id, remote, doc) {
    // 記帳第一次同步：這台裝置從沒同步過、兩邊卻都有資料 → 不靠各裝置時鐘比新舊
    if (doc === LEDGER && remote && lastRemote(doc) == null && doc.hasLocal()) {
      if (doc.getData() === remote.data) {
        setLastRemote(remote.updatedAt || 0, doc); setLocalTs(remote.updatedAt || 0, doc); setDirty(false, doc);
        return { changed: false, conflict: false, id };
      }
      keepConflict(remote, doc);
      return { changed: true, conflict: true, id };
    }
    const act = decide({ remoteTs: remote ? (remote.updatedAt || 0) : null, last: lastRemote(doc), dirty: isDirty(doc), localTs: localTs(doc), hasLocal: doc.hasLocal() });
    let changed = false, conflict = false;
    if (act === 'apply') { applyRemote(remote, doc); changed = true; }
    else if (act === 'conflict') { keepConflict(remote, doc); changed = true; conflict = true; }
    // 只傳遞這次找到或剛建立的 id，不能沿用本機已失效的 Gist。
    else if (act === 'push') { await writeRemote(id, doc); if (!id) id = gistId(); }
    else if (remote) setLastRemote(remote.updatedAt || 0, doc);
    return { changed, conflict, id };
  }

  // 同步一次只讀一個 Gist；記帳失敗不能改變投資文件的結果。
  let running = null;
  function syncOnce() {
    if (!enabled()) return Promise.resolve({ changed: false, ledgerChanged: false });
    if (running) return running;
    running = (async () => {
      setStatus('syncing');
      try {
        const { g, remote } = await readRemote();
        // 待確認交易的收件匣：同一個 Gist 的另一個檔（排程腳本寫入，App 只讀）。讀失敗不影響主資料同步
        let inboxChanged = false;
        if (g && App.Inbox) { try { inboxChanged = App.Inbox.setFromRemote(await readGistContent(g, App.Inbox.FILENAME)); } catch (e) { console.warn('inbox read failed', e); } }
        const { changed, conflict, id } = await syncDocument(g ? g.id : '', remote, PORTFOLIO);
        let ledgerChanged = false;
        try {
          const ledger = g ? await readGistContent(g, LEDGER_FILE, true) : null;
          ledgerChanged = (await syncDocument(id, ledger, LEDGER)).changed;
        } catch (e) { console.warn('ledger sync failed', e); }
        // 記帳項目收件匣（dives-ledger-inbox.json，排程腳本寫入，App 只讀）：缺檔不是錯誤；讀失敗不影響其他同步
        let ledgerAdded = 0;
        if (g && App.LedgerMail) {
          try {
            App.LedgerMail.setFromRemote(await readGistContent(g, App.LedgerMail.FILENAME));
            const r = App.LedgerMail.autoImport();
            ledgerAdded = (r.added || 0) + (r.updated || 0);
            if (ledgerAdded > 0) {
              ledgerChanged = true;
              if (App.UI) App.UI.toast('記帳：新增 ' + ledgerAdded + ' 筆', 'success');
              if (r.loanWarn && App.UI) setTimeout(() => App.UI.toast('連動的負債有啟用中的定期繳款，建議到「定期定額・定期繳款」停用，避免同一期扣兩次', 'error'), 2600);
            }
          } catch (e) { console.warn('ledger inbox failed', e); }
        }
        setStatus('synced:' + (lastRemote() || localTs()));
        return { changed: changed || inboxChanged, conflict, ledgerChanged, ledgerAdded };
      } catch (e) { console.warn('sync failed', e); setStatus('error:' + e.message); return { changed: false, error: e.message, ledgerChanged: false }; }
      finally { running = null; }
    })();
    return running;
  }
  const pushNow = syncOnce;   // 上傳也走同一流程（先比對雲端）
  const pull = syncOnce;

  let pushTimer = null;
  function schedulePush() { if (!enabled()) return; clearTimeout(pushTimer); pushTimer = setTimeout(() => { syncOnce().then(r => { if ((r.changed || r.ledgerChanged) && App.renderCurrent) App.renderCurrent(); }); }, 2000); }
  function markDirty(name) {
    const doc = documentFor(name);
    try { if (!enabled()) return; setDirty(true, doc); setLocalTs(Date.now(), doc); schedulePush(); }
    catch (e) { if (doc !== LEDGER) throw e; console.warn('ledger dirty failed', e); }
  }

  // 衝突另存的本機版本
  function conflictInfo(name) {
    const doc = documentFor(name);
    try { const c = JSON.parse(localStorage.getItem(doc.keys.conflict) || 'null'); return c && c.data ? { savedAt: c.savedAt } : null; }
    catch (e) { if (doc === LEDGER) console.warn('ledger conflict read failed', e); return null; }
  }
  async function useConflictLocal(name) {
    const doc = documentFor(name);
    try {
      const c = JSON.parse(localStorage.getItem(doc.keys.conflict) || 'null');
      if (!c || !c.data) return { ok: false };
      doc.applyData(c.data);
      if (doc === PORTFOLIO) localStorage.removeItem(doc.keys.conflict);
      const g = doc === PORTFOLIO ? (await readRemote()).g : await findGist();
      await writeRemote(g ? g.id : '', doc);  // 使用者明確選擇本機版本 → 覆蓋雲端
      if (doc === LEDGER) localStorage.removeItem(doc.keys.conflict);
      return { ok: true };
    } catch (e) { if (doc !== LEDGER) throw e; console.warn('ledger conflict restore failed', e); return { ok: false }; }
  }
  function dismissConflict(name) {
    const doc = documentFor(name);
    try { localStorage.removeItem(doc.keys.conflict); }
    catch (e) { if (doc !== LEDGER) throw e; console.warn('ledger conflict dismiss failed', e); }
  }

  // 設定頁顯示用：這份文件還有沒有未上傳的變更、上次同步到的雲端版本（記帳同步失敗只記在 console，要有地方看得到）
  function docStatus(name) { const doc = documentFor(name); return { dirty: isDirty(doc), remoteTs: lastRemote(doc) }; }

  // ---- 啟用 / 停用 ----
  async function enable(t) {
    setToken(t); setGistId(''); localStorage.removeItem(K.remoteTs);
    try { localStorage.removeItem(LEDGER_K.remoteTs); } catch (e) { console.warn('ledger sync reset failed', e); }
    return await pull(); // 遠端有→採用較新；遠端無→以本機建立
  }
  function disable() {
    setToken(''); setGistId(''); [K.localTs, K.remoteTs, K.dirty].forEach(k => localStorage.removeItem(k));
    for (const k of Object.values(LEDGER_K)) { try { localStorage.removeItem(k); } catch (e) { console.warn('ledger sync reset failed', e); } }
  }

  return { onStatus, enabled, token, gistId, getData, pull, pushNow, schedulePush, markDirty, enable, disable,
    LEDGER_FILE, syncOnce, decide, conflictInfo, useConflictLocal, dismissConflict, docStatus };
})();
