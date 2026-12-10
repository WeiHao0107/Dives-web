/* App.ZipAes — 讀 zip 目錄、WinZip AES 解密。fixture 為假資料（密碼 test1234） */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { App } = require('./harness');
const bytes = new Uint8Array(Buffer.from(fs.readFileSync(path.join(__dirname, 'fixtures', 'moneybook-fake.zip.b64'), 'utf8'), 'base64'));
test('list：列出檔名與是否加密', () => {
  const l = App.ZipAes.list(bytes);
  assert.deepEqual(l.map(f => [f.name, f.encrypted]).sort(), [['Moneybook_明細_20260105_1.csv', true], ['Moneybook_發票_20260105_1.csv', true]]);
});
test('extract：正確密碼解出原文', async () => {
  const text = new TextDecoder().decode(await App.ZipAes.extract(bytes, 'Moneybook_明細_20260105_1.csv', 'test1234'));
  assert.ok(text.includes('是否排除收支'));
  assert.equal(App.Ledger.parseMoneybook(text, 'Moneybook_明細_20260105_1.csv').error, undefined);
});
test('extract：密碼錯 → bad-password', async () => {
  await assert.rejects(App.ZipAes.extract(bytes, 'Moneybook_明細_20260105_1.csv', 'nope'), /bad-password/);
});
test('extract：解出的明細能解析成 60 筆', async () => {
  const text = new TextDecoder().decode(await App.ZipAes.extract(bytes, 'Moneybook_明細_20260105_1.csv', 'test1234'));
  assert.equal(App.Ledger.parseMoneybook(text, 'Moneybook_明細_20260105_1.csv').rows.length, 60);
});
test('extract：宣告的解壓後大小超過 64 MB → unsupported', async () => {
  const big = bytes.slice(), dv = new DataView(big.buffer);
  for (let p = 0; p + 46 < big.length; p++) if (dv.getUint32(p, true) === 0x02014b50) dv.setUint32(p + 24, 65 * 1024 * 1024, true);
  await assert.rejects(App.ZipAes.extract(big, 'Moneybook_明細_20260105_1.csv', 'test1234'), /unsupported/);
});
