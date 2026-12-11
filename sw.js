/* AsztroApp service worker: csak az alkalmazás vázát gyorsítótárazza.
   Az API-válaszok (személyes adatok) soha nem kerülnek a gyorsítótárba. */
var CACHE = "asztroapp-v6.0.0";
var SHELL = [
  "./", "index.html", "styles.css", "config.js", "logic.js", "app.js", "manifest.json",
  "Asztroapp_ikon_180.png", "AsztroApp_ikon_192.png", "AsztroApp_ikon_520.png"
];

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener("fetch", function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return; // API: mindig hálózat
  // Hálózat először (friss verzió), hiba esetén gyorsítótár
  e.respondWith(fetch(e.request).then(function (resp) {
    if (resp.ok) { var copy = resp.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, copy); }); }
    return resp;
  }).catch(function () {
    return caches.match(e.request, { ignoreSearch: true }).then(function (r) { return r || caches.match("index.html"); });
  }));
});
