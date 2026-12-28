/** Build plate: grid, millimetre labels, axes and the outline of the printable volume. */
import * as THREE from 'three';
import { Printer } from '../engine/settings';

const C = { plate: 0x1a1a1e, minor: 0x26262b, major: 0x37373e, edge: 0x5b5b66, box: 0x303036 };

export function buildBed(p: Printer): THREE.Group {
  const g = new THREE.Group();
  const { bedX: X, bedY: Y, bedZ: Z } = p;
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(X, Y), new THREE.MeshStandardMaterial({ color: C.plate, roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }));
  plate.position.set(X / 2, Y / 2, 0);
  plate.receiveShadow = true;
  g.add(plate);
  const lines = (step: number, color: number, skip: number, opacity: number): void => {
    const v: number[] = [];
    for (let x = 0; x <= X + 1e-6; x += step) if (!skip || Math.round(x) % skip) v.push(x, 0, 0, x, Y, 0);
    for (let y = 0; y <= Y + 1e-6; y += step) if (!skip || Math.round(y) % skip) v.push(0, y, 0, X, y, 0);
    g.add(segments(v, color, opacity));
  };
  lines(10, C.minor, 50, 1);
  lines(50, C.major, 0, 1);
  g.add(segments([0, 0, 0, X, 0, 0, X, 0, 0, X, Y, 0, X, Y, 0, 0, Y, 0, 0, Y, 0, 0, 0, 0], C.edge, 1));
  const top = [0, 0, Z, X, 0, Z, X, 0, Z, X, Y, Z, X, Y, Z, 0, Y, Z, 0, Y, Z, 0, 0, Z];
  g.add(segments([...top, 0, 0, 0, 0, 0, Z, X, 0, 0, X, 0, Z, X, Y, 0, X, Y, Z, 0, Y, 0, 0, Y, Z], C.box, 0.55));
  // Axes at the origin corner
  const a = Math.min(X, Y) * 0.08;
  g.add(segments([0, 0, 0.05, a, 0, 0.05], 0xff5a67, 1), segments([0, 0, 0.05, 0, a, 0.05], 0x39ff88, 1), segments([0, 0, 0, 0, 0, a], 0x4aa8ff, 1));
  const every = Math.max(X, Y) > 180 ? 50 : 20;
  for (let x = 0; x <= X; x += every) g.add(label(String(x), x, -Math.max(6, X * 0.022), 'center'));
  for (let y = every; y <= Y; y += every) g.add(label(String(y), -Math.max(7, X * 0.026), y, 'right'));
  return g;
}

function segments(v: number[], color: number, opacity: number): THREE.LineSegments {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }));
}

/** Numbers lie flat on the plate like engraved scale marks. */
function label(text: string, x: number, y: number, align: 'center' | 'right'): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const k = c.getContext('2d')!;
  k.font = '500 40px Barlow, system-ui, sans-serif';
  k.fillStyle = '#7d7d8a'; k.textAlign = 'center'; k.textBaseline = 'middle';
  k.fillText(text, 64, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(16, 8), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
  m.position.set(align === 'right' ? x - 2 : x, y, 0.02);
  return m;
}

export function disposeTree(o: THREE.Object3D): void {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    m.geometry?.dispose?.();
    for (const q of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) { (q as THREE.MeshBasicMaterial).map?.dispose?.(); q.dispose(); }
  });
}

/** Nozzle tip at the origin. The heater block above it is see-through so it never hides the bead being laid. */
export function buildNozzle(): THREE.Group {
  const g = new THREE.Group();
  const brass = new THREE.MeshStandardMaterial({ color: 0xf0b04c, roughness: 0.3, metalness: 0.35 });
  const glass = new THREE.MeshStandardMaterial({ color: 0xbfd4ff, roughness: 0.4, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false });
  const cyl = (r0: number, r1: number, h: number, z: number, m: THREE.Material, n = 28): void => { const c = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, h, n), m); c.rotation.x = Math.PI / 2; c.position.z = z + h / 2; g.add(c); };
  cyl(0.25, 1.7, 2.1, 0, brass);
  cyl(2.6, 2.6, 2, 2.1, brass, 6);
  const block = new THREE.Mesh(new THREE.BoxGeometry(7.5, 6, 3.6), glass);
  block.position.set(1, 0, 5.9);
  g.add(block, new THREE.LineSegments(new THREE.EdgesGeometry(block.geometry), new THREE.LineBasicMaterial({ color: 0x9fb4d8, transparent: true, opacity: 0.5 })));
  g.children[g.children.length - 1].position.copy(block.position);
  cyl(1.5, 1.5, 4, 7.7, glass);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.25, 40), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthTest: false }));
  ring.position.z = 0.03; ring.renderOrder = 5;
  g.add(ring);
  return g;
}
