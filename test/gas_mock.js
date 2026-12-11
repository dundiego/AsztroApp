// Google Apps Script szolgáltatások minimális utánzata Node alatt, a backend teszteléséhez.
const crypto = require('crypto');
const fs = require('fs');
const vm = require('vm');

function toSigned(buf) { return Array.from(buf).map(b => (b > 127 ? b - 256 : b)); }
function toBuf(x) { return Array.isArray(x) ? Buffer.from(x.map(b => b & 0xff)) : Buffer.from(String(x), 'utf8'); }

function fmtDate(d, tz, fmt) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(p => [p.type, p.value]));
  if (fmt === 'Z') {
    const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    const off = Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60000);
    const s = off < 0 ? '-' : '+', a = Math.abs(off);
    return s + String(Math.floor(a / 60)).padStart(2, '0') + String(a % 60).padStart(2, '0');
  }
  return fmt.replace('yyyy', parts.year).replace('MM', parts.month).replace('dd', parts.day).replace('HH', parts.hour).replace('mm', parts.minute);
}

class Sheet {
  constructor(name, rows) { this.name = name; this.data = rows || []; }
  getLastRow() { return this.data.length; }
  getLastColumn() { return this.data.reduce((m, r) => Math.max(m, r.length), 0); }
  _ensure(r, c) { while (this.data.length < r) this.data.push([]); for (const row of this.data) while (row.length < c) row.push(''); }
  getRange(r, c, nr = 1, nc = 1) {
    const sh = this;
    return {
      getValues() { sh._ensure(r + nr - 1, c + nc - 1); return sh.data.slice(r - 1, r - 1 + nr).map(row => row.slice(c - 1, c - 1 + nc)); },
      setValues(v) { sh._ensure(r + nr - 1, c + nc - 1); v.forEach((row, i) => row.forEach((x, j) => { sh.data[r - 1 + i][c - 1 + j] = sh._store(x); })); },
      setValue(x) { sh._ensure(r, c); sh.data[r - 1][c - 1] = sh._store(x); },
      clearContent() {}
    };
  }
  _store(x) { if (typeof x === 'string' && x.startsWith("'")) return x.slice(1); if (typeof x === 'string' && x.startsWith('=')) throw new Error('FORMULA WRITTEN: ' + x); return x; }
  getDataRange() { const nr = Math.max(this.data.length, 1), nc = Math.max(this.getLastColumn(), 1); return this.getRange(1, 1, nr, nc); }
  appendRow(row) { this.data.push(row.map(x => this._store(x))); }
  deleteRow(i) { this.data.splice(i - 1, 1); }
  setFrozenRows() {}
  insertColumnAfter(c) { for (const row of this.data) row.splice(c, 0, ''); }
}

class SS {
  constructor(sheets) { this.sheets = sheets; }
  getSheetByName(n) { return this.sheets[n] || null; }
  insertSheet(n) { return (this.sheets[n] = new Sheet(n, [])); }
  getSpreadsheetTimeZone() { return 'Europe/Budapest'; }
}

function makeContext(opts) {
  const cache = new Map();
  const active = opts.active, data = opts.data;
  const log = [];
  const ctx = {
    console: { log: (...a) => log.push(a.join(' ')), warn: (...a) => log.push(a.join(' ')), error: (...a) => log.push('ERR ' + a.join(' ')) },
    JSON, Math, Date, Number, String, Object, Array, Error, isNaN, encodeURIComponent, parseInt,
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, v) => toSigned(crypto.createHash('sha256').update(toBuf(v)).digest()),
      base64Encode: (b) => toBuf(b).toString('base64'),
      getUuid: () => crypto.randomUUID(),
      newBlob: (s) => ({ getBytes: () => toSigned(Buffer.from(s, 'utf8')) }),
      formatDate: fmtDate,
      sleep: () => {}
    },
    CacheService: { getScriptCache: () => ({ get: k => cache.has(k) ? cache.get(k) : null, put: (k, v) => { if (v.length > 100000) throw new Error('too big ' + v.length); cache.set(k, v); }, remove: k => cache.delete(k) }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    SpreadsheetApp: { getActiveSpreadsheet: () => active, openById: () => data },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ setMimeType: () => ({ body: s }) }) },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ results: [{ name: 'Miskolc', admin1: 'Borsod-Abaúj-Zemplén', country: 'Magyarország', latitude: 48.10306, longitude: 20.77806, timezone: 'Europe/Budapest' }] }) }) },
    Session: { getScriptTimeZone: () => 'Europe/Budapest' },
    ScriptApp: { getProjectTriggers: () => [], newTrigger: () => ({ timeBased: () => ({ everyDays: () => ({ atHour: () => ({ create: () => {} }) }) }) }) },
    __log: log, __cache: cache
  };
  vm.createContext(ctx);
  for (const f of opts.files) vm.runInContext(fs.readFileSync(f, 'utf8'), ctx, { filename: f });
  ctx.call = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).body);
  return ctx;
}

module.exports = { Sheet, SS, makeContext };
