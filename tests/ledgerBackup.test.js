/* 記帳納入完整備份（# LEDGER / # LEDGER_MAP / # LEDGER_IMPORTS） */
'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { App, resetStore } = require('./harness');
beforeEach(() => resetStore());
const HEAD = '金融機構/手動新增,身分證字號,機構名稱,帳戶名稱,分類,明細描述,幣別,金額,消費日,入帳日,標籤,備註,帳戶停用時間,是否排除收支';
const line = o => ['A銀', 'A123***789', 'A銀', o.acct || '信用卡', o.mb, o.n || '測試', o.cur || 'TWD', o.amt, o.d || '2026/11/05', o.d || '2026/11/05', '', '', '', o.excl ? '是' : '否'].join(',');
const csv = (...rows) => '﻿' + [HEAD, ...rows.map(line)].join('\r\n');

const L = App.Ledger, Csv = App.Csv;
const q = s => '"' + s.replace(/"/g, '""') + '"';                   // line() 不會自動加引號，含逗號或引號的欄位要先包好
const fill = () => {
  L.commitImport(L.previewImport([{ name: 'Moneybook_明細_20261208_1.csv', text: csv(
    { mb: '飲食', n: q('店名, 含逗號 "引號"'), amt: '-33' }, { mb: '薪資', amt: '78000', acct: '活儲' },
    { mb: '繳信用卡費', amt: '-500', acct: '活儲' }, { mb: '購物', amt: '-12.5', cur: 'USD' }) }]));
  L.addManual({ d: '2026-11-06', a: 180, k: 'exp', g: 'daily', s: '飲食', n: '午餐\n第二行', ac: '現金', memo: '備註' });
  L.setMapping('健康', { k: 'exp', g: 'daily', s: '健康醫療' });
};
test('備份來回：紀錄、對應表、匯入紀錄完全相同', () => {
  fill(); const before = L.getState(), text = Csv.exportCsv();
  assert.ok(['# LEDGER', '# LEDGER_MAP', '# LEDGER_IMPORTS'].every(h => text.split(/\r?\n/).includes(h)));
  resetStore();
  assert.equal(Csv.importCsv(text).ledgerCount, 5);
  assert.deepEqual(L.getState(), before);
});
test('沒有記帳資料時不輸出這三段；舊備份匯入不動到既有記帳資料', () => {
  const old = Csv.exportCsv();                                        // 此時沒有任何記帳資料
  assert.ok(!old.includes('# LEDGER'));
  fill(); const before = L.getState();
  const r = Csv.importCsv(old);
  assert.equal(r.ledgerCount || 0, 0);
  assert.deepEqual(L.getState(), before);
});
test('只有記帳分段的備份也能匯入', () => {
  fill(); const before = L.getState(), text = Csv.exportCsv();
  const ledgerOnly = text.slice(text.indexOf('# LEDGER\n'));
  resetStore();
  const r = Csv.importCsv(ledgerOnly);
  assert.equal(r.ok, true);
  assert.deepEqual(L.getState(), before);
});
test('還原記帳：日期、種類、金額不合法的列被丟掉，只留下好的一筆', () => {
  const text = [
    '# LEDGER', 'id,d,a,k,g,s,n,ac,mb,src,h,by,rv,sg,cur,fa,memo',
    'ok1,2026-11-05,100,exp,daily,飲食,好,,,manual,,user,0,,,,',
    'bad1,2026-11-05,abc,exp,daily,飲食,金額壞,,,manual,,user,0,,,,',
    'bad2,2026/11/05,100,exp,daily,飲食,日期壞,,,manual,,user,0,,,,',
    'bad3,2026-11-05,100,zzz,daily,飲食,種類壞,,,manual,,user,0,,,,',
    'bad4,2026-11-05,-5,exp,daily,飲食,負數,,,manual,,user,0,,,,',
  ].join('\n') + '\n';
  const r = Csv.importCsv(text);
  assert.equal(r.ledgerCount, 1);
  assert.deepEqual(L.getState().tx.map(t => t.id), ['ok1']);
});
