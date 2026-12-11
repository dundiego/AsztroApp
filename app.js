/* AsztroApp v6 – PWA frontend.
 * Akadálymentesség (VoiceOver): minden szín mellett kiírt színnév, valódi címsorok,
 * nézetváltáskor fókusz a címsorra, állapotüzenetek élő régióban, hibák role="alert"-tel.
 * Biztonság: a felhasználói adatok csak textContent-tel kerülnek a DOM-ba (nincs innerHTML).
 */
(function () {
  "use strict";

  var L = window.AsztroLogic;
  var API = window.ASZTRO_CONFIG.API_URL;
  var TOKEN_KEY = "asztro_token";
  var DEVICE_KEY = "asztro_deviceID";

  var state = {
    token: localStorage.getItem(TOKEN_KEY),
    persons: [],
    selectedID: null,
    dataStart: null,
    dataEnd: null,
    formMode: null,          // "register" | "add" | "edit"
    editID: null,
    yearlyResp: null,
    lastView: null
  };

  var deviceID = localStorage.getItem(DEVICE_KEY);
  if (!deviceID) {
    deviceID = "DEV-" + Array.from(crypto.getRandomValues(new Uint8Array(6)), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("").toUpperCase();
    localStorage.setItem(DEVICE_KEY, deviceID);
  }

  // ------------------------------------------------------------------ segédek
  function $(id) { return document.getElementById(id); }

  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (attrs[k] == null || attrs[k] === false) continue;
      if (k === "text") el.textContent = attrs[k];
      else if (k === "class") el.className = attrs[k];
      else if (k === "style") for (var s in attrs[k]) el.style.setProperty(s, attrs[k][s]);
      else el.setAttribute(k, attrs[k]);
    }
    function add(c) {
      if (c == null || c === false) return;
      if (Array.isArray(c)) c.forEach(add);
      else el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    for (var i = 2; i < arguments.length; i++) add(arguments[i]);
    return el;
  }

  function announce(msg) {
    var el = $("sr-status");
    el.textContent = "";
    setTimeout(function () { el.textContent = msg; }, 60);
  }

  function alertMsg(msg) {
    var el = $("sr-alert");
    el.textContent = "";
    setTimeout(function () { el.textContent = msg; }, 60);
  }

  /** Színjelölő: szín + mindig kiírt színnév. */
  function swatch(code, prefix) {
    var c = L.colorInfo(code);
    if (!c.hex) return h("span", { class: "swatch swatch-none", text: (prefix || "") + "nincs adat" });
    return h("span", { class: "swatch", style: { background: c.hex, color: L.textOn(c.hex) }, text: (prefix || "") + c.name });
  }

  function selectedPerson() {
    for (var i = 0; i < state.persons.length; i++) if (state.persons[i].id === state.selectedID) return state.persons[i];
    return state.persons[0] || null;
  }

  function setBusy(form, busy) {
    var btns = form ? form.querySelectorAll("button") : [];
    Array.prototype.forEach.call(btns, function (b) { b.disabled = busy; });
  }

  // ------------------------------------------------------------------ API
  function api(action, payload) {
    var body = Object.assign({ action: action }, payload || {});
    if (state.token && body.token === undefined) body.token = state.token;
    return fetch(API, { method: "POST", body: JSON.stringify(body), redirect: "follow", credentials: "omit", cache: "no-store" })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .catch(function () {
        return { ok: false, error: "NETWORK", message: navigator.onLine === false ? "Nincs internetkapcsolat. Ellenőrizd a hálózatot, majd próbáld újra." : "A szerver nem érhető el. Próbáld újra később." };
      })
      .then(function (res) {
        if (!res.ok && res.error === "AUTH" && action !== "login") {
          clearSession();
          showView("login");
          alertMsg(res.message || "Kérlek, jelentkezz be újra.");
        }
        return res;
      });
  }

  function clearSession() {
    state.token = null;
    localStorage.removeItem(TOKEN_KEY);
    state.persons = [];
  }

  function applyBootstrap(res) {
    if (res.token) { state.token = res.token; localStorage.setItem(TOKEN_KEY, res.token); }
    state.persons = res.persons || [];
    state.dataStart = res.dataStart;
    state.dataEnd = res.dataEnd;
    var wanted = res.selectedID || state.selectedID || res.defaultID;
    state.selectedID = state.persons.some(function (p) { return p.id === wanted; }) ? wanted : (state.persons[0] && state.persons[0].id);
    renderPersonSelect();
    setupRanges();
  }

  // ------------------------------------------------------------------ nézetek
  var VIEWS = { loading: "view-loading", login: "view-login", person: "view-person", app: "view-app" };

  function showView(name) {
    Object.keys(VIEWS).forEach(function (k) { $(VIEWS[k]).hidden = k !== name; });
    var inApp = name === "app";
    $("app-header").hidden = !inApp;
    $("tab-bar").hidden = !inApp;
    state.lastView = name;
    if (name === "login") focusHeading("login-title");
    if (name === "person") focusHeading("person-title");
  }

  function focusHeading(id) {
    var el = $(id);
    if (!el) return;
    window.scrollTo(0, 0);
    setTimeout(function () { el.focus(); }, 50);
  }

  // Fülek (WAI-ARIA tab minta, nyílbillentyűkkel is)
  var TABS = ["current", "monthly", "yearly", "profile"];
  var TAB_HEADINGS = { current: "current-title", monthly: "monthly-title", yearly: "yearly-title", profile: "profile-title" };

  function switchTab(name, opts) {
    TABS.forEach(function (t) {
      var on = t === name;
      $("tab-" + t).setAttribute("aria-selected", on ? "true" : "false");
      $("tab-" + t).tabIndex = on ? 0 : -1;
      $("panel-" + t).hidden = !on;
    });
    localStorage.setItem("asztro_tab", name);
    if (name === "profile") renderProfile();
    if (!opts || opts.focus !== false) focusHeading(TAB_HEADINGS[name]);
  }

  // ------------------------------------------------------------------ személyválasztó
  function renderPersonSelect() {
    var sel = $("person-select");
    sel.textContent = "";
    state.persons.forEach(function (p) {
      sel.appendChild(h("option", { value: p.id, text: p.name }));
    });
    if (state.selectedID) sel.value = state.selectedID;
  }

  function setupRanges() {
    var today = L.todayIso();
    var start = state.dataStart || today, end = state.dataEnd || today;
    var cd = $("current-date");
    cd.min = start; cd.max = end;
    if (!cd.value) cd.value = today < start ? start : today > end ? end : today;

    var y0 = Number(start.slice(0, 4)), y1 = Number(end.slice(0, 4));
    var thisYear = Number(today.slice(0, 4)), thisMonth = Number(today.slice(5, 7));
    [["monthly-year", false], ["yearly-year", true]].forEach(function (cfg) {
      var sel = $(cfg[0]), keep = sel.value;
      sel.textContent = "";
      for (var y = y0; y <= y1; y++) sel.appendChild(h("option", { value: String(y), text: String(y) }));
      sel.value = keep && Number(keep) >= y0 && Number(keep) <= y1 ? keep : String(Math.min(Math.max(thisYear, y0), y1));
    });
    var ms = $("monthly-month");
    if (!ms.options.length) {
      L.MONTHS.forEach(function (m, i) { ms.appendChild(h("option", { value: L.pad2(i + 1), text: m })); });
      ms.value = L.pad2(thisMonth);
    }
  }

  // ------------------------------------------------------------------ 1. aktuális hatás
  function runCurrent(focusResult) {
    var p = selectedPerson();
    var out = $("current-result");
    if (!p) { out.textContent = ""; return; }
    var date = $("current-date").value;
    if (!date) { alertMsg("Válassz dátumot."); $("current-date").focus(); return; }
    setBusy($("current-form"), true);
    out.setAttribute("aria-busy", "true");
    announce("Lekérdezés folyamatban.");
    api("current", { userID: p.id, date: date }).then(function (res) {
      setBusy($("current-form"), false);
      out.removeAttribute("aria-busy");
      out.textContent = "";
      if (!res.ok) { showError(out, res.message); return; }
      var heading = h("h2", { tabindex: "-1", text: res.person.name + " – " + L.fmtDate(res.date) });
      var list = h("ul", { class: "point-list" });
      res.items.forEach(function (it) {
        var label = L.POINTS[it.point];
        var c = L.colorInfo(it.color);
        var li = h("li", { class: "point", style: { "--point-color": c.hex || "transparent" } },
          h("div", { class: "point-head" },
            h("h3", { text: label + " – " + (it.sign || "nincs megadva") })),
          h("div", { class: "point-row" },
            h("span", { class: "label", text: "Most:" }),
            h("span", { class: "value" }, swatch(it.color),
              it.since ? h("span", { class: "muted", text: L.fmtDate(it.since) + " óta" }) : null)),
          h("div", { class: "point-row" },
            h("span", { class: "label", text: "Következő:" }),
            h("span", { class: "value" }, it.next ? [h("span", { text: L.fmtDate(it.next.date) }), swatch(it.next.color)]
                    : h("span", { class: "muted", text: it.color ? "az adatsor végéig (" + L.fmtDate(res.dataEnd) + ") nincs változás" : "nincs adat" })))
        );
        list.appendChild(li);
      });
      out.appendChild(heading);
      out.appendChild(list);
      announce("Betöltve: " + res.person.name + " aktuális hatásai, " + L.fmtDate(res.date) + ".");
      if (focusResult) heading.focus();
    });
  }

  // ------------------------------------------------------------------ 2. havi hatás
  function runMonthly() {
    var month = $("monthly-year").value + "-" + $("monthly-month").value;
    var out = $("monthly-result");
    setBusy($("monthly-form"), true);
    out.setAttribute("aria-busy", "true");
    announce("Havi adatok betöltése.");
    api("monthly", { month: month }).then(function (res) {
      setBusy($("monthly-form"), false);
      out.removeAttribute("aria-busy");
      out.textContent = "";
      if (!res.ok) { showError(out, res.message); return; }
      var mine = L.pointsBySign(selectedPerson());
      var monthName = L.MONTHS[Number(month.slice(5)) - 1];
      var heading = h("h2", { tabindex: "-1", text: month.slice(0, 4) + ". " + monthName + " – 12 jegy" });
      var list = h("ul", { class: "sign-list" });
      res.rows.forEach(function (row) {
        var items = h("ul", { class: "change-list" });
        items.appendChild(h("li", { class: "edge" },
          h("span", { class: "when", text: row.prev ? "Előtte, " + L.fmtDate(row.prev.date) + ":" : "Előtte:" }),
          row.prev ? swatch(row.prev.color) : h("span", { class: "muted", text: "nincs korábbi adat" })));
        if (row.changes.length) {
          row.changes.forEach(function (c) {
            items.appendChild(h("li", null, h("span", { class: "when", text: L.fmtDayMonth(c.date) + ":" }), swatch(c.color)));
          });
        } else {
          items.appendChild(h("li", null, h("span", { class: "muted", text: "Ebben a hónapban nincs változás." })));
        }
        items.appendChild(h("li", { class: "edge" },
          h("span", { class: "when", text: row.next ? "Utána, " + L.fmtDate(row.next.date) + ":" : "Utána:" }),
          row.next ? swatch(row.next.color) : h("span", { class: "muted", text: "nincs további adat" })));
        var isMine = mine[row.sign];
        list.appendChild(h("li", { class: "sign-card" + (isMine ? " mine" : "") },
          h("h3", { text: row.sign }),
          isMine ? h("p", { class: "mine-note", text: selectedPerson().name + ": " + isMine.join(", ") }) : null,
          items));
      });
      out.appendChild(heading);
      out.appendChild(list);
      announce("Betöltve: " + month.slice(0, 4) + ". " + monthName + " havi hatásai.");
      heading.focus();
    });
  }

  // ------------------------------------------------------------------ 3. éves naptár
  function runYearly() {
    var year = Number($("yearly-year").value);
    var out = $("yearly-result");
    setBusy($("yearly-form"), true);
    out.setAttribute("aria-busy", "true");
    announce("Éves naptár betöltése.");
    api("yearly", { year: year }).then(function (res) {
      setBusy($("yearly-form"), false);
      out.removeAttribute("aria-busy");
      if (!res.ok) { out.textContent = ""; showError(out, res.message); return; }
      state.yearlyResp = res;
      renderYearly(true);
      announce("Betöltve: " + year + ". évi naptár.");
    });
  }

  function yearMode() { return $("ymode-table").checked ? "table" : "list"; }

  function renderYearly(focus) {
    var res = state.yearlyResp, out = $("yearly-result");
    if (!res) return;
    out.textContent = "";
    var mine = L.pointsBySign(selectedPerson());
    var heading = h("h2", { tabindex: "-1", text: res.year + ". évi hatásnaptár" });
    out.appendChild(heading);
    if (res.coverFrom > res.year + "-01-01" || res.coverTo < res.year + "-12-31") {
      out.appendChild(h("p", { class: "muted", text: "Adat erre az időszakra: " + L.fmtDate(res.coverFrom) + " – " + L.fmtDate(res.coverTo) + "." }));
    }
    if (yearMode() === "list") out.appendChild(yearListView(res, mine));
    else out.appendChild(yearTableView(res, mine));
    if (focus) heading.focus();
  }

  function yearListView(res, mine) {
    var list = h("ul", { class: "sign-list" });
    L.yearList(res).forEach(function (row) {
      var items = h("ul", { class: "change-list" });
      if (!row.items.length) items.appendChild(h("li", null, h("span", { class: "muted", text: "Nincs adat erre az évre." })));
      row.items.forEach(function (it) {
        items.appendChild(h("li", it.start ? { class: "edge" } : null,
          h("span", { class: "when", text: it.start ? "Év elején:" : L.fmtDayMonth(it.iso) + ":" }), swatch(it.color)));
      });
      list.appendChild(h("li", { class: "sign-card" + (mine[row.sign] ? " mine" : "") },
        h("h3", { text: row.sign }),
        mine[row.sign] ? h("p", { class: "mine-note", text: selectedPerson().name + ": " + mine[row.sign].join(", ") }) : null,
        items));
    });
    return list;
  }

  function yearTableView(res, mine) {
    var grid = L.buildYearGrid(res);
    var qLabels = ["1–6.", "7–14.", "15–21.", "22.–"];
    var thead = h("thead", null,
      h("tr", null, h("td", { "aria-hidden": "true" }), L.MONTHS.map(function (m, i) {
        return h("th", { scope: "colgroup", colspan: "4", class: "month" + (i % 2 ? " alt" : ""), text: m });
      })),
      h("tr", { class: "qrow" }, h("th", { scope: "col", text: "Jegy" }), L.MONTHS.map(function (m) {
        return qLabels.map(function (q) { return h("th", { scope: "col", text: q }); });
      }))
    );
    var tbody = h("tbody");
    grid.forEach(function (row) {
      var tr = h("tr", null, h("th", { scope: "row", class: mine[row.sign] ? "mine" : null }, row.sign,
        mine[row.sign] ? h("span", { "aria-hidden": "true", text: " ★" }) : null,
        mine[row.sign] ? h("span", { class: "sr-only", text: " (" + mine[row.sign].join(", ") + ")" }) : null));
      row.cells.forEach(function (c) {
        var info = L.colorInfo(c.color);
        var range = L.MONTHS[c.month - 1] + " " + c.from + "–" + c.to + ".";
        var spoken;
        if (!c.covered) spoken = range + ": nincs adat";
        else if (c.days.length) spoken = range + ": változás " + c.days.map(function (d) { return L.MONTHS[c.month - 1] + " " + d.day + ". " + L.colorInfo(d.color).name; }).join(", ");
        else spoken = range + ": " + info.name;
        var td = h("td", {
          class: (c.q === 0 ? "mstart" : "") + (c.covered ? "" : " out"),
          style: c.covered && info.hex ? { background: info.hex, color: L.textOn(info.hex) } : null
        },
          h("span", { "aria-hidden": "true", text: c.days.map(function (d) { return d.day; }).join(",") }),
          h("span", { class: "sr-only", text: spoken }));
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    var caption = h("caption", { class: "sr-only", text: res.year + ". évi naptár: sorokban a jegyek, oszlopokban a hónapok négy részre bontva. A cellában a változás napja és a szín." });
    var wrap = h("div", { class: "table-scroll", role: "region", "aria-label": "Éves táblázat, vízszintesen görgethető", tabindex: "0" },
      h("table", { class: "year-table" }, caption, thead, tbody));
    var legend = h("ul", { class: "legend", "aria-label": "Jelmagyarázat" });
    Object.keys(L.COLORS).forEach(function (k) { legend.appendChild(h("li", null, swatch(Number(k)))); });
    var frag = document.createDocumentFragment();
    frag.appendChild(wrap);
    frag.appendChild(legend);
    if (Object.keys(mine).length) frag.appendChild(h("p", { class: "muted", text: "★ " + selectedPerson().name + " jegyei." }));
    return frag;
  }

  function showError(container, msg) {
    container.appendChild(h("p", { class: "notice error", text: msg || "Hiba történt." }));
    alertMsg(msg || "Hiba történt.");
  }

  // ------------------------------------------------------------------ 4. profil
  var POINT_ORDER = ["nap", "asc", "hold", "merkur", "venusz", "mars"];
  function renderProfile() {
    var p = selectedPerson(), box = $("profile-summary");
    box.textContent = "";
    if (!p) return;
    var dl = h("ul", { class: "change-list" });
    POINT_ORDER.forEach(function (k) {
      dl.appendChild(h("li", null, h("span", { class: "when", text: L.POINTS[k] + ":" }), h("span", { text: p.signs[k] || "–" })));
    });
    box.appendChild(h("div", { class: "sign-card" }, h("h2", { text: p.name + " születési képlete" }), dl));
    $("btn-delete-person").hidden = !!p.owner;
  }

  // ------------------------------------------------------------------ adatlap
  function openPersonForm(mode) {
    state.formMode = mode;
    var f = $("person-form");
    f.reset();
    $("person-error").hidden = true;
    $("p-place-pick").hidden = true;
    $("p-place-select").textContent = "";
    $("p-date").max = L.todayIso();
    $("p-account").hidden = mode !== "register";
    var title = { register: "Új fiók", add: "Új személy", edit: "Személy szerkesztése" }[mode];
    $("person-title").textContent = title;
    $("person-intro").textContent = mode === "register"
      ? "Add meg a saját születési adataidat. A bolygók és a házak helyzetét az app számolja ki."
      : "A bolygók és a házak helyzetét az app a születési adatokból számolja ki.";
    $("btn-person-save").textContent = mode === "register" ? "Fiók létrehozása" : "Mentés";
    showView("person");
    if (mode === "edit") {
      var p = selectedPerson();
      state.editID = p.id;
      $("p-name").value = p.name;
      announce("Adatok betöltése.");
      api("getPerson", { userID: p.id }).then(function (res) {
        if (!res.ok) { formError(res.message); return; }
        var d = res.person;
        $("p-date").value = d.birthDate || "";
        $("p-time").value = d.birthTime || "";
        $("p-place-query").value = d.place || "";
        if (d.lat != null && d.lng != null && d.tz) {
          setPlaceOptions([{ label: d.place || "Mentett hely", lat: d.lat, lng: d.lng, tz: d.tz }]);
        }
        announce(d.birthDate ? "Mentett születési adatok betöltve." : "Ehhez a személyhez még nincsenek születési adatok. Kérlek, add meg őket.");
      });
    }
  }

  function setPlaceOptions(results) {
    var sel = $("p-place-select");
    sel.textContent = "";
    results.forEach(function (r, i) {
      var o = h("option", { value: String(i), text: r.label });
      o._data = r;
      sel.appendChild(o);
    });
    $("p-place-pick").hidden = !results.length;
  }

  function searchPlace() {
    var q = $("p-place-query").value.trim();
    if (q.length < 2) { formError("Adj meg legalább 2 karaktert a település nevéből."); $("p-place-query").focus(); return; }
    var btn = $("btn-place-search");
    btn.disabled = true;
    announce("Település keresése.");
    api("searchCity", { query: q, token: null }).then(function (res) {
      btn.disabled = false;
      if (!res.ok) { formError(res.message); return; }
      if (!res.results.length) { formError("Nincs ilyen nevű település. Ellenőrizd az írásmódot."); $("p-place-query").focus(); return; }
      $("person-error").hidden = true;
      setPlaceOptions(res.results);
      announce(res.results.length + " találat. Válaszd ki a pontos helyet a Találatok listából.");
      $("p-place-select").focus();
    });
  }

  function formError(msg) {
    var e = $("person-error");
    e.textContent = msg;
    e.hidden = false;
    alertMsg(msg);
  }

  function submitPerson(ev) {
    ev.preventDefault();
    var mode = state.formMode;
    var name = $("p-name").value.trim();
    if (!name) { formError("Add meg a nevet."); $("p-name").focus(); return; }
    var payload = { name: name };
    if (mode === "register") {
      payload.email = $("p-email").value.trim();
      payload.password = $("p-password").value;
      payload.deviceID = deviceID;
      if (!payload.email) { formError("Add meg az e-mail címet."); $("p-email").focus(); return; }
      if (payload.password.length < 8) { formError("A jelszó legalább 8 karakter legyen."); $("p-password").focus(); return; }
    }
    var date = $("p-date").value, time = $("p-time").value;
    if (!date) { formError("Add meg a születési dátumot."); $("p-date").focus(); return; }
    if (!time) { formError("Add meg a születési időt."); $("p-time").focus(); return; }
    var sel = $("p-place-select");
    var opt = sel.options[sel.selectedIndex];
    if ($("p-place-pick").hidden || !opt || !opt._data) { formError("Keresd meg és válaszd ki a születési települést."); $("p-place-query").focus(); return; }
    var pl = opt._data;
    payload.birth = { date: date, time: time.slice(0, 5), lat: pl.lat, lng: pl.lng, tz: pl.tz, place: pl.label };

    var action = mode === "register" ? "register" : mode === "add" ? "addPerson" : "updatePerson";
    if (mode === "edit") payload.userID = state.editID;
    if (mode === "register") payload.token = null;
    setBusy($("person-form"), true);
    announce("Mentés és a születési képlet kiszámítása.");
    api(action, payload).then(function (res) {
      setBusy($("person-form"), false);
      if (!res.ok) { formError(res.message); return; }
      applyBootstrap(res);
      enterApp(mode === "register" ? "current" : "profile");
      var p = selectedPerson();
      announce("Mentve. " + p.name + ": Nap " + p.signs.nap + ", aszcendens " + p.signs.asc + ", Hold " + p.signs.hold + ".");
    });
  }

  // ------------------------------------------------------------------ belépés / kilépés
  function submitLogin(ev) {
    ev.preventDefault();
    var email = $("login-email").value.trim(), pass = $("login-password").value;
    var err = $("login-error");
    if (!email || !pass) { err.textContent = "Add meg az e-mail címet és a jelszót."; err.hidden = false; alertMsg(err.textContent); return; }
    setBusy($("login-form"), true);
    announce("Bejelentkezés.");
    api("login", { email: email, password: pass, deviceID: deviceID, token: null }).then(function (res) {
      setBusy($("login-form"), false);
      if (!res.ok) { err.textContent = res.message; err.hidden = false; alertMsg(res.message); return; }
      err.hidden = true;
      $("login-password").value = "";
      applyBootstrap(res);
      enterApp("current");
      announce("Sikeres bejelentkezés.");
    });
  }

  function logout() {
    var t = state.token;
    clearSession();
    if (t) api("logout", { token: t });
    state.yearlyResp = null;
    ["current-result", "monthly-result", "yearly-result"].forEach(function (id) { $(id).textContent = ""; });
    showView("login");
    announce("Kijelentkeztél.");
  }

  function deletePerson() {
    var p = selectedPerson();
    if (!p || p.owner) return;
    if (!window.confirm("Biztosan törlöd: " + p.name + "? A művelet nem vonható vissza.")) return;
    api("deletePerson", { userID: p.id }).then(function (res) {
      if (!res.ok) { alertMsg(res.message); return; }
      state.selectedID = null;
      applyBootstrap(res);
      renderProfile();
      announce(p.name + " törölve.");
      focusHeading("profile-title");
    });
  }

  function enterApp(tab) {
    showView("app");
    switchTab(tab);
    if (tab === "current") runCurrent(false);
  }

  // ------------------------------------------------------------------ események
  function bind() {
    $("login-form").addEventListener("submit", submitLogin);
    $("btn-start-register").addEventListener("click", function () { openPersonForm("register"); });
    $("person-form").addEventListener("submit", submitPerson);
    $("btn-person-cancel").addEventListener("click", function () {
      if (state.token) { showView("app"); switchTab("profile"); } else showView("login");
    });
    $("btn-place-search").addEventListener("click", searchPlace);
    $("p-place-query").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); searchPlace(); } });

    $("current-form").addEventListener("submit", function (e) { e.preventDefault(); runCurrent(true); });
    $("monthly-form").addEventListener("submit", function (e) { e.preventDefault(); runMonthly(); });
    $("yearly-form").addEventListener("submit", function (e) { e.preventDefault(); runYearly(); });
    ["ymode-list", "ymode-table"].forEach(function (id) {
      $(id).addEventListener("change", function () {
        localStorage.setItem("asztro_ymode", yearMode());
        renderYearly(false);
        announce(yearMode() === "list" ? "Lista nézet." : "Táblázat nézet.");
      });
    });

    $("person-select").addEventListener("change", function () {
      state.selectedID = this.value;
      api("setDefault", { userID: state.selectedID });
      var p = selectedPerson();
      announce("Kiválasztva: " + p.name + ".");
      var tab = localStorage.getItem("asztro_tab") || "current";
      if (tab === "current") runCurrent(false);
      if (tab === "profile") renderProfile();
      if (tab === "yearly") renderYearly(false);
      if (tab === "monthly" && $("monthly-result").childNodes.length) runMonthly();
    });

    TABS.forEach(function (t, i) {
      var tab = $("tab-" + t);
      tab.addEventListener("click", function () { switchTab(t); });
      tab.addEventListener("keydown", function (e) {
        var j = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : null;
        if (j === null) return;
        e.preventDefault();
        j = (j + TABS.length) % TABS.length;
        switchTab(TABS[j], { focus: false });
        $("tab-" + TABS[j]).focus();
      });
    });

    $("btn-add-person").addEventListener("click", function () { openPersonForm("add"); });
    $("btn-edit-person").addEventListener("click", function () { if (selectedPerson()) openPersonForm("edit"); });
    $("btn-delete-person").addEventListener("click", deletePerson);
    $("btn-logout").addEventListener("click", logout);
  }

  // ------------------------------------------------------------------ indulás
  function start() {
    bind();
    if (localStorage.getItem("asztro_ymode") === "table") $("ymode-table").checked = true;
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(function () {});
    // a régi (v5) app munkamenet-azonosítója már nem használható
    localStorage.removeItem("asztro_parentID");
    if (!state.token) { showView("login"); return; }
    api("session", {}).then(function (res) {
      if (!res.ok) { if (res.error !== "AUTH") { showView("login"); alertMsg(res.message); } return; }
      applyBootstrap(res);
      enterApp("current");
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
