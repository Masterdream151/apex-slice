/**
 * motion.ts: how long will the machine really take?
 *
 * Distance / speed is badly wrong for 3D prints because most moves are too short to reach
 * their commanded speed. This module reproduces what the firmware's look-ahead planner does:
 *
 *   1. Every corner gets a speed limit derived from the "square corner velocity" S. The path
 *      is imagined as cutting the corner on a small arc whose radius follows from the
 *      junction deviation δ = S²·(√2 − 1)/a, and the speed on that arc is capped by the
 *      centripetal acceleration a.
 *   2. A backward sweep limits each entry speed so the head can still brake in time, using
 *      v² = u² + 2·a·d.
 *   3. A forward sweep does the same for acceleration. What remains is a trapezoid
 *      (accelerate, cruise, brake) whose duration is known exactly.
 *
 * Klipper additionally caps the peak speed of short zig-zags (minimum_cruise_ratio); the
 * same cap is applied here because it dominates the timing of solid infill.
 */
export interface MotionLimits {
  speed: number; speedZ: number; accelZ: number;
  corner: number;
  cruiseRatio: number;
  speedE: number; accelE: number;
}

export class MotionModel {
  readonly lim: MotionLimits;
  corner: number;
  /** seconds spent so far */
  time = 0;
  /** optional sink receiving each move's duration in order */
  sink: ((moveId: number, seconds: number) => void) | null = null;

  // Pending chain of moves without a full stop (struct of arrays, grown on demand)
  private n = 0;
  private cap = 1024;
  private d = new Float64Array(1024); private a = new Float64Array(1024); private v2 = new Float64Array(1024);
  private j2 = new Float64Array(1024); private s2 = new Float64Array(1024);
  private id = new Int32Array(1024);
  private rs = new Float64Array(1024); private re = new Float64Array(1024); private rc = new Float64Array(1024);
  private px = 0; private py = 0; private pz = 0; private pe = 0; private pjd = 0;

  constructor(lim: MotionLimits) { this.lim = lim; this.corner = lim.corner; }

  private grow(): void {
    const c = (this.cap *= 2);
    const g = (o: Float64Array): Float64Array<ArrayBuffer> => { const x = new Float64Array(c); x.set(o); return x; };
    this.d = g(this.d); this.a = g(this.a); this.v2 = g(this.v2); this.j2 = g(this.j2); this.s2 = g(this.s2);
    this.rs = g(this.rs); this.re = g(this.re); this.rc = g(this.rc);
    const i = new Int32Array(c); i.set(this.id); this.id = i;
  }

  /** Dwell or macro: the queue drains, then the clock advances. */
  wait(seconds: number): void { this.flush(); this.time += seconds; }

  /** Queue one move. dx, dy, dz, de in mm; speed in mm/s; accel in mm/s². */
  move(id: number, dx: number, dy: number, dz: number, de: number, speed: number, accel: number): void {
    const L = this.lim;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1e-9) {
      // Extruder-only move (retract / prime): the toolhead stands still, so the chain ends here.
      if (Math.abs(de) < 1e-9) { this.sink?.(id, 0); return; }
      this.flush();
      const t = trapezoid(Math.abs(de), Math.min(speed, L.speedE), L.accelE);
      this.time += t;
      this.sink?.(id, t);
      return;
    }
    let v = Math.min(speed, L.speed), a = accel;
    if (dz !== 0) {
      const k = dist / Math.abs(dz);
      v = Math.min(v, L.speedZ * k);
      a = Math.min(a, L.accelZ * k);
    }
    const ux = dx / dist, uy = dy / dist, uz = dz / dist, ue = de / dist;
    if (this.n === this.cap) this.grow();
    const i = this.n;
    const v2 = v * v, jd = (this.corner * this.corner * (Math.SQRT2 - 1)) / a;
    let j = 0;
    if (i > 0) {
      const p = i - 1;
      const cos = -(this.px * ux + this.py * uy + this.pz * uz); // -1 = straight on, +1 = U-turn
      if (cos <= 0.999999) {
        const c = Math.max(cos, -0.999999);
        const sinH = Math.sqrt(0.5 * (1 - c)), R = sinH / (1 - sinH), tanH = sinH / Math.sqrt(0.5 * (1 + c));
        j = Math.min(R * jd * a, R * this.pjd * this.a[p], 0.5 * dist * tanH * a, 0.5 * this.d[p] * tanH * this.a[p], v2, this.v2[p]);
        // The extruder motor may not jump either (1 mm/s instantaneous change is always allowed).
        const de2 = Math.abs(ue - this.pe);
        if (de2 > 1e-9) j = Math.min(j, (1 / de2) ** 2);
        j = Math.min(j, this.j2[p] + 2 * this.a[p] * this.d[p]);
      }
    }
    this.d[i] = dist; this.a[i] = a; this.v2[i] = v2; this.j2[i] = j; this.id[i] = id;
    // Same limit under the reduced "accel-to-decel" budget.
    const sm = 1 - L.cruiseRatio;
    this.s2[i] = i > 0 ? Math.min(j, this.s2[i - 1] + 2 * this.a[i - 1] * sm * this.d[i - 1]) : 0;
    this.px = ux; this.py = uy; this.pz = uz; this.pe = ue; this.pjd = jd;
    this.n++;
    if (this.n >= 60000) this.flush(); // bound memory on endless spirals
  }

  /** Bring the chain to a stop and account for it. */
  flush(): void {
    const n = this.n;
    if (!n) return;
    const { d, a, v2, j2, s2, rs, re, rc } = this;
    const sm = 1 - this.lim.cruiseRatio;
    let end2 = 0, endS = 0, peak = 0;
    let hold = -1; // moves [i+1 … hold] are waiting to learn their peak speed
    for (let i = n - 1; i >= 0; i--) {
      const reach = end2 + 2 * a[i] * d[i], start = Math.min(j2[i], reach);
      const reachS = endS + 2 * a[i] * sm * d[i], startS = Math.min(s2[i], reachS);
      re[i] = end2; rs[i] = start;
      if (startS < reachS) { // this move has room to speed up
        if (startS + 2 * a[i] * sm * d[i] > endS || hold >= 0) {
          peak = Math.min(v2[i], (startS + reachS) * 0.5);
          if (hold >= 0) {
            let m = peak;
            for (let k = i + 1; k <= hold; k++) { m = Math.min(m, rs[k]); rc[k] = m; }
            hold = -1;
          }
        }
        rc[i] = Math.min((start + reach) * 0.5, v2[i], peak);
      } else if (hold < 0) hold = i;
      end2 = start; endS = startS;
    }
    if (hold >= 0) for (let k = 0; k <= hold; k++) rc[k] = rs[k];
    for (let i = 0; i < n; i++) {
      const c2 = rc[i], c = Math.sqrt(c2), s = Math.sqrt(Math.min(rs[i], c2)), e = Math.sqrt(Math.min(re[i], c2));
      let t = 0;
      if (c > 1e-6) {
        const da = (c2 - s * s) / (2 * a[i]), db = (c2 - e * e) / (2 * a[i]);
        t = (c - s) / a[i] + (c - e) / a[i] + Math.max(0, d[i] - da - db) / c;
      }
      this.time += t;
      this.sink?.(this.id[i], t);
    }
    this.n = 0;
  }
}

function trapezoid(d: number, v: number, a: number): number {
  return d >= (v * v) / a ? d / v + v / a : 2 * Math.sqrt(d / a);
}
