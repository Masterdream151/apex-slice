/**
 * fontRegistry.ts: the lettering library.
 *
 * Every font here was put through the text builder: closed solids with and without a bevel, and
 * `stroke` is its measured thinnest stroke as a share of the capital height, which is what decides
 * whether a nozzle can draw it. The files are bundled, so the library works offline; `cdn` is the
 * same file on jsDelivr and is only used if a bundled one is missing.
 */
import { unzipSync } from 'fflate';
import { Font, parse } from 'opentype.js';
import { ask, open } from '../app/idb';
import { FONT_FILES } from './fontFiles';

export type FontCategory = 'bold' | 'sans' | 'stencil' | 'scifi' | 'display' | 'comic' | 'graffiti' | 'retro' | 'gothic' | 'spooky' | 'hand' | 'holiday' | 'mine';
export const CATEGORIES: readonly (readonly [FontCategory, string, string])[] = [
  ['bold', 'Bold', 'Best with a 0.4 mm nozzle and on small labels'], ['sans', 'Clean', 'Modern and easy to read'], ['stencil', 'Stencil', 'No loose centers when cut through'],
  ['scifi', 'Sci-fi and gaming', 'Technical, square and pixel styles'], ['display', 'Script and display', 'Signs, toppers and gifts'], ['comic', 'Cartoon', 'Chunky, bubbly and playful'], ['graffiti', 'Graffiti and brush', 'Spray, marker and paint'], ['retro', 'Retro', 'Diner, disco and art deco'], ['gothic', 'Gothic and western', 'Blackletter, medieval and saloon'],
  ['spooky', 'Spooky', 'Dripping, torn and haunted'], ['hand', 'Handwriting', 'Signatures and notes'], ['holiday', 'Holiday', 'Festive and whimsical'], ['mine', 'Yours', 'Fonts you added'],
];
export interface FontEntry {
  id: string; name: string; category: FontCategory; weight: number;
  /** thinnest strokes ÷ height of a capital */
  stroke: number;
  /** nothing falls out when the text is cut right through */
  stencilSafe: boolean;
  cdn?: string;
}
const f = (id: string, name: string, category: FontCategory, weight: number, stroke: number, safe = category === 'stencil'): FontEntry =>
  ({ id, name, category, weight, stroke, stencilSafe: safe, cdn: `https://cdn.jsdelivr.net/npm/@fontsource/${id.split('@')[0]}@5/files/${id.split('@')[0]}-latin-${weight}-normal.woff` });

export const FONTS: readonly FontEntry[] = [
  f('anton', 'Anton', 'bold', 400, 0.171),
  f('bebas-neue', 'Bebas Neue', 'bold', 400, 0.131),
  f('oswald', 'Oswald', 'bold', 700, 0.149),
  f('barlow-condensed', 'Barlow Condensed', 'bold', 700, 0.172),
  f('archivo-black', 'Archivo Black', 'bold', 400, 0.194),
  f('russo-one', 'Russo One', 'bold', 400, 0.185),
  f('teko', 'Teko', 'bold', 700, 0.186),
  f('inter', 'Inter', 'sans', 700, 0.146),
  f('montserrat', 'Montserrat', 'sans', 700, 0.17),
  f('poppins', 'Poppins', 'sans', 700, 0.195),
  f('roboto', 'Roboto', 'sans', 700, 0.147),
  f('plus-jakarta-sans', 'Plus Jakarta Sans', 'sans', 700, 0.151),
  f('space-grotesk', 'Space Grotesk', 'sans', 700, 0.145),
  f('outfit', 'Outfit', 'sans', 700, 0.17),
  f('arimo', 'Arimo (like Arial)', 'sans', 700, 0.131),
  f('arimo@400', 'Arimo Regular (like Arial)', 'sans', 400, 0.095),
  f('tinos', 'Tinos (like Times)', 'sans', 700, 0.069),
  f('tinos@400', 'Tinos Regular (like Times)', 'sans', 400, 0.056),
  f('carlito', 'Carlito (like Calibri)', 'sans', 700, 0.137),
  f('carlito@400', 'Carlito Regular (like Calibri)', 'sans', 400, 0.09),
  f('comic-neue', 'Comic Neue', 'comic', 700, 0.133),
  f('cousine', 'Cousine (like Courier)', 'sans', 700, 0.132),
  f('open-sans', 'Open Sans', 'sans', 700, 0.148),
  f('open-sans@400', 'Open Sans Regular', 'sans', 400, 0.084),
  f('nunito', 'Nunito', 'sans', 800, 0.154),
  f('lato', 'Lato', 'sans', 700, 0.119),
  f('source-sans-3', 'Source Sans', 'sans', 700, 0.163),
  f('noto-sans', 'Noto Sans', 'sans', 700, 0.148),
  f('noto-sans@400', 'Noto Sans Regular', 'sans', 400, 0.094),
  f('roboto-slab', 'Roboto Slab', 'sans', 700, 0.136),
  f('josefin-sans', 'Josefin Sans', 'sans', 700, 0.149),
  f('quicksand', 'Quicksand', 'sans', 700, 0.146),
  f('comfortaa', 'Comfortaa', 'sans', 700, 0.103),
  f('varela-round', 'Varela Round', 'sans', 400, 0.109),
  f('raleway', 'Raleway', 'sans', 700, 0.135),
  f('pt-sans', 'PT Sans', 'sans', 700, 0.15),
  f('league-spartan', 'League Spartan', 'sans', 700, 0.171),
  f('merriweather', 'Merriweather', 'sans', 700, 0.086),
  f('ubuntu', 'Ubuntu', 'sans', 700, 0.178),
  f('roboto@400', 'Roboto Regular', 'sans', 400, 0.1),
  f('montserrat@400', 'Montserrat Regular', 'sans', 400, 0.082),
  f('poppins@400', 'Poppins Regular', 'sans', 400, 0.099),
  f('inter@400', 'Inter Regular', 'sans', 400, 0.102),
  f('black-ops-one', 'Black Ops One', 'stencil', 400, 0.178),
  f('stardos-stencil', 'Stardos Stencil', 'stencil', 700, 0.078),
  f('allerta-stencil', 'Allerta Stencil', 'stencil', 400, 0.108),
  f('sirin-stencil', 'Sirin Stencil', 'stencil', 400, 0.074),
  f('wallpoet', 'Wallpoet', 'stencil', 400, 0.134),
  f('orbitron', 'Orbitron', 'scifi', 700, 0.171),
  f('audiowide', 'Audiowide', 'scifi', 400, 0.162),
  f('oxanium', 'Oxanium', 'scifi', 700, 0.167),
  f('rajdhani', 'Rajdhani', 'scifi', 700, 0.162),
  f('chakra-petch', 'Chakra Petch', 'scifi', 700, 0.154),
  f('silkscreen', 'Silkscreen', 'scifi', 700, 0.193),
  f('press-start-2p', 'Press Start 2P', 'scifi', 400, 0.139),
  f('pacifico', 'Pacifico', 'display', 400, 0.095),
  f('lobster', 'Lobster', 'display', 400, 0.084),
  f('bangers', 'Bangers', 'display', 400, 0.15),
  f('righteous', 'Righteous', 'display', 400, 0.189),
  f('permanent-marker', 'Permanent Marker', 'display', 400, 0.166),
  f('fredoka', 'Fredoka', 'display', 600, 0.186),
  f('playfair-display', 'Playfair Display', 'display', 700, 0.038),
  f('cinzel', 'Cinzel', 'display', 700, 0.055),
  f('luckiest-guy', 'Luckiest Guy', 'comic', 400, 0.248),
  f('bowlby-one', 'Bowlby One', 'comic', 400, 0.215),
  f('chewy', 'Chewy', 'comic', 400, 0.173),
  f('boogaloo', 'Boogaloo', 'comic', 400, 0.13),
  f('lilita-one', 'Lilita One', 'comic', 400, 0.202),
  f('titan-one', 'Titan One', 'comic', 400, 0.248),
  f('baloo-2', 'Baloo 2', 'comic', 700, 0.184),
  f('bubblegum-sans', 'Bubblegum Sans', 'comic', 400, 0.138),
  f('sniglet', 'Sniglet', 'comic', 800, 0.301),
  f('modak', 'Modak', 'comic', 400, 0.263),
  f('rammetto-one', 'Rammetto One', 'comic', 400, 0.234),
  f('carter-one', 'Carter One', 'comic', 400, 0.166),
  f('paytone-one', 'Paytone One', 'comic', 400, 0.196),
  f('gorditas', 'Gorditas', 'comic', 700, 0.19),
  f('slackey', 'Slackey', 'comic', 400, 0.157),
  f('spicy-rice', 'Spicy Rice', 'comic', 400, 0.18),
  f('galindo', 'Galindo', 'comic', 400, 0.141),
  f('mouse-memoirs', 'Mouse Memoirs', 'comic', 400, 0.125),
  f('londrina-solid', 'Londrina Solid', 'comic', 900, 0.195),
  f('dynapuff', 'DynaPuff', 'comic', 700, 0.239),
  f('grandstander', 'Grandstander', 'comic', 800, 0.2),
  f('chango', 'Chango', 'comic', 400, 0.208),
  f('ranchers', 'Ranchers', 'comic', 400, 0.162),
  f('bungee', 'Bungee', 'comic', 400, 0.252),
  f('shrikhand', 'Shrikhand', 'comic', 400, 0.151),
  f('knewave', 'Knewave', 'comic', 400, 0.178),
  f('freckle-face', 'Freckle Face', 'comic', 400, 0.136),
  f('sour-gummy', 'Sour Gummy', 'comic', 700, 0.181),
  f('cherry-bomb-one', 'Cherry Bomb One', 'comic', 400, 0.22),
  f('madimi-one', 'Madimi One', 'comic', 400, 0.165),
  f('coiny', 'Coiny', 'comic', 400, 0.201),
  f('mogra', 'Mogra', 'comic', 400, 0.171),
  f('chicle', 'Chicle', 'comic', 400, 0.144),
  f('creepster', 'Creepster', 'spooky', 400, 0.152),
  f('nosifer', 'Nosifer', 'spooky', 400, 0.05),
  f('butcherman', 'Butcherman', 'spooky', 400, 0.108),
  f('eater', 'Eater', 'spooky', 400, 0.044),
  f('new-rocker', 'New Rocker', 'spooky', 400, 0.094),
  f('jolly-lodger', 'Jolly Lodger', 'spooky', 400, 0.09),
  f('mystery-quest', 'Mystery Quest', 'spooky', 400, 0.03),
  f('unifrakturcook', 'UnifrakturCook', 'gothic', 700, 0.076),
  f('unifrakturmaguntia', 'UnifrakturMaguntia', 'gothic', 400, 0.036),
  f('pirata-one', 'Pirata One', 'gothic', 400, 0.089),
  f('grenze-gotisch', 'Grenze Gotisch', 'gothic', 700, 0.097),
  f('medievalsharp', 'MedievalSharp', 'gothic', 400, 0.053),
  f('uncial-antiqua', 'Uncial Antiqua', 'gothic', 400, 0.035),
  f('almendra', 'Almendra', 'gothic', 700, 0.074),
  f('metamorphous', 'Metamorphous', 'gothic', 400, 0.062),
  f('germania-one', 'Germania One', 'gothic', 400, 0.153),
  f('jacquard-24', 'Jacquard 24', 'gothic', 400, 0.035),
  f('rye', 'Rye', 'gothic', 400, 0.059),
  f('sancreek', 'Sancreek', 'gothic', 400, 0.09),
  f('ewert', 'Ewert', 'gothic', 400, 0.034),
  f('smokum', 'Smokum', 'gothic', 400, 0.041),
  f('ultra', 'Ultra', 'gothic', 400, 0.184),
  f('holtwood-one-sc', 'Holtwood One SC', 'gothic', 400, 0.238),
  f('sedgwick-ave-display', 'Sedgwick Ave Display', 'graffiti', 400, 0.097),
  f('rock-salt', 'Rock Salt', 'graffiti', 400, 0.06),
  f('covered-by-your-grace', 'Covered By Your Grace', 'graffiti', 400, 0.08),
  f('protest-guerrilla', 'Protest Guerrilla', 'graffiti', 400, 0.176, true),
  f('protest-strike', 'Protest Strike', 'graffiti', 400, 0.192),
  f('just-another-hand', 'Just Another Hand', 'graffiti', 400, 0.085),
  f('trade-winds', 'Trade Winds', 'graffiti', 400, 0.093),
  f('monoton', 'Monoton', 'retro', 400, 0.033),
  f('limelight', 'Limelight', 'retro', 400, 0.053),
  f('fascinate', 'Fascinate', 'retro', 400, 0.092),
  f('faster-one', 'Faster One', 'retro', 400, 0.028),
  f('racing-sans-one', 'Racing Sans One', 'retro', 400, 0.125),
  f('alfa-slab-one', 'Alfa Slab One', 'retro', 400, 0.209),
  f('abril-fatface', 'Abril Fatface', 'retro', 400, 0.048),
  f('poiret-one', 'Poiret One', 'retro', 400, 0.033),
  f('megrim', 'Megrim', 'retro', 400, 0.036),
  f('syncopate', 'Syncopate', 'retro', 700, 0.189),
  f('lobster-two', 'Lobster Two', 'retro', 700, 0.085),
  f('oleo-script', 'Oleo Script', 'retro', 700, 0.11),
  f('kaushan-script', 'Kaushan Script', 'retro', 400, 0.059),
  f('yellowtail', 'Yellowtail', 'retro', 400, 0.087),
  f('fugaz-one', 'Fugaz One', 'retro', 400, 0.188),
  f('contrail-one', 'Contrail One', 'retro', 400, 0.13),
  f('sarina', 'Sarina', 'retro', 400, 0.143),
  f('leckerli-one', 'Leckerli One', 'retro', 400, 0.106),
  f('damion', 'Damion', 'retro', 400, 0.088),
  f('cookie', 'Cookie', 'retro', 400, 0.039),
  f('playball', 'Playball', 'retro', 400, 0.049),
  f('sonsie-one', 'Sonsie One', 'retro', 400, 0.106),
  f('plaster', 'Plaster', 'retro', 400, 0.22, true),
  f('bungee-inline', 'Bungee Inline', 'retro', 400, 0.114),
  f('vt323', 'VT323', 'scifi', 400, 0.112),
  f('pixelify-sans', 'Pixelify Sans', 'scifi', 700, 0.18),
  f('micro-5', 'Micro 5', 'scifi', 400, 0.174),
  f('jersey-10', 'Jersey 10', 'scifi', 400, 0.141),
  f('tiny5', 'Tiny5', 'scifi', 400, 0.156, true),
  f('tourney', 'Tourney', 'scifi', 800, 0.091),
  f('michroma', 'Michroma', 'scifi', 400, 0.092),
  f('aldrich', 'Aldrich', 'scifi', 400, 0.126),
  f('electrolize', 'Electrolize', 'scifi', 400, 0.096),
  f('quantico', 'Quantico', 'scifi', 700, 0.158),
  f('gugi', 'Gugi', 'scifi', 400, 0.111),
  f('iceland', 'Iceland', 'scifi', 400, 0.117),
  f('zen-dots', 'Zen Dots', 'scifi', 400, 0.154),
  f('nova-square', 'Nova Square', 'scifi', 400, 0.111),
  f('turret-road', 'Turret Road', 'scifi', 800, 0.14),
  f('share-tech-mono', 'Share Tech Mono', 'scifi', 400, 0.102),
  f('krona-one', 'Krona One', 'scifi', 400, 0.149),
  f('bruno-ace-sc', 'Bruno Ace SC', 'scifi', 400, 0.14),
  f('goldman', 'Goldman', 'scifi', 700, 0.193),
  f('stalinist-one', 'Stalinist One', 'scifi', 400, 0.182),
  f('saira-stencil-one', 'Saira Stencil One', 'stencil', 400, 0.188),
  f('big-shoulders-stencil', 'Big Shoulders Stencil', 'stencil', 800, 0.131),
  f('stick-no-bills', 'Stick No Bills', 'stencil', 800, 0.156),
  f('keania-one', 'Keania One', 'stencil', 400, 0.123),
  f('emblema-one', 'Emblema One', 'stencil', 400, 0.133),
  f('dancing-script', 'Dancing Script', 'hand', 700, 0.042),
  f('satisfy', 'Satisfy', 'hand', 400, 0.054),
  f('courgette', 'Courgette', 'hand', 400, 0.082),
  f('sacramento', 'Sacramento', 'hand', 400, 0.041),
  f('allura', 'Allura', 'hand', 400, 0.023),
  f('alex-brush', 'Alex Brush', 'hand', 400, 0.023),
  f('parisienne', 'Parisienne', 'hand', 400, 0.025),
  f('shadows-into-light', 'Shadows Into Light', 'hand', 400, 0.057),
  f('indie-flower', 'Indie Flower', 'hand', 400, 0.067),
  f('amatic-sc', 'Amatic SC', 'hand', 700, 0.055),
  f('patrick-hand', 'Patrick Hand', 'hand', 400, 0.107),
  f('gloria-hallelujah', 'Gloria Hallelujah', 'hand', 400, 0.092),
  f('gochi-hand', 'Gochi Hand', 'hand', 400, 0.143),
  f('snowburst-one', 'Snowburst One', 'holiday', 400, 0.043),
  f('fontdiner-swanky', 'Fontdiner Swanky', 'holiday', 400, 0.088),
  f('henny-penny', 'Henny Penny', 'holiday', 400, 0.027),
  f('rubik-wet-paint', 'Rubik Wet Paint', 'spooky', 400, 0.172),
  f('mountains-of-christmas', 'Mountains of Christmas', 'holiday', 700, 0.053),
  f('caveat', 'Caveat', 'hand', 700, 0.088),
  f('caveat-brush', 'Caveat Brush', 'graffiti', 400, 0.128),
];
let mine: FontEntry[] = [];
export const allFonts = (): FontEntry[] => [...FONTS, ...mine];
export const fontOf = (id: string): FontEntry => allFonts().find((q) => q.id === id) ?? FONTS[3];

/* ------------------------------------------------------------------ */
/* Loading                                                              */
/* ------------------------------------------------------------------ */
const files = new Map<string, ArrayBuffer>(), loaded = new Map<string, Promise<Font>>(), faces = new Map<string, Promise<string>>();
async function bytes(e: FontEntry): Promise<ArrayBuffer> {
  const own = files.get(e.id);
  if (own) return own;
  const url = FONT_FILES[e.id];
  if (url?.startsWith('data:')) { const s = atob(url.slice(url.indexOf(',') + 1)), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); files.set(e.id, b.buffer); return b.buffer; }
  const r = await fetch(url ?? e.cdn ?? '');
  if (!r.ok) throw new Error(`${e.name} could not be loaded.`);
  const b = await r.arrayBuffer();
  files.set(e.id, b);
  return b;
}
/** Outlines of a font right away, without waiting. Null if its file is not in the page. */
const ready = new Map<string, Font>();
export function fontNow(id: string): Font | null {
  const e = fontOf(id);
  let f = ready.get(e.id);
  if (f) return f;
  if (!files.has(e.id)) { if (!FONT_FILES[e.id]?.startsWith('data:')) return null; void bytes(e); } // an embedded file is unpacked at once
  try { f = parse(files.get(e.id)!); } catch { return null; }
  ready.set(e.id, f); loaded.set(e.id, Promise.resolve(f));
  return f;
}
/** Outlines of a font. */
export function loadFont(id: string): Promise<Font> {
  const e = fontOf(id);
  let p = loaded.get(e.id);
  if (!p) { p = bytes(e).then((b) => parse(b)); p.catch(() => loaded.delete(e.id)); loaded.set(e.id, p); }
  return p;
}
/** Make the font usable in the page, for previews. Gives the CSS family name. */
export function previewFont(id: string): Promise<string> {
  const e = fontOf(id);
  let p = faces.get(e.id);
  if (!p) { const name = `text-${e.id.replace(/\W+/g, '-')}`; p = bytes(e).then((b) => new FontFace(name, b.slice(0)).load()).then((q) => { document.fonts.add(q); return name; }); p.catch(() => faces.delete(e.id)); faces.set(e.id, p); }
  return p;
}

const bare = (n: string): string => n.toLowerCase().replace(/\(.*\)/, '').replace(/[^a-z0-9]/g, '').replace(/(regular|normal|bold|semibold|medium|black|italic|mt|ms|psmt)+$/, '');
const ALIKE: Record<string, string> = { arial: 'arimo', helvetica: 'arimo', helveticaneue: 'arimo', liberationsans: 'arimo', timesnewroman: 'tinos', times: 'tinos', liberationserif: 'tinos', calibri: 'carlito', comicsans: 'comic-neue', couriernew: 'cousine', courier: 'cousine', impact: 'anton', sourcesanspro: 'source-sans-3' };
/** Fonts here that go by a name written in a file, the right weight first. */
export function fontsNamed(name: string, bold: boolean): string[] {
  const n = bare(name), like = ALIKE[n];
  if (!n) return [];
  return allFonts().filter((e) => bare(e.name) === n || e.id === like || e.id.startsWith(`${like}@`)).sort((a, b) => Number(b.category === 'mine') - Number(a.category === 'mine') || (bold ? b.weight - a.weight : a.weight - b.weight)).map((e) => e.id);
}

/* ------------------------------------------------------------------ */
/* Your own fonts                                                       */
/* ------------------------------------------------------------------ */
interface Stored { entry: FontEntry; data: ArrayBuffer }
async function remember(): Promise<void> {
  const d = await open();
  try { d?.transaction('plate', 'readwrite').objectStore('plate').put(mine.map((entry): Stored => ({ entry, data: files.get(entry.id)! })), 'fonts'); } catch { /* only lost for the next visit */ }
}
/** Bring back fonts added on an earlier visit. */
export async function recallFonts(): Promise<void> {
  const d = await open();
  if (!d) return;
  const l = (await ask(d.transaction('plate').objectStore('plate').get('fonts'))) as Stored[] | undefined;
  if (!Array.isArray(l)) return;
  for (const s of l) files.set(s.entry.id, s.data);
  mine = l.map((s) => s.entry);
}
type Measure = (f: Font) => { stroke: number; stencilSafe: boolean };
function addOne(data: ArrayBuffer, file: string, measure: Measure): FontEntry {
  const head = data.byteLength > 4 ? new DataView(data).getUint32(0) : 0;
  if (head === 0x774f4632) throw new Error('WOFF2 fonts cannot be read here. Use the TTF or OTF version of the font.');
  let font: Font, m: ReturnType<Measure>;
  try { font = parse(data); m = measure(font); } catch { throw new Error(`${file} is not a font this app can read. Use a TTF or OTF file.`); }
  if (!m.stroke) throw new Error(`${file} has no letters A to Z.`);
  const name = font.getEnglishName('fullName') || font.getEnglishName('fontFamily') || file.replace(/\.[^.]+$/, ''), id = `my:${name}`;
  files.set(id, data); loaded.set(id, Promise.resolve(font)); ready.set(id, font); faces.delete(id);
  const e: FontEntry = { id, name, category: 'mine', weight: 400, ...m };
  mine = [...mine.filter((q) => q.id !== id), e];
  return e;
}
const MOST = 30; // fonts taken from one archive
/** Add TTF, OTF or WOFF files, or the ZIP archives font sites hand out. `measure` gives stroke share and whether closed letters lose their centers. */
export async function addFonts(list: Iterable<File>, measure: Measure): Promise<{ added: FontEntry[]; problems: string[] }> {
  const added: FontEntry[] = [], problems: string[] = [];
  const take = (data: ArrayBuffer, name: string): boolean => { try { const e = addOne(data, name, measure); if (!added.some((q) => q.id === e.id)) added.push(e); return true; } catch (e) { problems.push((e as Error).message); return false; } };
  for (const f of list) {
    const data = await f.arrayBuffer(), b = new Uint8Array(data);
    if (b[0] !== 0x50 || b[1] !== 0x4b) { take(data, f.name); continue; }
    let all: Record<string, Uint8Array>;
    try { all = unzipSync(b, { filter: (q) => /\.(ttf|otf|woff)$/i.test(q.name) && !/(^|\/)(__MACOSX\/|\._)/.test(q.name) && q.originalSize < 20e6 }); } catch { problems.push(`${f.name} could not be unpacked.`); continue; }
    const base = (n: string): string => n.split('/').pop()!, stem = (n: string): string => base(n).replace(/\.[^.]+$/, '').toLowerCase(), names = Object.keys(all).sort((x, y) => Number(/\.ttf$/i.test(y)) - Number(/\.ttf$/i.test(x))), done = new Set<string>();
    if (!names.length) problems.push(`${f.name} holds no TTF or OTF font.`);
    for (const n of names) { // the same font often comes as TTF and OTF: one is enough
      if (done.size >= MOST) { problems.push(`${f.name} holds more than ${MOST} fonts. The rest was left out.`); break; }
      if (!done.has(stem(n)) && take(all[n].slice().buffer as ArrayBuffer, base(n))) done.add(stem(n));
    }
  }
  if (added.length) void remember();
  return { added, problems };
}
/** Take one of your own fonts off the list. Text already made with it keeps its shape. */
export function dropFont(id: string): void { mine = mine.filter((q) => q.id !== id); void remember(); }

/* ------------------------------------------------------------------ */
/* Printability                                                         */
/* ------------------------------------------------------------------ */
export interface Badge { tone: 'good' | 'info' | 'warn'; label: string; hint: string }
/** What a font's strokes mean for this nozzle at this size. One line of plastic is about as wide as the nozzle. */
export function badgeOf(e: Pick<FontEntry, 'stroke' | 'stencilSafe'>, size: number, nozzle: number): Badge {
  const mm = e.stroke * size, need = Math.ceil((nozzle / e.stroke) * 2) / 2;
  if (mm < nozzle * 0.95) return { tone: 'warn', label: 'Too thin', hint: `Strokes are ${mm.toFixed(2)} mm, thinner than the ${nozzle} mm nozzle. Use letters ${need} mm high or more.` };
  if (mm < nozzle * 2) return { tone: 'info', label: 'High detail', hint: `Strokes are ${mm.toFixed(2)} mm, one line wide. Print it slowly.` };
  return { tone: 'good', label: 'Nozzle-friendly', hint: `Strokes are ${mm.toFixed(2)} mm, two lines or more.` };
}
