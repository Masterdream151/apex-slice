import type { Own } from '../engine/regions';

/** What every importer returns: one object made of one or more triangle soups in a common frame (mm). */
export interface ImportedPart {
  name: string;
  /** 9 floats per triangle */
  positions: Float32Array;
  /** filament slot (0-based) if the file assigns one */
  slot?: number;
  /** per-triangle slot override: 0 = part filament, n = slot n-1 */
  paint?: Uint8Array;
  /** per-triangle marks for supports: 1 = here, 2 = none here */
  marks?: Uint8Array;
  /** settings the file gives this part alone */
  own?: Own;
  /** the text this part shows, if the slicer that saved the file made it from one */
  words?: Words;
}
export interface Words { text: string; font: string; bold: boolean }
export interface ImportedObject { name: string; parts: ImportedPart[]; own?: Own }
