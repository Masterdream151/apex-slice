/* Keeps ApexSlice usable without a connection. The page itself is always asked for fresh first; its files carry their version in the name and are kept.
   The two lists are filled in by scripts/site.mjs: files to fetch ahead, and every file that belongs to this version or the one before. */
var KEEP = 'apexslice', FIRST = /*FIRST*/[], LIVE = /*LIVE*/[];
var put = function (req, res) { var c = res.clone(); return caches.open(KEEP).then(function (k) { return k.put(req, c); }).catch(function () {}).then(function () { return res; }); };
self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(KEEP).then(function (k) {
    return fetch('./', { cache: 'no-cache' }).then(function (r) { return r.ok ? k.put('./', r) : null; }).then(function () {
      return Promise.all(FIRST.map(function (f) { return './assets/' + f; }).concat(['./favicon.png', './manifest.webmanifest']).map(function (f) { return k.match(f).then(function (c) { return c || k.add(f); }); }));
    });
  }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(self.clients.claim().then(function () { return caches.open(KEEP); }).then(function (k) {
    return k.keys().then(function (l) { return Promise.all(l.map(function (q) { var m = /\/assets\/([^/?]+)$/.exec(new URL(q.url).pathname); return m && LIVE.indexOf(m[1]) < 0 ? k.delete(q) : null; })); });
  }));
});
self.addEventListener('fetch', function (e) {
  var q = e.request, u = new URL(q.url), home = new URL('./', self.registration.scope).href;
  if (q.method !== 'GET' || !/^https?:$/.test(u.protocol)) return;
  if (q.mode === 'navigate') {
    if (u.origin !== location.origin || (u.origin + u.pathname !== home && !/index\.html$/.test(u.pathname))) return;
    e.respondWith(new Promise(function (ok) {
      var old = function () { return caches.match(home).then(function (r) { return r || Response.error(); }); }, t = setTimeout(function () { caches.match(home).then(function (r) { if (r) ok(r); }); }, 5000);
      fetch(q).then(function (r) { clearTimeout(t); if (!r.ok) { old().then(function (c) { ok(c.type === 'error' ? r : c); }); return; } var c = r.clone(); ok(r); put(home, c); }, function () { clearTimeout(t); ok(old()); });
    }));
    return;
  }
  var mine = u.origin === location.origin, own = mine && /\/(assets|step)\//.test(u.pathname), font = u.hostname === 'cdn.jsdelivr.net';
  if (own || font) e.respondWith(caches.match(q).then(function (c) { return c || fetch(q).then(function (r) { return r.ok ? put(q, r) : r; }); }));
  else if (mine) e.respondWith(fetch(q).then(function (r) { return r.ok ? put(q, r) : r; }, function () { return caches.match(q).then(function (c) { return c || Response.error(); }); }));
});
