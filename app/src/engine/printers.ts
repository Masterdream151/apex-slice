/**
 * printers.ts: the machines that can be picked by name.
 *
 * Sizes, limits and retraction are the makers' published figures. The start and end sequences are
 * short ones of our own, built from commands each firmware documents. Machines that need a long
 * sequence only their maker's program knows (all of Bambu Lab, Prusa's newer ones) get a project
 * for that program instead of G-code: see `handoff`.
 */
import type { Printer } from './settings';

/** Everything most machines share. */
const COMMON = {
  nozzle: 0.4, slots: 1, minCruiseRatio: 0, maxSpeedE: 60, maxAccelE: 5000, unretractSpeed: 40, retractMinTravel: 1, wipeDistance: 2, retractBeforeWipe: 70, toolRetract: 2,
  toolChangeTime: 60, hourlyRate: 0, toolGcode: 'T{tool}\nG92 E0', layerGcode: '', pauseGcode: 'PAUSE', swapGcode: 'M600', handoff: '', plain: false,
};
type Made = Pick<Printer, 'id' | 'name' | 'bedX' | 'bedY' | 'bedZ' | 'flavor' | 'maxSpeed' | 'maxSpeedZ' | 'maxAccel' | 'maxAccelZ' | 'cornerVelocity' | 'retractLength' | 'retractSpeed' | 'zHop' | 'hotendFlow' | 'startGcode' | 'endGcode'> & Partial<Printer>;
const make = (p: Made): Printer => ({ ...COMMON, ...p });

/* ---- start and end ------------------------------------------------- */

/** Heat, home, and two lines along an edge of the plate. `x`/`y`: where they start; `up`: along Y instead of X. */
const plainStart = (o: { x: number; y: number; length: number; up?: boolean; level?: string; warm?: number; home?: string }): string => {
  const end = (o.up ? o.y : o.x) + o.length, A = o.up ? 'Y' : 'X', side = o.up ? `X${round(o.x + 0.4)}` : `Y${round(o.y + 0.4)}`;
  return `G90
M83
M220 S100
M221 S100
M140 S{bed_first}
M104 S${o.warm ?? 150}
M190 S{bed_first}
${o.home ?? 'G28'}${o.level ? `\n${o.level}` : ''}
G1 Z5 F600
G1 X${o.x} Y${o.y} F5000
M109 S{temp_first}
G92 E0
G1 Z0.28 F600
G1 ${A}${end} E12 F1200
G1 ${side} F3000
G1 ${A}${o.up ? o.y : o.x} E12 F1200
G92 E0
G1 Z2 F600`;
};
const round = (v: number): number => Math.round(v * 100) / 100;
/** Lift, move the print within reach, switch everything off. */
const plainEnd = (x: number, y: number): string => `G91
G1 E-2 F2400
G90
G1 Z{min(max_z+10,bed_z)} F600
G1 X${x} Y${y} F6000
M104 S0
M140 S0
M107
M84 X Y E`;
const M: Pick<Printer, 'flavor' | 'maxAccelE' | 'pauseGcode'> = { flavor: 'marlin', maxAccelE: 2500, pauseGcode: 'M0' };

/** Creality's own Klipper: START_PRINT heats, homes and levels. */
const CREALITY = `M140 S0
M104 S0
START_PRINT EXTRUDER_TEMP={temp_first} BED_TEMP={bed_first}
T{tool}
M109 S{temp_first}
M204 S2000
G90
G1 Z3 F600
M83
G92 E0
G1 Z1 F600`;
const CREALITY_LINE = `; MINX = {min_x}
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
const k = (id: string, name: string, bed: number, z: number, more: Partial<Printer> = {}): Printer => make({
  id, name, bedX: bed, bedY: bed, bedZ: z, flavor: 'klipper', maxSpeed: 600, maxSpeedZ: 20, maxAccel: 20000, maxAccelZ: 300, cornerVelocity: 8, minCruiseRatio: 0.5,
  retractLength: 0.8, retractSpeed: 40, zHop: 0.4, hotendFlow: 30, startGcode: CREALITY, endGcode: 'END_PRINT', ...more,
});
/** Neptune 4 family and its relatives: plain Klipper without a start macro. */
const neptune = (id: string, name: string, bed: number, z: number, accel: number): Printer => make({
  id, name, bedX: bed, bedY: bed, bedZ: z, flavor: 'klipper', maxSpeed: 500, maxSpeedZ: 20, maxAccel: accel, maxAccelZ: 300, cornerVelocity: 8, minCruiseRatio: 0.5,
  retractLength: 0.8, retractSpeed: 60, zHop: 0.4, hotendFlow: 24, startGcode: plainStart({ x: bed / 2 - 50, y: 0.5, length: 100, warm: 140 }), endGcode: plainEnd(10, Math.round(bed * 0.8)),
});
const ender = (id: string, name: string, z: number, more: Partial<Printer> = {}): Printer => make({
  id, name, bedX: 220, bedY: 220, bedZ: z, ...M, maxSpeed: 180, maxSpeedZ: 10, maxAccel: 1000, maxAccelZ: 100, cornerVelocity: 8,
  retractLength: 1, retractSpeed: 45, zHop: 0.2, hotendFlow: 12, startGcode: plainStart({ x: 2, y: 10, length: 130, up: true }), endGcode: plainEnd(5, 200), ...more,
});
/** Handled by the maker's own program; the size and limits still matter for the plate and the time estimate. */
const through = (id: string, name: string, bed: [number, number, number], program: string, more: Partial<Printer> = {}): Printer => make({
  id, name, bedX: bed[0], bedY: bed[1], bedZ: bed[2], flavor: 'marlin', maxSpeed: 500, maxSpeedZ: 20, maxAccel: 20000, maxAccelZ: 500, cornerVelocity: 9,
  retractLength: 0.8, retractSpeed: 30, zHop: 0.4, hotendFlow: 28, startGcode: '; made for preview only', endGcode: '; made for preview only', handoff: program, ...more,
});

/** In the order of the list; the first word of a name is its group. */
export const MAKERS: Printer[] = [
  k('k2-pro', 'Creality K2 Pro', 300, 300, { slots: 4, maxSpeed: 800, maxSpeedZ: 10, startGcode: CREALITY_LINE, toolChangeTime: 54 }),
  k('k2', 'Creality K2', 260, 260, { slots: 4, maxSpeed: 800, maxSpeedZ: 5, maxAccelZ: 100, startGcode: CREALITY_LINE, toolChangeTime: 54 }),
  k('k1-max', 'Creality K1 Max', 300, 300),
  k('k1c', 'Creality K1C', 220, 250, { maxSpeedZ: 10 }),
  k('k1', 'Creality K1', 220, 250),
  k('k1-se', 'Creality K1 SE', 220, 250, { maxSpeedZ: 30, maxAccelZ: 500 }),
  k('hi', 'Creality Hi', 260, 300, { slots: 4, maxSpeed: 300, maxAccel: 12000, maxAccelZ: 500, hotendFlow: 24, startGcode: CREALITY_LINE, endGcode: 'G1 X0 Y180 F8000\nEND_PRINT', toolChangeTime: 90 }),
  k('e3v3', 'Creality Ender-3 V3', 220, 250, { maxSpeedZ: 300, maxAccelZ: 10000, retractLength: 0.6, zHop: 0.2 }),
  k('e3v3-plus', 'Creality Ender-3 V3 Plus', 300, 330, { maxSpeedZ: 30, maxAccelZ: 500, retractLength: 0.6, zHop: 0.12 }),
  make({ id: 'e3v3-ke', name: 'Creality Ender-3 V3 KE', bedX: 220, bedY: 220, bedZ: 245, flavor: 'klipper', maxSpeed: 500, maxSpeedZ: 30, maxAccel: 8000, maxAccelZ: 300, cornerVelocity: 7, minCruiseRatio: 0.5, retractLength: 0.5, retractSpeed: 30, zHop: 0.2, hotendFlow: 24, startGcode: plainStart({ x: 2, y: 20, length: 125, up: true, level: 'BED_MESH_CALIBRATE PROBE_COUNT=5,5' }), endGcode: plainEnd(2, 215) }),
  ender('e3v3-se', 'Creality Ender-3 V3 SE', 250, { maxSpeed: 250, maxSpeedZ: 5, maxAccel: 2500, maxAccelZ: 500, cornerVelocity: 10, retractLength: 1.2, retractSpeed: 40, hotendFlow: 15 }),
  ender('e3v2', 'Creality Ender-3 / Pro / V2', 250, { retractLength: 5, retractSpeed: 45, maxAccel: 500, wipeDistance: 0, toolRetract: 5, hotendFlow: 10 }),
  ender('e3s1', 'Creality Ender-3 S1', 270),
  ender('e5s1', 'Creality Ender-5 S1', 300, { maxSpeed: 250, maxSpeedZ: 5, maxAccel: 2000, hotendFlow: 15 }),
  make({ id: 'cr10se', name: 'Creality CR-10 SE', bedX: 220, bedY: 220, bedZ: 265, flavor: 'klipper', maxSpeed: 600, maxSpeedZ: 30, maxAccel: 8000, maxAccelZ: 500, cornerVelocity: 8, minCruiseRatio: 0.5, retractLength: 0.8, retractSpeed: 30, zHop: 0.4, hotendFlow: 24, startGcode: plainStart({ x: 10, y: 20, length: 125, up: true }), endGcode: plainEnd(2, 215) }),

  through('bbl-a1', 'Bambu Lab A1', [256, 256, 256], 'Bambu Studio', { slots: 4, maxAccel: 12000, maxSpeedZ: 30, toolChangeTime: 90 }),
  through('bbl-a1m', 'Bambu Lab A1 mini', [180, 180, 180], 'Bambu Studio', { slots: 4, maxSpeedZ: 30, toolChangeTime: 90 }),
  through('bbl-p1s', 'Bambu Lab P1S / P1P', [256, 256, 250], 'Bambu Studio', { slots: 4, toolChangeTime: 90 }),
  through('bbl-p2s', 'Bambu Lab P2S', [256, 256, 256], 'Bambu Studio', { slots: 4, toolChangeTime: 90 }),
  through('bbl-x1c', 'Bambu Lab X1 Carbon', [256, 256, 250], 'Bambu Studio', { slots: 4, toolChangeTime: 90 }),

  through('prusa-core', 'Prusa CORE One', [250, 220, 270], 'PrusaSlicer', { maxSpeed: 350, maxAccel: 7000, maxSpeedZ: 12 }),
  through('prusa-mk4s', 'Prusa MK4S', [250, 210, 220], 'PrusaSlicer', { maxSpeed: 300, maxAccel: 4000, maxSpeedZ: 40 }),
  through('prusa-mk4', 'Prusa MK4', [250, 210, 220], 'PrusaSlicer', { maxSpeed: 300, maxAccel: 4000, maxSpeedZ: 12 }),
  through('prusa-xl', 'Prusa XL', [360, 360, 360], 'PrusaSlicer', { slots: 5, maxSpeed: 400, maxAccel: 7000, maxSpeedZ: 12, toolChangeTime: 15 }),
  make({ id: 'prusa-mk3s', name: 'Prusa MK3S / MK3S+', bedX: 250, bedY: 210, bedZ: 210, ...M, maxSpeed: 200, maxSpeedZ: 12, maxAccel: 1250, maxAccelZ: 200, cornerVelocity: 8, retractLength: 0.8, retractSpeed: 35, zHop: 0.4, hotendFlow: 11.5, pauseGcode: 'M601', startGcode: `G90
M83
M104 S{temp_first}
M140 S{bed_first}
M190 S{bed_first}
M109 S{temp_first}
G28 W
G80
G1 Z0.2 F720
G1 Y-3 F1000
G92 E0
G1 X60 E9 F1000
G1 X100 E12 F1000
G92 E0`, endGcode: 'G1 Z{min(max_z+30,bed_z)} F720\nG1 X0 Y200 F3600\nM104 S0\nM140 S0\nM107\nM84' }),
  make({ id: 'prusa-mini', name: 'Prusa MINI+', bedX: 180, bedY: 180, bedZ: 180, ...M, maxSpeed: 180, maxSpeedZ: 12, maxAccel: 1250, maxAccelZ: 400, cornerVelocity: 8, retractLength: 3.2, retractSpeed: 70, zHop: 0.2, hotendFlow: 11, wipeDistance: 1, pauseGcode: 'M601', startGcode: `G90
M83
G28
M140 S{bed_first}
M104 S170
M109 R170
M190 S{bed_first}
G29
M104 S{temp_first}
G92 E0
G1 X0 Y-2 Z3 F2400
M109 S{temp_first}
G1 X10 Z0.2 F1000
G1 X70 E8 F900
G1 X140 E10 F700
G92 E0`, endGcode: 'G1 Z{min(max_z+30,bed_z)} F720\nG1 X170 Y170 F4200\nM104 S0\nM140 S0\nM107\nM84' }),

  make({ id: 'centauri-carbon', name: 'Elegoo Centauri Carbon', bedX: 256, bedY: 256, bedZ: 256, flavor: 'klipper', plain: true, maxSpeed: 500, maxSpeedZ: 20, maxAccel: 20000, maxAccelZ: 500, cornerVelocity: 9, minCruiseRatio: 0, retractLength: 0.8, retractSpeed: 30, zHop: 0.4, hotendFlow: 28, startGcode: `M220 S100
M221 S100
M104 S140
M140 S{bed_first}
G90
M83
G28
M729
M190 S{bed_first}
M109 S{temp_first}
G1 X80 Y1 F12000
G1 Z0.3 F600
G92 E0
G1 X180 E12 F1200
G92 E0
G1 Z2 F600`, endGcode: plainEnd(202, 250) }),
  neptune('neptune4', 'Elegoo Neptune 4 / 4 Pro', 230, 265, 10000),
  neptune('neptune4-plus', 'Elegoo Neptune 4 Plus', 325, 385, 8000),
  neptune('neptune4-max', 'Elegoo Neptune 4 Max', 426, 480, 5000),
  make({ id: 'neptune3-pro', name: 'Elegoo Neptune 3 Pro', bedX: 230, bedY: 230, bedZ: 280, ...M, maxSpeed: 180, maxSpeedZ: 10, maxAccel: 1000, maxAccelZ: 100, cornerVelocity: 8, retractLength: 1.5, retractSpeed: 30, zHop: 0.4, hotendFlow: 13, startGcode: plainStart({ x: 65, y: 0.5, length: 100, warm: 140, level: 'M420 S1' }), endGcode: plainEnd(10, 184) }),

  make({ id: 'kobra-s1', name: 'Anycubic Kobra S1', bedX: 250, bedY: 250, bedZ: 250, flavor: 'klipper', plain: true, maxSpeed: 600, maxSpeedZ: 15, maxAccel: 10000, maxAccelZ: 500, cornerVelocity: 9, retractLength: 0.8, retractSpeed: 40, zHop: 0.4, hotendFlow: 28, startGcode: 'G9111 bedTemp={bed_first} extruderTemp={temp_first}', endGcode: 'G92 E0\nG1 E-2 F3000\nG1 Z{min(max_z+2,bed_z)} F900\nG1 X44 F12000\nG1 Y250 F12000\nM140 S0\nM104 S0\nM107\nM84' }),
  make({ id: 'kobra3', name: 'Anycubic Kobra 3', bedX: 255, bedY: 255, bedZ: 260, flavor: 'klipper', plain: true, maxSpeed: 600, maxSpeedZ: 10, maxAccel: 15000, maxAccelZ: 500, cornerVelocity: 9, retractLength: 1, retractSpeed: 60, zHop: 0.4, hotendFlow: 24, startGcode: 'G9111 bedTemp={bed_first} extruderTemp={temp_first}', endGcode: 'G92 E0\nG1 E-2 F3600\nG1 Z{min(max_z+2,bed_z)} F900\nG1 X250 Y220 F12000\nM140 S0\nM104 S0\nM107\nM84' }),
  make({ id: 'kobra2-pro', name: 'Anycubic Kobra 2 Pro', bedX: 220, bedY: 220, bedZ: 250, flavor: 'klipper', plain: true, maxSpeed: 500, maxSpeedZ: 16, maxAccel: 20000, maxAccelZ: 1000, cornerVelocity: 9, retractLength: 1.5, retractSpeed: 30, zHop: 0.2, hotendFlow: 22, startGcode: plainStart({ x: 60, y: 2, length: 100 }), endGcode: plainEnd(5, 209) }),
  make({ id: 'kobra2', name: 'Anycubic Kobra 2 / 2 Neo', bedX: 220, bedY: 220, bedZ: 250, ...M, maxSpeed: 250, maxSpeedZ: 8, maxAccel: 2500, maxAccelZ: 800, cornerVelocity: 10, retractLength: 2, retractSpeed: 60, zHop: 0.2, hotendFlow: 18, startGcode: plainStart({ x: 10, y: 3, length: 100, level: 'M420 S1' }), endGcode: plainEnd(5, 209) }),
];
