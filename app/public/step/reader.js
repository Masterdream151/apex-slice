/* Reads STEP and IGES files with occt-import-js (LGPL 2.1, see the licence files beside this one). Loaded only when such a file is opened. */
importScripts('occt-import-js.js');
var ready = null;
onmessage = function (e) {
  ready = ready || occtimportjs({ locateFile: function (p) { return p; } });
  ready.then(function (occt) {
    var o = { linearUnit: 'millimeter', linearDeflectionType: 'absolute_value', linearDeflection: e.data.fine, angularDeflection: 0.25 };
    var r = e.data.iges ? occt.ReadIgesFile(e.data.bytes, o) : occt.ReadStepFile(e.data.bytes, o);
    if (!r || !r.success) { postMessage({ error: 'the file could not be read. It may be damaged, or not a STEP file.' }); return; }
    var names = [], walk = function (n, up) { var name = n.name || up; (n.meshes || []).forEach(function (m) { names[m] = name; }); (n.children || []).forEach(function (c) { walk(c, name); }); };
    walk(r.root, '');
    var give = [], list = r.meshes.map(function (m, k) {
      var P = m.attributes.position.array, I = m.index.array, q = new Float32Array(I.length * 3);
      for (var i = 0; i < I.length; i++) { q[i * 3] = P[I[i] * 3]; q[i * 3 + 1] = P[I[i] * 3 + 1]; q[i * 3 + 2] = P[I[i] * 3 + 2]; }
      give.push(q.buffer);
      return { name: m.name || names[k] || '', color: m.color || null, positions: q };
    });
    postMessage({ name: r.root.name || (r.root.children && r.root.children[0] && r.root.children[0].name) || '', list: list }, give);
  }).catch(function (x) { postMessage({ error: String((x && x.message) || x) }); });
};
