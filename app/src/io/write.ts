/** Mesh export: binary STL, and 3MF with names, filaments and paint. */
import { strToU8, zipSync } from 'fflate';
import { buildMesh } from '../engine/mesh';
import type { Own } from '../engine/regions';

export interface OutPart { name: string; slot: number; positions: Float32Array; paint?: Uint8Array; /** support paint, per triangle */ marks?: Uint8Array; own?: Own }
/** `matrix` is column-major 4 × 4, rotation and translation only. */
export interface OutObject { name: string; parts: OutPart[]; matrix: ArrayLike<number>; own?: Own; /** plate it stands on, when there are several */ plate?: number }

export function writeSTL(list: OutObject[], name: string): Uint8Array {
  const n = list.reduce((a, o) => a + o.parts.reduce((b, p) => b + p.positions.length / 9, 0), 0), out = new Uint8Array(84 + n * 50), v = new DataView(out.buffer);
  out.set(strToU8(`ApexSlice ${name}`.replace(/[^\x20-\x7e]/g, '_').slice(0, 79)));
  v.setUint32(80, n, true);
  let q = 84;
  const w = new Float64Array(9);
  for (const o of list) for (const p of o.parts) {
    const P = p.positions, m = o.matrix;
    for (let i = 0; i < P.length; i += 9) {
      for (let k = 0; k < 9; k += 3) for (let r = 0; r < 3; r++) w[k + r] = m[r] * P[i + k] + m[4 + r] * P[i + k + 1] + m[8 + r] * P[i + k + 2] + m[12 + r];
      const ax = w[3] - w[0], ay = w[4] - w[1], az = w[5] - w[2], bx = w[6] - w[0], by = w[7] - w[1], bz = w[8] - w[2], x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, l = Math.hypot(x, y, z) || 1;
      for (const c of [x / l, y / l, z / l, ...w]) { v.setFloat32(q, c, true); q += 4; }
      q += 2;
    }
  }
  return out;
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
const num = (v: number): string => String(+v.toFixed(5));
/** Paint code of a whole triangle, as Bambu Studio and OrcaSlicer write it: slot 1 = "4", 2 = "8", 3 = "0C", 4 = "1C" … */
export const paintCode = (slot: number): string => (slot <= 0 ? '' : slot < 3 ? (slot << 2).toString(16).toUpperCase() : `${(slot - 3).toString(16).toUpperCase()}C`);

const IRON = { off: 'no ironing', all: 'top', last: 'topmost' }, FUZZ = { off: 'none', outside: 'external', all: 'all' };
/** Settings of one object or part, as slicers of the Bambu/Orca family name them. */
function ownMeta(o: Own = {}): string {
  const m: [string, unknown][] = [['sparse_infill_density', o.infillDensity === undefined ? undefined : `${o.infillDensity}%`], ['sparse_infill_pattern', o.infillPattern], ['wall_loops', o.wallCount], ['top_shell_layers', o.topLayers], ['bottom_shell_layers', o.bottomLayers], ['enable_support', o.support === undefined ? undefined : Number(o.support)], ['ironing_type', o.ironing && IRON[o.ironing]], ['fuzzy_skin', o.fuzzy && FUZZ[o.fuzzy]], ['print_flow_ratio', o.flowRatio === undefined ? undefined : o.flowRatio / 100]];
  return m.filter(([, v]) => v !== undefined).map(([k, v]) => `<metadata key="${k}" value="${v}"/>`).join('');
}

/**
 * Core 3MF. Every plate object is an assembly of its parts; filaments are given twice, as display
 * colours for viewers and as extruder numbers for slicers of the Bambu/Orca family.
 * @param extra text stored as Metadata/apexslice.json, used to reopen the plate with its settings
 */
export function write3MF(list: OutObject[], colors: string[], extra?: string): Uint8Array {
  const on: [number, number][] = [];
  const res: string[] = [], items: string[] = [], conf: string[] = [];
  let id = 1;
  res.push(`<basematerials id="${id}">${colors.map((c, i) => `<base name="T${i}" displaycolor="${c.toUpperCase()}FF"/>`).join('')}</basematerials>`);
  const slot = (s: number): number => Math.min(s, colors.length - 1);
  for (const o of list) {
    const kids: number[] = [], parts: string[] = [];
    for (const p of o.parts) {
      const m = buildMesh(p.positions, p.paint), marks = p.marks && buildMesh(p.positions, p.marks).paint, v: string[] = [], t: string[] = [];
      for (let i = 0; i < m.verts.length; i += 3) v.push(`<vertex x="${num(m.verts[i])}" y="${num(m.verts[i + 1])}" z="${num(m.verts[i + 2])}"/>`);
      for (let i = 0; i < m.tris.length; i += 3) { const c = m.paint?.[i / 3] ?? 0, q = marks?.[i / 3] ?? 0; t.push(`<triangle v1="${m.tris[i]}" v2="${m.tris[i + 1]}" v3="${m.tris[i + 2]}"${c ? ` paint_color="${paintCode(slot(c - 1) + 1)}"` : ''}${q ? ` paint_${q > 2 ? 'seam' : 'supports'}="${paintCode(q > 2 ? q - 2 : q)}"` : ''}/>`); }
      kids.push(++id);
      res.push(`<object id="${id}" type="model" name="${esc(p.name)}" pid="1" pindex="${slot(p.slot)}"><mesh><vertices>${v.join('')}</vertices><triangles>${t.join('')}</triangles></mesh></object>`);
      parts.push(`<part id="${id}" subtype="normal_part"><metadata key="name" value="${esc(p.name)}"/><metadata key="extruder" value="${slot(p.slot) + 1}"/>${ownMeta(p.own)}</part>`);
    }
    res.push(`<object id="${++id}" type="model" name="${esc(o.name)}"><components>${kids.map((k) => `<component objectid="${k}"/>`).join('')}</components></object>`);
    const m = o.matrix;
    if (o.plate !== undefined) on.push([o.plate, id]);
    items.push(`<item objectid="${id}" transform="${[0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14].map((k) => num(m[k])).join(' ')}" printable="1"/>`);
    conf.push(`<object id="${id}"><metadata key="name" value="${esc(o.name)}"/><metadata key="extruder" value="${slot(o.parts[0].slot) + 1}"/>${ownMeta(o.own)}${parts.join('')}</object>`);
  }
  const head = '<?xml version="1.0" encoding="UTF-8"?>\n';
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="config" ContentType="text/xml"/><Default Extension="json" ContentType="application/json"/></Types>`),
    '_rels/.rels': strToU8(`${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`),
    '3D/3dmodel.model': strToU8(`${head}<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Application">ApexSlice</metadata><resources>${res.join('\n')}</resources><build>${items.join('')}</build></model>`),
    'Metadata/model_settings.config': strToU8(`${head}<config>${conf.join('')}${on.length ? Array.from({ length: Math.max(...on.map((q) => q[0])) + 1 }, (_, i) => `<plate><metadata key="plater_id" value="${i + 1}"/><metadata key="plater_name" value=""/><metadata key="locked" value="false"/>${on.filter((q) => q[0] === i).map(([, k]) => `<model_instance><metadata key="object_id" value="${k}"/><metadata key="instance_id" value="0"/></model_instance>`).join('')}</plate>`).join('') : ''}</config>`),
  };
  if (extra) files['Metadata/apexslice.json'] = strToU8(extra);
  return zipSync(files, { level: 6 });
}
