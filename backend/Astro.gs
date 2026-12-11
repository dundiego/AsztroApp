/**
 * AsztroApp – Születési képlet (radix) számítása.
 *
 * Saját, külső szolgáltatástól független csillagászati számítás:
 *  - Nap: Meeus, "Astronomical Algorithms" 25. fejezet (pontosság ~0,01°)
 *  - Hold: Meeus 47. fejezet fő tagjai (pontosság ~0,05°)
 *  - Bolygók (Merkúr–Plútó): P. Schlyter pályaelemei + perturbációk (~1–2 ívperc)
 *  - Holdcsomópont, Lilith (közepes): Meeus
 *  - ASC, MC, Placidus házak (66° fölött Porphyrius tartalék)
 *
 * A születési adatok így nem hagyják el a Google szervert (adatvédelem),
 * és nincs napi kvóta / API-kulcs. A geokódoláshoz (település → koordináta,
 * időzóna) a nyilvános, ingyenes Open-Meteo Geocoding API-t használjuk.
 */

var ASTRO_ZODIACS = ["Kos", "Bika", "Ikrek", "Rák", "Oroszlán", "Szűz", "Mérleg", "Skorpió", "Nyilas", "Bak", "Vízöntő", "Halak"];

function astroNorm_(x) { x = x % 360; return x < 0 ? x + 360 : x; }
function astroRad_(x) { return x * Math.PI / 180; }
function astroDeg_(x) { return x * 180 / Math.PI; }
function astroSin_(x) { return Math.sin(astroRad_(x)); }
function astroCos_(x) { return Math.cos(astroRad_(x)); }
function astroTan_(x) { return Math.tan(astroRad_(x)); }
function astroAtan2_(y, x) { return astroNorm_(astroDeg_(Math.atan2(y, x))); }

/** Julián dátum UTC időpontból (Date objektum). */
function astroJulianDay_(dateUtc) {
  return dateUtc.getTime() / 86400000 + 2440587.5;
}

/** Ekliptika ferdesége (fok). */
function astroObliquity_(jd) {
  var T = (jd - 2451545.0) / 36525;
  return 23.439291111 - 0.0130041667 * T - 1.6389e-7 * T * T + 5.0361e-7 * T * T * T;
}

/** Nutáció hosszban (fok) – a két fő tag. */
function astroNutationLon_(jd) {
  var T = (jd - 2451545.0) / 36525;
  var omega = 125.04452 - 1934.136261 * T;
  var L = 280.4665 + 36000.7698 * T;
  var Lm = 218.3165 + 481267.8813 * T;
  return (-17.20 * astroSin_(omega) - 1.32 * astroSin_(2 * L) - 0.23 * astroSin_(2 * Lm) + 0.21 * astroSin_(2 * omega)) / 3600;
}

/** Nap látszó ekliptikai hosszúsága (Meeus 25). */
function astroSun_(jd) {
  var T = (jd - 2451545.0) / 36525;
  var L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
  var M = 357.52911 + 35999.05029 * T - 0.0001537 * T * T;
  var C = (1.914602 - 0.004817 * T - 0.000014 * T * T) * astroSin_(M)
        + (0.019993 - 0.000101 * T) * astroSin_(2 * M)
        + 0.000289 * astroSin_(3 * M);
  var trueLon = L0 + C;
  var omega = 125.04 - 1934.136 * T;
  return astroNorm_(trueLon - 0.00569 - 0.00478 * astroSin_(omega));
}

/** Hold ekliptikai hosszúsága (Meeus 47, fő tagok). */
function astroMoon_(jd) {
  var T = (jd - 2451545.0) / 36525;
  var Lp = 218.3164477 + 481267.88123421 * T - 0.0015786 * T * T + T * T * T / 538841;
  var D = 297.8501921 + 445267.1114034 * T - 0.0018819 * T * T + T * T * T / 545868;
  var M = 357.5291092 + 35999.0502909 * T - 0.0001536 * T * T;
  var Mp = 134.9633964 + 477198.8675055 * T + 0.0087414 * T * T + T * T * T / 69699;
  var F = 93.2720950 + 483202.0175233 * T - 0.0036539 * T * T;
  var E = 1 - 0.002516 * T - 0.0000074 * T * T;
  var A1 = 119.75 + 131.849 * T, A2 = 53.09 + 479264.290 * T;
  // [D, M, M', F, együttható (1e-6 fok)]
  var terms = [
    [0,0,1,0,6288774],[2,0,-1,0,1274027],[2,0,0,0,658314],[0,0,2,0,213618],[0,1,0,0,-185116],
    [0,0,0,2,-114332],[2,0,-2,0,58793],[2,-1,-1,0,57066],[2,0,1,0,53322],[2,-1,0,0,45758],
    [0,1,-1,0,-40923],[1,0,0,0,-34720],[0,1,1,0,-30383],[2,0,0,-2,15327],[0,0,1,2,-12528],
    [0,0,1,-2,10980],[4,0,-1,0,10675],[0,0,3,0,10034],[4,0,-2,0,8548],[2,1,-1,0,-7888],
    [2,1,0,0,-6766],[1,0,-1,0,-5163],[1,1,0,0,4987],[2,-1,1,0,4036],[2,0,2,0,3994],
    [4,0,0,0,3861],[2,0,-3,0,3665],[0,1,-2,0,-2689],[2,0,-1,2,-2602],[2,-1,-2,0,2390],
    [1,0,1,0,-2348],[2,-2,0,0,2236],[0,1,2,0,-2120],[0,2,0,0,-2069],[2,-2,-1,0,2048],
    [2,0,1,-2,-1773],[2,0,0,2,-1595],[4,-1,-1,0,1215],[0,0,2,2,-1110],[3,0,-1,0,-892],
    [2,1,1,0,-810],[4,-1,-2,0,759],[0,2,-1,0,-713],[2,2,-1,0,-700],[2,1,-2,0,691],
    [2,-1,0,-2,596],[4,0,1,0,549],[0,0,4,0,537],[4,-1,0,0,520],[1,0,-2,0,-487]
  ];
  var sum = 0;
  for (var i = 0; i < terms.length; i++) {
    var t = terms[i];
    var arg = t[0] * D + t[1] * M + t[2] * Mp + t[3] * F;
    var coef = t[4];
    if (Math.abs(t[1]) === 1) coef *= E;
    else if (Math.abs(t[1]) === 2) coef *= E * E;
    sum += coef * astroSin_(arg);
  }
  sum += 3958 * astroSin_(A1) + 1962 * astroSin_(Lp - F) + 318 * astroSin_(A2);
  return astroNorm_(Lp + sum / 1e6 + astroNutationLon_(jd));
}

/** Kepler-egyenlet megoldása (fokban). */
function astroKepler_(M, e) {
  var E = M + astroDeg_(e * astroSin_(M) * (1 + e * astroCos_(M)));
  for (var i = 0; i < 20; i++) {
    var dE = (E - astroDeg_(e * astroSin_(E)) - M) / (1 - e * astroCos_(E));
    E -= dE;
    if (Math.abs(dE) < 1e-7) break;
  }
  return E;
}

/** Heliocentrikus ekliptikai derékszögű koordináták Schlyter pályaelemeiből. */
function astroHelio_(el) {
  var E = astroKepler_(el.M, el.e);
  var xv = el.a * (astroCos_(E) - el.e);
  var yv = el.a * Math.sqrt(1 - el.e * el.e) * astroSin_(E);
  var v = astroAtan2_(yv, xv);
  var r = Math.sqrt(xv * xv + yv * yv);
  var lonOrb = v + el.w;
  var x = r * (astroCos_(el.N) * astroCos_(lonOrb) - astroSin_(el.N) * astroSin_(lonOrb) * astroCos_(el.i));
  var y = r * (astroSin_(el.N) * astroCos_(lonOrb) + astroCos_(el.N) * astroSin_(lonOrb) * astroCos_(el.i));
  var z = r * astroSin_(lonOrb) * astroSin_(el.i);
  return { x: x, y: y, z: z, r: r };
}

/** Schlyter-féle pályaelemek, d = napok 1999.12.31 0h UT óta. */
function astroElements_(name, d) {
  switch (name) {
    case "sun":     return { N: 0, i: 0, w: 282.9404 + 4.70935e-5 * d, a: 1.0, e: 0.016709 - 1.151e-9 * d, M: 356.0470 + 0.9856002585 * d };
    case "mercury": return { N: 48.3313 + 3.24587e-5 * d, i: 7.0047 + 5.0e-8 * d, w: 29.1241 + 1.01444e-5 * d, a: 0.387098, e: 0.205635 + 5.59e-10 * d, M: 168.6562 + 4.0923344368 * d };
    case "venus":   return { N: 76.6799 + 2.46590e-5 * d, i: 3.3946 + 2.75e-8 * d, w: 54.8910 + 1.38374e-5 * d, a: 0.723330, e: 0.006773 - 1.302e-9 * d, M: 48.0052 + 1.6021302244 * d };
    case "mars":    return { N: 49.5574 + 2.11081e-5 * d, i: 1.8497 - 1.78e-8 * d, w: 286.5016 + 2.92961e-5 * d, a: 1.523688, e: 0.093405 + 2.516e-9 * d, M: 18.6021 + 0.5240207766 * d };
    case "jupiter": return { N: 100.4542 + 2.76854e-5 * d, i: 1.3030 - 1.557e-7 * d, w: 273.8777 + 1.64505e-5 * d, a: 5.20256, e: 0.048498 + 4.469e-9 * d, M: 19.8950 + 0.0830853001 * d };
    case "saturn":  return { N: 113.6634 + 2.38980e-5 * d, i: 2.4886 - 1.081e-7 * d, w: 339.3939 + 2.97661e-5 * d, a: 9.55475, e: 0.055546 - 9.499e-9 * d, M: 316.9670 + 0.0334442282 * d };
    case "uranus":  return { N: 74.0005 + 1.3978e-5 * d, i: 0.7733 + 1.9e-8 * d, w: 96.6612 + 3.0565e-5 * d, a: 19.18171 - 1.55e-8 * d, e: 0.047318 + 7.45e-9 * d, M: 142.5905 + 0.011725806 * d };
    case "neptune": return { N: 131.7806 + 3.0173e-5 * d, i: 1.7700 - 2.55e-7 * d, w: 272.8461 - 6.027e-6 * d, a: 30.05826 + 3.313e-8 * d, e: 0.008606 + 2.15e-9 * d, M: 260.2471 + 0.005995147 * d };
  }
  return null;
}

/** Bolygó geocentrikus ekliptikai hosszúsága (fok), dátumra vonatkoztatott ekvinokcium. */
function astroPlanet_(name, jd) {
  var d = jd - 2451543.5;
  var sun = astroHelio_(astroElements_("sun", d)); // a Nap geocentrikus helyzete = -Föld
  var p;
  if (name === "pluto") {
    var S = 50.03 + 0.033459652 * d, P = 238.95 + 0.003968789 * d;
    var lon = 238.9508 + 0.00400703 * d
      - 19.799 * astroSin_(P) + 19.848 * astroCos_(P)
      + 0.897 * astroSin_(2 * P) - 4.956 * astroCos_(2 * P)
      + 0.610 * astroSin_(3 * P) + 1.211 * astroCos_(3 * P)
      - 0.341 * astroSin_(4 * P) - 0.190 * astroCos_(4 * P)
      + 0.128 * astroSin_(5 * P) - 0.034 * astroCos_(5 * P)
      - 0.038 * astroSin_(6 * P) + 0.031 * astroCos_(6 * P)
      + 0.020 * astroSin_(S - P) - 0.010 * astroCos_(S - P);
    var lat = -3.9082 - 5.453 * astroSin_(P) - 14.975 * astroCos_(P)
      + 3.527 * astroSin_(2 * P) + 1.673 * astroCos_(2 * P)
      - 1.051 * astroSin_(3 * P) + 0.328 * astroCos_(3 * P)
      + 0.179 * astroSin_(4 * P) - 0.292 * astroCos_(4 * P)
      + 0.019 * astroSin_(5 * P) + 0.100 * astroCos_(5 * P)
      - 0.031 * astroSin_(6 * P) - 0.026 * astroCos_(6 * P)
      + 0.011 * astroCos_(S - P);
    var r = 40.72 + 6.68 * astroSin_(P) + 6.90 * astroCos_(P)
      - 1.18 * astroSin_(2 * P) - 0.03 * astroCos_(2 * P)
      + 0.15 * astroSin_(3 * P) - 0.14 * astroCos_(3 * P);
    // (A Schlyter-sor a dátum ekvinokciumára ad hosszúságot – Swiss Ephemerisszel ellenőrizve.)
    p = { x: r * astroCos_(lon) * astroCos_(lat), y: r * astroSin_(lon) * astroCos_(lat), z: r * astroSin_(lat) };
  } else {
    var el = astroElements_(name, d);
    p = astroHelio_(el);
    if (name === "jupiter" || name === "saturn" || name === "uranus") {
      var Mj = astroElements_("jupiter", d).M, Ms = astroElements_("saturn", d).M, Mu = astroElements_("uranus", d).M;
      var hl = astroAtan2_(p.y, p.x), hb = astroDeg_(Math.atan2(p.z, Math.sqrt(p.x * p.x + p.y * p.y)));
      var rr = Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z);
      if (name === "jupiter") {
        hl += -0.332 * astroSin_(2 * Mj - 5 * Ms - 67.6) - 0.056 * astroSin_(2 * Mj - 2 * Ms + 21)
            + 0.042 * astroSin_(3 * Mj - 5 * Ms + 21) - 0.036 * astroSin_(Mj - 2 * Ms)
            + 0.022 * astroCos_(Mj - Ms) + 0.023 * astroSin_(2 * Mj - 3 * Ms + 52)
            - 0.016 * astroSin_(Mj - 5 * Ms - 69);
      } else if (name === "saturn") {
        hl += 0.812 * astroSin_(2 * Mj - 5 * Ms - 67.6) - 0.229 * astroCos_(2 * Mj - 4 * Ms - 2)
            + 0.119 * astroSin_(Mj - 2 * Ms - 3) + 0.046 * astroSin_(2 * Mj - 6 * Ms - 69)
            + 0.014 * astroSin_(Mj - 3 * Ms + 32);
        hb += -0.020 * astroCos_(2 * Mj - 4 * Ms - 2) + 0.018 * astroSin_(2 * Mj - 6 * Ms - 49);
      } else {
        hl += 0.040 * astroSin_(Ms - 2 * Mu + 6) + 0.035 * astroSin_(Ms - 3 * Mu + 33) - 0.015 * astroSin_(Mj - Mu + 20);
      }
      p = { x: rr * astroCos_(hl) * astroCos_(hb), y: rr * astroSin_(hl) * astroCos_(hb), z: rr * astroSin_(hb) };
    }
  }
  var gx = p.x + sun.x, gy = p.y + sun.y;
  return astroAtan2_(gy, gx);
}

/** Közepes felszálló holdcsomópont (Meeus 47.7). */
function astroMeanNode_(jd) {
  var T = (jd - 2451545.0) / 36525;
  return astroNorm_(125.0445479 - 1934.1362891 * T + 0.0020754 * T * T + T * T * T / 467441);
}

/** Közepes Lilith (holdpálya közepes apogeuma). */
function astroMeanLilith_(jd) {
  var T = (jd - 2451545.0) / 36525;
  var perigee = 83.3532465 + 4069.0137287 * T - 0.0103200 * T * T - T * T * T / 80053;
  return astroNorm_(perigee + 180);
}

/** Greenwichi közepes csillagidő fokban (Meeus 12.4). */
function astroGmst_(jd) {
  var T = (jd - 2451545.0) / 36525;
  return astroNorm_(280.46061837 + 360.98564736629 * (jd - 2451545.0) + 0.000387933 * T * T - T * T * T / 38710000);
}

/** ASC, MC és házcsúcsok (Placidus, tartalék: Porphyrius). */
function astroHouses_(jd, lat, lng) {
  var eps = astroObliquity_(jd);
  var ramc = astroNorm_(astroGmst_(jd) + astroNutationLon_(jd) * astroCos_(eps) + lng);
  var mc = astroAtan2_(astroSin_(ramc), astroCos_(ramc) * astroCos_(eps));
  var asc = astroAtan2_(astroCos_(ramc), -(astroSin_(ramc) * astroCos_(eps) + astroTan_(lat) * astroSin_(eps)));
  var cusps = new Array(13);
  cusps[1] = asc; cusps[10] = mc; cusps[4] = astroNorm_(mc + 180); cusps[7] = astroNorm_(asc + 180);
  var system = "Placidus";

  // Placidus: iteráció a félnapi ív hányadaira
  var placidus = function (offsetDeg, fraction, above) {
    var ra = astroNorm_(ramc + offsetDeg);
    for (var k = 0; k < 50; k++) {
      var lon = astroAtan2_(astroSin_(ra), astroCos_(ra) * astroCos_(eps));
      var dec = astroDeg_(Math.asin(astroSin_(eps) * astroSin_(lon)));
      var x = astroTan_(lat) * astroTan_(dec);
      if (Math.abs(x) > 1) return null;
      var ad = astroDeg_(Math.asin(x)); // aszcenzionális differencia (SDA = 90 + ad)
      var newRa = above ? astroNorm_(ramc + fraction * (90 + ad)) : astroNorm_(ramc + 180 - fraction * (90 - ad));
      var diff = Math.abs(((newRa - ra + 540) % 360) - 180);
      ra = newRa;
      if (diff < 1e-6) break;
    }
    return astroAtan2_(astroSin_(ra), astroCos_(ra) * astroCos_(eps));
  };

  var c11 = placidus(30, 1 / 3, true), c12 = placidus(60, 2 / 3, true);
  var c2 = placidus(120, 2 / 3, false), c3 = placidus(150, 1 / 3, false);
  if (Math.abs(lat) < 66 && c11 !== null && c12 !== null && c2 !== null && c3 !== null) {
    cusps[11] = c11; cusps[12] = c12; cusps[2] = c2; cusps[3] = c3;
  } else {
    system = "Porphyrius";
    var q1 = astroNorm_(asc - mc), q2 = astroNorm_(cusps[4] - asc);
    cusps[11] = astroNorm_(mc + q1 / 3); cusps[12] = astroNorm_(mc + 2 * q1 / 3);
    cusps[2] = astroNorm_(asc + q2 / 3); cusps[3] = astroNorm_(asc + 2 * q2 / 3);
  }
  cusps[5] = astroNorm_(cusps[11] + 180); cusps[6] = astroNorm_(cusps[12] + 180);
  cusps[8] = astroNorm_(cusps[2] + 180); cusps[9] = astroNorm_(cusps[3] + 180);
  return { asc: asc, mc: mc, cusps: cusps.slice(1), system: system };
}

function astroSignOf_(lon) { return ASTRO_ZODIACS[Math.floor(astroNorm_(lon) / 30)]; }

/**
 * Teljes radix számítás.
 * @param {Date} dateUtc születés pillanata UTC-ben
 * @param {number} lat földrajzi szélesség (+É)
 * @param {number} lng földrajzi hosszúság (+K)
 */
function computeRadix(dateUtc, lat, lng) {
  var jd = astroJulianDay_(dateUtc);
  var nut = astroNutationLon_(jd);
  var points = {
    nap: astroSun_(jd),
    hold: astroMoon_(jd),
    merkur: astroNorm_(astroPlanet_("mercury", jd) + nut),
    venusz: astroNorm_(astroPlanet_("venus", jd) + nut),
    mars: astroNorm_(astroPlanet_("mars", jd) + nut),
    jupiter: astroNorm_(astroPlanet_("jupiter", jd) + nut),
    szaturnusz: astroNorm_(astroPlanet_("saturn", jd) + nut),
    uranusz: astroNorm_(astroPlanet_("uranus", jd) + nut),
    neptunusz: astroNorm_(astroPlanet_("neptune", jd) + nut),
    pluto: astroNorm_(astroPlanet_("pluto", jd) + nut),
    eszaki_holdcsomopont: astroMeanNode_(jd),
    lilith: astroMeanLilith_(jd)
  };
  points.deli_holdcsomopont = astroNorm_(points.eszaki_holdcsomopont + 180);
  var h = astroHouses_(jd, lat, lng);
  points.asc = h.asc;
  points.mc = h.mc;
  var out = { points: {}, houses: [], houseSystem: h.system };
  for (var k in points) {
    out.points[k] = { lon: Math.round(points[k] * 1000) / 1000, sign: astroSignOf_(points[k]), deg: Math.round((astroNorm_(points[k]) % 30) * 100) / 100 };
  }
  for (var i = 0; i < 12; i++) {
    out.houses.push({ lon: Math.round(h.cusps[i] * 1000) / 1000, sign: astroSignOf_(h.cusps[i]) });
  }
  return out;
}
