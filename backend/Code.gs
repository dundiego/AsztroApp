/**
 * AsztroApp backend – v6.0 (Google Apps Script webalkalmazás)
 *
 * Biztonsági alapelvek:
 *  - Minden adatlekérés munkamenet-tokenhez kötött (a token csak hash-elve van tárolva).
 *  - Jelszavak sózott, iterált SHA-256 hash-sel tárolva (régi, nyílt jelszavak
 *    első belépéskor automatikusan átalakulnak).
 *  - A frontend mindig csak a kért szeletet kapja meg (egy nap / egy hónap / egy év),
 *    a teljes adat_forras soha nem kerül ki.
 *  - Egy fiók csak a saját személyeit látja és módosíthatja.
 *  - Lekérési korlát (rate limit) bejelentkezésre, regisztrációra, keresésre és tokenenként.
 *  - Táblázatba írt szövegek képlet-injekció ellen védve.
 *
 * Hatékonyság:
 *  - Az adat_forras tömörített indexe CacheService-ben (6 óra), így egy lekérdezés
 *    nem olvassa újra a teljes táblát.
 *  - A személyek listája fiókonként gyorsítótárazva, íráskor érvénytelenítve.
 *  - Olvasó műveletek zár (lock) nélkül futnak.
 */

// ---------------------------------------------------------------------------
// Beállítások
// ---------------------------------------------------------------------------

var CONFIG = {
  // A hatásnaptár adatait tartalmazó táblázat. Felülírható a DATA_SPREADSHEET_ID
  // szkript-tulajdonsággal. Üresen hagyva az aktív (kötött) táblázatot használja.
  DEFAULT_DATA_SPREADSHEET_ID: "1D57ZXKFpxMyrYH8jSqXX1zhFFy52h6EJ6x4PI7-e1ns",
  SHEET_SOURCE: "adat_forras",
  SHEET_USERS: "user_registry",
  SHEET_SESSIONS: "sessions",
  SHEET_LOG: "lekerdezesek",
  SESSION_DAYS: 90,
  PASSWORD_MIN: 8,
  HASH_ITERATIONS: 1000,
  SOURCE_CACHE_SECONDS: 6 * 3600,
  ZODIACS: ["Kos", "Bika", "Ikrek", "Rák", "Oroszlán", "Szűz", "Mérleg", "Skorpió", "Nyilas", "Bak", "Vízöntő", "Halak"],
  // A felhasználónál megjelenített pontok (a régi app sorrendje)
  MAIN_POINTS: ["nap", "asc", "hold", "merkur", "venusz", "mars"]
};

// A user_registry oszlopai (fejléc szerint keresünk, nem pozíció szerint).
var USER_HEADERS = [
  "UserID", "Név", "Email", "Regisztráció Időpontja", "Születési Dátum", "Születési Idő", "Település",
  "Szélességi fok (lat)", "Hosszúsági fok (lng)", "Időzóna",
  "ASC", "MC", "Nap", "Hold", "Merkúr", "Vénusz", "Mars", "Jupiter", "Szaturnusz", "Uránusz", "Neptunusz", "Plútó",
  "Kiron", "Északi_Holdcsomópont", "Déli_Holdcsomópont", "Eris", "Lilith",
  "Ház_1", "Ház_2", "Ház_3", "Ház_4", "Ház_5", "Ház_6", "Ház_7", "Ház_8", "Ház_9", "Ház_10", "Ház_11", "Ház_12",
  "Radix_JSON", "user_default", "Parent", "userpass", "DeviceID", "last active"
];

// radix pont kulcs -> user_registry oszlop
var POINT_COLUMNS = {
  asc: "ASC", mc: "MC", nap: "Nap", hold: "Hold", merkur: "Merkúr", venusz: "Vénusz", mars: "Mars",
  jupiter: "Jupiter", szaturnusz: "Szaturnusz", uranusz: "Uránusz", neptunusz: "Neptunusz", pluto: "Plútó",
  eszaki_holdcsomopont: "Északi_Holdcsomópont", deli_holdcsomopont: "Déli_Holdcsomópont", lilith: "Lilith"
};

var SESSION_HEADERS = ["TokenHash", "ParentID", "DeviceID", "Létrehozva", "Lejárat", "Utolsó használat"];

// ---------------------------------------------------------------------------
// Belépési pontok
// ---------------------------------------------------------------------------

function doGet() {
  return jsonOut_({ ok: true, service: "AsztroApp", version: "6.0" });
}

function doPost(e) {
  var req;
  try {
    if (!e || !e.postData || !e.postData.contents) throw userError_("BAD_REQUEST", "Nem érkezett adat.");
    if (e.postData.contents.length > 20000) throw userError_("BAD_REQUEST", "Túl nagy kérés.");
    req = JSON.parse(e.postData.contents);
    if (!req || typeof req.action !== "string") throw userError_("BAD_REQUEST", "Hiányzó művelet.");
    var handler = ACTIONS[req.action];
    if (!handler) throw userError_("BAD_REQUEST", "Ismeretlen művelet.");
    return jsonOut_(handler(req));
  } catch (err) {
    if (err && err.userError) return jsonOut_({ ok: false, error: err.code, message: err.message });
    console.error(err && err.stack ? err.stack : err);
    return jsonOut_({ ok: false, error: "SERVER", message: "Váratlan szerverhiba. Kérlek, próbáld újra később." });
  }
}

var ACTIONS = {
  searchCity: actionSearchCity_,
  register: actionRegister_,
  login: actionLogin_,
  session: actionSession_,
  logout: actionLogout_,
  getPerson: actionGetPerson_,
  addPerson: actionAddPerson_,
  updatePerson: actionUpdatePerson_,
  deletePerson: actionDeletePerson_,
  setDefault: actionSetDefault_,
  current: actionCurrent_,
  monthly: actionMonthly_,
  yearly: actionYearly_
};

// ---------------------------------------------------------------------------
// Műveletek – fiók és munkamenet
// ---------------------------------------------------------------------------

function actionSearchCity_(req) {
  rateLimit_("city", 300, 600);
  var q = cleanText_(req.query, 80);
  if (q.length < 2) throw userError_("VALIDATION", "Adj meg legalább 2 karaktert.");
  var cache = CacheService.getScriptCache();
  var key = "city:" + sha256Hex_(q.toLowerCase());
  var hit = cache.get(key);
  if (hit) return { ok: true, results: JSON.parse(hit) };

  var url = "https://geocoding-api.open-meteo.com/v1/search?count=8&format=json&language=hu&name=" + encodeURIComponent(q);
  var resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (resp.getResponseCode() !== 200) throw userError_("UPSTREAM", "A településkereső most nem érhető el. Próbáld újra később.");
  var data = JSON.parse(resp.getContentText());
  var results = (data.results || []).map(function (r) {
    var parts = [r.name, r.admin1, r.country].filter(function (x, i, a) { return x && a.indexOf(x) === i; });
    return {
      label: parts.join(", "),
      lat: Math.round(r.latitude * 10000) / 10000,
      lng: Math.round(r.longitude * 10000) / 10000,
      tz: r.timezone || ""
    };
  }).filter(function (r) { return r.tz; });
  cache.put(key, JSON.stringify(results), 21600);
  return { ok: true, results: results };
}

function actionRegister_(req) {
  rateLimit_("register", 30, 3600);
  var email = normEmail_(req.email);
  var password = String(req.password || "");
  if (password.length < CONFIG.PASSWORD_MIN) throw userError_("VALIDATION", "A jelszó legalább " + CONFIG.PASSWORD_MIN + " karakter legyen.");
  if (password.length > 200) throw userError_("VALIDATION", "A jelszó túl hosszú.");
  var name = requireName_(req.name);
  var birth = validateBirth_(req.birth);
  var radix = radixFromBirth_(birth);

  return withLock_(function () {
    var reg = loadRegistry_();
    for (var i = 0; i < reg.rows.length; i++) {
      if (normEmailSafe_(reg.get(i, "Email")) === email) throw userError_("EMAIL_TAKEN", "Ezzel az e-mail címmel már van fiók. Jelentkezz be.");
    }
    var id = newUserId_(reg);
    var row = buildPersonRow_(reg, id, name, birth, radix, "");
    reg.set(row, "Email", email);
    reg.set(row, "userpass", hashPassword_(password));
    reg.set(row, "user_default", "x");
    reg.set(row, "DeviceID", cleanText_(req.deviceID, 40));
    reg.appendRow(row);
    invalidatePersons_(id);
    var token = createSession_(id, req.deviceID);
    return bootstrap_(id, token);
  });
}

function actionLogin_(req) {
  var email = normEmail_(req.email);
  rateLimit_("login:" + email, 8, 900);
  var password = String(req.password || "");
  var reg = loadRegistry_();
  for (var i = 0; i < reg.rows.length; i++) {
    if (normEmailSafe_(reg.get(i, "Email")) !== email || reg.get(i, "Parent")) continue;
    var stored = String(reg.get(i, "userpass") || "");
    if (!stored || !verifyPassword_(password, stored)) break;
    var parentID = String(reg.get(i, "UserID"));
    if (stored.indexOf("v1$") !== 0) {
      // Régi, nyílt szövegű jelszó: átalakítjuk hash-re.
      withLock_(function () {
        var r2 = loadRegistry_();
        var idx = r2.indexOfId(parentID);
        if (idx >= 0) r2.writeCell(idx, "userpass", hashPassword_(password));
      });
    }
    var token = createSession_(parentID, req.deviceID);
    return bootstrap_(parentID, token);
  }
  Utilities.sleep(400); // lassítjuk a találgatást
  throw userError_("AUTH", "Hibás e-mail cím vagy jelszó.");
}

function actionSession_(req) {
  var parentID = requireSession_(req);
  return bootstrap_(parentID, null);
}

function actionLogout_(req) {
  var hash = tokenHash_(req.token);
  if (!hash) return { ok: true };
  withLock_(function () {
    var sh = getSheet_(CONFIG.SHEET_SESSIONS, SESSION_HEADERS);
    var vals = sh.getDataRange().getValues();
    for (var i = vals.length - 1; i >= 1; i--) {
      if (vals[i][0] === hash) sh.deleteRow(i + 1);
    }
  });
  CacheService.getScriptCache().remove("s:" + hash);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Műveletek – személyek
// ---------------------------------------------------------------------------

function actionGetPerson_(req) {
  var parentID = requireSession_(req);
  var reg = loadRegistry_();
  var idx = ownedIndex_(reg, parentID, req.userID);
  return {
    ok: true,
    person: {
      id: String(reg.get(idx, "UserID")),
      name: String(reg.get(idx, "Név")),
      birthDate: fmtDateCell_(reg.get(idx, "Születési Dátum")),
      birthTime: fmtTimeCell_(reg.get(idx, "Születési Idő")),
      place: String(reg.get(idx, "Település") || ""),
      lat: Number(reg.get(idx, "Szélességi fok (lat)")) || null,
      lng: Number(reg.get(idx, "Hosszúsági fok (lng)")) || null,
      tz: String(reg.get(idx, "Időzóna") || "")
    }
  };
}

function actionAddPerson_(req) {
  var parentID = requireSession_(req);
  rateLimit_("write:" + parentID, 40, 3600);
  var name = requireName_(req.name);
  var birth = validateBirth_(req.birth);
  var radix = radixFromBirth_(birth);
  return withLock_(function () {
    var reg = loadRegistry_();
    var count = 0;
    for (var i = 0; i < reg.rows.length; i++) if (String(reg.get(i, "Parent")) === parentID) count++;
    if (count >= 30) throw userError_("LIMIT", "Egy fiókhoz legfeljebb 30 személy tartozhat.");
    var id = newUserId_(reg);
    var row = buildPersonRow_(reg, id, name, birth, radix, parentID);
    reg.appendRow(row);
    invalidatePersons_(parentID);
    var boot = bootstrap_(parentID, null);
    boot.selectedID = id;
    return boot;
  });
}

function actionUpdatePerson_(req) {
  var parentID = requireSession_(req);
  rateLimit_("write:" + parentID, 40, 3600);
  var name = requireName_(req.name);
  var birth = validateBirth_(req.birth);
  var radix = radixFromBirth_(birth);
  return withLock_(function () {
    var reg = loadRegistry_();
    var idx = ownedIndex_(reg, parentID, req.userID);
    var row = reg.rows[idx].slice();
    fillPersonRow_(reg, row, name, birth, radix);
    reg.writeRow(idx, row);
    invalidatePersons_(parentID);
    var boot = bootstrap_(parentID, null);
    boot.selectedID = String(req.userID);
    return boot;
  });
}

function actionDeletePerson_(req) {
  var parentID = requireSession_(req);
  if (String(req.userID) === parentID) throw userError_("FORBIDDEN", "A fiók tulajdonosa nem törölhető ebből a menüből.");
  return withLock_(function () {
    var reg = loadRegistry_();
    var idx = ownedIndex_(reg, parentID, req.userID);
    reg.sheet.deleteRow(idx + 2);
    invalidatePersons_(parentID);
    return bootstrap_(parentID, null);
  });
}

function actionSetDefault_(req) {
  var parentID = requireSession_(req);
  withLock_(function () {
    var reg = loadRegistry_();
    ownedIndex_(reg, parentID, req.userID);
    for (var i = 0; i < reg.rows.length; i++) {
      var mine = String(reg.get(i, "UserID")) === parentID || String(reg.get(i, "Parent")) === parentID;
      if (!mine) continue;
      var want = String(reg.get(i, "UserID")) === String(req.userID) ? "x" : "";
      if (String(reg.get(i, "user_default")) !== want) reg.writeCell(i, "user_default", want);
    }
    invalidatePersons_(parentID);
  });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Műveletek – lekérdezések (csak a kért szelet kerül ki)
// ---------------------------------------------------------------------------

/** 1. Aktuális hatás: egy személy fő pontjai egy adott napon + következő változás. */
function actionCurrent_(req) {
  var parentID = requireSession_(req);
  var date = requireIsoDate_(req.date);
  var person = findPerson_(parentID, req.userID);
  var src = loadSource_();
  if (date < src.min || date > src.max) throw userError_("NO_DATA", "Erre a napra nincs adat. Elérhető időszak: " + src.min + " – " + src.max + ".");
  var items = CONFIG.MAIN_POINTS.map(function (p) {
    var sign = person.signs[p] || "";
    var segs = src.signs[sign];
    if (!segs) return { point: p, sign: sign, color: null };
    var i = segIndexAt_(segs, date);
    if (i < 0) return { point: p, sign: sign, color: null };
    var next = i + 1 < segs.length ? segs[i + 1] : null;
    return {
      point: p, sign: sign,
      since: segs[i][0], color: segs[i][1],
      next: next ? { date: next[0], color: next[1] } : null
    };
  });
  logQuery_(person.id, "current", date);
  return { ok: true, date: date, person: { id: person.id, name: person.name }, items: items, dataEnd: src.max };
}

/** 2. Havi hatás: mind a 12 jegy változásai a hónapban + az előző és a következő változás. */
function actionMonthly_(req) {
  var parentID = requireSession_(req);
  var m = String(req.month || "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw userError_("VALIDATION", "Érvénytelen hónap.");
  var first = m + "-01";
  var last = m + "-" + pad2_(daysInMonth_(Number(m.slice(0, 4)), Number(m.slice(5, 7))));
  var src = loadSource_();
  if (last < src.min || first > src.max) throw userError_("NO_DATA", "Erre a hónapra nincs adat. Elérhető időszak: " + src.min + " – " + src.max + ".");
  var rows = CONFIG.ZODIACS.map(function (z) {
    var segs = src.signs[z] || [];
    var prev = null, next = null, changes = [];
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i][0];
      if (s < first) prev = { date: s, color: segs[i][1] };
      else if (s <= last) changes.push({ date: s, color: segs[i][1] });
      else { next = { date: s, color: segs[i][1] }; break; }
    }
    return { sign: z, prev: prev, changes: changes, next: next };
  });
  logQuery_(parentID, "monthly", first);
  return { ok: true, month: m, rows: rows, dataStart: src.min, dataEnd: src.max };
}

/** 3. Éves naptár: jegyenként az év eleji szín és az év változásai. */
function actionYearly_(req) {
  var parentID = requireSession_(req);
  var y = Number(req.year);
  if (!(y >= 1900 && y <= 2200) || Math.floor(y) !== y) throw userError_("VALIDATION", "Érvénytelen év.");
  var first = y + "-01-01", last = y + "-12-31";
  var src = loadSource_();
  if (last < src.min || first > src.max) throw userError_("NO_DATA", "Erre az évre nincs adat. Elérhető időszak: " + src.min + " – " + src.max + ".");
  var rows = CONFIG.ZODIACS.map(function (z) {
    var segs = src.signs[z] || [];
    var startColor = null, changes = [];
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i][0];
      if (s <= first) startColor = segs[i][1];
      else if (s <= last) changes.push([s.slice(5), segs[i][1]]);
      else break;
    }
    return { sign: z, startColor: startColor, changes: changes };
  });
  logQuery_(parentID, "yearly", first);
  return {
    ok: true, year: y, rows: rows,
    coverFrom: src.min > first ? src.min : first,
    coverTo: src.max < last ? src.max : last
  };
}

// ---------------------------------------------------------------------------
// Forrásadat (adat_forras) – tömörített, gyorsítótárazott index
// ---------------------------------------------------------------------------

/**
 * Visszaad: { min, max, signs: { "Kos": [[kezdődátum ISO, színkód], ...], ... } }
 * A szakasz a következő szakasz kezdetéig tart; az utolsó a táblázat záródátumáig.
 */
function loadSource_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get("src:v2");
  if (hit) return JSON.parse(hit);
  var src = buildSourceIndex_();
  try { cache.put("src:v2", JSON.stringify(src), CONFIG.SOURCE_CACHE_SECONDS); } catch (e) { console.warn("Cache tárolás sikertelen: " + e); }
  return src;
}

function buildSourceIndex_() {
  var id = PropertiesService.getScriptProperties().getProperty("DATA_SPREADSHEET_ID") || CONFIG.DEFAULT_DATA_SPREADSHEET_ID;
  var ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(CONFIG.SHEET_SOURCE);
  if (!sh) throw new Error("Hiányzik az adat_forras lap.");
  var tz = ss.getSpreadsheetTimeZone();
  var vals = sh.getRange(2, 1, Math.max(sh.getLastRow() - 1, 1), 5).getValues(); // A:E
  var signs = {}, min = null, max = null;
  for (var i = 0; i < vals.length; i++) {
    var sign = String(vals[i][1] || "").trim();
    var start = toIso_(vals[i][2], tz), end = toIso_(vals[i][3], tz);
    var code = Number(vals[i][4]);
    if (!sign || !start || !(code >= 1 && code <= 6)) continue;
    (signs[sign] = signs[sign] || []).push([start, code]);
    if (!min || start < min) min = start;
    if (end && (!max || end > max)) max = end;
  }
  for (var k in signs) {
    signs[k].sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
    // azonos napra eső duplikátumok kiszűrése (az utolsó érvényes)
    var out = [];
    for (var j = 0; j < signs[k].length; j++) {
      if (out.length && out[out.length - 1][0] === signs[k][j][0]) out[out.length - 1] = signs[k][j];
      else out.push(signs[k][j]);
    }
    signs[k] = out;
  }
  return { min: min, max: max, signs: signs };
}

/** Az adott napon érvényes szakasz indexe (bináris kereséssel), vagy -1. */
function segIndexAt_(segs, iso) {
  var lo = 0, hi = segs.length - 1, ans = -1;
  while (lo <= hi) {
    var mid = (lo + hi) >> 1;
    if (segs[mid][0] <= iso) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** Kézzel futtatható: az adat_forras módosítása után azonnal frissíti a gyorsítótárat. */
function refreshSourceCache() {
  CacheService.getScriptCache().remove("src:v2");
  var src = loadSource_();
  console.log("Forrás frissítve: " + src.min + " – " + src.max);
}

// ---------------------------------------------------------------------------
// Személyek / registry
// ---------------------------------------------------------------------------

function loadRegistry_() {
  var sh = getSheet_(CONFIG.SHEET_USERS, USER_HEADERS);
  var vals = sh.getDataRange().getValues();
  var header = vals[0].map(function (h) { return String(h).trim(); });
  var col = {};
  header.forEach(function (h, i) { if (h && !(h in col)) col[h] = i; });
  USER_HEADERS.forEach(function (h) {
    if (!(h in col)) throw new Error("Hiányzó oszlop a user_registry lapon: " + h + " – futtasd a setup() függvényt.");
  });
  var width = header.length;
  // a sorindex a lapon: az üres sorokat nem szűrhetjük ki pozíciótévesztés nélkül
  var rawRows = vals.slice(1);
  return {
    sheet: sh, col: col, width: width, rows: rawRows,
    get: function (i, h) { return rawRows[i][col[h]]; },
    set: function (row, h, v) { row[col[h]] = v; },
    indexOfId: function (id) {
      for (var i = 0; i < rawRows.length; i++) if (String(rawRows[i][col.UserID]) === String(id)) return i;
      return -1;
    },
    newRow: function () { var r = []; for (var i = 0; i < width; i++) r.push(""); return r; },
    appendRow: function (row) { sh.appendRow(row.map(safeCell_)); },
    writeRow: function (i, row) { sh.getRange(i + 2, 1, 1, width).setValues([row.map(safeCell_)]); },
    writeCell: function (i, h, v) { sh.getRange(i + 2, col[h] + 1).setValue(safeCell_(v)); }
  };
}

function buildPersonRow_(reg, id, name, birth, radix, parentID) {
  var row = reg.newRow();
  reg.set(row, "UserID", id);
  reg.set(row, "Regisztráció Időpontja", new Date());
  reg.set(row, "Parent", parentID || "");
  fillPersonRow_(reg, row, name, birth, radix);
  return row;
}

function fillPersonRow_(reg, row, name, birth, radix) {
  reg.set(row, "Név", name);
  reg.set(row, "Születési Dátum", "'" + birth.date);
  reg.set(row, "Születési Idő", "'" + birth.time);
  reg.set(row, "Település", birth.place);
  reg.set(row, "Szélességi fok (lat)", birth.lat);
  reg.set(row, "Hosszúsági fok (lng)", birth.lng);
  reg.set(row, "Időzóna", birth.tz);
  for (var k in POINT_COLUMNS) reg.set(row, POINT_COLUMNS[k], radix.points[k] ? radix.points[k].sign : "");
  reg.set(row, "Kiron", "");
  reg.set(row, "Eris", "");
  for (var h = 0; h < 12; h++) reg.set(row, "Ház_" + (h + 1), radix.houses[h].sign + " " + fmtDeg_(radix.houses[h].lon));
  reg.set(row, "Radix_JSON", JSON.stringify({ utc: radix.utc, houseSystem: radix.houseSystem, points: radix.points, houses: radix.houses }));
}

/** A fiók összes személye (fő pontok jegyeivel) – gyorsítótárazva. */
function listPersons_(parentID) {
  var cache = CacheService.getScriptCache();
  var hit = cache.get("p:" + parentID);
  if (hit) return JSON.parse(hit);
  var reg = loadRegistry_();
  var persons = [], defaultID = null;
  for (var i = 0; i < reg.rows.length; i++) {
    var id = String(reg.get(i, "UserID") || "");
    if (!id) continue;
    if (id !== parentID && String(reg.get(i, "Parent")) !== parentID) continue;
    var signs = {};
    CONFIG.MAIN_POINTS.forEach(function (p) { signs[p] = String(reg.get(i, POINT_COLUMNS[p]) || ""); });
    persons.push({ id: id, name: String(reg.get(i, "Név") || ""), signs: signs, owner: id === parentID });
    if (String(reg.get(i, "user_default")) === "x") defaultID = id;
  }
  persons.sort(function (a, b) { return a.owner === b.owner ? 0 : a.owner ? -1 : 1; });
  var out = { persons: persons, defaultID: defaultID || (persons[0] && persons[0].id) || null };
  cache.put("p:" + parentID, JSON.stringify(out), 21600);
  return out;
}

function invalidatePersons_(parentID) { CacheService.getScriptCache().remove("p:" + parentID); }

function findPerson_(parentID, userID) {
  var list = listPersons_(parentID).persons;
  for (var i = 0; i < list.length; i++) if (list[i].id === String(userID)) return list[i];
  throw userError_("FORBIDDEN", "A kért személy nem található ebben a fiókban.");
}

function ownedIndex_(reg, parentID, userID) {
  var idx = reg.indexOfId(userID);
  if (idx < 0) throw userError_("NOT_FOUND", "A személy nem található.");
  var id = String(reg.get(idx, "UserID"));
  if (id !== parentID && String(reg.get(idx, "Parent")) !== parentID) throw userError_("FORBIDDEN", "Ehhez a személyhez nincs hozzáférésed.");
  return idx;
}

function bootstrap_(parentID, token) {
  var p = listPersons_(parentID);
  var src = loadSource_();
  var out = { ok: true, persons: p.persons, defaultID: p.defaultID, dataStart: src.min, dataEnd: src.max };
  if (token) out.token = token;
  return out;
}

function newUserId_(reg) {
  var id;
  do { id = "ID-" + Utilities.getUuid().replace(/-/g, "").slice(0, 8).toUpperCase(); } while (reg.indexOfId(id) >= 0);
  return id;
}

// ---------------------------------------------------------------------------
// Munkamenetek
// ---------------------------------------------------------------------------

function createSession_(parentID, deviceID) {
  var token = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
  var hash = sha256Hex_(token);
  var now = new Date();
  var exp = new Date(now.getTime() + CONFIG.SESSION_DAYS * 86400000);
  var sh = getSheet_(CONFIG.SHEET_SESSIONS, SESSION_HEADERS);
  sh.appendRow([hash, parentID, safeCell_(cleanText_(deviceID, 40)), now, exp, now]);
  CacheService.getScriptCache().put("s:" + hash, JSON.stringify({ p: parentID, e: exp.getTime() }), 21600);
  return token;
}

function tokenHash_(token) {
  token = String(token || "");
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  return sha256Hex_(token);
}

/** Érvényes token esetén a fiók azonosítóját adja, különben AUTH hibát dob. */
function requireSession_(req) {
  var hash = tokenHash_(req.token);
  if (!hash) throw userError_("AUTH", "Kérlek, jelentkezz be.");
  rateLimit_("t:" + hash, 600, 600);
  var cache = CacheService.getScriptCache();
  var hit = cache.get("s:" + hash);
  if (hit) {
    var s = JSON.parse(hit);
    if (s.e > Date.now()) return s.p;
  }
  var sh = getSheet_(CONFIG.SHEET_SESSIONS, SESSION_HEADERS);
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (vals[i][0] !== hash) continue;
    var exp = vals[i][4] instanceof Date ? vals[i][4].getTime() : 0;
    if (exp <= Date.now()) break;
    // csúszó lejárat: naponta legfeljebb egyszer frissítjük
    var last = vals[i][5] instanceof Date ? vals[i][5].getTime() : 0;
    if (Date.now() - last > 86400000) {
      var newExp = new Date(Date.now() + CONFIG.SESSION_DAYS * 86400000);
      sh.getRange(i + 1, 5, 1, 2).setValues([[newExp, new Date()]]);
      exp = newExp.getTime();
    }
    cache.put("s:" + hash, JSON.stringify({ p: String(vals[i][1]), e: exp }), 21600);
    return String(vals[i][1]);
  }
  throw userError_("AUTH", "A munkamenet lejárt. Kérlek, jelentkezz be újra.");
}

/** Időzített takarítás (napi trigger javasolt): lejárt munkamenetek törlése. */
function cleanupSessions() {
  withLock_(function () {
    var sh = getSheet_(CONFIG.SHEET_SESSIONS, SESSION_HEADERS);
    var vals = sh.getDataRange().getValues();
    for (var i = vals.length - 1; i >= 1; i--) {
      var exp = vals[i][4] instanceof Date ? vals[i][4].getTime() : 0;
      if (exp < Date.now()) sh.deleteRow(i + 1);
    }
  });
}

// ---------------------------------------------------------------------------
// Jelszó-hash
// ---------------------------------------------------------------------------

function hashPassword_(password) {
  var salt = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Date.now()));
  return "v1$" + CONFIG.HASH_ITERATIONS + "$" + salt + "$" + derive_(password, salt, CONFIG.HASH_ITERATIONS);
}

function derive_(password, salt, iterations) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ":" + password, Utilities.Charset.UTF_8);
  for (var i = 1; i < iterations; i++) {
    bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes.concat(Utilities.newBlob(salt).getBytes()));
  }
  return Utilities.base64Encode(bytes);
}

function verifyPassword_(password, stored) {
  if (stored.indexOf("v1$") === 0) {
    var p = stored.split("$");
    return constEq_(derive_(password, p[2], Number(p[1])), p[3]);
  }
  return constEq_(password, stored); // régi, nyílt szöveg
}

function constEq_(a, b) {
  a = String(a); b = String(b);
  var diff = a.length ^ b.length;
  for (var i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

// ---------------------------------------------------------------------------
// Születési adatok → radix
// ---------------------------------------------------------------------------

function validateBirth_(b) {
  if (!b || typeof b !== "object") throw userError_("VALIDATION", "Hiányoznak a születési adatok.");
  var date = String(b.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date + "T00:00:00Z"))) throw userError_("VALIDATION", "Érvénytelen születési dátum.");
  var today = Utilities.formatDate(new Date(), "Europe/Budapest", "yyyy-MM-dd");
  if (date < "1900-01-01" || date > today) throw userError_("VALIDATION", "A születési dátum 1900 és a mai nap közé essen.");
  var time = String(b.time || "");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw userError_("VALIDATION", "Érvénytelen születési idő (óra:perc).");
  var lat = Number(b.lat), lng = Number(b.lng);
  if (!(lat >= -90 && lat <= 90) || !(lng >= -180 && lng <= 180)) throw userError_("VALIDATION", "Válaszd ki a születési települést a keresési találatok közül.");
  var tz = String(b.tz || "");
  if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+){0,2}$/.test(tz)) throw userError_("VALIDATION", "Érvénytelen időzóna.");
  try { Utilities.formatDate(new Date(), tz, "Z"); } catch (e) { throw userError_("VALIDATION", "Érvénytelen időzóna."); }
  return { date: date, time: time, lat: lat, lng: lng, tz: tz, place: cleanText_(b.place, 120) };
}

function radixFromBirth_(birth) {
  var utc = localToUtc_(birth.date, birth.time, birth.tz);
  var radix = computeRadix(utc, birth.lat, birth.lng);
  radix.utc = utc.toISOString();
  return radix;
}

/** Helyi idő (IANA időzóna, történeti nyári időszámítással) → UTC. */
function localToUtc_(date, time, tz) {
  var p = date.split("-").map(Number), t = time.split(":").map(Number);
  var local = Date.UTC(p[0], p[1] - 1, p[2], t[0], t[1]);
  var off = tzOffsetMs_(new Date(local), tz);
  var utc = local - off;
  var off2 = tzOffsetMs_(new Date(utc), tz);
  if (off2 !== off) utc = local - off2;
  return new Date(utc);
}

function tzOffsetMs_(d, tz) {
  var z = Utilities.formatDate(d, tz, "Z"); // pl. +0100
  var sign = z.charAt(0) === "-" ? -1 : 1;
  return sign * (Number(z.substr(1, 2)) * 60 + Number(z.substr(3, 2))) * 60000;
}

// ---------------------------------------------------------------------------
// Segédfüggvények
// ---------------------------------------------------------------------------

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function userError_(code, message) {
  var e = new Error(message);
  e.userError = true; e.code = code;
  return e;
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw userError_("BUSY", "A szerver most foglalt, próbáld újra pár másodperc múlva.");
  try { return fn(); } finally { lock.releaseLock(); }
}

function rateLimit_(key, max, windowSec) {
  var cache = CacheService.getScriptCache();
  var bucket = Math.floor(Date.now() / (windowSec * 1000));
  var k = "rl:" + sha256Hex_(key).slice(0, 32) + ":" + bucket;
  var n = Number(cache.get(k) || 0) + 1;
  cache.put(k, String(n), windowSec + 5);
  if (n > max) throw userError_("RATE_LIMIT", "Túl sok kérés. Kérlek, várj néhány percet.");
}

function getSheet_(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function logQuery_(id, kind, date) {
  try {
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SHEET_LOG);
    if (sh) sh.appendRow([new Date(), id, date, kind]);
  } catch (e) { /* a naplózás hibája nem akaszthatja meg a választ */ }
}

function sha256Hex_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8)
    .map(function (b) { return ("0" + (b & 0xff).toString(16)).slice(-2); }).join("");
}

/** Képlet-injekció elleni védelem: =, +, -, @ kezdetű szöveg elé aposztróf. */
function safeCell_(v) {
  if (typeof v === "string" && /^[=+\-@]/.test(v)) return "'" + v;
  return v;
}

function cleanText_(s, max) {
  return String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, max);
}

function requireName_(s) {
  var n = cleanText_(s, 60);
  if (!n) throw userError_("VALIDATION", "Add meg a nevet.");
  return n;
}

function normEmail_(s) {
  var e = String(s || "").trim().toLowerCase();
  if (e.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw userError_("VALIDATION", "Érvénytelen e-mail cím.");
  return e;
}

function normEmailSafe_(s) { return String(s || "").trim().toLowerCase(); }

function requireIsoDate_(s) {
  s = String(s || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s + "T00:00:00Z"))) throw userError_("VALIDATION", "Érvénytelen dátum.");
  return s;
}

function toIso_(v, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz, "yyyy-MM-dd");
  var m = String(v || "").match(/^(\d{4})[.\-\/]\s*(\d{1,2})[.\-\/]\s*(\d{1,2})/);
  return m ? m[1] + "-" + pad2_(m[2]) + "-" + pad2_(m[3]) : null;
}

function fmtDateCell_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), "yyyy-MM-dd");
  return String(v || "").replace(/^'/, "");
}

function fmtTimeCell_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), "HH:mm");
  return String(v || "").replace(/^'/, "");
}

function fmtDeg_(lon) {
  var d = lon % 30, deg = Math.floor(d), min = Math.round((d - deg) * 60);
  if (min === 60) { deg++; min = 0; }
  return deg + "°" + pad2_(min) + "'";
}

function pad2_(n) { return ("0" + n).slice(-2); }
function daysInMonth_(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

// ---------------------------------------------------------------------------
// Egyszeri beállítás (a szerkesztőből futtatandó)
// ---------------------------------------------------------------------------

/**
 * Létrehozza / javítja a szükséges lapokat és fejléceket:
 *  - user_registry: a hibásan összevont "user_defaultParent" fejlécet szétválasztja,
 *    a hiányzó oszlopokat a végére felveszi;
 *  - sessions lap létrehozása;
 *  - napi munkamenet-takarító trigger.
 */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(CONFIG.SHEET_USERS) || ss.insertSheet(CONFIG.SHEET_USERS);
  var lastCol = Math.max(sh.getLastColumn(), 1);
  var header = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
  var merged = header.indexOf("user_defaultParent");
  if (merged >= 0) {
    sh.insertColumnAfter(merged + 1);
    sh.getRange(1, merged + 1, 1, 2).setValues([["user_default", "Parent"]]);
    header = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
  }
  if (header.length === 1 && header[0] === "") header = [];
  var missing = USER_HEADERS.filter(function (h) { return header.indexOf(h) < 0; });
  if (missing.length) sh.getRange(1, header.length + 1, 1, missing.length).setValues([missing]);
  sh.setFrozenRows(1);
  getSheet_(CONFIG.SHEET_SESSIONS, SESSION_HEADERS);
  if (!ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === "cleanupSessions"; })) {
    ScriptApp.newTrigger("cleanupSessions").timeBased().everyDays(1).atHour(3).create();
  }
  refreshSourceCache();
  console.log("Beállítás kész. Hiányzó oszlopok felvéve: " + (missing.join(", ") || "nincs"));
}
