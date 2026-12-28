/** What every importer returns: one object made of one or more triangle soups in a common frame (mm). */
export interface ImportedPart {
  name: string;
  /** 9 floats per triangle */
  positions: Float32Array;
  /** filament slot (0-based) if the file assigns one */
  slot?: number;
  /** per-triangle slot override: 0 = part filament, n = slot n-1 */
  paint?: Uint8Array;
}
export interface ImportedObject { name: string; parts: ImportedPart[] }
