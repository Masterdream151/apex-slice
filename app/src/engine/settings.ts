/**
 * settings.ts: every tunable the slicer understands, grouped the way users think about them.
 *
 *   Printer   what the machine is        (bed, firmware, limits, retraction, macros)
 *   Filament  what is loaded in a slot   (temperatures, flow, cooling, cost)
 *   Process   how this part is printed   (layers, walls, infill, supports, speeds)
 *
 * All three are plain JSON objects, so profiles can be exported, edited by hand and re-imported.
 * Units: mm, mm/s, mm/s², °C, %, degrees unless a comment says otherwise.
 */
import type { Pattern } from './infill';
import { brands } from './brands';
import { MAKERS } from './printers';

export type Flavor = 'klipper' | 'marlin';

export interface Printer {
  id: string;
  name: string;
  bedX: number; bedY: number; bedZ: number;
  flavor: Flavor;
  nozzle: number;
  /** number of filament slots (T0 … Tn-1) */
  slots: number;

  // --- motion limits: used for the generated accel commands and by the time estimator
  maxSpeed: number; maxSpeedZ: number;
  maxAccel: number; maxAccelZ: number;
  /** Klipper square_corner_velocity / Marlin X-Y jerk */
  cornerVelocity: number;
  /** Klipper minimum_cruise_ratio (0 = off) */
  minCruiseRatio: number;
  maxSpeedE: number; maxAccelE: number;

  // --- retraction
  retractLength: number; retractSpeed: number; unretractSpeed: number;
  zHop: number;
  /** travels shorter than this never retract */
  retractMinTravel: number;
  /** distance the nozzle retraces while retracting; 0 = off */
  wipeDistance: number;
  /** share of the retraction done standing still before the wipe starts, % */
  retractBeforeWipe: number;
  /** what the hot end can melt, mm³/s; 0 = the filament alone decides */
  hotendFlow: number;
  /** program that has to make the final G-code for this machine; empty = ApexSlice does */
  handoff: string;
  /** Klipper that only knows the basic commands: no object labels, no layer reports */
  plain: boolean;
  /** extra retraction before a tool change */
  toolRetract: number;

  /** seconds the machine needs for one filament change (time estimate only) */
  toolChangeTime: number;
  /** running cost of the machine, currency per hour (cost estimate only) */
  hourlyRate: number;

  startGcode: string;
  endGcode: string;
  toolGcode: string;
  layerGcode: string;
  /** sent at a pause, and at a filament change done by hand, set on the layer ruler of the preview */
  pauseGcode: string; swapGcode: string;
}

export interface Filament {
  id: string;
  name: string;
  material: string;
  color: string;
  diameter: number;
  /** g/cm³ */
  density: number;
  /** currency per kg */
  cost: number;
  /** flow multiplier, 1 = nominal */
  flow: number;
  tempFirst: number; temp: number;
  bedFirst: number; bed: number;
  chamber: number;
  /** melt-rate ceiling, mm³/s; every print move is slowed to stay below it */
  maxFlow: number;
  /** Klipper pressure advance / Marlin linear advance; 0 = leave firmware setting alone */
  pressureAdvance: number;

  // --- cooling
  fanMin: number; fanMax: number; fanBridge: number;
  /** first layers printed with the fan off */
  fanOffLayers: number;
  /** layer time (s) at which the fan reaches fanMax / drops to fanMin */
  fanFullBelow: number; fanMinAbove: number;
  /** slow down so that a layer takes at least this long, s */
  minLayerTime: number;
  minSpeed: number;
}

export type SeamMode = 'aligned' | 'back' | 'nearest' | 'random' | 'corner';
export type WallOrder = 'inner-outer' | 'outer-inner' | 'inner-outer-inner';
export type SupportType = 'grid' | 'tree';
export type Adhesion = 'none' | 'skirt' | 'brim' | 'ears';

export interface Process {
  id: string;
  name: string;

  // Quality
  layerHeight: number; firstLayerHeight: number;
  /** let the layer height follow the slope of the surface, between the two limits */
  adaptive: boolean; layerMin: number; layerMax: number; /** 0 = fast to 100 = fine */ adaptDetail: number; /** mm over which the height changes gently */ adaptSoft: number;
  lineWidth: number; outerWidth: number; infillWidth: number; firstLayerWidth: number;
  seam: SeamMode;
  /** outline simplification tolerance */
  resolution: number;
  /** grows (+) or shrinks (-) outlines to compensate machine tolerance */
  xyCompensation: number;
  /** shrink of the first layer to offset squish */
  elephantFoot: number;

  // Walls
  wallCount: number;
  wallOrder: WallOrder;
  /** variable-width beads for thin walls and gaps; off = fixed width plus gap fill */
  arachne: boolean;
  /** thinnest feature that is still printed, % of nozzle */
  minFeature: number;
  /** narrowest variable-width bead, % of nozzle */
  minBead: number;
  /** rough, grippy outer walls: random jitter of the bead */
  fuzzy: 'off' | 'outside' | 'all';
  /** full width of the jitter, and the average distance between its points */
  fuzzyThickness: number; fuzzyStep: number;
  /** one continuous wall that climbs without a seam, no infill and no top */
  vase: boolean;

  // Top / bottom
  topLayers: number; bottomLayers: number;
  topPattern: 'monotonic' | 'rectilinear';
  /** a second, nearly dry pass over top surfaces */
  ironing: 'off' | 'all' | 'last';
  /** plastic laid down while ironing, % of a normal layer; distance between passes; speed */
  ironFlow: number; ironSpacing: number; ironSpeed: number;
  /** how far solid skin reaches into sparse infill */
  skinOverlap: number;
  /** plastic per line, % of what the filament's flow says */
  flowRatio: number;
  /** start and end of the outer wall overlap as two ramps instead of meeting in one spot */
  scarf: 'off' | 'smooth' | 'all'; scarfLength: number;
  /** solid skin where two filaments meet inside a part */
  interfaceShells: boolean;

  // Infill
  infillDensity: number;
  infillPattern: Pattern;
  infillAngle: number;
  /** infill / wall overlap, % of line width */
  infillOverlap: number;
  /** longest outline stretch used to join strands */
  infillAnchor: number;
  /** sparse regions smaller than this become solid, mm² */
  minSparseArea: number;

  // Support
  support: boolean;
  supportType: SupportType;
  supportPlateOnly: boolean;
  /** overhang angle from vertical above which support is generated */
  supportAngle: number;
  supportDensity: number;
  supportWidth: number;
  supportXY: number;
  supportZGap: number; supportBottomGap: number;
  supportInterfaceLayers: number;
  supportInterfaceDensity: number;
  /** 0 = same filament as the object, n = slot n-1 */
  supportTool: number;
  supportInterfaceTool: number;
  /** leave bridges up to this length unsupported; 0 = support everything */
  supportBridgeSkip: number;
  treeAngle: number; treeBranchDiameter: number; treeTipDiameter: number; treeSpacing: number;

  // Adhesion
  adhesion: Adhesion;
  skirtLoops: number; skirtDistance: number; skirtHeight: number;
  brimWidth: number; brimGap: number;
  brimSide: 'outer' | 'inner' | 'both';
  /** discs on corners: diameter, and the sharpest angle that still gets none */
  earSize: number; earAngle: number;

  // Multi-material
  primeTower: boolean;
  primeWidth: number;
  /** material purged per change, mm³ */
  primeVolume: number;
  /** purge less when the next colour hides the last one; primeVolume is then the most */
  primeByColor: boolean;
  /** tower centre; -1 = automatic */
  primeX: number; primeY: number;

  // Speed
  speedFirst: number; speedFirstInfill: number;
  speedOuter: number; speedInner: number; speedGap: number;
  speedSparse: number; speedSolid: number; speedTop: number;
  /** walls that hang over by half their width or more; less of it slows them less */
  speedOverhang: number; speedBridge: number;
  /** first solid layer on top of sparse filling, whose lines span the gaps in it */
  speedOver: number;
  speedSupport: number; speedInterface: number;
  speedTravel: number; speedTravelZ: number;
  accelPrint: number; accelOuter: number; accelTop: number; accelFirst: number; accelTravel: number;
  bridgeFlow: number;

  // Travel
  avoidWalls: boolean;
  /** give up on a detour longer than this */
  maxDetour: number;
  /** inside a part, travels up to this length skip retraction */
  combNoRetract: number;

  // G-code
  relativeE: boolean;
  objectLabels: boolean;
  progress: boolean;
  thumbnails: boolean;
}

/* ------------------------------------------------------------------ */
/* Macro templates                                                      */
/* ------------------------------------------------------------------ */
/*
 * Placeholders in { } are filled in by generate.ts → expand(). Available everywhere:
 *   {temp} {temp_first} {bed} {bed_first} {chamber} {material} {tool} {prev_tool}
 *   {layer} {layers} {z} {max_z} {bed_x} {bed_y} {bed_z} {travel_f}
 *   {min_x} {min_y} {max_x} {max_y}   first-layer print area (for adaptive bed meshes)
 * Simple arithmetic works too: G1 Z{max_z+10}
 */

const KLIPPER_START = `; START_PRINT is a macro in your printer.cfg; unknown parameters are ignored by Klipper
START_PRINT EXTRUDER_TEMP={temp_first} BED_TEMP={bed_first} CHAMBER_TEMP={chamber} MATERIAL={material} PRINT_MIN={min_x},{min_y} PRINT_MAX={max_x},{max_y}
G90
G92 E0`;

/*
 * Creality K2 Plus: START_PRINT heats, homes and meshes; the lines after it draw the usual
 * L-shaped purge line along the front-left edge, as the stock profiles do.
 * (Creality's screen may show a notice for files not sliced by Creality Print.)
 */
const K2_START = `; MINX = {min_x}
; MINY = {min_y}
; MAXX = {max_x}
; MAXY = {max_y}
M140 S0
M104 S0
START_PRINT EXTRUDER_TEMP={temp_first} BED_TEMP={bed_first}
T{tool}
M109 S{temp_first}
M204 S2000
G90
G1 Z3 F600
M83
G1 Y150 F12000
G1 X0 F12000
G1 Z0.2 F600
G1 X0 Y150 F6000
G1 X0 Y0 E15 F6000
G1 X150 Y0 E15 F6000
G92 E0
G1 Z1 F600`;

const MARLIN_START = `G90 ; absolute XYZ
M83 ; relative E while priming
M140 S{bed_first} ; heat bed
M104 S150 ; warm the nozzle without oozing
G28 ; home
G1 Z10 F600
M190 S{bed_first}
M109 S{temp_first}
G1 X5 Y5 F6000
G1 Z0.28 F600
G1 X{bed_x*0.4} E12 F1200 ; purge line
G1 Y5.4 F6000
G1 X5 E12 F1200
G92 E0
G1 Z2 F600`;

const MARLIN_END = `G91
G1 E-2 F2400
G1 Z5 F600 ; lift
G90
G1 X5 Y{bed_y-10} F9000 ; present the print
M104 S0
M140 S0
M107
M84 X Y E`;

/* ------------------------------------------------------------------ */
/* Built-in profiles                                                    */
/* ------------------------------------------------------------------ */

const OWN: Omit<Printer, 'hotendFlow' | 'handoff' | 'plain'>[] = [
  {
    id: 'corexy350', name: 'Creality K2 Plus',
    bedX: 350, bedY: 350, bedZ: 350, flavor: 'klipper', nozzle: 0.4, slots: 4,
    maxSpeed: 800, maxSpeedZ: 30, maxAccel: 30000, maxAccelZ: 1000, cornerVelocity: 8, minCruiseRatio: 0.5, maxSpeedE: 60, maxAccelE: 5000,
    retractLength: 0.8, retractSpeed: 40, unretractSpeed: 40, zHop: 0.4, retractMinTravel: 1, wipeDistance: 2, retractBeforeWipe: 70, toolRetract: 2,
    toolChangeTime: 54, hourlyRate: 0,
    startGcode: K2_START, endGcode: 'END_PRINT',
    toolGcode: `G1 Z{z+0.4} F600
G1 X0 Y245 F{travel_f} ; same change position as the stock K2 Plus profile
T{tool}
M109 S{temp}
G92 E0`,
    layerGcode: '', pauseGcode: 'PAUSE', swapGcode: 'M600',
  },
  {
    id: 'corexy350-generic', name: 'Generic CoreXY 350 mm (Klipper)',
    bedX: 350, bedY: 350, bedZ: 350, flavor: 'klipper', nozzle: 0.4, slots: 4,
    maxSpeed: 500, maxSpeedZ: 20, maxAccel: 15000, maxAccelZ: 500, cornerVelocity: 5, minCruiseRatio: 0.5, maxSpeedE: 60, maxAccelE: 5000,
    retractLength: 0.6, retractSpeed: 40, unretractSpeed: 40, zHop: 0.3, retractMinTravel: 1.5, wipeDistance: 1.5, retractBeforeWipe: 60, toolRetract: 2,
    toolChangeTime: 30, hourlyRate: 0,
    startGcode: KLIPPER_START, endGcode: 'END_PRINT',
    toolGcode: `T{tool}
G92 E0`,
    layerGcode: '', pauseGcode: 'PAUSE', swapGcode: 'M600',
  },
  {
    id: 'corexy256', name: 'Generic CoreXY 256 mm (Klipper)',
    bedX: 256, bedY: 256, bedZ: 256, flavor: 'klipper', nozzle: 0.4, slots: 4,
    maxSpeed: 500, maxSpeedZ: 20, maxAccel: 20000, maxAccelZ: 500, cornerVelocity: 6, minCruiseRatio: 0.5, maxSpeedE: 60, maxAccelE: 5000,
    retractLength: 0.8, retractSpeed: 30, unretractSpeed: 30, zHop: 0.4, retractMinTravel: 1, wipeDistance: 2, retractBeforeWipe: 70, toolRetract: 2,
    toolChangeTime: 50, hourlyRate: 0,
    startGcode: KLIPPER_START, endGcode: 'END_PRINT',
    toolGcode: `T{tool}
G92 E0`,
    layerGcode: '', pauseGcode: 'PAUSE', swapGcode: 'M600',
  },
  {
    id: 'marlin220', name: 'Generic 220 mm (Marlin)',
    bedX: 220, bedY: 220, bedZ: 250, flavor: 'marlin', nozzle: 0.4, slots: 1,
    maxSpeed: 250, maxSpeedZ: 10, maxAccel: 2500, maxAccelZ: 100, cornerVelocity: 8, minCruiseRatio: 0, maxSpeedE: 60, maxAccelE: 2500,
    retractLength: 0.8, retractSpeed: 40, unretractSpeed: 40, zHop: 0.2, retractMinTravel: 2, wipeDistance: 1, retractBeforeWipe: 60, toolRetract: 4,
    toolChangeTime: 60, hourlyRate: 0,
    startGcode: MARLIN_START, endGcode: MARLIN_END,
    toolGcode: `T{tool}
G92 E0`,
    layerGcode: '', pauseGcode: 'M0 Paused', swapGcode: 'M600',
  },
];

export const PRINTERS: Printer[] = [...[OWN[0]].map(old), ...MAKERS, ...OWN.slice(1).map(old)];
function old(p: (typeof OWN)[number]): Printer { return { hotendFlow: 0, handoff: '', plain: false, ...p }; }

const PLA: Filament = {
  id: 'pla', name: 'Generic PLA', material: 'PLA', color: '#dde1e9', diameter: 1.75, density: 1.24, cost: 20, flow: 0.98,
  tempFirst: 220, temp: 220, bedFirst: 55, bed: 55, chamber: 0, maxFlow: 18, pressureAdvance: 0.04,
  fanMin: 60, fanMax: 100, fanBridge: 100, fanOffLayers: 1, fanFullBelow: 10, fanMinAbove: 60, minLayerTime: 6, minSpeed: 20,
};
const PLAIN: Filament[] = [
  PLA,
  { ...PLA, id: 'pla-hs', name: 'High-speed PLA', maxFlow: 24, tempFirst: 225, temp: 225, cost: 22 },
  {
    ...PLA, id: 'petg', name: 'Generic PETG', material: 'PETG', color: '#fb923c', density: 1.27, flow: 0.95, tempFirst: 250, temp: 250,
    bedFirst: 70, bed: 70, maxFlow: 14, pressureAdvance: 0.05, fanMin: 20, fanMax: 60, fanBridge: 90, fanOffLayers: 3, fanFullBelow: 12, fanMinAbove: 40, minLayerTime: 9,
  },
  {
    ...PLA, id: 'abs', name: 'ABS / ASA', material: 'ABS', color: '#e2e8f0', density: 1.05, flow: 0.96, tempFirst: 255, temp: 255,
    bedFirst: 100, bed: 100, chamber: 55, maxFlow: 18, pressureAdvance: 0.04, fanMin: 0, fanMax: 35, fanBridge: 60, fanOffLayers: 3, fanFullBelow: 8, fanMinAbove: 25, minLayerTime: 8,
  },
  {
    ...PLA, id: 'tpu', name: 'TPU 95A', material: 'TPU', color: '#a3e635', density: 1.21, cost: 32, flow: 1, tempFirst: 230, temp: 230,
    bedFirst: 45, bed: 45, maxFlow: 4, pressureAdvance: 0.08, fanMin: 50, fanMax: 80, fanBridge: 100, fanOffLayers: 1, fanFullBelow: 10, fanMinAbove: 40, minLayerTime: 10,
  },
];
export const FILAMENTS: Filament[] = [...PLAIN, ...brands((m) => PLAIN.find((f) => f.material === m) ?? PLA)];

const STANDARD: Process = {
  id: 'standard', name: '0.20 mm Standard',
  layerHeight: 0.2, firstLayerHeight: 0.2, adaptive: false, layerMin: 0.08, layerMax: 0.28, adaptDetail: 50, adaptSoft: 2,
  lineWidth: 0.45, outerWidth: 0.42, infillWidth: 0.45, firstLayerWidth: 0.5,
  seam: 'aligned', resolution: 0.012, xyCompensation: 0, elephantFoot: 0.12,
  wallCount: 3, wallOrder: 'inner-outer', arachne: true, minFeature: 25, minBead: 85,
  fuzzy: 'off', fuzzyThickness: 0.3, fuzzyStep: 0.8, vase: false,
  topLayers: 5, bottomLayers: 4, topPattern: 'monotonic', ironing: 'off', ironFlow: 10, ironSpacing: 0.15, ironSpeed: 30, skinOverlap: 1, flowRatio: 100, scarf: 'off', scarfLength: 15, interfaceShells: false,
  infillDensity: 15, infillPattern: 'gyroid', infillAngle: 45, infillOverlap: 15, infillAnchor: 12, minSparseArea: 15,
  support: false, supportType: 'tree', supportPlateOnly: false, supportAngle: 45, supportDensity: 15, supportWidth: 0.42,
  supportXY: 0.4, supportZGap: 0.2, supportBottomGap: 0.2, supportInterfaceLayers: 2, supportInterfaceDensity: 85,
  supportTool: 0, supportInterfaceTool: 0, supportBridgeSkip: 0,
  treeAngle: 40, treeBranchDiameter: 2.4, treeTipDiameter: 0.8, treeSpacing: 3,
  adhesion: 'skirt', skirtLoops: 2, skirtDistance: 4, skirtHeight: 1, brimWidth: 5, brimGap: 0.1, brimSide: 'outer', earSize: 12, earAngle: 125,
  primeTower: true, primeWidth: 35, primeVolume: 45, primeByColor: true, primeX: -1, primeY: -1,
  speedFirst: 60, speedFirstInfill: 100, speedOuter: 200, speedInner: 300, speedGap: 200, speedSparse: 270, speedSolid: 250, speedTop: 180,
  speedOverhang: 40, speedBridge: 50, speedOver: 80, speedSupport: 150, speedInterface: 80, speedTravel: 500, speedTravelZ: 15,
  accelPrint: 12000, accelOuter: 5000, accelTop: 5000, accelFirst: 2000, accelTravel: 12000, bridgeFlow: 1,
  avoidWalls: true, maxDetour: 40, combNoRetract: 30,
  relativeE: true, objectLabels: true, progress: true, thumbnails: true,
};
export const PROCESSES: Process[] = [
  STANDARD,
  { ...STANDARD, id: 'fine', name: '0.12 mm Fine', layerHeight: 0.12, topLayers: 7, bottomLayers: 6, speedOuter: 150, speedInner: 250, speedTop: 150, supportZGap: 0.12 },
  { ...STANDARD, id: 'draft', name: '0.28 mm Draft', layerHeight: 0.28, firstLayerHeight: 0.28, wallCount: 2, topLayers: 4, bottomLayers: 3, supportZGap: 0.28 },
  { ...STANDARD, id: 'strong', name: '0.20 mm Strength', wallCount: 5, infillDensity: 35, infillPattern: 'cubic', topLayers: 6, bottomLayers: 5 },
];

/** Suggested slot colours for a four-filament setup. */
export const SLOT_COLORS = ['#dde1e9', '#fb8c3c', '#22c8e6', '#9be15d', '#f472b6', '#facc15', '#a78bfa', '#566173'];

/** Overlay unknown JSON on a trusted default, keeping only keys and types we know. */
export function mergeProfile<T extends object>(base: T, data: unknown): T {
  const out = { ...base } as Record<string, unknown>;
  if (data && typeof data === 'object') {
    for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
      if (!(k in out) || typeof v !== typeof out[k]) continue;
      if (typeof v === 'number' && !Number.isFinite(v)) continue;
      out[k] = v;
    }
  }
  return out as T;
}
/** A saved or imported printer. Fields it lacks (from an older version, say) come from the closest built-in one, so a Marlin machine never inherits Klipper macros. */
export function mergePrinter(data: unknown): Printer {
  const d = { ...((data ?? {}) as Partial<Printer>) };
  if (d.id === 'corexy350' && d.name === 'Creality K2 Plus · 350³ CoreXY') d.name = 'Creality K2 Plus'; // its name in older versions
  return mergeProfile(PRINTERS.find((p) => p.id === d.id) ?? PRINTERS.find((p) => p.flavor === d.flavor) ?? PRINTERS[0], d);
}
