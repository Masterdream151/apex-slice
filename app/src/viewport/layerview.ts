/** layerview.ts: shows layer heights on the models themselves, as colour and, close up, as the lines between layers. */
import * as THREE from 'three';
import type { Plan } from '../app/layers';
import { tint } from '../app/layers';
import type { Process } from '../engine/settings';

const W = 256, H = 128;
const data = new Float32Array(W * H * 4), tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
/** shared by the materials of all parts; `at`: the height one points at and how far around it is lit up */
export const layerView = { on: { value: 0 }, tex: { value: tex }, top: { value: 1 }, at: { value: new THREE.Vector2(0, 0) } };
export const FINE = '#22e6ff', THICK = '#ff9f2e', NORMAL = '#c3ccd9';
const glsl = (c: string): string => { const q = new THREE.Color(c); return `vec3(${[q.r, q.g, q.b].map((v) => v.toFixed(4)).join(', ')})`; };

export const LAYER_VERTEX = { declare: 'varying float vLayerZ;', main: 'vLayerZ = (modelMatrix * vec4(transformed, 1.0)).z;' };
export const LAYER_FRAGMENT = {
  declare: 'varying float vLayerZ;\nuniform float uLayerOn;\nuniform highp sampler2D uLayerTex;\nuniform float uLayerTop;\nuniform vec2 uLayerAt;',
  main: `if (uLayerOn > 0.5) {
  int li = int(clamp(vLayerZ / uLayerTop, 0.0, 0.99999) * ${W * H}.0);
  vec4 lq = texelFetch(uLayerTex, ivec2(li % ${W}, li / ${W}), 0);
  vec3 lc = mix(${glsl(NORMAL)}, lq.r < 0.0 ? ${glsl(FINE)} : ${glsl(THICK)}, abs(lq.r));
  float px = max(fwidth(vLayerZ), 1e-5), ld = min(vLayerZ - lq.g, lq.b - vLayerZ);
  lc *= 1.0 - 0.5 * (1.0 - smoothstep(0.4, 1.4, ld / px)) * smoothstep(3.0, 8.0, (lq.b - lq.g) / px);
  lc = mix(lc, vec3(1.0), 0.45 * (1.0 - smoothstep(uLayerAt.y * 0.6, uLayerAt.y, abs(vLayerZ - uLayerAt.x))) * step(0.001, uLayerAt.y));
  diffuseColor.rgb = lc;
}`,
};
/** Write the layers into the picture the shader reads. */
export function showPlan(p: Plan, process: Process): void {
  const n = W * H, { top, height, count } = p.grid;
  let k = 0;
  for (let i = 0; i < n; i++) {
    const z = ((i + 0.5) / n) * p.maxZ;
    while (k < count - 1 && top[k] < z) k++;
    data[i * 4] = Math.max(-1, Math.min(1, tint(height[k], process, [p.lo, p.hi]))); data[i * 4 + 1] = top[k] - height[k]; data[i * 4 + 2] = top[k];
  }
  tex.needsUpdate = true; layerView.top.value = p.maxZ;
}
