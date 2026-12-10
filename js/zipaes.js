/* =========================================================================
 * zipaes.js — 讀 zip 目錄、解 WinZip AES（AE-1/AE-2）加密與未加密的項目
 * 為什麼自己寫：Moneybook 匯出的是加密 zip，專案不用第三方套件。
 * 只靠 WebCrypto（PBKDF2、HMAC、AES-CTR）與 DecompressionStream，瀏覽器與 Node 都有。
 * 不支援 zip64、傳統 PKWARE 加密與 stored／deflate 以外的壓縮法 → 'unsupported'。
 * 密碼只在 extract 的區域變數裡，不寫入任何儲存、不印出。
 * ======================================================================= */
window.App = window.App || {};

App.ZipAes = (function () {
  const dec = new TextDecoder('utf-8');
  const u16 = (b, o) => b[o] | (b[o + 1] << 8);
  const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  const fail = m => new Error(m);
  const SALT_LEN = { 1: 8, 2: 12, 3: 16 }, KEY_LEN = { 1: 16, 2: 24, 3: 32 };

  // 讀額外欄位，找 0x9901（AES 資訊）
  function aesExtra(b, o, len) {
    const end = o + len;
    while (o + 4 <= end) {
      const id = u16(b, o), sz = u16(b, o + 2);
      if (id === 0x9901 && sz >= 7) return { version: u16(b, o + 4), strength: b[o + 8], method: u16(b, o + 9) };
      o += 4 + sz;
    }
    return null;
  }

  // 走中央目錄；檔名一律當 UTF-8（有些工具不設 UTF-8 旗標）
  function entries(b) {
    let e = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
      if (u32(b, i) === 0x06054b50) { e = i; break; }
    }
    if (e < 0) throw fail('unsupported');
    const total = u16(b, e + 10);
    let p = u32(b, e + 16);
    if (total === 0xffff || p === 0xffffffff) throw fail('unsupported');
    const out = [];
    for (let i = 0; i < total; i++) {
      if (p + 46 > b.length || u32(b, p) !== 0x02014b50) throw fail('unsupported');
      const nl = u16(b, p + 28), xl = u16(b, p + 30), cl = u16(b, p + 32);
      const flag = u16(b, p + 8), method = u16(b, p + 10), csize = u32(b, p + 20);
      out.push({
        name: dec.decode(b.subarray(p + 46, p + 46 + nl)),
        encrypted: !!(flag & 1), method, size: u32(b, p + 24), csize,
        offset: u32(b, p + 42), aes: aesExtra(b, p + 46 + nl, xl),
      });
      p += 46 + nl + xl + cl;
    }
    return out;
  }

  function list(bytes) {
    return entries(bytes).map(f => ({ name: f.name, encrypted: f.encrypted, method: f.aes ? f.aes.method : f.method, size: f.size }));
  }

  // 宣告大小上限 64 MB；實際解出超過宣告大小 + 1 KB 就中止（壓縮炸彈）
  const MAX_SIZE = 64 * 1024 * 1024;
  async function inflate(data, limit) {
    const ds = new DecompressionStream('deflate-raw');
    const w = ds.writable.getWriter();
    w.write(data).catch(() => {}); w.close().catch(() => {});
    const reader = ds.readable.getReader(), chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) { reader.cancel().catch(() => {}); throw fail('unsupported'); }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  }

  // AES-CTR，計數器是 16 位元組「小端」從 1 開始；WebCrypto 是大端，所以一次只加密一個區塊
  async function ctrDecrypt(aesKey, data) {
    const out = new Uint8Array(data.length);
    const nb = Math.ceil(data.length / 16);
    const BATCH = 256;
    for (let s = 0; s < nb; s += BATCH) {
      const jobs = [];
      for (let i = s; i < Math.min(nb, s + BATCH); i++) {
        const ctr = new Uint8Array(16);
        let n = i + 1, k = 0;
        while (n > 0) { ctr[k++] = n & 255; n = Math.floor(n / 256); }
        const blk = data.subarray(i * 16, i * 16 + 16);
        jobs.push(crypto.subtle.encrypt({ name: 'AES-CTR', counter: ctr, length: 64 }, aesKey, blk)
          .then(r => out.set(new Uint8Array(r).subarray(0, blk.length), i * 16)));
      }
      await Promise.all(jobs);
    }
    return out;
  }

  async function extract(bytes, name, password) {
    const ent = entries(bytes).find(f => f.name === name);
    if (!ent || ent.size > MAX_SIZE) throw fail('unsupported');
    if (ent.offset + 30 > bytes.length || u32(bytes, ent.offset) !== 0x04034b50) throw fail('unsupported');
    const start = ent.offset + 30 + u16(bytes, ent.offset + 26) + u16(bytes, ent.offset + 28);
    if (start + ent.csize > bytes.length) throw fail('unsupported');
    const raw = bytes.subarray(start, start + ent.csize);
    let method = ent.method, data = raw;

    if (ent.encrypted) {
      const a = ent.aes;
      if (ent.method !== 99 || !a || !SALT_LEN[a.strength] || (a.version !== 1 && a.version !== 2)) throw fail('unsupported');
      method = a.method;
      const sl = SALT_LEN[a.strength], kl = KEY_LEN[a.strength];
      if (raw.length < sl + 2 + 10) throw fail('unsupported');
      const salt = raw.subarray(0, sl), pv = raw.subarray(sl, sl + 2);
      const body = raw.subarray(sl + 2, raw.length - 10), mac = raw.subarray(raw.length - 10);
      const pk = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(password || '')), 'PBKDF2', false, ['deriveBits']);
      const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-1', salt, iterations: 1000 }, pk, (2 * kl + 2) * 8));
      if (bits[2 * kl] !== pv[0] || bits[2 * kl + 1] !== pv[1]) throw fail('bad-password');
      const hk = await crypto.subtle.importKey('raw', bits.subarray(kl, 2 * kl), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
      const sig = new Uint8Array(await crypto.subtle.sign('HMAC', hk, body));
      for (let i = 0; i < 10; i++) if (sig[i] !== mac[i]) throw fail('bad-password');
      const ak = await crypto.subtle.importKey('raw', bits.subarray(0, kl), 'AES-CTR', false, ['encrypt']);
      data = await ctrDecrypt(ak, body);
    } else if (method !== 0 && method !== 8) throw fail('unsupported');

    if (method === 0) return data.slice();
    if (method === 8) return inflate(data, ent.size + 1024);
    throw fail('unsupported');
  }

  return { list, extract };
})();
