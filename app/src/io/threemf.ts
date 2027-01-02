/**
 * 3MF reader: core spec (meshes, components, build transforms, units, base materials and
 * colour groups), the production extension (objects split over several files) and the
 * metadata Bambu Studio / OrcaSlicer / Creality Print and PrusaSlicer add for filament
 * assignment and face painting.
 */
import { unzipSync, strFromU8 } from 'fflate';
import { Entry, entriesOf, ModelScan, unpack } from './meshscan';
import type { Own } from '../engine/regions';
import { ImportedObject, ImportedPart, Words } from './types';

/** Patterns of other slicers, and the nearest one here. */
const PATTERNS: Record<string, Own['infillPattern']> = { gyroid: 'gyroid', tpmsd: 'gyroid', tpmsfk: 'gyroid', grid: 'grid', triangles: 'grid', stars: 'grid', 'tri-hexagon': 'grid', honeycomb: 'honeycomb', '3dhoneycomb': 'honeycomb', '2dhoneycomb': 'honeycomb', cubic: 'cubic', adaptivecubic: 'cubic', supportcubic: 'cubic', quartercubic: 'cubic', crosshatch: 'cubic', rectilinear: 'rectilinear', alignedrectilinear: 'rectilinear', 'aligned-rectilinear': 'rectilinear', zigzag: 'rectilinear', 'zig-zag': 'rectilinear', line: 'rectilinear', lightning: 'gyroid' };

type M = number[]; // 4×3, row-vector convention: p' = p·M
const ID: M = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const mul = (a: M, b: M): M => {
  const r: M = [];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) r.push(a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j] + (i === 3 ? b[9 + j] : 0));
  return r;
};
const matrix = (s: string | null): M => { const m = s?.trim().split(/\s+/).map(Number); return m?.length === 12 && m.every(Number.isFinite) ? m : ID; };

interface Mesh3 { name: string; v: Float32Array; t: Uint32Array; paint?: Uint8Array; marks?: Uint8Array; colors?: (string | null)[]; color?: string | null }
interface Obj3 { name: string; mesh?: Mesh3; comps: { path: string; id: string; m: M }[]; color?: string | null }

const kids = (e: Element, tag: string): Element[] => Array.from(e.children).filter((c) => c.localName === tag);
const attr = (e: Element, n: string): string | null => {
  const a = e.getAttribute(n);
  if (a !== null) return a;
  for (const x of Array.from(e.attributes)) if (x.localName === n) return x.value;
  return null;
};
const UNIT: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

/** Settings stored by this app's own export, or null for files from elsewhere. */
export function projectOf(buf: ArrayBuffer): string | null {
  const f = unzipSync(new Uint8Array(buf), { filter: (e) => e.name === 'Metadata/apexslice.json' })['Metadata/apexslice.json'];
  return f ? strFromU8(f) : null;
}
/** Filaments are numbered as the file has them; `colors` gives their colours where it says so. */
export function parse3MF(buf: ArrayBuffer, name: string, slots = 250): ImportedObject[] & { colors?: (string | undefined)[]; /** plate each object stands on, where the file says so */ plates?: number[] } {
  let zip: Entry[];
  try { zip = entriesOf(new Uint8Array(buf)); } catch { throw new Error('the 3MF is damaged or was not downloaded completely.'); }
  const entry = (p: string): Entry | undefined => { const n = p.replace(/^\//, '').toLowerCase(); return zip.find((q) => q.name.replace(/^\//, '').toLowerCase() === n); };
  const file = (p: string): string | null => { const e = entry(p), d = new TextDecoder(); if (!e) return null; let s = ''; unpack(e, (b, last) => { s += d.decode(b, { stream: !last }); }); return s; };
  const xml = (s: string): Document => new DOMParser().parseFromString(s, 'application/xml');
  const rels = file('_rels/.rels');
  let root = '3D/3dmodel.model';
  if (rels) for (const r of Array.from(xml(rels).getElementsByTagName('Relationship'))) if ((r.getAttribute('Type') ?? '').endsWith('/3dmodel')) root = (r.getAttribute('Target') ?? root).replace(/^\//, '');

  const states = new Map<string, number>();
  const stateOf = (code: string): number => { if (code.length > 8) return paintState(code); let s = states.get(code); if (s === undefined) states.set(code, (s = paintState(code))); return s; };
  // ---- model files ------------------------------------------------------
  const files = new Map<string, { objs: Map<string, Obj3>; doc: Document; unit: number }>();
  const load = (path: string): { objs: Map<string, Obj3>; doc: Document; unit: number } => {
    const key = path.replace(/^\//, '');
    const hit = files.get(key);
    if (hit) return hit;
    const src = entry(key), scan = new ModelScan();
    if (!src) throw new Error(`The 3MF is missing ${key}.`);
    try { unpack(src, (b, last) => scan.push(b, last)); } catch { throw new Error('the 3MF is damaged or was not downloaded completely.'); }
    let next = 0; // lists of triangles come in the order of the file
    const doc = xml(scan.xml()), model = doc.documentElement;
    if (doc.getElementsByTagName('parsererror').length) throw new Error('The 3MF model file is damaged.');
    const rec = { objs: new Map<string, Obj3>(), doc, unit: UNIT[model.getAttribute('unit') ?? 'millimeter'] ?? 1 };
    files.set(key, rec);
    const palettes = new Map<string, string[]>();
    for (const res of kids(model, 'resources')) {
      for (const g of kids(res, 'basematerials')) palettes.set(g.getAttribute('id')!, kids(g, 'base').map((b) => (attr(b, 'displaycolor') ?? '#cccccc').slice(0, 7).toLowerCase()));
      for (const g of kids(res, 'colorgroup')) palettes.set(g.getAttribute('id')!, kids(g, 'color').map((b) => (attr(b, 'color') ?? '#cccccc').slice(0, 7).toLowerCase()));
      for (const o of kids(res, 'object')) {
        const id = o.getAttribute('id')!, pid = o.getAttribute('pid'), pindex = +(o.getAttribute('pindex') ?? 0);
        const own = pid ? palettes.get(pid)?.[pindex] ?? null : null;
        const rec2: Obj3 = { name: o.getAttribute('name') ?? '', comps: [], color: own };
        const mesh = kids(o, 'mesh')[0];
        if (mesh) {
          const raw = kids(mesh, 'triangles')[0] ? scan.meshes[next++] : undefined;
          if (!raw) { rec.objs.set(id, rec2); continue; }
          const { v, t } = raw, n = t.length / 3, corners = v.length / 3;
          for (const i of t) if (!(i < corners)) throw new Error('The 3MF is damaged: a triangle points to a corner that is not there.');
          const paint = new Uint8Array(raw.codes ? n : 0), colors: (string | null)[] = raw.props ? new Array(n).fill(null) : [];
          let painted = false, coloured = false;
          raw.codes?.forEach((code, i) => { const s = code ? stateOf(code) : 0; if (s > 0) { paint[i] = s; painted = true; } });
          let marks: Uint8Array | undefined;
          raw.marks?.forEach((code, i) => { const q = code?.charCodeAt(0) === 83, s = code ? stateOf(q ? code.slice(1) : code) : 0; if (s === 1 || s === 2) (marks ??= new Uint8Array(n))[i] = q ? s + 2 : s; });
          raw.props?.forEach(([tp, p1], i) => { const c = palettes.get(tp ?? pid ?? '')?.[p1]; if (c) { colors[i] = c; coloured = true; } });
          rec2.mesh = { name: rec2.name, v, t, paint: painted ? paint : undefined, marks, colors: coloured ? colors : undefined, color: own };
        }
        for (const c of kids(o, 'components')) for (const q of kids(c, 'component')) rec2.comps.push({ path: attr(q, 'path') ?? key, id: q.getAttribute('objectid')!, m: matrix(q.getAttribute('transform')) });
        rec.objs.set(id, rec2);
      }
    }
    return rec;
  };
  const main = load(root);

  // ---- slicer metadata ----------------------------------------------------
  const names = new Map<string, string>(), objTool = new Map<string, number>(), partTool = new Map<string, number>(), partName = new Map<string, string>();
  const volumes = new Map<string, { a: number; b: number; tool: number; name: string; words?: Words; own?: Own }[]>();
  const meta = (e: Element, key: string): string | null => { for (const m of kids(e, 'metadata')) if (m.getAttribute('key') === key) return m.getAttribute('value') ?? m.textContent; return null; };
  const partWords = new Map<string, Words>(), objOwn = new Map<string, Own>(), partOwn = new Map<string, Own>();
  /** Settings given to one object or part, in the names of either family of slicers. */
  const ownOf = (e: Element): Own | undefined => {
    const v = (...n: string[]): string | null => { for (const k of n) { const q = meta(e, k); if (q !== null && q !== '') return q; } return null; }, own: Own = {}, num = (s: string | null, max: number): number | undefined => { const q = parseFloat(s ?? ''); return Number.isFinite(q) && q >= 0 ? Math.min(max, q) : undefined; };
    own.infillDensity = num(v('sparse_infill_density', 'fill_density'), 100);
    own.wallCount = num(v('wall_loops', 'perimeters'), 50); own.topLayers = num(v('top_shell_layers', 'top_solid_layers'), 100); own.bottomLayers = num(v('bottom_shell_layers', 'bottom_solid_layers'), 100);
    const p = v('sparse_infill_pattern', 'fill_pattern'), s = v('enable_support', 'support_material'), i = v('ironing_type', 'ironing'), f = v('fuzzy_skin');
    if (p) own.infillPattern = PATTERNS[p];
    const flow = num(v('print_flow_ratio'), 2); if (flow && flow !== 1) own.flowRatio = Math.round(flow * 1000) / 10;
    if (s) own.support = s === '1' || s === 'true';
    if (i) own.ironing = i === 'topmost' ? 'last' : i === '0' || i === 'no ironing' ? 'off' : 'all';
    if (f) own.fuzzy = f === 'none' ? 'off' : f === 'external' ? 'outside' : 'all';
    const set = Object.entries(own).filter(([, q]) => q !== undefined);
    return set.length ? Object.fromEntries(set) : undefined;
  };
  /** Bambu Studio writes <text_info>, OrcaSlicer and PrusaSlicer <slic3rpe:text>. */
  const wordsOf = (e: Element): Words | undefined => {
    for (const q of [...kids(e, 'text_info'), ...kids(e, 'text')]) {
      const text = q.getAttribute('text')?.replace(/\r/g, ''), v = (n: string): string => q.getAttribute(n) ?? '', style = v('style_name'), font = v('font_name') || v('family') || v('face_name') || style;
      if (text?.trim()) return { text, font, bold: v('bold') === '1' || /bold|black|heavy/i.test(`${font} ${style} ${v('style')} ${v('weight')}`) };
    }
  };
  const orca = file('Metadata/model_settings.config'), plateOf = new Map<string, number>();
  if (orca) kids(xml(orca).documentElement, 'plate').forEach((p, i) => { for (const m of kids(p, 'model_instance')) plateOf.set(`${meta(m, 'object_id')}/${meta(m, 'instance_id') ?? 0}`, i); });
  if (orca) for (const o of kids(xml(orca).documentElement, 'object')) {
    const id = o.getAttribute('id')!, n = meta(o, 'name'), t = meta(o, 'extruder');
    if (n) names.set(id, n);
    if (t) objTool.set(id, +t);
    const mine = ownOf(o);
    if (mine) objOwn.set(id, mine);
    for (const p of kids(o, 'part')) {
      const own = ownOf(p);
      if (own) partOwn.set(id + '/' + p.getAttribute('id'), own);
      const k = id + '/' + p.getAttribute('id'), pt = meta(p, 'extruder'), pn = meta(p, 'name');
      if (pt) partTool.set(k, +pt);
      if (pn) partName.set(k, pn);
      const w = wordsOf(p);
      if (w) partWords.set(k, w);
      const sub = p.getAttribute('subtype');
      if (sub && sub !== 'normal_part') partTool.set(k, -1); // modifiers, negative volumes, support blockers are not geometry
    }
  }
  const prusa = file('Metadata/Slic3r_PE_model.config');
  if (prusa) for (const o of kids(xml(prusa).documentElement, 'object')) {
    const id = o.getAttribute('id')!, n = meta(o, 'name'), t = meta(o, 'extruder');
    if (n) names.set(id, n);
    if (t) objTool.set(id, +t);
    const mine = ownOf(o);
    if (mine) objOwn.set(id, mine);
    volumes.set(id, kids(o, 'volume').map((v) => ({ a: +v.getAttribute('firstid')!, b: +v.getAttribute('lastid')!, tool: +(meta(v, 'extruder') ?? 0), name: meta(v, 'name') ?? '', words: wordsOf(v), own: ownOf(v) })));
  }

  // Colours from plain CAD exports are mapped to slots in order of appearance.
  const palette: string[] = [], shown: (string | undefined)[] = [];
  const slotOf = (c: string): number => { let i = palette.indexOf(c); if (i < 0) i = palette.push(c) - 1; return Math.min(i, slots - 1); };

  const out: ReturnType<typeof parse3MF> = [], onPlate: number[] = [], seen = new Map<string, number>();
  const build = kids(main.doc.documentElement, 'build')[0];
  const items = build ? kids(build, 'item') : [];
  const roots = items.length ? items.map((i) => ({ path: attr(i, 'path') ?? root, id: i.getAttribute('objectid')!, m: matrix(i.getAttribute('transform')) }))
    : [...main.objs.keys()].map((id) => ({ path: root, id, m: ID }));
  for (const it of roots) {
    const parts: ImportedPart[] = [];
    const label = names.get(it.id) || load(it.path).objs.get(it.id)?.name || name;
    const walk = (path: string, id: string, m: M, depth: number): void => {
      const f = load(path), o = f.objs.get(id);
      if (!o || depth > 12) return;
      for (const c of o.comps) walk(c.path, c.id, mul(c.m, m), depth + 1);
      if (!o.mesh) return;
      const tool = partTool.get(it.id + '/' + id);
      if (tool === -1) return;
      const base = tool || objTool.get(it.id) || 0;
      const pos = bake(o.mesh, m, f.unit);
      const pn = partName.get(it.id + '/' + id) || o.name || label;
      const vol = volumes.get(it.id);
      if (vol && vol.length > 1 && depth === 0) {
        for (const v of vol) parts.push({ name: v.name || pn, positions: pos.slice(v.a * 9, (v.b + 1) * 9), slot: Math.max(0, (v.tool || base || 1) - 1), paint: o.mesh.paint?.slice(v.a, v.b + 1), marks: o.mesh.marks?.slice(v.a, v.b + 1), own: v.own, words: v.words });
        return;
      }
      let paint = o.mesh.paint, slot = base ? base - 1 : undefined;
      if (base && o.mesh.color) shown[base - 1] ??= o.mesh.color;
      if (o.mesh.colors) {
        // One colour throughout → the part's filament; several → per-triangle paint.
        const set = new Set(o.mesh.colors.map((c) => c ?? o.mesh!.color ?? '#cccccc'));
        if (set.size === 1) slot = slotOf([...set][0]);
        else { paint = Uint8Array.from(o.mesh.colors, (c) => slotOf(c ?? o.mesh!.color ?? '#cccccc') + 1); slot = paint[0] - 1; }
      } else if (slot === undefined && o.mesh.color) slot = slotOf(o.mesh.color);
      parts.push({ name: pn, positions: pos, slot: slot === undefined ? undefined : Math.min(slot, slots - 1), paint, marks: o.mesh.marks, own: partOwn.get(it.id + '/' + id), words: partWords.get(it.id + '/' + id) });
    };
    walk(it.path, it.id, it.m, 0);
    const nth = seen.get(it.id) ?? 0; seen.set(it.id, nth + 1);
    if (parts.length) { out.push({ name: label, parts, own: objOwn.get(it.id) }); onPlate.push(plateOf.get(`${it.id}/${nth}`) ?? 0); }
  }
  if (plateOf.size) out.plates = onPlate;
  if (!out.length) throw new Error('This 3MF contains no printable meshes. If it was saved after slicing, export the project itself instead.');
  // Bambu, Orca and Creality keep one colour per filament, PrusaSlicer one per extruder.
  let listed: unknown;
  try { listed = JSON.parse(file('Metadata/project_settings.config') ?? 'null')?.filament_colour; } catch { /* not JSON */ }
  if (!Array.isArray(listed)) listed = /^; (?:extruder|filament)_colour = (.*)$/m.exec(file('Metadata/Slic3r_PE.config') ?? '')?.[1].split(';');
  const known = Array.isArray(listed) ? listed.map((c) => (/^#[0-9a-f]{6}/i.test(String(c).trim()) ? String(c).trim().slice(0, 7).toLowerCase() : undefined)) : [];
  if (palette.length) out.colors = palette; else if (known.some(Boolean)) out.colors = known; else if (shown.length) out.colors = shown;
  return out;
}

function bake(mesh: Mesh3, m: M, unit: number): Float32Array {
  const { v, t } = mesh, out = new Float32Array(t.length * 3);
  const flip = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]) < 0;
  for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = t[i + (flip && k ? 3 - k : k)] * 3, x = v[a], y = v[a + 1], z = v[a + 2], o = (i + k) * 3;
    out[o] = (x * m[0] + y * m[3] + z * m[6] + m[9]) * unit;
    out[o + 1] = (x * m[1] + y * m[4] + z * m[7] + m[10]) * unit;
    out[o + 2] = (x * m[2] + y * m[5] + z * m[8] + m[11]) * unit;
  }
  return out;
}

/**
 * Face-paint strings encode a subdivision tree, read nibble by nibble from the end:
 * low 2 bits = number of split sides, high 2 bits = filament (or split orientation).
 * We keep one filament per triangle, so pick the one covering the largest share.
 */
export function paintState(code: string): number {
  const nib = Array.from(code).reverse().map((c) => parseInt(c, 16));
  let p = 0;
  const share = new Map<number, number>();
  const read = (area: number, depth: number): void => {
    const n = nib[p++];
    if (n === undefined || Number.isNaN(n) || depth > 16) return;
    const split = n & 3;
    if (split) { for (let i = 0; i <= split; i++) read(area / (split + 1), depth + 1); return; }
    let s = n >> 2;
    if (s === 3) { let q = nib[p++] ?? 0; s = 3; while (q === 15) { s += 15; q = nib[p++] ?? 0; } s += q; }
    share.set(s, (share.get(s) ?? 0) + area);
  };
  read(1, 0);
  let best = 0, ba = 0;
  for (const [s, a] of share) if (a > ba) { ba = a; best = s; }
  return best;
}
