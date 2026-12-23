/* 信件收支與麻布轉檔項目入帳：規劃（純函式）、寫入、取代舊麻布紀錄、收件匣快取。 */
window.App = window.App || {};

App.LedgerMail = (function () {
  const L = () => App.Ledger, C = () => App.LedgerCats, R = () => App.LedgerRules;
  const FILENAME = 'dives-ledger-inbox.json';
  const CACHE_KEY = 'dives_ledger_inbox';
  const DAY = 86400000;
  const DATE = /^\d{4}-\d{2}-\d{2}$/;

  function getCfg(state) {
    if (L().getCfg) return L().getCfg(state);
    const rules = state.rules || [];
    return { rules: rules.some(r => r && r.sys) ? rules : [...R().builtins(), ...rules],
      lists: state.lists || [], own: state.own || [] };
  }

  const dayNum = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / DAY;
  const isForeign = it => !!it.cur && it.cur !== 'TWD' && !(Number.isFinite(it.amt));

  function validItem(it) {
    if (!it || typeof it !== 'object' || typeof it.id !== 'string' || !it.id || !DATE.test(String(it.date || ''))) return false;
    return Number.isFinite(it.amt) || (isForeign(it) && Number.isFinite(it.famt));
  }

  // 規則 → 麻布對應表 → 未分類
  function decide(it, cfg, state) {
    const amt = Number.isFinite(it.amt) ? it.amt : it.famt;
    const hit = R().classify({ acct: it.acct, amt, desc: it.desc, cp: it.cp, hint: it.hint }, cfg);
    const usable = hit && hit.c && state.cats.some(c => c.id === hit.c);
    // 規則命中且拆分有效：原紀錄不計入（c:null、split），子紀錄在 build 時產生；無效拆分走下面的未分類待確認
    if (hit && hit.split && !it.excl && !isForeign(it)) {
      const probe = { id: '', d: it.date, a: Math.round(Math.abs(amt)), sg: Math.sign(amt) || 1, n: hit.name !== undefined ? hit.name : (it.desc || ''), ac: it.acct || '', src: 'mail' };
      if (L().splitParts(state, probe, hit.split)) return { c: null, by: 'rule', rule: hit.rule, name: hit.name, rv: 0, split: hit.split };
    }
    // 麻布已標「排除收支」：只接受排除類的結果，不讓規則或對應表把它算回收支（同舊麻布匯入的「已排除」）
    if (it.excl) {
      const isExcl = id => state.cats.some(c => c.id === id && c.g === 'excl');
      if (usable && isExcl(hit.c)) return { c: hit.c, by: 'rule', rule: hit.rule, name: hit.name, rv: 0 };
      const res = it.mb ? L().classify({ mb: it.mb, amt, cur: 'TWD', n: it.raw || it.desc, excl: false }, state.map || {}, state.cats) : null;
      if (res && res !== 'skip' && res.c && isExcl(res.c)) return { c: res.c, by: 'map', rv: 0 };
      return { c: null, by: 'map', rv: 0, x: true };
    }
    if (usable) {
      const dec = { c: hit.c, by: 'rule', rule: hit.rule, name: hit.name, rv: 0 };
      if (hit.loan && !isForeign(it)) dec.loan = hit.loan;
      return dec;
    }
    if (it.mb && !hit) {
      const row = { mb: it.mb, amt, cur: 'TWD', n: it.raw || it.desc, excl: !!it.excl };
      const res = L().classify(row, state.map || {}, state.cats);
      if (res && res !== 'skip' && res.c) return { c: res.c, by: 'map', rv: 0 };
    }
    return { c: null, by: 'map', rv: 1 };
  }

  function build(it, dec, state) {
    const foreign = isForeign(it);
    const amt = foreign ? it.famt : it.amt;
    const c = foreign ? null : dec.c;
    const rec = { id: App.Store.uuid(), ext: it.id, src: 'mail', d: it.date,
      a: foreign ? null : Math.round(Math.abs(amt)), sg: Math.sign(amt) || 1,
      n: dec.name !== undefined ? dec.name : (it.desc || ''), ac: it.acct || '', c, by: dec.by,
      h: L().hash('mail|' + it.id) };
    if (it.time) rec.time = it.time;
    if (it.cp) rec.cp = it.cp;
    if (it.hint) rec.hint = it.hint;
    if (it.mb) rec.mb = it.mb;
    if (dec.rule) rec.rule = dec.rule;
    Object.assign(rec, C().derive(c, state.cats, rec.sg));
    if (dec.x) Object.assign(rec, { k: 'x', g: null, s: '已排除', rv: 0 });
    if (foreign) Object.assign(rec, { cur: it.cur, fa: Math.abs(amt), k: 'x', g: null, s: '外幣', rv: 1 });
    else if (c === null && !dec.x && !dec.split) rec.rv = 1;
    if (dec.split) { rec.split = true; rec.rv = 0; }
    return rec;
  }

  // 新紀錄若是拆分原紀錄，回傳要一起寫入的子紀錄
  function kidsOf(rec, dec, state) {
    return rec.split ? L().splitParts(state, rec, dec.split, { by: 'rule', rule: dec.rule }) || [] : [];
  }

  function plan(state, items, opts = {}) {
    const out = { add: [], kids: [], loans: [], update: [], replace: [], dup: 0, keptUser: 0, skipped: 0, review: 0, alias: {}, desc: {}, from: null, to: null, file: opts.file || FILENAME };
    const cfg = getCfg(state), done = state.done || {};
    const alias = { ...(state.acctAlias || {}) };
    const list = (Array.isArray(items) ? items : []).filter(it => {
      if (validItem(it)) return true;
      out.skipped++;
      return false;
    });
    for (const it of list) if (it.desc) out.desc[it.id] = it.desc;   // 信上的原文：紀錄名稱可能被規則或使用者改過
    for (const it of list) if (it.mbac && it.acct) { alias[it.mbac] = it.acct; out.alias[it.mbac] = it.acct; }
    // 麻布貸款帳戶的「本金」「利息」列：同一天相加＝還款金額時，當作連動的本金／利息來源（這些列本身不入帳）
    const loanRows = new Map();
    for (const it of list) {
      if (it.mb !== '貸款繳納' || !Number.isFinite(it.amt)) continue;
      const d = String(it.desc || '').trim();
      const kind = d === '本金' ? 'p' : d.startsWith('利息') ? 'i' : null;
      if (!kind) continue;
      const row = loanRows.get(it.date) || { p: 0, i: 0, hasP: false, hasI: false };
      row[kind] += Math.abs(it.amt);
      row[kind === 'p' ? 'hasP' : 'hasI'] = true;
      loanRows.set(it.date, row);
    }
    const loanOf = (rec, dec) => {
      if (!dec.loan || rec.split || rec.a === null || rec.c === null) return;
      const row = loanRows.get(rec.d);
      out.loans.push({ id: rec.id, ref: dec.loan, source: row && row.hasP && row.hasI ? { p: row.p, i: row.i } : null });
    };
    const byExt = new Map(), byHash = new Map();
    for (const r of state.tx) {
      if (r.ext) byExt.set(r.ext, r);
      if (r.src === 'mb' && r.h) byHash.set(r.h, r);
    }
    const counts = new Map(), used = new Set(), seenIds = new Set();
    for (const it of list) {
      if (seenIds.has(it.id)) { out.dup++; continue; }
      seenIds.add(it.id);
      if (done[it.id] === 'd') { out.skipped++; continue; }
      if (it.mb === '貸款繳納') { out.skipped++; continue; }
      const own = byExt.get(it.id);
      if (own) {
        const patch = {};
        const amt = Number.isFinite(it.amt) ? it.amt : it.famt;
        if (it.date !== own.d) patch.d = it.date;
        if (it.time && it.time !== own.time) patch.time = it.time;
        if (it.desc && it.desc !== own.n && own.by !== 'user' && !own.rule) patch.n = it.desc;
        if (it.cp && JSON.stringify(it.cp) !== JSON.stringify(own.cp)) patch.cp = it.cp;
        if (it.hint && it.hint !== own.hint) patch.hint = it.hint;
        if (own.a !== null && Math.round(Math.abs(amt)) !== own.a && own.rv !== 1) patch.rv = 1;
        if (own.by !== 'user' && !own.split && Object.keys(patch).some(k => k !== 'rv')) {
          const dec = decide(it, cfg, state);
          if (dec.c !== own.c) Object.assign(patch, { c: dec.c, ...C().derive(dec.c, state.cats, own.sg), ...(dec.x ? { k: 'x', g: null, s: '已排除' } : {}), by: dec.by, rule: dec.rule, rv: dec.rv || patch.rv || own.rv || 0 });
          if (dec.name !== undefined) patch.n = dec.name;
        }
        if (Object.keys(patch).length) out.update.push({ id: own.id, patch }); else out.dup++;
        continue;
      }
      if (it.mbac) {
        const amt = Number.isFinite(it.amt) ? it.amt : it.famt;
        const key = JSON.stringify([it.mbac, it.date, amt, it.raw]);
        const n = (counts.get(key) || 0) + 1;
        counts.set(key, n);
        const old = byHash.get(L().hash(key + '|' + n));
        if (old && !used.has(old.id)) {
          if (opts.noReplace || old.s === '已刪除' || old.split) { out.skipped++; continue; }
          used.add(old.id);
          const dec = decide(it, cfg, state);
          const rec = build(it, dec, state);
          if (old.by === 'user') {
            delete rec.split;
            Object.assign(rec, { c: old.c, by: 'user' }, C().derive(old.c, state.cats, rec.sg));
            if (old.memo !== undefined) rec.memo = old.memo;
            if (old.c === null) rec.rv = 1; else delete rec.rv;
            out.keptUser++;
          }
          if (rec.rv === 1) out.review++;
          out.replace.push({ oldId: old.id, rec });
          out.kids.push(...kidsOf(rec, dec, state));
          if (old.by !== 'user') loanOf(rec, dec);
          continue;
        }
      } else {
        const limit = it.src === 'tcb-visa-bill' || it.src === 'tcb-visa' ? 7 : 1;
        const a = Math.round(Math.abs(it.amt));
        const hit = state.tx.some(r => r.src === 'mb' && !r.parent && alias[r.ac] !== undefined && alias[r.ac] === it.acct
          && r.a === a && Math.abs(dayNum(r.d) - dayNum(it.date)) <= limit);
        if (hit) { out.dup++; continue; }
      }
      const dec = decide(it, cfg, state);
      const rec = build(it, dec, state);
      if (rec.rv === 1) out.review++;
      out.add.push(rec);
      out.kids.push(...kidsOf(rec, dec, state));
      loanOf(rec, dec);
    }
    for (const r of [...out.add, ...out.replace.map(x => x.rec)]) {
      if (out.from === null || r.d < out.from) out.from = r.d;
      if (out.to === null || r.d > out.to) out.to = r.d;
    }
    return out;
  }

  // 刷卡退款入帳：退款本身不計入，所以同帳戶、同金額、同商店、較早（90 天內）的那筆消費也一起不計入。
  // 退款沒寫商店時，符合的消費只有一家才配；一筆退款只抵最近一筆。原分類記在 rf.was，刪掉退款時還原。
  function settleRefund(state, refund, descs) {
    if (refund.hint !== 'refund' || refund.sg < 0 || refund.a === null || refund.k !== 'x' || refund.split) return;
    const shop = r => R().norm(String(descs[r.ext] || r.n || '').normalize('NFKC').trim().replace(/^刷卡(?:退款|退貨|消費)\s*/, ''));
    const when = r => r.d + (r.time || '');
    const want = shop(refund);
    const cands = state.tx.filter(r => {
      if (r.hint !== 'card' || r.sg > 0 || r.a !== refund.a || r.ac !== refund.ac || r.rf || r.split || r.parent || r.loan || r.s === '已刪除') return false;
      const gap = dayNum(refund.d) - dayNum(r.d);
      if (gap < 0 || gap > 90 || (gap === 0 && r.time && refund.time && r.time > refund.time)) return false;
      return !want || shop(r) === want;
    });
    if (!cands.length || new Set(cands.map(shop)).size > 1) return;
    const orig = cands.reduce((a, b) => (when(b) >= when(a) ? b : a));
    orig.rf = { id: refund.id };
    if (orig.k === 'x') return;   // 本來就不計入，只記下已抵過
    orig.rf.was = { c: orig.c, by: orig.by, rule: orig.rule, rv: orig.rv };
    delete orig.rule;
    // by:'user'：規則重跑、對帳單升級都不再改回去
    Object.assign(orig, { c: refund.c, ...C().derive(refund.c, state.cats, orig.sg), by: 'user', rv: 0 });
    if (refund.c === null) Object.assign(orig, { k: 'x', s: refund.s });
  }

  // 退款被刪掉 → 原消費恢復成原本的分類（之後使用者自己改過的不動）
  function unsettleRefund(state, refund) {
    for (const r of state.tx) {
      if (!r.rf || r.rf.id !== refund.id) continue;
      const was = r.rf.was;
      delete r.rf;
      if (!was || r.k !== 'x' || r.by !== 'user') continue;
      const c = state.cats.some(x => x.id === was.c) ? was.c : null;
      Object.assign(r, { c, ...C().derive(c, state.cats, r.sg), by: was.by, rv: c === null ? 1 : was.rv || 0 });
      if (was.rule) r.rule = was.rule;
    }
  }

  function commit(p) {
    const state = L().getState();
    state.done = state.done || {};
    const exts = new Set(state.tx.map(r => r.ext).filter(Boolean));
    const seen = new Set(state.tx.filter(r => r.h).map(r => r.h));
    let added = 0, updated = 0, replaced = 0, loanWarn = false;
    const kids = p.kids || [], landed = new Set(), loans = new Map((p.loans || []).map(x => [x.id, x]));
    for (const u of p.update) {
      const rec = state.tx.find(r => r.id === u.id);
      if (!rec) continue;
      Object.assign(rec, u.patch);
      if (rec.loan && u.patch.d) { const old = rec.loan; if (!L().attachLoan(rec, { lid: old.lid }, { p: old.p })) L().refundLoan(rec); }
      if (rec.split && u.patch.d) for (const ch of state.tx) if (ch.parent === rec.id) ch.d = rec.d;
      updated++;
    }
    for (const x of p.replace) {
      const i = state.tx.findIndex(r => r.id === x.oldId);
      if (i < 0 || exts.has(x.rec.ext)) continue;
      const prev = state.tx[i].loan ? { ...state.tx[i].loan } : null;
      L().refundLoan(state.tx[i]);   // 被取代的舊紀錄先把扣過的本金加回
      state.tx.splice(i, 1, x.rec);
      if (prev && !loans.has(x.rec.id) && !x.rec.split && x.rec.c !== null) L().attachLoan(x.rec, { lid: prev.lid }, { p: prev.p });
      exts.add(x.rec.ext); seen.add(x.rec.h);
      state.done[x.rec.ext] = 'i';
      landed.add(x.rec.id);
      replaced++;
    }
    for (const rec of p.add) {
      if (exts.has(rec.ext) || seen.has(rec.h)) continue;
      state.tx.push(rec);
      exts.add(rec.ext); seen.add(rec.h);
      state.done[rec.ext] = 'i';
      landed.add(rec.id);
      added++;
    }
    const fresh = new Set(p.add.map(r => r.id));
    for (const rec of state.tx.filter(r => fresh.has(r.id) && r.hint === 'refund').sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0))) settleRefund(state, rec, p.desc || {});
    for (const kid of kids) if (landed.has(kid.parent)) state.tx.push(kid);
    for (const rec of state.tx) {
      const ln = landed.has(rec.id) && loans.get(rec.id);
      if (ln && L().attachLoan(rec, ln.ref, { source: ln.source }) && L().activeLoanPlans(rec.loan.lid).length) loanWarn = true;
    }
    if (Object.keys(p.alias || {}).length) state.acctAlias = { ...(state.acctAlias || {}), ...p.alias };
    if (added + replaced + updated > 0) {
      state.imports = state.imports || [];
      state.imports.push({ at: Date.now(), file: p.file || FILENAME, from: p.from, to: p.to, added: added + replaced, skipped: p.dup + p.skipped });
    }
    if (added + updated + replaced > 0 || Object.keys(p.alias || {}).length) L().save(state);
    return { added, updated, replaced, loanWarn };
  }

  function markDeleted(state, ext) {
    if (!ext) return;
    state.done = state.done || {};
    state.done[ext] = 'd';
  }

  function importFile(text) {
    let data;
    try { data = JSON.parse(String(text || '').replace(/^\uFEFF/, '')); } catch (e) { throw new Error('不是記帳項目檔'); }
    const items = Array.isArray(data) ? data : data && Array.isArray(data.items) ? data.items : null;
    if (!items) throw new Error('不是記帳項目檔');
    return plan(L().getState(), items, { file: '記帳項目檔' });
  }

  function readCache() {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || null; } catch (e) { return null; }
  }
  function setFromRemote(json) {
    if (!json || typeof json !== 'object') return false;
    const items = Array.isArray(json) ? json : Array.isArray(json.items) ? json.items : null;
    if (!items) return false;
    const next = JSON.stringify({ items });
    if (localStorage.getItem(CACHE_KEY) === next) return false;
    localStorage.setItem(CACHE_KEY, next);
    return true;
  }
  function autoImport() {
    const cache = readCache();
    if (!cache || !Array.isArray(cache.items)) return { added: 0, updated: 0 };
    const p = plan(L().getState(), cache.items, { noReplace: true });
    const r = commit({ ...p, replace: [] });
    return { added: r.added, updated: r.updated, loanWarn: !!r.loanWarn };
  }

  return { FILENAME, plan, commit, importFile, setFromRemote, autoImport, markDeleted, unsettleRefund };
})();
