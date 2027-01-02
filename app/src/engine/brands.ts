/**
 * brands.ts: filaments by name. Temperatures, density and melt limits are the figures commonly
 * published for each product; a temperature tower finds what suits one particular printer.
 */
import type { Filament } from './settings';

/** name, material, nozzle °C, bed °C, flow, mm³/s, g/cm³, price per kg, least and most fan % */
type Row = [string, 'PLA' | 'PETG' | 'ABS' | 'ASA' | 'TPU', number, number, number, number, number, number, number, number];
const ROWS: Row[] = [
  ['Bambu Lab PLA Basic', 'PLA', 220, 55, 0.98, 12, 1.26, 16, 100, 100], ['Bambu Lab PLA Matte', 'PLA', 220, 55, 0.98, 11, 1.32, 16, 100, 100], ['Bambu Lab PLA Silk+', 'PLA', 230, 55, 0.98, 7.5, 1.27, 16, 100, 100],
  ['Bambu Lab PETG HF', 'PETG', 245, 70, 0.95, 12, 1.28, 16, 20, 40], ['Bambu Lab PETG Basic', 'PETG', 255, 70, 0.95, 10, 1.25, 14, 10, 40], ['Bambu Lab ABS', 'ABS', 260, 100, 0.95, 12, 1.04, 16, 10, 60], ['Bambu Lab TPU 95A HF', 'TPU', 230, 35, 1, 12, 1.22, 39, 100, 100],
  ['Elegoo PLA', 'PLA', 210, 60, 0.98, 21, 1.25, 20, 50, 100], ['Elegoo PLA+', 'PLA', 220, 60, 0.98, 20, 1.25, 20, 50, 100], ['Elegoo Rapid PLA+', 'PLA', 220, 60, 0.98, 21, 1.25, 20, 60, 100], ['Elegoo PLA Matte', 'PLA', 220, 60, 0.98, 16, 1.25, 20, 60, 80], ['Elegoo PLA Silk', 'PLA', 230, 60, 0.98, 16, 1.32, 20, 60, 80],
  ['Elegoo PETG Pro', 'PETG', 240, 70, 0.98, 5, 1.25, 30, 10, 40], ['Elegoo Rapid PETG', 'PETG', 250, 70, 0.99, 18, 1.26, 30, 30, 80], ['Elegoo ABS', 'ABS', 270, 90, 0.98, 18, 1.1, 20, 10, 40], ['Elegoo ASA', 'ASA', 270, 90, 0.98, 12, 1.1, 20, 10, 80], ['Elegoo TPU 95A', 'TPU', 225, 35, 0.96, 3.2, 1.21, 20, 100, 100],
  ['eSUN PLA+', 'PLA', 220, 55, 0.98, 12, 1.25, 23, 100, 100], ['eSUN PLA Basic', 'PLA', 220, 55, 0.98, 16, 1.24, 12, 100, 100], ['eSUN PLA Matte', 'PLA', 220, 55, 0.99, 8, 1.32, 15, 100, 100], ['eSUN PETG', 'PETG', 240, 65, 0.98, 10, 1.27, 30, 30, 100],
  ['SUNLU PLA+', 'PLA', 220, 55, 1, 12, 1.23, 19, 100, 100], ['SUNLU PLA+ 2.0', 'PLA', 220, 55, 1, 12, 1.21, 19, 100, 100], ['SUNLU PLA Matte', 'PLA', 220, 55, 0.98, 12, 1.3, 26, 100, 100], ['SUNLU Silk PLA+', 'PLA', 230, 55, 0.98, 12, 1.25, 30, 100, 100], ['SUNLU PETG', 'PETG', 245, 60, 0.95, 14, 1.27, 23, 10, 30],
  ['Overture PLA', 'PLA', 220, 55, 0.98, 12, 1.2, 24, 100, 100], ['Overture PLA Pro', 'PLA', 220, 55, 0.95, 16, 1.27, 27, 100, 100], ['Overture Matte PLA', 'PLA', 220, 55, 0.98, 12, 1.22, 25, 100, 100], ['Overture ASA', 'ASA', 270, 100, 0.95, 8, 1.14, 30, 10, 60], ['Overture TPU', 'TPU', 220, 35, 0.95, 8, 1.18, 30, 100, 100],
  ['Polymaker PolyLite PLA', 'PLA', 220, 55, 0.95, 15, 1.24, 25, 100, 100], ['Polymaker PolyTerra PLA', 'PLA', 220, 55, 0.98, 22, 1.31, 25, 100, 100], ['Polymaker PolyLite PETG', 'PETG', 255, 70, 0.95, 11.5, 1.27, 30, 40, 90], ['Polymaker PolyLite ABS', 'ABS', 260, 100, 0.95, 12, 1.03, 27, 10, 80], ['Polymaker PolyLite ASA', 'ASA', 260, 100, 0.95, 12, 1.02, 24, 10, 80],
  ['JAYO PLA', 'PLA', 215, 55, 0.98, 12, 1.23, 20, 60, 100], ['JAYO PETG', 'PETG', 245, 55, 0.98, 12, 1.27, 30, 60, 100],
];
/** Everything a brand does not say comes from the plain filament of the same kind. */
export const brands = (of: (material: string) => Filament): Filament[] => ROWS.map(([name, material, temp, bed, flow, maxFlow, density, cost, fanMin, fanMax]) => ({
  ...of(material === 'ASA' ? 'ABS' : material), id: name.toLowerCase().replace(/\+/g, 'plus').replace(/[^a-z0-9]+/g, '-'), name, material, temp, tempFirst: temp, bed, bedFirst: bed, flow, maxFlow, density, cost, fanMin, fanMax,
}));
export const BRAND_NAMES = ['Bambu Lab', 'Elegoo', 'eSUN', 'SUNLU', 'Overture', 'Polymaker', 'JAYO'];
