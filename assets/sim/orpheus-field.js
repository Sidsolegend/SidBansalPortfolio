/* Sound field and bead physics for the ORPHEUS page. Origin at the focus, z up, millimetres in, SI forces out. */
const C = 331.3 * Math.sqrt(1 + 25 / 273.15), F0 = 40000, LAMBDA = C / F0 * 1000, K = 2 * Math.PI / LAMBDA;
const RHO = 1.19, RHO_BEAD = 20, F2 = 2 * (RHO_BEAD - RHO) / (2 * RHO_BEAD + RHO), VISCOSITY = 1.85e-5;
const FACE = 39.8, PITCH = 11.2;                    // emitting faces sit on a 39.8 mm sphere, rings at 11.2 and 22.4 mm
const LOUD = 1.2;                                   // Pa at 1 m from one transducer. An estimate, not measured
export const BEAD = 1;                              // radius, mm

/** Transducers on the lower cap, each aimed at the focus. The upper cap is the mirror image. */
export function layout(rings) {
  const out = [];
  for (const r of rings) for (let i = 0; i < 6 * r; i++) {
    const a = 2 * Math.PI * i / (6 * r), rho = r * PITCH, s = FACE / 39;
    out.push([rho * Math.cos(a) * s, rho * Math.sin(a) * s, -Math.sqrt(39 * 39 - rho * rho) * s]);
  }
  return out;
}

/** How a round piston beams: 1 straight ahead, less to the side. */
function beam(sin) {
  const q = (K * 5 * sin) ** 2 / 4;
  let term = 1, sum = 1;
  for (let n = 1; n < 12; n++) { term *= -q / (n * (n + 1)); sum += term; }
  return sum;
}

/** Tables over (distance from the axis, height). Phase only mixes three of them, so moving the trap is cheap. */
export class Field {
  static R = 12; static Z = 20; static H = 0.16;
  constructor(rings) {
    const { R, Z, H } = Field, nr = this.nr = Math.ceil(R / H) + 2, nz = this.nz = 2 * Math.ceil(Z / H) + 1, src = layout(rings);
    this.n = src.length * 2;
    this.U = [0, 1, 2].map(() => new Float64Array(nr * nz)); this.P = [0, 1, 2].map(() => new Float64Array(nr * nz));
    const w = 2 * Math.PI * F0, V = 2 * Math.PI * (BEAD * 1e-3) ** 3, a = V / (6 * RHO * C * C), b = V * F2 * RHO / 4 / (RHO * w) ** 2;
    const f = [new Float64Array(8), new Float64Array(8)];       // p, dp/dx, dp/dy, dp/dz as real, imaginary pairs
    for (let i = 0; i < nr; i++) for (let j = 0; j < nz; j++) {
      const x = i * H, z = (j - (nz - 1) / 2) * H;
      f.forEach((g, side) => {
        g.fill(0);
        for (const [sx, sy, sz0] of src) {
          const sz = side ? -sz0 : sz0, dx = x - sx, dy = -sy, dz = z - sz, r = Math.hypot(dx, dy, dz);
          const cos = -(dx * sx + dy * sy + dz * sz) / (r * FACE), A = LOUD * beam(Math.sqrt(Math.max(0, 1 - cos * cos))) / (r * 1e-3);
          const re = A * Math.cos(K * r), im = A * Math.sin(K * r), kr = K * 1e3, q = 1e3 / r;
          g[0] += re; g[1] += im;
          const gr = -kr * im - q * re, gi = kr * re - q * im;
          g[2] += gr * dx / r; g[3] += gi * dx / r; g[4] += gr * dy / r; g[5] += gi * dy / r; g[6] += gr * dz / r; g[7] += gi * dz / r;
        }
      });
      const [A, B] = f, at = i * nz + j;
      for (let m = 0; m < 8; m += 2) {
        const same = A[m] ** 2 + A[m + 1] ** 2 + B[m] ** 2 + B[m + 1] ** 2;
        const c = 2 * (A[m] * B[m] + A[m + 1] * B[m + 1]), s = 2 * (A[m + 1] * B[m] - A[m] * B[m + 1]), k = m ? -b : a;
        this.U[0][at] += k * same; this.U[1][at] += k * c; this.U[2][at] += k * s;
        if (!m) { this.P[0][at] = same; this.P[1][at] = c; this.P[2][at] = s; }
      }
    }
  }
  look(T, r, z, c, s) {
    const x = r / Field.H, y = z / Field.H + (this.nz - 1) / 2, i = Math.min(this.nr - 2, x | 0), j = Math.max(0, Math.min(this.nz - 2, y | 0)), u = x - i, v = y - j;
    const n = this.nz, k = i * n + j, g = t => (t[k] * (1 - v) + t[k + 1] * v) * (1 - u) + (t[k + n] * (1 - v) + t[k + n + 1] * v) * u;
    return g(T[0]) + c * g(T[1]) + s * g(T[2]);
  }
  /** Force on the bead in newtons, along the radius and up. */
  force(r, z, phase) {
    if (r > Field.R - 0.4 || Math.abs(z) > Field.Z - 0.4) return [0, 0];
    const c = Math.cos(phase), s = Math.sin(phase), d = Field.H, U = (a, b) => this.look(this.U, Math.abs(a), b, c, s);
    return [-(U(r + d, z) - U(r - d, z)) / (2e-3 * d), -(U(r, z + d) - U(r, z - d)) / (2e-3 * d)];
  }
  /** Peak pressure, Pa. */
  pressure(r, z, phase) { return Math.sqrt(Math.max(0, this.look(this.P, r, z, Math.cos(phase), Math.sin(phase)))); }
  /** Heights where a weightless bead would rest, on the axis. */
  nodes(phase) {
    const out = [], f = z => this.force(0, z, phase)[1];
    for (let z = -16; z < 16; z += 0.1) { const a = f(z), b = f(z + 0.1); if (a > 0 && b <= 0) out.push(z + 0.1 * a / (a - b)); }
    return out;
  }
}

const MASS = RHO_BEAD * 4 / 3 * Math.PI * (BEAD * 1e-3) ** 3;
export const WEIGHT = MASS * 9.81;
/** One step of the bead: trap, gravity and air drag. p in mm, v in mm/s. */
export function stepBead(b, field, phase, dt) {
  const r = Math.hypot(b.p[0], b.p[1]), [fr, fz] = field.force(r, b.p[2], phase), speed = Math.hypot(...b.v) * 1e-3;
  const re = 2 * RHO * speed * BEAD * 1e-3 / VISCOSITY, drag = 6 * Math.PI * VISCOSITY * BEAD * 1e-3 * (1 + 0.15 * re ** 0.687) / MASS;
  const F = [r > 1e-9 ? fr * b.p[0] / r : 0, r > 1e-9 ? fr * b.p[1] / r : 0, fz - WEIGHT];
  for (let k = 0; k < 3; k++) { b.v[k] = (b.v[k] + F[k] / MASS * 1e3 * dt) / (1 + drag * dt); b.p[k] += b.v[k] * dt; }
}
