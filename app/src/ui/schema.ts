/** Describes every editable setting once; the sidebar, search and reset buttons are generated from it. */
import { get } from '../app/store';
import type { Filament, Printer, Process } from '../engine/settings';

/** Some piece wants supports although the plate does not: their settings matter then, too. */
const needed = (): boolean => get().objects.some((o) => o.own?.support || o.parts.some((p) => p.own?.support || p.sup?.mark.includes(1)));

export interface Field<T> {
  key: keyof T & string;
  label: string;
  hint?: string;
  unit?: string;
  min?: number; max?: number; step?: number; digits?: number;
  options?: readonly (readonly [string, string])[];
  /** slot picker: 0 = same as object, n = filament n-1 */
  slot?: boolean;
  color?: boolean; text?: boolean; code?: boolean;
  /** shown in the short list */
  basic?: boolean;
  show?: (v: T) => boolean;
}
export interface Section<T> { id: string; title: string; fields: Field<T>[] }

const sup = (p: Process): boolean => p.support || needed();
const tree = (p: Process): boolean => sup(p) && p.supportType === 'tree';

export const PROCESS_SECTIONS: Section<Process>[] = [
  {
    id: 'quality', title: 'Quality', fields: [
      { key: 'layerHeight', label: 'Layer height', unit: 'mm', min: 0.04, max: 1, step: 0.02, basic: true, hint: 'Thinner layers look smoother and take longer. Stay below 75 % of the nozzle diameter.' },
      { key: 'adaptive', label: 'Adaptive layers', basic: true, hint: 'Thin layers where the surface slopes gently, thick ones on upright walls. Layer height then sets how fine the steps get.' },
      { key: 'layerMin', label: 'Thinnest layer', unit: 'mm', min: 0.04, max: 0.6, step: 0.02, show: (p) => p.adaptive },
      { key: 'layerMax', label: 'Thickest layer', unit: 'mm', min: 0.04, max: 0.9, step: 0.02, show: (p) => p.adaptive, hint: 'Stay below 75 % of the nozzle diameter.' },
      { key: 'adaptDetail', label: 'Quality', unit: '%', min: 0, max: 100, step: 5, show: (p) => p.adaptive, hint: '100 keeps the steps on slopes as small as it can, 0 prints fastest. The Layer height tool shows what comes out.' },
      { key: 'adaptSoft', label: 'Smoothing', unit: 'mm', min: 0, max: 30, step: 1, digits: 1, show: (p) => p.adaptive, hint: 'Spreads changes in layer height over this distance, so no band stands out.' },
      { key: 'firstLayerHeight', label: 'First layer height', unit: 'mm', min: 0.05, max: 1, step: 0.02, hint: 'A thicker first layer forgives an uneven bed.' },
      { key: 'outerWidth', label: 'Outer wall width', unit: 'mm', min: 0.1, max: 2, step: 0.01, hint: 'Width of the visible bead. Close to the nozzle diameter gives the sharpest detail.' },
      { key: 'lineWidth', label: 'Inner wall width', unit: 'mm', min: 0.1, max: 2, step: 0.01, hint: 'Also used for the prime tower.' },
      { key: 'infillWidth', label: 'Infill width', unit: 'mm', min: 0.1, max: 2, step: 0.01, hint: 'Bead width for sparse and solid infill, including top and bottom surfaces.' },
      { key: 'firstLayerWidth', label: 'First layer width', unit: 'mm', min: 0.1, max: 2, step: 0.01, hint: 'Wider beads stick better to the plate.' },
      { key: 'seam', label: 'Seam position', basic: true, options: [['aligned', 'Aligned'], ['corner', 'Sharpest corner'], ['back', 'Back'], ['nearest', 'Nearest'], ['random', 'Random']], hint: 'Where each outer wall starts and ends. Aligned stacks the marks into one line, preferably in a corner; random scatters them. To choose the place yourself, use Paint, Seam.' },
      { key: 'scarf', label: 'Soft seam', basic: true, options: [['off', 'Off'], ['smooth', 'On smooth walls'], ['all', 'Everywhere']], hint: 'The outer wall starts as a thin wedge and ends by fading out over it, so the seam nearly disappears on round shapes. Corners hide a normal seam better.' },
      { key: 'scarfLength', label: 'Overlap length', unit: 'mm', min: 3, max: 60, step: 1, show: (p) => p.scarf !== 'off' },
      { key: 'flowRatio', label: 'Flow', unit: '%', min: 50, max: 150, step: 1, digits: 1, hint: 'More or less plastic in every line, on top of the flow of the filament.' },
      { key: 'elephantFoot', label: 'Elephant foot compensation', unit: 'mm', min: 0, max: 1, step: 0.05, hint: 'Shrinks the first layer to offset the bulge from squishing it onto the plate.' },
      { key: 'xyCompensation', label: 'XY compensation', unit: 'mm', min: -1, max: 1, step: 0.05, hint: 'Grows (+) or shrinks (−) every outline, for press-fits and tolerance tuning.' },
      { key: 'resolution', label: 'Outline resolution', unit: 'mm', min: 0.001, max: 0.2, step: 0.001, hint: 'Detail finer than this is smoothed away to keep files small.' },
    ],
  },
  {
    id: 'walls', title: 'Walls', fields: [
      { key: 'wallCount', label: 'Wall loops', min: 0, max: 50, step: 1, digits: 0, basic: true, hint: 'More walls add more strength than more infill.' },
      { key: 'wallOrder', label: 'Print order', options: [['inner-outer', 'Inner, then outer'], ['outer-inner', 'Outer, then inner'], ['inner-outer-inner', 'Inner, outer, inner']], hint: 'Outer first is the most dimensionally accurate; inner first handles overhangs better.' },
      { key: 'arachne', label: 'Variable-width walls', hint: 'Adapts bead width to thin walls and gaps (Arachne style). Off: fixed-width walls plus gap fill.' },
      { key: 'minFeature', label: 'Thinnest feature', unit: '%', min: 5, max: 100, step: 5, digits: 0, hint: 'Walls thinner than this share of the nozzle diameter are skipped.' },
      { key: 'minBead', label: 'Narrowest bead', unit: '%', min: 40, max: 120, step: 5, digits: 0, hint: 'Variable-width beads never get thinner than this share of the nozzle diameter.' },
    ],
  },
  {
    id: 'shells', title: 'Top and bottom', fields: [
      { key: 'topLayers', label: 'Top layers', min: 0, max: 100, step: 1, digits: 0, basic: true, hint: 'Solid layers closing every upward-facing surface.' },
      { key: 'bottomLayers', label: 'Bottom layers', min: 0, max: 100, step: 1, digits: 0, basic: true, hint: 'Solid layers under every downward-facing surface.' },
      { key: 'topPattern', label: 'Surface pattern', options: [['monotonic', 'Monotonic'], ['rectilinear', 'Rectilinear']], hint: 'Monotonic lays every line in the same direction for an even sheen.' },
      { key: 'skinOverlap', label: 'Skin reach into infill', unit: 'mm', min: 0, max: 5, step: 0.25, hint: 'Extends solid areas under the walls above so their edges are supported.' },
      { key: 'interfaceShells', label: 'Solid between filaments', hint: 'Adds top and bottom shells where two filaments meet inside a part. Useful for inlays and translucent colors.' },
    ],
  },
  {
    id: 'finish', title: 'Finish', fields: [
      { key: 'ironing', label: 'Ironing', basic: true, options: [['off', 'Off'], ['all', 'All top surfaces'], ['last', 'Topmost layer only']], hint: 'The hot nozzle passes over finished top surfaces once more and smooths the lines.' },
      { key: 'ironFlow', label: 'Ironing flow', unit: '%', min: 0, max: 50, step: 1, digits: 1, show: (p) => p.ironing !== 'off', hint: 'Plastic added to fill the grooves, as a share of a normal layer.' },
      { key: 'ironSpacing', label: 'Ironing line spacing', unit: 'mm', min: 0.05, max: 1, step: 0.05, show: (p) => p.ironing !== 'off' },
      { key: 'ironSpeed', label: 'Ironing speed', unit: 'mm/s', min: 1, max: 300, step: 5, digits: 0, show: (p) => p.ironing !== 'off' },
      { key: 'fuzzy', label: 'Fuzzy skin', basic: true, options: [['off', 'Off'], ['outside', 'Outside'], ['all', 'Outside and holes']], hint: 'Jitters the outer wall for a rough, grippy texture that hides layer lines.' },
      { key: 'fuzzyThickness', label: 'Fuzz depth', unit: 'mm', min: 0.05, max: 2, step: 0.05, show: (p) => p.fuzzy !== 'off' },
      { key: 'fuzzyStep', label: 'Fuzz grain', unit: 'mm', min: 0.1, max: 5, step: 0.1, show: (p) => p.fuzzy !== 'off', hint: 'Average distance between two bumps.' },
      { key: 'vase', label: 'Vase mode', basic: true, hint: 'One climbing wall without a seam, no infill and no top. For vases and lampshades.' },
    ],
  },
  {
    id: 'infill', title: 'Infill', fields: [
      { key: 'infillDensity', label: 'Density', unit: '%', min: 0, max: 100, step: 5, digits: 1, basic: true, hint: '10–20 % suits most prints; 100 % makes the part solid.' },
      { key: 'infillPattern', label: 'Pattern', basic: true, options: [['gyroid', 'Gyroid'], ['grid', 'Grid'], ['honeycomb', 'Honeycomb'], ['cubic', 'Cubic'], ['rectilinear', 'Rectilinear']], hint: 'Gyroid and cubic are equally strong in all directions; grid is quick; honeycomb is stiff but slow.' },
      { key: 'infillAngle', label: 'Direction', unit: '°', min: -180, max: 180, step: 15, digits: 1 },
      { key: 'infillOverlap', label: 'Overlap with walls', unit: '%', min: 0, max: 60, step: 5, digits: 0, hint: 'How far infill lines run into the innermost wall, as a share of the line width.' },
      { key: 'infillAnchor', label: 'Longest link', unit: 'mm', min: 0, max: 100, step: 1, hint: 'Neighbouring strands are joined along the wall when they are closer than this. 0 prints separate strands.' },
      { key: 'minSparseArea', label: 'Solid below area', unit: 'mm²', min: 0, max: 500, step: 5, digits: 0, hint: 'Sparse pockets smaller than this are printed solid.' },
    ],
  },
  {
    id: 'support', title: 'Supports', fields: [
      { key: 'support', label: 'Generate supports', basic: true, hint: 'Puts support wherever a surface leans too far. To choose the spots yourself, use Paint, Supports: that works with this on or off.' },
      { key: 'supportType', label: 'Type', basic: true, show: sup, options: [['tree', 'Tree (organic)'], ['grid', 'Normal (grid)']], hint: 'Trees touch less of the model and use less filament. Grid is sturdier under large flat areas.' },
      { key: 'supportAngle', label: 'Overhang threshold', unit: '°', min: 5, max: 89, step: 5, digits: 0, basic: true, show: sup, hint: 'Measured from vertical. Surfaces leaning further out than this get support.' },
      { key: 'supportPlateOnly', label: 'On build plate only', show: sup, hint: 'Never lets support stand on the model.' },
      { key: 'supportZGap', label: 'Top gap (Z)', unit: 'mm', min: 0, max: 2, step: 0.05, show: sup, hint: 'Air between support and model, rounded to whole layers. Use 0 with a dedicated interface filament such as PETG under PLA.' },
      { key: 'supportBottomGap', label: 'Bottom gap (Z)', unit: 'mm', min: 0, max: 2, step: 0.05, show: sup, hint: 'Air where support stands on the model.' },
      { key: 'supportXY', label: 'Side gap (XY)', unit: 'mm', min: 0, max: 5, step: 0.05, show: sup },
      { key: 'supportInterfaceLayers', label: 'Interface layers', min: 0, max: 20, step: 1, digits: 0, show: sup, hint: 'Dense layers right under the overhang for a cleaner underside.' },
      { key: 'supportInterfaceDensity', label: 'Interface density', unit: '%', min: 10, max: 100, step: 5, digits: 0, show: (p) => sup(p) && p.supportInterfaceLayers > 0 },
      { key: 'supportInterfaceTool', label: 'Interface filament', slot: true, show: (p) => sup(p) && p.supportInterfaceLayers > 0, hint: 'Print only the contact layers in another material, for example PETG on PLA, so they snap off cleanly.' },
      { key: 'supportTool', label: 'Support filament', slot: true, show: sup },
      { key: 'supportDensity', label: 'Support density', unit: '%', min: 0, max: 100, step: 5, digits: 0, show: sup },
      { key: 'supportWidth', label: 'Line width', unit: 'mm', min: 0.1, max: 2, step: 0.01, show: sup },
      { key: 'supportBridgeSkip', label: 'Leave bridges up to', unit: 'mm', min: 0, max: 100, step: 5, digits: 0, show: sup, hint: 'Flat spans anchored on both sides and no longer than this are printed as bridges without support. 0 supports everything.' },
      { key: 'treeAngle', label: 'Branch angle', unit: '°', min: 10, max: 65, step: 5, digits: 0, show: tree, hint: 'How far branches may lean while they grow around the model.' },
      { key: 'treeBranchDiameter', label: 'Branch diameter', unit: 'mm', min: 0.8, max: 10, step: 0.2, show: tree },
      { key: 'treeTipDiameter', label: 'Tip diameter', unit: 'mm', min: 0.4, max: 5, step: 0.1, show: tree },
      { key: 'treeSpacing', label: 'Tip spacing', unit: 'mm', min: 1, max: 20, step: 0.5, show: tree },
    ],
  },
  {
    id: 'adhesion', title: 'Bed adhesion', fields: [
      { key: 'adhesion', label: 'Type', basic: true, options: [['none', 'None'], ['skirt', 'Skirt'], ['brim', 'Brim'], ['ears', 'Brim ears']], hint: 'A skirt primes the nozzle. A brim holds down the whole edge. Ears are small discs on sharp corners only: they stop corners from lifting and come off easily.' },
      { key: 'skirtLoops', label: 'Skirt loops', min: 1, max: 50, step: 1, digits: 0, show: (p) => p.adhesion === 'skirt' },
      { key: 'skirtDistance', label: 'Skirt distance', unit: 'mm', min: 0, max: 60, step: 1, show: (p) => p.adhesion === 'skirt' },
      { key: 'skirtHeight', label: 'Skirt height', unit: 'layers', min: 1, max: 9999, step: 1, digits: 0, show: (p) => p.adhesion === 'skirt', hint: 'Raise it to build a draft shield.' },
      { key: 'brimWidth', label: 'Brim width', unit: 'mm', min: 0.5, max: 60, step: 1, basic: true, show: (p) => p.adhesion === 'brim' },
      { key: 'earSize', label: 'Ear size', unit: 'mm', min: 3, max: 60, step: 1, basic: true, show: (p) => p.adhesion === 'ears', hint: 'Diameter of each disc.' },
      { key: 'earAngle', label: 'Corners sharper than', unit: '°', min: 20, max: 175, step: 5, digits: 0, basic: true, show: (p) => p.adhesion === 'ears', hint: 'A square corner has 90°. Raise this to put ears on blunter corners, too.' },
      { key: 'brimGap', label: 'Brim gap', unit: 'mm', min: 0, max: 5, step: 0.05, show: (p) => p.adhesion === 'brim' || p.adhesion === 'ears', hint: 'A small gap makes the brim easier to peel off.' },
      { key: 'brimSide', label: 'Brim location', options: [['outer', 'Outside'], ['inner', 'Inside holes'], ['both', 'Both']], show: (p) => p.adhesion === 'brim' },
    ],
  },
  {
    id: 'multi', title: 'Multi-color', fields: [
      { key: 'primeTower', label: 'Prime tower', hint: 'Purges each new filament into a small tower so colors start clean. Only printed when a job changes filament.' },
      { key: 'primeVolume', label: 'Prime volume', unit: 'mm³', min: 5, max: 500, step: 5, digits: 0, show: (p) => p.primeTower, hint: 'Filament purged into the tower per change. With the switch below, this is the most.' },
      { key: 'primeByColor', label: 'Less for easy colors', basic: true, show: (p) => p.primeTower, hint: 'Going from white to black needs far less flushing than black to white. Each change gets what its two colors need, which saves filament and time.' },
      { key: 'primeWidth', label: 'Tower width', unit: 'mm', min: 10, max: 200, step: 5, digits: 0, show: (p) => p.primeTower },
      { key: 'primeX', label: 'Tower X', unit: 'mm', min: -1, max: 1000, step: 5, digits: 0, show: (p) => p.primeTower, hint: 'Centre of the tower. −1 places it automatically next to the parts.' },
      { key: 'primeY', label: 'Tower Y', unit: 'mm', min: -1, max: 1000, step: 5, digits: 0, show: (p) => p.primeTower },
    ],
  },
  {
    id: 'speed', title: 'Speed', fields: [
      { key: 'speedOuter', label: 'Outer wall', unit: 'mm/s', min: 1, max: 1500, step: 10, digits: 0, basic: true, hint: 'All print speeds are also capped by the filament’s maximum flow.' },
      { key: 'speedInner', label: 'Inner wall', unit: 'mm/s', min: 1, max: 1500, step: 10, digits: 0 },
      { key: 'speedSparse', label: 'Infill', unit: 'mm/s', min: 1, max: 1500, step: 10, digits: 0, basic: true },
      { key: 'speedSolid', label: 'Solid infill', unit: 'mm/s', min: 1, max: 1500, step: 10, digits: 0 },
      { key: 'speedTop', label: 'Top surface', unit: 'mm/s', min: 1, max: 1500, step: 10, digits: 0 },
      { key: 'speedGap', label: 'Gap fill', unit: 'mm/s', min: 1, max: 1500, step: 10, digits: 0 },
      { key: 'speedOverhang', label: 'Overhangs', unit: 'mm/s', min: 1, max: 500, step: 5, digits: 0, hint: 'For walls that hang over the layer below by half their width or more. With less overhang they slow down less.' },
      { key: 'speedBridge', label: 'Bridges', unit: 'mm/s', min: 1, max: 500, step: 5, digits: 0 },
      { key: 'speedOver', label: 'Solid over infill', unit: 'mm/s', min: 1, max: 1000, step: 5, digits: 0, hint: 'The first solid layer on top of sparse infill has to span the gaps in it. Slower lines hang less, which makes the top smoother.' },
      { key: 'bridgeFlow', label: 'Bridge flow', min: 0.5, max: 2, step: 0.05, hint: 'Extrusion multiplier for bridges.' },
      { key: 'speedSupport', label: 'Supports', unit: 'mm/s', min: 1, max: 1500, step: 10, digits: 0 },
      { key: 'speedInterface', label: 'Support interface', unit: 'mm/s', min: 1, max: 1500, step: 10, digits: 0 },
      { key: 'speedFirst', label: 'First layer', unit: 'mm/s', min: 1, max: 500, step: 5, digits: 0, basic: true },
      { key: 'speedFirstInfill', label: 'First layer infill', unit: 'mm/s', min: 1, max: 500, step: 5, digits: 0 },
      { key: 'speedTravel', label: 'Travel', unit: 'mm/s', min: 10, max: 1500, step: 10, digits: 0 },
      { key: 'speedTravelZ', label: 'Z travel', unit: 'mm/s', min: 0.5, max: 100, step: 1, digits: 1 },
      { key: 'accelPrint', label: 'Print acceleration', unit: 'mm/s²', min: 50, max: 50000, step: 500, digits: 0 },
      { key: 'accelOuter', label: 'Outer wall acceleration', unit: 'mm/s²', min: 50, max: 50000, step: 500, digits: 0, hint: 'Lower values reduce ringing on visible surfaces.' },
      { key: 'accelTop', label: 'Top surface acceleration', unit: 'mm/s²', min: 50, max: 50000, step: 500, digits: 0 },
      { key: 'accelFirst', label: 'First layer acceleration', unit: 'mm/s²', min: 50, max: 50000, step: 100, digits: 0 },
      { key: 'accelTravel', label: 'Travel acceleration', unit: 'mm/s²', min: 50, max: 50000, step: 500, digits: 0 },
    ],
  },
  {
    id: 'travel', title: 'Travel', fields: [
      { key: 'avoidWalls', label: 'Avoid crossing walls', hint: 'Routes travel moves through the inside of the part, where strings do not show.' },
      { key: 'maxDetour', label: 'Longest detour', unit: 'mm', min: 0, max: 500, step: 5, digits: 0, show: (p) => p.avoidWalls },
      { key: 'combNoRetract', label: 'No retraction up to', unit: 'mm', min: 0, max: 500, step: 5, digits: 0, hint: 'Travels that stay inside the part and are shorter than this skip retraction.' },
    ],
  },
  {
    id: 'output', title: 'G-code output', fields: [
      { key: 'relativeE', label: 'Relative extrusion (M83)', hint: 'Off writes absolute E values (M82).' },
      { key: 'objectLabels', label: 'Label objects', hint: 'Lets Klipper cancel a single failed part (EXCLUDE_OBJECT).' },
      { key: 'progress', label: 'Progress commands', hint: 'Adds M73 and layer info for the printer’s screen.' },
      { key: 'thumbnails', label: 'Embed thumbnail' },
    ],
  },
];

export const FILAMENT_SECTIONS: Section<Filament>[] = [
  {
    id: 'material', title: 'Material', fields: [
      { key: 'name', label: 'Name', text: true, basic: true },
      { key: 'color', label: 'Color', color: true, basic: true },
      { key: 'material', label: 'Type', text: true },
      { key: 'diameter', label: 'Diameter', unit: 'mm', min: 0.5, max: 4, step: 0.05 },
      { key: 'density', label: 'Density', unit: 'g/cm³', min: 0.1, max: 12, step: 0.01 },
      { key: 'cost', label: 'Price', unit: '$/kg', min: 0, max: 2000, step: 1, digits: 2, basic: true },
      { key: 'flow', label: 'Flow ratio', min: 0.5, max: 1.5, step: 0.01, basic: true, hint: 'Multiplies every E value. Calibrate per filament.' },
      { key: 'maxFlow', label: 'Maximum flow', unit: 'mm³/s', min: 0.5, max: 100, step: 0.5, basic: true, hint: 'What the hotend can melt. Speeds are lowered to stay under it.' },
      { key: 'pressureAdvance', label: 'Pressure advance', min: 0, max: 2, step: 0.005, digits: 4, hint: '0 leaves the printer’s own value alone.' },
    ],
  },
  {
    id: 'temp', title: 'Temperature', fields: [
      { key: 'temp', label: 'Nozzle', unit: '°C', min: 0, max: 400, step: 5, digits: 0, basic: true },
      { key: 'tempFirst', label: 'Nozzle, first layer', unit: '°C', min: 0, max: 400, step: 5, digits: 0 },
      { key: 'bed', label: 'Bed', unit: '°C', min: 0, max: 150, step: 5, digits: 0, basic: true },
      { key: 'bedFirst', label: 'Bed, first layer', unit: '°C', min: 0, max: 150, step: 5, digits: 0 },
      { key: 'chamber', label: 'Chamber', unit: '°C', min: 0, max: 90, step: 5, digits: 0, hint: 'Passed to the start macro as {chamber}.' },
    ],
  },
  {
    id: 'cooling', title: 'Cooling', fields: [
      { key: 'fanMax', label: 'Fan maximum', unit: '%', min: 0, max: 100, step: 5, digits: 0, hint: 'Fan speed on quick layers.' },
      { key: 'fanFullBelow', label: 'Maximum below', unit: 's', min: 0, max: 300, step: 1, digits: 0, hint: 'Layers quicker than this run the fan at maximum; between the two times it ramps smoothly.' },
      { key: 'fanMin', label: 'Fan minimum', unit: '%', min: 0, max: 100, step: 5, digits: 0 },
      { key: 'fanMinAbove', label: 'Minimum above', unit: 's', min: 0, max: 600, step: 5, digits: 0 },
      { key: 'fanBridge', label: 'Bridges and overhangs', unit: '%', min: 0, max: 100, step: 5, digits: 0 },
      { key: 'fanOffLayers', label: 'Off for first', unit: 'layers', min: 0, max: 100, step: 1, digits: 0 },
      { key: 'minLayerTime', label: 'Minimum layer time', unit: 's', min: 0, max: 120, step: 1, digits: 0, hint: 'Small layers are slowed down so they can harden.' },
      { key: 'minSpeed', label: 'Slowest speed', unit: 'mm/s', min: 1, max: 200, step: 5, digits: 0 },
    ],
  },
];

export const PRINTER_SECTIONS: Section<Printer>[] = [
  {
    id: 'machine', title: 'Machine', fields: [
      { key: 'name', label: 'Name', text: true, basic: true },
      { key: 'bedX', label: 'Width (X)', unit: 'mm', min: 20, max: 2000, step: 10, digits: 1, basic: true },
      { key: 'bedY', label: 'Depth (Y)', unit: 'mm', min: 20, max: 2000, step: 10, digits: 1, basic: true },
      { key: 'bedZ', label: 'Height (Z)', unit: 'mm', min: 20, max: 2000, step: 10, digits: 1, basic: true },
      { key: 'flavor', label: 'Firmware', options: [['klipper', 'Klipper'], ['marlin', 'Marlin 2']], basic: true },
      { key: 'hotendFlow', label: 'Melts at most', unit: 'mm³/s', min: 0, max: 100, step: 1, hint: 'What the hot end can melt. Printing never gets faster than this or the limit of the filament, whichever is lower. 0 leaves it to the filament.' },
      { key: 'nozzle', label: 'Nozzle', unit: 'mm', min: 0.1, max: 2, step: 0.1, basic: true, hint: 'Line widths do not change by themselves; set them to about 105–115 % of the nozzle.' },
      { key: 'slots', label: 'Filament slots', min: 1, max: 16, step: 1, digits: 0, basic: true, hint: 'How many filaments the printer can switch between (T0, T1, …).' },
    ],
  },
  {
    id: 'retract', title: 'Retraction', fields: [
      { key: 'retractLength', label: 'Length', unit: 'mm', min: 0, max: 15, step: 0.1, basic: true },
      { key: 'retractSpeed', label: 'Retract speed', unit: 'mm/s', min: 1, max: 200, step: 5, digits: 0 },
      { key: 'unretractSpeed', label: 'Prime speed', unit: 'mm/s', min: 1, max: 200, step: 5, digits: 0 },
      { key: 'zHop', label: 'Z hop', unit: 'mm', min: 0, max: 5, step: 0.1, hint: 'Lifts the nozzle on travels that cross the part.' },
      { key: 'retractMinTravel', label: 'Shortest travel', unit: 'mm', min: 0, max: 50, step: 0.5, hint: 'Travels shorter than this never retract.' },
      { key: 'wipeDistance', label: 'Wipe distance', unit: 'mm', min: 0, max: 20, step: 0.5, hint: 'Retraces the last bead while retracting to wipe off ooze. 0 turns it off.' },
      { key: 'retractBeforeWipe', label: 'Retract before wipe', unit: '%', min: 0, max: 100, step: 10, digits: 0, show: (p) => p.wipeDistance > 0 },
      { key: 'toolRetract', label: 'Before filament change', unit: 'mm', min: 0, max: 150, step: 0.5 },
    ],
  },
  {
    id: 'motion', title: 'Motion limits', fields: [
      { key: 'maxSpeed', label: 'Top speed', unit: 'mm/s', min: 10, max: 2000, step: 50, digits: 0 },
      { key: 'maxSpeedZ', label: 'Top speed Z', unit: 'mm/s', min: 1, max: 200, step: 1, digits: 0 },
      { key: 'maxAccel', label: 'Top acceleration', unit: 'mm/s²', min: 100, max: 100000, step: 500, digits: 0 },
      { key: 'maxAccelZ', label: 'Top acceleration Z', unit: 'mm/s²', min: 10, max: 20000, step: 50, digits: 0 },
      { key: 'cornerVelocity', label: 'Corner speed', unit: 'mm/s', min: 0.5, max: 50, step: 0.5, hint: 'Klipper square corner velocity, or Marlin X/Y jerk.' },
      { key: 'minCruiseRatio', label: 'Minimum cruise ratio', min: 0, max: 0.95, step: 0.05, show: (p) => p.flavor === 'klipper', hint: 'Klipper setting that calms short zig-zag moves. Used for the time estimate.' },
      { key: 'toolChangeTime', label: 'Filament change time', unit: 's', min: 0, max: 1200, step: 5, digits: 0, hint: 'Used for the time estimate only.' },
      { key: 'hourlyRate', label: 'Machine cost', unit: '$/h', min: 0, max: 500, step: 0.1, digits: 2, hint: 'Added to the filament cost.' },
    ],
  },
  {
    id: 'macros', title: 'G-code macros', fields: [
      { key: 'startGcode', label: 'Start', code: true, hint: 'Placeholders: {temp_first} {bed_first} {chamber} {material} {tool} {min_x} {min_y} {max_x} {max_y} {bed_x} {bed_y} {layers} {max_z}. Sums such as {max_z+10} work too.' },
      { key: 'endGcode', label: 'End', code: true },
      { key: 'toolGcode', label: 'Filament change', code: true, hint: 'Extra placeholders: {tool} {prev_tool} {temp} {z} {travel_f}.' },
      { key: 'layerGcode', label: 'Every layer', code: true, hint: 'Extra placeholders: {layer} {z}.' },
      { key: 'pauseGcode', label: 'Pause', code: true, hint: 'Sent at stops you set on the layer ruler. On Klipper, PAUSE needs [pause_resume] in printer.cfg.' },
      { key: 'swapGcode', label: 'Filament change by hand', code: true, hint: 'M600 is built into Marlin and a macro on most Klipper machines. Use PAUSE if yours has none.' },
    ],
  },
];
