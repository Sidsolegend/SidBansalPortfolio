import { $, THREE, calm, choice, clamp, createStage, loadModel, material, note, solid } from './kit.js';
import { BEAD, Field, layout, stepBead } from './orpheus-field.js';

const DT = 1 / 120, SUB = 32, LIFT = 110;           // LIFT puts the focus this far above the table
const RATE = 6, REACH = 8;                          // mm/s and mm. The real one is set to move about 1 mm/s
const RINGS = { 36: [1, 2], 24: [2], 12: [1] };

const tall = $('stage').clientWidth < $('stage').clientHeight;      // on a phone, lift the rig clear of the buttons
const stage = createStage({ size: 130, eye: tall ? [66, -218, 122] : [62, -205, 142], target: [0, 0, tall ? 82 : 104], cell: 20 });
if (stage) loadModel('../assets/sim/orpheus.bin').then(start, () => note('The model did not load. Try reloading the page.'));

function start([cap]) {
  const { scene, camera } = stage;
  const print = material(0xEDEAE0, { transparent: true, side: THREE.DoubleSide }), steel = material(0xA3A5A0, { metalness: 0.15, roughness: 0.4 });
  const can = material(0xB4B7B0, { metalness: 0.15, roughness: 0.45, transparent: true }), mesh = material(0x2B2D29, { transparent: true });
  const rig = new THREE.Group(); rig.position.z = LIFT; scene.add(rig);
  const tube = (r, h, m, at, seg = 28) => { const o = solid(new THREE.CylinderGeometry(r, r, h, seg), m); o.rotation.x = Math.PI / 2; o.position.set(...at); return o; };

  // both caps with their transducers, facing each other
  const ring = { 1: [], 2: [] };
  for (const top of [0, 1]) {
    const side = new THREE.Group(); if (top) side.rotation.x = Math.PI; rig.add(side);
    side.add(solid(cap.geometry, print));
    for (const r of [1, 2]) for (const s of layout([r])) {
      const g = new THREE.Group(), aim = new THREE.Vector3(...s).negate().normalize();
      g.add(solid(new THREE.CylinderGeometry(5, 5, 7, 24), can)); g.children[0].position.y = -3.5;
      const face = solid(new THREE.CylinderGeometry(3.9, 3.9, 0.3, 24), mesh); face.position.y = 0.1; g.add(face);
      g.position.set(...s); g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), aim);
      side.add(g); ring[r].push(g);
    }
  }
  // four M4 rods through a drilled board, nuts either side of each cap
  const board = solid(new THREE.BoxGeometry(130, 130, 14), 0xC99A5B); board.position.z = 24; scene.add(board);
  for (const i of [0, 1, 2, 3]) {
    const a = Math.PI / 4 + i * Math.PI / 2, x = 32.4 * Math.cos(a), y = 32.4 * Math.sin(a);
    scene.add(tube(2, 150, steel, [x, y, 87], 16));
    for (const z of [14.8, 33, LIFT - 28.5, LIFT - 12.4, LIFT + 12.4, LIFT + 28.5]) scene.add(tube(4, 3.2, steel, [x, y, z], 6));
    const foot = solid(new THREE.CylinderGeometry(6, 6, 17, 20), 0x3A3B36); foot.rotation.x = Math.PI / 2; foot.position.set(56 * Math.sign(x), 56 * Math.sign(y), 8.5); scene.add(foot);
  }

  // the sound, drawn as a slice that always faces the camera
  const W = 84, H = 128, WIDE = 11, TALL = 17, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const px = cv.getContext('2d'), img = px.createImageData(W, H), tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const slice = new THREE.Mesh(new THREE.PlaneGeometry(WIDE * 2, TALL * 2), new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
  slice.rotation.order = 'ZXY'; slice.rotation.x = Math.PI / 2; slice.renderOrder = 2; rig.add(slice);
  const ball = solid(new THREE.SphereGeometry(BEAD, 28, 20), material(0xE0602A, { roughness: 0.8 })); ball.renderOrder = 3; rig.add(ball);
  const want = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.14, 10, 48), new THREE.MeshBasicMaterial({ color: 0x141413 })); rig.add(want);

  const cache = {}, fieldFor = n => cache[n] ??= new Field(RINGS[n]);
  let field, gap, home, count = 36, steps = 1024, goal = 0, at = 0, phase = 0, auto = false, clock = 0, lost = false, drawn = '', bead;

  function putBack() {
    const mid = field.nodes(0).filter(z => z > 0)[0];
    home = mid; at = goal = 0; phase = 0; clock = 0; lost = false; drawn = '';
    bead = { p: [0.02, 0.01, mid], v: [0, 0, 0] };
    for (let i = 0; i < 8000; i++) stepBead(bead, field, 0, 1 / 4000);   // let it sag into the trap
    $('height').value = 0; say();
  }
  function setCount(n) {
    count = n; field = fieldFor(n);
    const z = field.nodes(0); gap = (z[z.length - 1] - z[0]) / (z.length - 1);
    ring[1].forEach(g => { g.visible = n !== 24; }); ring[2].forEach(g => { g.visible = n !== 12; });
    putBack();
  }

  function step() {
    if (auto && !lost) { clock += DT; goal = REACH * 0.9 * Math.sin(clock * 0.6); }
    at += clamp(goal - at, -RATE * DT, RATE * DT);
    phase = 2 * Math.PI * Math.round(at / gap * steps) / steps;
    const h = DT / SUB;
    for (let i = 0; i < SUB; i++) {
      stepBead(bead, field, phase, h);
      const r = Math.hypot(...bead.p), q = Math.hypot(bead.p[0], bead.p[1]);
      if (bead.p[2] < 0 && r > 39 - BEAD && q > 6) {                      // rolls down the lower cap and out of the hole
        const n = bead.p.map(x => x / r), into = n.reduce((s, x, k) => s + x * bead.v[k], 0);
        for (let k = 0; k < 3; k++) { bead.p[k] = n[k] * (39 - BEAD); bead.v[k] -= into * n[k] * (into > 0 ? 1.3 : 0); }
      }
      if (bead.p[2] < 32 - LIFT) { bead.p[2] = 32 - LIFT; bead.v = [0, 0, 0]; }
    }
    if (!lost && Math.abs(bead.p[2] - home - at) > gap * 0.75) { lost = true; say(); }
  }

  function paint() {
    const key = count + ':' + phase.toFixed(3);
    if (key === drawn) return;
    drawn = key;
    const c = Math.cos(phase), s = Math.sin(phase), d = img.data;
    for (let j = 0; j < H; j++) for (let i = 0; i <= W / 2; i++) {
      const x = (W / 2 - i) / (W / 2) * WIDE, z = (0.5 - (j + 0.5) / H) * 2 * TALL;
      const p = Math.sqrt(Math.max(0, field.look(field.P, x, z, c, s))) / 1100;
      const fade = Math.min(1, (1 - x / WIDE) * 4) * Math.min(1, (1 - Math.abs(z) / TALL) * 5), a = 235 * Math.min(1, p) ** 0.8 * fade;
      for (const k of [i, W - 1 - i]) { const o = (j * W + k) * 4; d[o] = 47; d[o + 1] = 96; d[o + 2] = 88; d[o + 3] = a; }
    }
    px.putImageData(img, 0, 0); tex.needsUpdate = true;
  }

  function say() { $('state').textContent = lost ? 'Dropped' : 'Floating'; $('state').style.color = lost ? '#B03A24' : ''; $('back').classList.toggle('main', lost); }
  function draw() {
    ball.position.set(...bead.p); want.position.set(0, 0, home + at);
    slice.rotation.z = Math.atan2(camera.position.y, camera.position.x) + Math.PI / 2;
    paint();
    const v = Math.round(phase * 180 / Math.PI) % 360;
    $('phase').textContent = (v < 0 ? v + 360 : v) + '°';
    $('moved').textContent = lost ? '–' : ((bead.p[2] - home) >= 0 ? '+' : '−') + Math.abs(bead.p[2] - home).toFixed(1) + ' mm';
    if (auto) $('height').value = goal;
    $('mm').textContent = (goal >= 0 ? '+' : '−') + Math.abs(goal).toFixed(1) + ' mm';
  }
  const manual = () => { auto = false; $('auto').setAttribute('aria-pressed', false); };
  $('height').addEventListener('input', e => { manual(); goal = +e.target.value; });
  $('auto').addEventListener('click', () => { if (lost) putBack(); auto = !auto; clock = Math.asin(clamp(goal / REACH / 0.9, -1, 1)) / 0.6; $('auto').setAttribute('aria-pressed', auto); });
  $('back').addEventListener('click', () => { manual(); putBack(); });
  $('inside').addEventListener('click', e => {
    const on = e.target.getAttribute('aria-pressed') !== 'true'; e.target.setAttribute('aria-pressed', on);
    for (const m of [print, can, mesh]) { m.opacity = on ? 0.16 : 1; m.depthWrite = !on; }
  });
  choice('steps', v => { steps = +v; if (lost) putBack(); });
  choice('count', v => setCount(+v));
  setCount(36);
  if (!calm) $('auto').click();
  stage.run(DT, step, draw);
  window.sim = { get bead() { return bead; }, get lost() { return lost; }, get at() { return at; }, get gap() { return gap; }, step, draw, putBack, setCount, set steps(v) { steps = v; }, set goal(v) { auto = false; goal = v; } };
}
