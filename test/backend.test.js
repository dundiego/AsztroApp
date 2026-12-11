// Backend tesztek: node test/backend.test.js <adat_forras JSON>
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Sheet, SS, makeContext } = require('./gas_mock');

const srcJson = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).values;
const dataSS = new SS({ adat_forras: new Sheet('adat_forras', srcJson) });
const devHeader = ["UserID","Név","Email","Regisztráció Időpontja","Születési Dátum","Születési Idő","Település","Szélességi fok (lat)","Hosszúsági fok (lng)","Időzóna","ASC","MC","Nap","Hold","Merkúr","Vénusz","Mars","Jupiter","Szaturnusz","Uránusz","Neptunusz","Plútó","Kiron","Északi_Holdcsomópont","Déli_Holdcsomópont","Eris","Lilith","Ház_1","Ház_2","Ház_3","Ház_4","Ház_5","Ház_6","Ház_7","Ház_8","Ház_9","Ház_10","Ház_11","Ház_12","Radix_JSON","user_defaultParent","userpass","DeviceID","last active"];
const active = new SS({
  adat_forras: dataSS.getSheetByName ? dataSS.getSheetByName('adat_forras') : new Sheet('adat_forras', srcJson),
  user_registry: new Sheet('user_registry', [devHeader.slice()]),
  lekerdezesek: new Sheet('lekerdezesek', [["Időbélyeg", "UserId", "Lekérdezett Dátum", "Állapotjelzés"]])
});
const dir = path.join(__dirname, '..', 'backend');
const g = makeContext({ active, data: dataSS, files: [path.join(dir, 'Astro.gs'), path.join(dir, 'Code.gs')] });

let passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('OK  ', name); } catch (e) { console.log('FAIL', name, '\n     ', e.message); process.exitCode = 1; } }

g.setup();
t('setup szétválasztja a user_default/Parent fejlécet', () => {
  const h = active.sheets.user_registry.data[0];
  assert.ok(h.includes('user_default') && h.includes('Parent') && !h.includes('user_defaultParent'));
  assert.ok(active.sheets.sessions);
});

const birth = { date: '1975-02-10', time: '14:35', lat: 48.10306, lng: 20.77806, tz: 'Europe/Budapest', place: 'Miskolc, Borsod-Abaúj-Zemplén, Magyarország' };
let token, ownerID;

t('városkeresés', () => {
  const r = g.call({ action: 'searchCity', query: 'Miskolc' });
  assert.ok(r.ok && r.results[0].tz === 'Europe/Budapest', JSON.stringify(r));
});

t('regisztráció rövid jelszóval elutasítva', () => {
  const r = g.call({ action: 'register', name: 'Teszt', email: 'a@b.hu', password: 'rövid', birth });
  assert.strictEqual(r.error, 'VALIDATION');
});

t('regisztráció + radix számítás', () => {
  const r = g.call({ action: 'register', name: '=HYPERLINK("x")', email: 'Teszt@Pelda.hu', password: 'nagyontitkos', birth, deviceID: 'DEV-1' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.match(r.token, /^[a-f0-9]{64}$/);
  token = r.token; ownerID = r.persons[0].id;
  assert.strictEqual(r.persons.length, 1);
  assert.strictEqual(r.persons[0].signs.nap, 'Vízöntő');
  assert.ok(r.dataEnd === '2027-12-31' && r.dataStart === '2022-01-11', r.dataStart + ' ' + r.dataEnd);
  const reg = active.sheets.user_registry.data;
  const h = reg[0];
  const row = reg[1];
  assert.ok(row[h.indexOf('userpass')].startsWith('v1$'), 'hash-elt jelszó');
  assert.strictEqual(row[h.indexOf('Név')], '=HYPERLINK("x")'.replace(/[<>]/g, ''), 'név szövegként tárolva (aposztróffal védve)');
  // a token nincs nyíltan tárolva
  assert.ok(!JSON.stringify(active.sheets.sessions.data).includes(token));
});

t('ugyanazzal az e-maillel nem lehet újra regisztrálni', () => {
  const r = g.call({ action: 'register', name: 'X', email: 'teszt@pelda.hu', password: 'nagyontitkos', birth });
  assert.strictEqual(r.error, 'EMAIL_TAKEN');
});

t('belépés rossz jelszóval', () => {
  assert.strictEqual(g.call({ action: 'login', email: 'teszt@pelda.hu', password: 'rossz-jelszo' }).error, 'AUTH');
});

t('belépés jó jelszóval', () => {
  const r = g.call({ action: 'login', email: 'teszt@pelda.hu', password: 'nagyontitkos' });
  assert.ok(r.ok && r.token && r.token !== token);
});

t('token nélkül nincs adat', () => {
  assert.strictEqual(g.call({ action: 'monthly', month: '2027-01' }).error, 'AUTH');
  assert.strictEqual(g.call({ action: 'current', token: 'f'.repeat(64), userID: ownerID, date: '2027-01-01' }).error, 'AUTH');
});

let childID;
t('személy hozzáadása', () => {
  const r = g.call({ action: 'addPerson', token, name: 'Gyerek', birth: { ...birth, date: '2005-07-20', time: '08:10' } });
  assert.ok(r.ok, JSON.stringify(r));
  assert.strictEqual(r.persons.length, 2);
  childID = r.selectedID;
});

t('másik fiók nem látja az első fiók személyét', () => {
  const r2 = g.call({ action: 'register', name: 'Idegen', email: 'masik@pelda.hu', password: 'nagyontitkos2', birth });
  const r = g.call({ action: 'current', token: r2.token, userID: childID, date: '2027-01-01' });
  assert.strictEqual(r.error, 'FORBIDDEN');
  assert.strictEqual(g.call({ action: 'getPerson', token: r2.token, userID: childID }).error, 'FORBIDDEN');
  assert.strictEqual(g.call({ action: 'deletePerson', token: r2.token, userID: childID }).error, 'FORBIDDEN');
});

t('getPerson visszaadja a születési adatokat', () => {
  const r = g.call({ action: 'getPerson', token, userID: childID });
  assert.strictEqual(r.person.birthDate, '2005-07-20');
  assert.strictEqual(r.person.birthTime, '08:10');
});

t('aktuális hatás + következő változás', () => {
  const r = g.call({ action: 'current', token, userID: ownerID, date: '2027-01-08' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.strictEqual(r.items.length, 6);
  const nap = r.items[0];
  assert.strictEqual(nap.sign, 'Vízöntő');
  // Vízöntő: 2026-12-21-től kék, 2027-01-07-től világoszöld, 2027-01-20 sötétzöld
  assert.deepStrictEqual([nap.since, nap.color, nap.next.date, nap.next.color], ['2027-01-07', 1, '2027-01-20', 2]);
});

t('aktuális hatás az adatsor utolsó szakaszában: nincs következő', () => {
  const r = g.call({ action: 'current', token, userID: ownerID, date: '2027-12-31' });
  assert.ok(r.items.every(i => i.next === null));
});

t('aktuális hatás az adatsoron kívül: NO_DATA', () => {
  assert.strictEqual(g.call({ action: 'current', token, userID: ownerID, date: '2028-01-01' }).error, 'NO_DATA');
  assert.strictEqual(g.call({ action: 'current', token, userID: ownerID, date: '2021-06-01' }).error, 'NO_DATA');
});

t('havi: előző és következő változás + hónapon belüliek', () => {
  const r = g.call({ action: 'monthly', token, month: '2027-01' });
  const vizonto = r.rows.find(x => x.sign === 'Vízöntő');
  assert.deepStrictEqual(vizonto.prev, { date: '2026-12-21', color: 5 });
  assert.deepStrictEqual(vizonto.changes, [{ date: '2027-01-07', color: 1 }, { date: '2027-01-20', color: 2 }]);
  assert.deepStrictEqual(vizonto.next, { date: '2027-02-01', color: 1 });
  assert.strictEqual(r.rows.length, 12);
});

t('havi: utolsó hónap – nincs következő változás', () => {
  const r = g.call({ action: 'monthly', token, month: '2027-12' });
  assert.ok(r.rows.every(x => x.next === null));
});

t('havi: első hónap – a később induló jegyeknél nincs előző', () => {
  const r = g.call({ action: 'monthly', token, month: '2022-01' });
  assert.ok(r.ok);
  assert.strictEqual(r.rows.find(x => x.sign === 'Kos').prev, null);
  assert.strictEqual(r.rows.find(x => x.sign === 'Bak').changes[0].date, '2022-01-20');
});

t('havi: adatsoron kívül', () => {
  assert.strictEqual(g.call({ action: 'monthly', token, month: '2028-01' }).error, 'NO_DATA');
  assert.strictEqual(g.call({ action: 'monthly', token, month: '2027-13' }).error, 'VALIDATION');
});

t('éves 2027', () => {
  const r = g.call({ action: 'yearly', token, year: 2027 });
  const kos = r.rows.find(x => x.sign === 'Kos');
  assert.strictEqual(kos.startColor, 4); // barna (2026-12-25 óta)
  assert.deepStrictEqual(kos.changes.slice(0, 2), [['01-10', 5], ['01-20', 4]]);
  assert.strictEqual(r.coverTo, '2027-12-31');
  fs.writeFileSync(path.join(__dirname, 'yearly2027.json'), JSON.stringify(r));
  fs.writeFileSync(path.join(__dirname, 'yearly2026.json'), JSON.stringify(g.call({ action: 'yearly', token, year: 2026 })));
  fs.writeFileSync(path.join(__dirname, 'monthly2027-01.json'), JSON.stringify(g.call({ action: 'monthly', token, month: '2027-01' })));
  fs.writeFileSync(path.join(__dirname, 'current.json'), JSON.stringify(g.call({ action: 'current', token, userID: ownerID, date: '2027-01-08' })));
});

t('éves 2022: részleges lefedettség', () => {
  const r = g.call({ action: 'yearly', token, year: 2022 });
  assert.strictEqual(r.coverFrom, '2022-01-11');
  assert.strictEqual(r.rows.find(x => x.sign === 'Kos').startColor, null);
});

t('módosítás', () => {
  const r = g.call({ action: 'updatePerson', token, userID: childID, name: 'Gyerek2', birth: { ...birth, date: '2005-07-20', time: '20:10' } });
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(r.persons.find(p => p.id === childID && p.name === 'Gyerek2'));
});

t('tulajdonos nem törölhető, gyerek igen', () => {
  assert.strictEqual(g.call({ action: 'deletePerson', token, userID: ownerID }).error, 'FORBIDDEN');
  const r = g.call({ action: 'deletePerson', token, userID: childID });
  assert.ok(r.ok && r.persons.length === 1);
});

t('kijelentkezés után a token érvénytelen', () => {
  g.call({ action: 'logout', token });
  assert.strictEqual(g.call({ action: 'session', token }).error, 'AUTH');
});

t('régi nyílt jelszó belépéskor hash-re alakul', () => {
  const reg = active.sheets.user_registry.data, h = reg[0];
  const row = new Array(h.length).fill('');
  row[h.indexOf('UserID')] = 'ID-LEGACY'; row[h.indexOf('Név')] = 'Régi'; row[h.indexOf('Email')] = 'regi@pelda.hu';
  row[h.indexOf('userpass')] = 'FX'; row[h.indexOf('Nap')] = 'Kos'; row[h.indexOf('ASC')] = 'Bika';
  reg.push(row);
  const r = g.call({ action: 'login', email: 'regi@pelda.hu', password: 'FX' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(reg[reg.length - 1][h.indexOf('userpass')].startsWith('v1$'));
  const c = g.call({ action: 'current', token: r.token, userID: 'ID-LEGACY', date: '2027-03-01' });
  assert.strictEqual(c.items[0].sign, 'Kos');
});

t('belépési próbálkozások korlátja', () => {
  let last;
  for (let i = 0; i < 10; i++) last = g.call({ action: 'login', email: 'regi@pelda.hu', password: 'rossz' + i });
  assert.strictEqual(last.error, 'RATE_LIMIT');
});

t('forrás cache mérete', () => {
  const v = g.__cache.get('src:v2');
  assert.ok(v && v.length < 100000, 'méret: ' + (v && v.length));
  console.log('      cache méret:', v.length, 'bájt');
});

console.log(`\n${passed} teszt sikeres`);
if (g.__log.some(l => l.startsWith('ERR'))) console.log(g.__log.filter(l => l.startsWith('ERR')).join('\n'));
