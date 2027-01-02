/* Keeps ApexSlice usable without a connection. The page itself is always asked for fresh first; its big files carry their version in the name and are kept. */
var KEEP = 'apexslice';
var named = function (html) { return (html.match(/\.\/assets\/[\w.-]+/g) || []); };
var put = function (req, res) { var c = res.clone(); return caches.open(KEEP).then(function (k) { return k.put(req, c); }).catch(function () {}).then(function () { return res; }); };
self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(KEEP).then(function (k) {
    return fetch('./', { cache: 'no-cache' }).then(function (r) { return r.clone().text().then(function (t) { return k.put('./', r).then(function () { return k.addAll(named(t).concat(['./favicon.png', './manifest.webmanifest'])); }); }); });
  }));
});
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
var tidy = function (html) {
  var live = named(html).map(function (n) { return new URL(n, self.registration.scope).href; });
  if (!live.length) return;
  return caches.open(KEEP).then(function (k) { return k.keys().then(function (l) { return Promise.all(l.map(function (q) { return /\/assets\/apexslice/.test(q.url) && live.indexOf(q.url) < 0 ? k.delete(q) : null; })); }); });
};
self.addEventListener('fetch', function (e) {
  var q = e.request, u = new URL(q.url), home = new URL('./', self.registration.scope).href;
  if (q.method !== 'GET' || !/^https?:$/.test(u.protocol)) return;
  if (q.mode === 'navigate') {
    if (u.origin !== location.origin || (u.origin + u.pathname !== home && !/index\.html$/.test(u.pathname))) return;
    e.respondWith(new Promise(function (ok) {
      var old = function () { return caches.match(home).then(function (r) { return r || Response.error(); }); }, t = setTimeout(function () { caches.match(home).then(function (r) { if (r) ok(r); }); }, 5000);
      fetch(q).then(function (r) { clearTimeout(t); if (!r.ok) { old().then(function (c) { ok(c.type === 'error' ? r : c); }); return; } var c = r.clone(); ok(r); c.clone().text().then(function (html) { return put(home, c).then(function () { return tidy(html); }); }); }, function () { clearTimeout(t); ok(old()); });
    }));
    return;
  }
  var mine = u.origin === location.origin, own = mine && /\/(assets|step)\//.test(u.pathname), font = u.hostname === 'cdn.jsdelivr.net';
  if (own || font) e.respondWith(caches.match(q).then(function (c) { return c || fetch(q).then(function (r) { return r.ok ? put(q, r) : r; }); }));
  else if (mine) e.respondWith(fetch(q).then(function (r) { return r.ok ? put(q, r) : r; }, function () { return caches.match(q).then(function (c) { return c || Response.error(); }); }));
});
