// Helyi tesztszerver: statikus fájlok + /api → a valódi backend kód (GAS-utánzattal)
const http = require('http'), fs = require('fs'), path = require('path');
const { Sheet, SS, makeContext } = require('./gas_mock');
const root = path.join(__dirname, '..');
const src = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).values;
const header = ["UserID","Név","Email","Regisztráció Időpontja","Születési Dátum","Születési Idő","Település","Szélességi fok (lat)","Hosszúsági fok (lng)","Időzóna","ASC","MC","Nap","Hold","Merkúr","Vénusz","Mars","Jupiter","Szaturnusz","Uránusz","Neptunusz","Plútó","Kiron","Északi_Holdcsomópont","Déli_Holdcsomópont","Eris","Lilith","Ház_1","Ház_2","Ház_3","Ház_4","Ház_5","Ház_6","Ház_7","Ház_8","Ház_9","Ház_10","Ház_11","Ház_12","Radix_JSON","user_defaultParent","userpass","DeviceID","last active"];
const active = new SS({ adat_forras: new Sheet('adat_forras', src), user_registry: new Sheet('user_registry', [header]), lekerdezesek: new Sheet('lekerdezesek', [["Időbélyeg"]]) });
const g = makeContext({ active, data: new SS({ adat_forras: new Sheet('adat_forras', src) }), files: ['Astro.gs', 'Code.gs'].map(f => path.join(root, 'backend', f)) });
g.setup();
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
http.createServer((req, res) => {
  if (req.url === '/api' && req.method === 'POST') {
    let b = ''; req.on('data', c => b += c); req.on('end', () => {
      const out = g.doPost({ postData: { contents: b } }).body;
      setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(out); }, 150);
    }); return;
  }
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  if (p === '/config.js') { res.writeHead(200, { 'Content-Type': types['.js'] }); return res.end('window.ASZTRO_CONFIG={API_URL:"/api"};'); }
  const f = path.join(root, p);
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  let body = fs.readFileSync(f);
  if (p === '/index.html') body = body.toString().replace(/connect-src [^;]+;/, "connect-src 'self';");
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); res.end(body);
}).listen(5178, () => console.log('http://localhost:5178'));
