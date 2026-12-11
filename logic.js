/* AsztroApp – megjelenítéstől független logika (Node alatt is tesztelhető). */
(function (root) {
  "use strict";

  var ZODIACS = ["Kos", "Bika", "Ikrek", "Rák", "Oroszlán", "Szűz", "Mérleg", "Skorpió", "Nyilas", "Bak", "Vízöntő", "Halak"];
  var MONTHS = ["január", "február", "március", "április", "május", "június", "július", "augusztus", "szeptember", "október", "november", "december"];

  // A backend színkódjai (adat_forras E oszlop) és a megjelenített színek.
  // A HN_tábla „Színek” lapján lévő árnyalatok mind erre a 6 alapszínre képződnek le
  // (pl. narancssárga/sötét narancssárga → barna, olívazöld → sötétzöld).
  var COLORS = {
    1: { name: "világoszöld", hex: "#9CE159" },
    2: { name: "sötétzöld", hex: "#7AAE3E" },
    3: { name: "sárga", hex: "#FCE062" },
    4: { name: "barna", hex: "#543F15" },
    5: { name: "kék", hex: "#52AAD9" },
    6: { name: "piros", hex: "#FF121F" }
  };

  var POINTS = {
    nap: "Nap", asc: "Aszcendens", hold: "Hold", merkur: "Merkúr", venusz: "Vénusz", mars: "Mars"
  };

  // Az éves naptár hónaponként 4 cellája (a HN_tábla mintája alapján):
  // 1–6., 7–14., 15–21., 22.–hónap vége
  var QUARTERS = [[1, 6], [7, 14], [15, 21], [22, 31]];

  function pad2(n) { return ("0" + n).slice(-2); }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

  function colorInfo(code) {
    return COLORS[code] || { name: "nincs adat", hex: null };
  }

  /** Olvasható szövegszín a háttérhez (WCAG relatív fényesség alapján). */
  function textOn(hex) {
    if (!hex) return "inherit";
    var c = [1, 3, 5].map(function (i) {
      var v = parseInt(hex.substr(i, 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    var L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return (L + 0.05) / 0.05 > 1.05 / (L + 0.05) ? "#111111" : "#FFFFFF";
  }

  /** "2027-01-20" → "2027. január 20." */
  function fmtDate(iso) {
    if (!iso) return "";
    var p = iso.split("-");
    return Number(p[0]) + ". " + MONTHS[Number(p[1]) - 1] + " " + Number(p[2]) + ".";
  }

  /** "2027-01-20" → "január 20." */
  function fmtDayMonth(iso) {
    var p = iso.split("-");
    return MONTHS[Number(p[1]) - 1] + " " + Number(p[2]) + ".";
  }

  function todayIso(d) {
    d = d || new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  /**
   * Éves naptár rácsa a backend `yearly` válaszából.
   * Visszaad: [{ sign, cells: [{ month, q, from, to, color, days:[{day,color}], covered }] (48 db) }]
   * - color: a negyed végén érvényes szín (ha volt változás, a legutolsóé)
   * - days: a negyedbe eső változások napjai
   * - covered: a cella teljesen az adatsoron kívül esik-e (false → szürke)
   */
  function buildYearGrid(resp) {
    var y = resp.year;
    return resp.rows.map(function (row) {
      // 1) változások besorolása a hónap 4 cellájába
      var buckets = [];
      for (var m = 1; m <= 12; m++) for (var q = 0; q < 4; q++) buckets.push([]);
      row.changes.forEach(function (c) {
        var cm = Number(c[0].slice(0, 2)), cd = Number(c[0].slice(3, 5));
        var q = 3;
        for (var k = 0; k < 4; k++) if (cd <= QUARTERS[k][1]) { q = k; break; }
        buckets[(cm - 1) * 4 + q].push({ day: cd, color: c[1] });
      });
      // 2) ütközés: ha egy cellába több változás esik, az egyiket a hónapon belüli
      //    szomszédos üres cellába toljuk – oda, amelyiknek a napjaihoz közelebb esik
      //    (a minta-táblázat ugyanígy jár el)
      for (var mi = 0; mi < 12; mi++) {
        for (var q2 = 0; q2 < 4; q2++) {
          var b = buckets[mi * 4 + q2];
          while (b.length > 1) {
            var fwd = q2 < 3 && buckets[mi * 4 + q2 + 1].length === 0 ? QUARTERS[q2 + 1][0] - b[b.length - 1].day : Infinity;
            var back = q2 > 0 && buckets[mi * 4 + q2 - 1].length === 0 ? b[0].day - QUARTERS[q2 - 1][1] : Infinity;
            if (fwd === Infinity && back === Infinity) break;
            if (fwd <= back) buckets[mi * 4 + q2 + 1].push(b.pop());
            else buckets[mi * 4 + q2 - 1].push(b.shift());
          }
        }
      }
      // 3) cellák színe: a cellában lévő utolsó változás, különben az előző szín öröklődik
      var color = row.startColor;
      var cells = [];
      for (var m2 = 1; m2 <= 12; m2++) {
        var dim = daysInMonth(y, m2);
        for (var q3 = 0; q3 < 4; q3++) {
          var from = QUARTERS[q3][0], to = Math.min(QUARTERS[q3][1], dim);
          var fromIso = y + "-" + pad2(m2) + "-" + pad2(from), toIso = y + "-" + pad2(m2) + "-" + pad2(to);
          var days = buckets[(m2 - 1) * 4 + q3];
          if (days.length) color = days[days.length - 1].color;
          var covered = !(toIso < resp.coverFrom || fromIso > resp.coverTo);
          cells.push({ month: m2, q: q3, from: from, to: to, color: covered ? color : null, days: days, covered: covered });
        }
      }
      return { sign: row.sign, cells: cells };
    });
  }

  /** Az éves nézet lista-változata: jegyenként a változások időrendben. */
  function yearList(resp) {
    return resp.rows.map(function (row) {
      var items = [];
      if (row.startColor) items.push({ iso: resp.year + "-01-01", color: row.startColor, start: true });
      row.changes.forEach(function (c) { items.push({ iso: resp.year + "-" + c[0], color: c[1], start: false }); });
      return { sign: row.sign, items: items };
    });
  }

  /** A hónap eleji állapot a havi válasz egy sorából. */
  function monthStartState(row, month) {
    if (row.changes.length && row.changes[0].date === month + "-01") return row.changes[0];
    return row.prev;
  }

  /** A kiválasztott személy pontjai jegyenként (kiemeléshez). */
  function pointsBySign(person) {
    var out = {};
    if (!person) return out;
    Object.keys(POINTS).forEach(function (p) {
      var s = person.signs && person.signs[p];
      if (s) (out[s] = out[s] || []).push(POINTS[p]);
    });
    return out;
  }

  root.AsztroLogic = {
    ZODIACS: ZODIACS, MONTHS: MONTHS, COLORS: COLORS, POINTS: POINTS, QUARTERS: QUARTERS,
    colorInfo: colorInfo, textOn: textOn, fmtDate: fmtDate, fmtDayMonth: fmtDayMonth, todayIso: todayIso,
    buildYearGrid: buildYearGrid, yearList: yearList, monthStartState: monthStartState, pointsBySign: pointsBySign,
    daysInMonth: daysInMonth, pad2: pad2
  };
})(typeof window !== "undefined" ? window : globalThis);
