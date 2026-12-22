import { $, THREE, calm, choice, createStage, material, solid, INK, SAGE } from './kit.js';

// Shape from geometry/geometry.json: 12 strut ends, 6 struts, 24 cords. One unit is half a strut.
const ENDS = [[0, .5, 1], [0, .5, -1], [0, -.5, 1], [0, -.5, -1], [1, 0, .5], [-1, 0, .5], [1, 0, -.5], [-1, 0, -.5], [.5, 1, 0], [.5, -1, 0], [-.5, 1, 0], [-.5, -1, 0]];
const STRUTS = [[0, 1], [2, 3], [4, 5], [6, 7], [8, 9], [10, 11]];
const CORDS = [[3, 9], [0, 5], [2, 11], [4, 9], [1, 10], [2, 9], [5, 11], [6, 9], [1, 7], [7, 10], [0, 4], [2, 4], [1, 8], [1, 6], [3, 11], [3, 7], [0, 10], [3, 6], [6, 8], [5, 10], [7, 11], [0, 8], [2, 5], [4, 8]];
const HANG = [0, 3, 4, 7];                          // P1, P4, P5 and P8 carry the box
const HALF = 0.15, BOX = [0.05, 0.03, 0.0125];      // 300 mm struts, 100 x 60 x 25 mm box
const DT = 1 / 120, SUB = 24, h = DT / SUB;
const CORD_K = 260, TETHER_K = 110, MAT_K = 9000;   // N/m. Estimates, not measured

/** Points joined by stiff rods and by cords that only pull. Metres, z up. */
class Body {
  constructor() { this.p = []; this.v = []; this.w = []; this.links = []; }
  add(p, mass) { this.p.push([...p]); this.v.push([0, 0, 0]); this.w.push(1 / mass); return this.p.length - 1; }
  dist(a, b) { return Math.hypot(...this.p[a].map((x, k) => x - this.p[b][k])); }
  join(a, b, k = Infinity, slack = 1, damp = 0) { this.links.push({ a, b, rest: this.dist(a, b) * slack, k, cord: k !== Infinity, damp }); }
  step(g) {
    const { p, v, w } = this, old = p.map(q => [...q]);
    for (const l of this.links) if (l.damp) {        // cords lose some energy as they stretch
      const d = p[l.a].map((x, k) => x - p[l.b][k]), n = Math.hypot(...d);
      if (n < l.rest) continue;
      const f = d.reduce((s, x, k) => s + x / n * (v[l.a][k] - v[l.b][k]), 0) * l.damp * h;
      for (let k = 0; k < 3; k++) { v[l.a][k] -= f * w[l.a] * d[k] / n; v[l.b][k] += f * w[l.b] * d[k] / n; }
    }
    for (let i = 0; i < p.length; i++) { v[i][2] -= g * h; for (let k = 0; k < 3; k++) p[i][k] += v[i][k] * h; }
    for (const l of this.links) {
      const d = p[l.a].map((x, k) => x - p[l.b][k]), n = Math.hypot(...d), c = n - l.rest;
      if (l.cord && c <= 0) continue;
      const s = -c / (w[l.a] + w[l.b] + (l.cord ? 1 / (l.k * h * h) : 0)) / n;
      for (let k = 0; k < 3; k++) { p[l.a][k] += s * w[l.a] * d[k]; p[l.b][k] -= s * w[l.b] * d[k]; }
    }
    for (let i = 0; i < p.length; i++) if (p[i][2] < 0) {      // a thin rubber mat: springy, with grip
      p[i][2] -= p[i][2] * w[i] / (w[i] + 1 / (MAT_K * h * h));
      for (const k of [0, 1]) p[i][k] = old[i][k] + (p[i][k] - old[i][k]) * 0.3;
      p[i].hit = true;
    } else p[i].hit = false;
    for (let i = 0; i < p.length; i++) for (let k = 0; k < 3; k++) v[i][k] = (p[i][k] - old[i][k]) / h * (p[i].hit ? 0.955 : 1);
  }
}

const TILT = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.42, 0.3, 0.2));
const turned = ([x, y, z], s = 1) => new THREE.Vector3(x * s, y * s, z * s).applyQuaternion(TILT).toArray();
const CORNERS = [[1, 1, 1], [-1, -1, 1], [1, -1, -1], [-1, 1, -1]].map(c => c.map((s, k) => s * BOX[k]));

function box(b, mass) {
  const ids = CORNERS.map(c => b.add(turned(c), mass / 4));
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) b.join(ids[i], ids[j]);
  return ids;
}
function pod() {
  const b = new Body();
  ENDS.forEach(e => b.add(turned(e, HALF), 0.012));
  STRUTS.forEach(([a, c]) => b.join(a, c));
  CORDS.forEach(([a, c]) => b.join(a, c, CORD_K, 0.9, 0.5));
  b.box = box(b, 0.12);
  // each cord end goes to the box corner that is nearest to it
  const corner = HANG.map(e => b.box.reduce((m, c) => b.dist(e, c) < b.dist(e, m) ? c : m));
  HANG.forEach((e, i) => b.join(e, corner[i], TETHER_K, 0.8, 0.5));
  return b;
}
function bare() { const b = new Body(); b.box = box(b, 0.12); [[1, 1, -1], [-1, -1, -1], [1, -1, 1], [-1, 1, 1]].forEach(c => { const i = b.add(turned(c.map((s, k) => s * BOX[k])), 0.004); b.box.forEach(j => b.join(i, j)); }); return b; }

const stage = createStage({ size: 620, eye: [420, -2150, 800], target: [0, 0, 400], cell: 100 });
if (stage) start();

function start() {
  const { scene } = stage, U = 1000, up = new THREE.Vector3(0, 1, 0), SIDE = 0.34;
  const rubber = solid(new THREE.BoxGeometry(1200, 560, 6), 0x3A3B36); rubber.position.z = -3.4; scene.add(rubber);
  const wood = material(0xC99A5B), cord = material(INK, { roughness: 0.9 }), shell = material(0x2F3A33), band = material(0x6E7355);
  const rod = (r, m) => { const o = solid(new THREE.CylinderGeometry(r, r, 1, 14), m); scene.add(o); return o; };
  const lay = (o, a, b, r = 1) => {
    const A = new THREE.Vector3(...a).multiplyScalar(U), B = new THREE.Vector3(...b).multiplyScalar(U), d = B.clone().sub(A);
    o.position.copy(A).addScaledVector(d, 0.5); o.scale.set(r, d.length(), r); o.quaternion.setFromUnitVectors(up, d.normalize());
  };
  const crate = () => { const g = new THREE.Group(); g.add(solid(new THREE.BoxGeometry(100, 60, 25), shell)); const s = solid(new THREE.BoxGeometry(101, 14, 26), SAGE); g.add(s); scene.add(g); return g; };
  const view = { struts: STRUTS.map(() => rod(4, wood)), cords: CORDS.map(() => rod(1.25, cord)), ties: HANG.map(() => rod(1.4, band)), tips: ENDS.map(() => { const o = solid(new THREE.SphereGeometry(6, 16, 12), 0xE4DFCF); scene.add(o); return o; }), pod: crate(), bare: crate() };

  let height = 0.2, g = 9.81, slow = false, P, B, falling = false, t = 0, trace = [[], []], last, ease = [0, 0];
  const mean = (b, what) => [0, 1, 2].map(k => b.box.reduce((s, i) => s + b[what][i][k], 0) / 4);
  const place = (b, x) => { const low = Math.min(...b.p.map(p => p[2])); b.p.forEach(p => { p[0] += x; p[2] += height - low; }); b.v.forEach(v => v.fill(0)); };

  // let the cords pull the frame tight before the first drop
  const settled = pod();
  for (let i = 0; i < 6000; i++) { settled.step(0); settled.v.forEach(v => v.forEach((_, k) => { v[k] *= 0.98; })); }
  const mid = [0, 1, 2].map(k => settled.p.slice(0, 12).reduce((s, p) => s + p[k], 0) / 12);
  settled.p.forEach(p => p.forEach((_, k) => { p[k] -= mid[k]; }));

  function reset() {
    P = Object.assign(new Body(), { p: settled.p.map(p => [...p]), v: settled.p.map(() => [0, 0, 0]), w: settled.w, links: settled.links, box: settled.box });
    B = bare(); place(P, -SIDE); place(B, SIDE);
    falling = false; t = 0; trace = [[], []]; ease = [0, 0]; last = [mean(P, 'v'), mean(B, 'v')];
    $('drop').textContent = 'Drop'; draw(); chart();
  }

  function step() {
    if (!falling) return;
    for (let i = slow ? SUB / 8 : SUB; i > 0; i--) {
      P.step(g); B.step(g); t += h;
      [P, B].forEach((b, i) => {                     // what a sensor in the box would feel, filtered at 184 Hz like the real logger
        const v = mean(b, 'v'), a = Math.hypot(v[0] - last[i][0], v[1] - last[i][1], v[2] - last[i][2] + g * h) / h;
        last[i] = v; ease[i] += (a - ease[i]) * (1 - Math.exp(-h * 2 * Math.PI * 184));
        if (t < 2.4) trace[i].push([t, ease[i]]);
      });
    }
    if (t > 6) falling = false;
  }

  function draw() {
    STRUTS.forEach(([a, b], i) => lay(view.struts[i], P.p[a], P.p[b]));
    CORDS.forEach(([a, b], i) => lay(view.cords[i], P.p[a], P.p[b]));
    HANG.forEach((_, i) => { const l = P.links[P.links.length - 4 + i]; lay(view.ties[i], P.p[l.a], P.p[l.b]); });
    ENDS.forEach((_, i) => view.tips[i].position.set(...P.p[i]).multiplyScalar(U));
    for (const [b, o] of [[P, view.pod], [B, view.bare]]) {
      const q = b.box.map(i => new THREE.Vector3(...b.p[i]));
      const x = q[0].clone().add(q[2]).sub(q[1]).sub(q[3]).normalize(), y = q[0].clone().add(q[3]).sub(q[1]).sub(q[2]); y.addScaledVector(x, -x.dot(y)).normalize();
      o.position.copy(q[0]).add(q[1]).add(q[2]).add(q[3]).multiplyScalar(U / 4);
      o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y)));
    }
  }

  const c = $('trace'), k2 = c.getContext('2d');
  function chart() {
    k2.clearRect(0, 0, 460, 220);
    k2.fillStyle = 'rgba(20,20,19,0.12)'; k2.fillRect(0, 196, 460, 2);
    const top = trace.reduce((m, l) => l.reduce((n, q) => Math.max(n, q[1]), m), 60), end = Math.max(0.9, t < 2.4 ? t : 2.4);
    trace.forEach((line, i) => {
      k2.beginPath(); k2.lineWidth = i ? 3 : 5; k2.strokeStyle = i ? '#B03A24' : '#141413'; k2.lineJoin = 'round';
      line.forEach(([x, a], n) => k2[n ? 'lineTo' : 'moveTo'](x / end * 456 + 2, 194 - a / top * 180));
      k2.stroke();
    });
  }

  $('drop').addEventListener('click', () => { if (falling || t > 0) reset(); falling = true; $('drop').textContent = 'Drop again'; });
  $('height').addEventListener('input', e => { height = +e.target.value / 100; $('cm').textContent = e.target.value + ' cm'; reset(); });
  choice('world', v => { g = +v; reset(); });
  $('slow').addEventListener('click', e => { slow = !slow; e.target.setAttribute('aria-pressed', slow); });
  reset();
  if (!calm) setTimeout(() => { if (!falling && t === 0) $('drop').click(); }, 1200);
  let frame = 0;
  stage.run(DT, step, () => { draw(); if (frame++ % 3 === 0) chart(); });
  window.sim = { get P() { return P; }, get B() { return B; }, get trace() { return trace; }, get t() { return t; }, step, reset, drop() { falling = true; }, set h(v) { height = v; }, set g(v) { g = v; } };
}
