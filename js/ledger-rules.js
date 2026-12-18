/* 自動分類規則、文字正規化與分類試跑（純運算，無 DOM）。 */
window.App = window.App || {};

App.LedgerRules = (function () {
  const C = App.LedgerCats;

  function norm(s) {
    return String(s || '').normalize('NFKC').toLowerCase().trim()
      .replace(/^(?:vd扣款\S*\s*|vdfe\S*\s*|連[加支]\*\s*)/, '').trim();
  }

  function matches(rule, it, cfg) {
    const w = rule.when || {}, checks = [], a = Math.abs(it.amt), cp = it.cp || {};
    const includes = (values, value) => Array.isArray(values) && values.includes(value);
    if (w.acct !== undefined) checks.push(includes(w.acct, it.acct));
    if (w.dir !== undefined) checks.push(w.dir === 'out' ? it.amt < 0 : w.dir === 'in' && it.amt > 0);
    if (w.amt) {
      if (w.amt.eq !== undefined) checks.push(a === w.amt.eq);
      if (w.amt.min !== undefined) checks.push(a >= w.amt.min);
      if (w.amt.max !== undefined) checks.push(a <= w.amt.max);
    }
    if (w.hint !== undefined) checks.push(includes(w.hint, it.hint));
    if (w.cp) {
      if (w.cp.own === true) checks.push(!!cp.last4 && (cfg.own || []).some(o => o.last4 === cp.last4));
      if (w.cp.last4 !== undefined) checks.push(includes(w.cp.last4, cp.last4));
      if (w.cp.bank !== undefined) checks.push(includes(w.cp.bank, cp.bank));
    }
    if (w.text) {
      const desc = norm(it.desc);
      // 各欄位需全部成立；同一欄位內的候選任一符合即可。空字串不能吃掉全部。
      const any = (values, match) => Array.isArray(values) && values.some(s => {
        const text = norm(s);
        return text !== '' && match(text);
      });
      if (w.text.has !== undefined) checks.push(any(w.text.has, s => desc.includes(s)));
      if (w.text.start !== undefined) checks.push(any(w.text.start, s => desc.startsWith(s)));
      if (w.text.eq !== undefined) checks.push(any(w.text.eq, s => desc === s));
      if (w.text.list !== undefined) checks.push((cfg.lists || []).some(list =>
        includes(w.text.list, list.id) && any(list.items, s => desc.includes(s))));
    }
    return checks.length > 0 && checks.every(Boolean);
  }

  function validSplit(split, amount) {
    if (!Array.isArray(split) || !split.length || !Number.isFinite(amount)) return false;
    let total = 0, rest = 0;
    for (const part of split) {
      if (!part || typeof part !== 'object') return false;
      if (part.amt === undefined) rest++;
      else {
        if (!Number.isFinite(part.amt) || part.amt < 0) return false;
        total += part.amt;
      }
    }
    return rest <= 1 && (rest ? total < amount : total <= amount);
  }

  function classify(it, cfg) {
    for (const rule of cfg.rules) {
      if (rule.on === false || !matches(rule, it, cfg)) continue;
      const action = rule.then;
      if (action.split !== undefined && !validSplit(action.split, Math.abs(it.amt))) {
        return { rule: rule.id, c: null, bad: 'split' };
      }
      const result = { rule: rule.id, c: action.c };
      if (action.name) {
        if (action.name.set !== undefined) result.name = action.name.set;
        else if (action.name.prefix !== undefined) result.name = action.name.prefix + it.desc;
      }
      // 此階段只驗證並傳回動作，不建立拆分紀錄、不更動負債。
      if (action.split !== undefined) result.split = action.split.map(part => ({ ...part }));
      if (action.loan !== undefined) result.loan = { ...action.loan };
      return result;
    }
    return null;
  }

  function builtins() {
    return [
      { id: 'sys.own', sys: 'own', name: '自己的帳戶', on: true,
        when: { cp: { own: true } }, then: { c: 'excl.帳戶互轉' } },
      { id: 'sys.cardpay', sys: 'cardpay', name: '繳卡費', on: true,
        when: { hint: ['cardpay'] }, then: { c: 'excl.繳卡費' } },
    ];
  }

  function fromRecord(rec) {
    return { acct: rec.ac, amt: rec.sg * rec.a, desc: rec.n, cp: rec.cp, hint: rec.hint };
  }

  function eligible(rec) { return rec.by !== 'user' && !rec.split && !rec.parent; }

  function rerun(state, cfg) {
    const changes = [];
    for (const rec of state.tx) {
      if (!eligible(rec)) continue;
      const result = classify(fromRecord(rec), cfg);
      if (!result) continue;
      const kids = result.split && state.cats && App.Ledger.splitParts(state, rec, result.split);
      if (kids) { changes.push({ id: rec.id, from: rec.c, to: null, rule: result.rule, split: result.split }); continue; }
      const L = App.Ledger, liab = result.loan && rec.a > 0 && L.findLiability ? L.findLiability(result.loan) : null;
      const needLoan = !!liab && (!rec.loan || rec.loan.lid !== liab.id);   // 對不到負債就只分類
      if (result.c !== rec.c || needLoan) {
        const ch = { id: rec.id, from: rec.c, to: result.c, rule: result.rule };
        if (needLoan) ch.loan = result.loan;
        changes.push(ch);
      }
    }
    return { changes };
  }

  function applyRerun(state, changes) {
    const records = new Map(state.tx.map(rec => [rec.id, rec]));
    let count = 0;
    for (const change of changes) {
      const rec = records.get(change.id);
      // 試跑後可能已手動改判、拆分、移類或刪除；不套用過期的變更。
      if (!rec || !eligible(rec) || rec.c !== change.from) continue;
      if (change.split) {
        const kids = App.Ledger.splitParts(state, rec, change.split, { by: 'rule', rule: change.rule });
        if (!kids) continue;
        Object.assign(rec, { c: null, ...C.derive(null, state.cats, rec.sg), by: 'rule', rule: change.rule });
        App.Ledger.attachSplit(state, rec, kids);
        count++;
        continue;
      }
      let touched = false;
      if (rec.c !== change.to && (change.to === null || state.cats.some(cat => cat.id === change.to))) {
        Object.assign(rec, { c: change.to, ...C.derive(change.to, state.cats, rec.sg), by: 'rule', rule: change.rule });
        // 既有待確認可能來自重複或外幣等原因，不能因改分類而清掉。
        if (change.to === null) rec.rv = 1;
        touched = true;
      }
      // 連動負債：attachLoan 會先退回舊的 paid 再重算，重複套用不會多扣
      if (change.loan && rec.c !== null && App.Ledger.attachLoan(rec, change.loan)) touched = true;
      if (touched) count++;
    }
    return count;
  }

  return { norm, matches, classify, builtins, fromRecord, rerun, applyRerun };
})();
