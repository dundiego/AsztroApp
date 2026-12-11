// Az éves rács összevetése a HN_tábla „Tábla” lapjával (2027)
require('../logic.js');
const L = globalThis.AsztroLogic;
const tabla = require('./tabla.json');
const year = Number(process.argv[2] || 2027);
const resp = require(`./yearly${year}.json`);
const grid = L.buildYearGrid(resp);
let ok = 0, bad = 0;
for (const row of grid) {
  const ref = tabla[year][row.sign];
  row.cells.forEach((c, i) => {
    const mine = [c.days.map(d => d.day).join(', '), L.colorInfo(c.color).name];
    const exp = ref[i];
    if (mine[0] === exp[0] && mine[1] === exp[1]) ok++;
    else { bad++; if (bad <= 15) console.log(row.sign, L.MONTHS[c.month - 1], 'Q' + (c.q + 1), 'saját:', mine, 'minta:', exp); }
  });
}
console.log(`${year}: egyező cellák ${ok}, eltérő ${bad}`);
process.exitCode = bad ? 1 : 0;
