import { $, THREE, calm, clamp, createDrive, createStage, material, solid, INK } from './kit.js';

// Sizes from docs/PARAMETERS.md, in mm. Most are still targets.
const RING_R = 34.8, TYRE = 1.5, RING_W = 4, SPAN = 74.6, HINGE_X = 18, HINGE_Y = 23, REACH = 14.3, PCB = [50, 30, 1.6], BAT = [55, 18, 12];
const MOTOR = { r: 4.25, l: 20 }, PROP_D = 65, G = 9810, DT = 1 / 120;
const WALL = { x: 520, y: 0, w: 40, d: 620, z0: 0, z1: 230 }, GATE = { x: -480, y: 0, w: 160, d: 620, z0: 105, z1: 135 };

const stage = createStage({ size: 210, eye: [-420, -330, 260], target: [0, 0, 50], cell: 50 });
if (stage) start();

function start() {
  const { scene } = stage, craft = new THREE.Group(), frame = material(0xF0EEE6), dark = material(0x26282C), green = material(0x1F6B3A), metal = material(0xB9BEC4, { metalness: 0.5, roughness: 0.35 });
  const add = (to, geo, mat, x = 0, y = 0, z = 0) => { const m = solid(geo, mat); m.position.set(x, y, z); to.add(m); return m; };
  const box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
  add(craft, box(...PCB), green); add(craft, box(...BAT), material(0x4A78B8), 0, 0, -PCB[2] / 2 - BAT[2] / 2);
  add(craft, box(8.5, 8.5, 8.5), dark, 25, 0, 5); const eye = add(craft, new THREE.CylinderGeometry(3, 3, 4, 20), metal, 30, 0, 5); eye.rotation.z = Math.PI / 2;
  for (const s of [1, -1]) for (const x of [HINGE_X, -HINGE_X]) add(craft, box(6, 8, 3), frame, x, s * (PCB[1] / 2 + 4), 0);

  const arms = [], rotors = [];
  for (const s of [1, -1]) {
    const arm = new THREE.Group(); arm.position.y = s * HINGE_Y; craft.add(arm); arms.push({ arm, s });
    const pin = add(arm, new THREE.CylinderGeometry(1.4, 1.4, 48, 12), metal); pin.rotation.z = Math.PI / 2;
    for (const f of [1, -1]) {
      const x = f * SPAN / 2, y = s * REACH, dx = x - f * HINGE_X, len = Math.hypot(dx, REACH);
      const bar = add(arm, box(len, 5, 3.2), frame, f * HINGE_X + dx / 2, y / 2, 0); bar.rotation.z = Math.atan2(y, dx);
      const holder = add(arm, new THREE.CylinderGeometry(6.2, 6.2, 9, 28), frame, x, y, -2); holder.rotation.x = Math.PI / 2;
      const can = add(arm, new THREE.CylinderGeometry(MOTOR.r, MOTOR.r, MOTOR.l, 24), metal, x, y, -MOTOR.l / 2 + 2); can.rotation.x = Math.PI / 2;
      const spin = new THREE.Group(); spin.position.set(x, y, 6); arm.add(spin);
      const ring = new THREE.Shape().absarc(0, 0, RING_R - TYRE, 0, 7); ring.holes.push(new THREE.Path().absarc(0, 0, RING_R - TYRE - 0.8, 0, 7));
      add(spin, new THREE.ExtrudeGeometry(ring, { depth: RING_W, bevelEnabled: false, curveSegments: 64 }), frame, 0, 0, -RING_W / 2);
      add(spin, new THREE.TorusGeometry(RING_R - TYRE / 2, TYRE / 2 + 0.3, 10, 72), dark);
      add(spin, new THREE.CylinderGeometry(3, 3, 5, 16), dark).rotation.x = Math.PI / 2;
      for (const k of [0, Math.PI]) { const blade = new THREE.Group(); blade.rotation.z = k; add(blade, box(PROP_D / 2 - 2, 7, 0.9), dark, PROP_D / 4, 0, 0).rotation.x = 0.28; spin.add(blade); }
      const blur = new THREE.Mesh(new THREE.CircleGeometry(RING_R - 3, 48), new THREE.MeshBasicMaterial({ color: INK, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })); spin.add(blur);
      rotors.push({ spin, blur, s, f, dir: s * f });
    }
  }
  scene.add(craft);
  for (const o of [WALL, GATE]) add(scene, box(o.w, o.d, o.z1 - o.z0), material(0xC8CDB0), o.x, o.y, (o.z0 + o.z1) / 2);
  for (const y of [GATE.d / 2 - 15, 15 - GATE.d / 2]) add(scene, box(GATE.w, 30, GATE.z0), material(0xC8CDB0), GATE.x, y, GATE.z0 / 2);

  const drive = createDrive(), p = { x: 0, y: 0, z: 49.1, yaw: 0 }, v = { x: 0, y: 0, z: 0, yaw: 0 }, tilt = { x: 0, y: 0 };
  let mode = 'drive', fold = 1, level = 420, power = 0, demo = !calm, clock = 0, roll = 0;
  drive.onStart = () => { demo = false; };
  /** How high the middle of the body sits when the lowest part touches the floor. */
  const rest = f => { const a = f * Math.PI / 2; return Math.max((REACH + RING_R) * Math.sin(a) + 2 * Math.cos(a), 18 * Math.cos(a) + (REACH + 4.25) * Math.sin(a)); };
  const go = () => { if (mode === 'drive') mode = 'unfold'; else if (mode === 'fly') mode = 'land'; };
  $('go').addEventListener('click', () => { demo = false; go(); });
  $('height').addEventListener('input', e => { level = +e.target.value * 10; });

  function bump(axis, d) {
    p[axis] += d;
    const r = 72, low = p.z - rest(fold), high = p.z + 14;
    for (const o of [WALL, GATE]) if (Math.abs(p.x - o.x) < o.w / 2 + r && Math.abs(p.y - o.y) < o.d / 2 + r && high > o.z0 && low < o.z1 - 2) { p[axis] -= d; v[axis] *= -0.25; return; }
    if (axis !== 'z') for (const y of [GATE.d / 2 - 15, 15 - GATE.d / 2]) if (Math.abs(p.x - GATE.x) < GATE.w / 2 + r && Math.abs(p.y - y) < 15 + r && low < GATE.z0) { p[axis] -= d; v[axis] *= -0.25; return; }
  }

  function step() {
    clock += DT;
    if (demo) {                                      // a slow lap that shows both modes
      const t = clock % 16; if (t > 3 && t < 3.1 && mode === 'drive') go(); if (t > 11 && t < 11.1 && mode === 'fly') go();
    }
    const d = demo ? { x: 0.55, y: 0.5, side: 0 } : drive.read(), c = Math.cos(p.yaw), s = Math.sin(p.yaw);
    const flying = mode === 'fly' || mode === 'land';
    if (mode === 'unfold') { fold = Math.max(0, fold - DT / 0.9); if (!fold) mode = 'fly'; }
    if (mode === 'fold') { fold = Math.min(1, fold + DT / 0.9); if (fold === 1) mode = 'drive'; }
    power += ((flying ? 1 : 0) - power) * (flying ? 0.02 : 0.04);
    if (flying) {
      const land = mode === 'land', aim = land ? 0 : level, lean = 0.32;
      tilt.y += ((land ? 0 : d.y * lean) - tilt.y) * 0.05; tilt.x += ((land ? 0 : d.side * lean) - tilt.x) * 0.05;
      const ax = Math.tan(tilt.y) * G, ay = -Math.tan(tilt.x) * G;
      v.x += (c * ax - s * ay - v.x * 2.4) * DT; v.y += (s * ax + c * ay - v.y * 2.4) * DT;
      const up = clamp((aim - p.z) * 2.2, land ? -200 : -500, 500);
      if (power > 0.7) v.z += (up - v.z) * 0.06;
      v.yaw += (-d.x * 2.2 - v.yaw) * 0.05;
      const floor = rest(0);
      if (p.z + v.z * DT < floor) { p.z = floor; v.z = 0; if (land) { mode = 'fold'; v.x = v.y = 0; } } else bump('z', v.z * DT);
    } else {
      tilt.x *= 0.9; tilt.y *= 0.9;
      const on = mode === 'drive' ? 1 : 0, speed = c * v.x + s * v.y, want = d.y * 420 * on, next = speed + (want - speed) * 0.05;
      v.x = c * next; v.y = s * next; v.z = 0; v.yaw += (-d.x * 3 * on - v.yaw) * 0.08;
      roll = next;
      p.z += (rest(fold) - p.z) * (mode === 'drive' ? 0.3 : 1);
    }
    p.yaw += v.yaw * DT; bump('x', v.x * DT); bump('y', v.y * DT);
  }

  const say = { drive: 'Driving', unfold: 'Opening the arms', fly: 'Flying', land: 'Landing', fold: 'Folding into wheels' };
  let n = 0;
  stage.run(DT, step, t => {
    craft.position.set(p.x, p.y, p.z); craft.rotation.set(0, 0, p.yaw); craft.rotateY(tilt.y); craft.rotateX(tilt.x);
    for (const { arm, s } of arms) arm.rotation.x = -s * fold * Math.PI / 2;
    for (const r of rotors) {
      const wheel = (roll - r.s * v.yaw * 27) / RING_R * r.s;       // as a wheel it turns with the ground
      r.spin.rotation.z += (power > 0.02 ? r.dir * power * 47 : fold > 0.99 ? wheel : 0) * t;
      r.blur.material.opacity = power * 0.16;
    }
    stage.follow(p.x, p.y, Math.max(50, p.z * 0.85));
    if (n++ % 6 === 0) {
      $('mode').textContent = say[mode]; $('alt').textContent = Math.max(0, (p.z - rest(fold)) / 10).toFixed(0) + ' cm';
      $('go').textContent = mode === 'fly' || mode === 'land' ? 'Land and drive' : 'Take off'; $('go').disabled = !['drive', 'fly'].includes(mode);
    }
  });
  window.sim = { p, v, step, go, rest, craft, get mode() { return mode; }, get fold() { return fold; }, stop() { demo = false; } };
}
