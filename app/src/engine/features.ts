/** Feature types shared by the generator (writes `;TYPE:` comments) and the parser (reads them back). */
export enum Feat {
  Outer = 0, Overhang, Inner, Gap, Sparse, Solid, Top, Bottom, Bridge, Support, Interface, Skirt, Brim, Prime, Ironing, Over, Custom, Travel, Wipe,
}
export interface FeatInfo { id: Feat; gcode: string; label: string; color: string }

/** Order matters: index === Feat value, and moves that print nothing come last, from Travel on. Names follow the OrcaSlicer/PrusaSlicer dialect so other viewers understand our files. */
export const FEATURES: FeatInfo[] = [
  { id: Feat.Outer, gcode: 'Outer wall', label: 'Outer wall', color: '#22e6ff' },
  { id: Feat.Overhang, gcode: 'Overhang wall', label: 'Overhang wall', color: '#3b6cff' },
  { id: Feat.Inner, gcode: 'Inner wall', label: 'Inner wall', color: '#ff9f2e' },
  { id: Feat.Gap, gcode: 'Gap infill', label: 'Gap fill', color: '#fff27a' },
  { id: Feat.Sparse, gcode: 'Sparse infill', label: 'Infill', color: '#ff4d5e' },
  { id: Feat.Solid, gcode: 'Internal solid infill', label: 'Internal solid', color: '#a45cff' },
  { id: Feat.Top, gcode: 'Top surface', label: 'Top surface', color: '#ff5fd2' },
  { id: Feat.Bottom, gcode: 'Bottom surface', label: 'Bottom surface', color: '#6f8bff' },
  { id: Feat.Bridge, gcode: 'Bridge', label: 'Bridge', color: '#5ac8ff' },
  { id: Feat.Support, gcode: 'Support', label: 'Support', color: '#39ff88' },
  { id: Feat.Interface, gcode: 'Support interface', label: 'Support interface', color: '#c6ff3d' },
  { id: Feat.Skirt, gcode: 'Skirt', label: 'Skirt', color: '#0fd3a7' },
  { id: Feat.Brim, gcode: 'Brim', label: 'Brim', color: '#12b886' },
  { id: Feat.Prime, gcode: 'Prime tower', label: 'Prime tower', color: '#d8c9a3' },
  { id: Feat.Ironing, gcode: 'Ironing', label: 'Ironing', color: '#ffc4ee' },
  { id: Feat.Over, gcode: 'Internal Bridge', label: 'Over infill', color: '#7f7dff' },
  { id: Feat.Custom, gcode: 'Custom', label: 'Start / custom', color: '#8b93a1' },
  { id: Feat.Travel, gcode: 'Travel', label: 'Travel', color: '#5b6472' },
  { id: Feat.Wipe, gcode: 'Wipe', label: 'Wipe', color: '#e5e7eb' },
];

/** Aliases used by other slicers, so foreign G-code previews correctly too. */
export const TYPE_ALIASES: Record<string, Feat> = {
  'external perimeter': Feat.Outer, 'wall-outer': Feat.Outer, 'overhang perimeter': Feat.Overhang,
  perimeter: Feat.Inner, 'wall-inner': Feat.Inner, 'internal infill': Feat.Sparse, fill: Feat.Sparse,
  'solid infill': Feat.Solid, 'top solid infill': Feat.Top, skin: Feat.Top, 'bridge infill': Feat.Bridge, 'internal bridge infill': Feat.Over,
  'support material': Feat.Support, 'support-material': Feat.Support, 'support material interface': Feat.Interface, 'support-interface': Feat.Interface,
  'support transition': Feat.Interface, 'skirt/brim': Feat.Skirt, 'wipe tower': Feat.Prime, 'prime-tower': Feat.Prime, 'gap fill': Feat.Gap,
};
for (const f of FEATURES) TYPE_ALIASES[f.gcode.toLowerCase()] = f.id;
