import { $, THREE, calm, choice, clamp, createDrive, createStage, loadModel, material, note, solid } from './kit.js';

// Values from canis_config.h and control/config.py. Metres and seconds.
const GAMMA = 0.5, V_MAX = 0.35, W_MAX = 1.5, D_MIN = 0.6, D_MAX = 2.0, SETTLE = 6, COOLDOWN = 20;
const DT = 1 / 60;

/** The safety filter from control/cbf.py: v * cos(bearing) <= gamma * (distance - comfort). Turning always passes. */
export function filterCommand(v, w, h, bearing) {
  v = clamp(v, -V_MAX, V_MAX); w = clamp(w, -W_MAX, W_MAX);
  const c = Math.cos(bearing), b = GAMMA * h;
  if (Math.abs(c) <= 1e-3) return b < 0 ? { v: 0, w, active: true } : { v, w, active: false };
  if (v * c > b) return { v: clamp(b / c, -V_MAX, V_MAX), w, active: true };
  return { v, w, active: false };
}

const stage = createStage({ size: 620, eye: [-1500, -1900, 1450], target: [350, 0, 90], cell: 250 });
if (stage) loadModel('../assets/sim/canis.bin').then(start).catch(() => note('CANIS could not load. Try reloading the page.'));

function start(parts) {
  const { scene } = stage;
  // ---- the robot ----
  const robot = new THREE.Group(), wheels = [], cover = [];
  let gate;
  for (const p of parts) {
    const mat = material(p.color);
    if (p.name === 'wheel') {
      for (const s of [1, -1]) {
        const w = solid(p.geometry, mat), hub = solid(new THREE.BoxGeometry(24, 20, 6), 0xC9B23A);
        w.add(hub); w.position.set(22, s * 95, -8);
        robot.add(w); wheels.push(w);
      }
      continue;
    }
    const m = solid(p.geometry, mat);
    if (p.name === 'gate') {                   // swings about the servo's shaft
      gate = new THREE.Group(); gate.position.x = -72; m.position.x = 72; gate.add(m); robot.add(gate);
      continue;
    }
    robot.add(m);
    if (['shell', 'lid', 'sensors'].includes(p.name)) cover.push(m);
  }
  const ball = solid(new THREE.SphereGeometry(9, 20, 14), 0x8A8F98);
  ball.position.set(-84.5, 0, -20.5); robot.add(ball);
  scene.add(robot);

  // ---- Shifu: plain shapes, about the size of a goldendoodle ----
  const dog = new THREE.Group(), body = new THREE.Group(), fur = material(0xD9B98A, { roughness: 1 }), dark = material(0x2A211A), pale = material(0xE8CFA6, { roughness: 1 });
  const puff = (r, x, y, z, m = fur, to = body, sx = 1, sy = 1, sz = 1) => { const b = solid(new THREE.IcosahedronGeometry(r, 3), m); b.position.set(x, y, z); b.scale.set(sx, sy, sz); to.add(b); return b; };
  puff(130, 150, 0, 0, fur, body, 1.1, 0.95, 1.05); puff(118, 0, 0, 0, fur, body, 1.25, 0.95, 1); puff(122, -150, 0, 0, fur, body, 1.1, 0.95, 1);
  puff(80, 235, 0, 90, fur, body, 0.9, 0.85, 1.25);
  const head = new THREE.Group(); head.position.set(290, 0, 190); body.add(head);
  puff(92, 0, 0, 0, fur, head, 1.05, 0.95, 0.95); puff(50, 84, 0, -26, pale, head, 1.25, 0.85, 0.75); puff(16, 144, 0, -14, dark, head);
  for (const s of [1, -1]) { puff(11, 76, s * 38, 22, dark, head); puff(48, -18, s * 92, -20, fur, head, 0.7, 0.45, 1.35); }
  const tail = new THREE.Group(); tail.position.set(-265, 0, 60); body.add(tail);
  puff(38, -30, 0, 40, fur, tail, 0.8, 0.8, 1.5); puff(44, -48, 0, 105, pale, tail);
  const legs = [[165, 72], [165, -72], [-165, 72], [-165, -72]].map(([x, y]) => {
    const g = new THREE.Group(); g.position.set(x, y, -60);
    const l = solid(new THREE.CapsuleGeometry(36, 200, 6, 14), fur); l.rotation.x = Math.PI / 2; l.position.z = -125; g.add(l);
    puff(42, 14, 0, -258, pale, g, 1.2, 0.9, 0.6); body.add(g); return g;
  });
  dog.add(body); scene.add(dog);

  // ---- his mat, the comfort line around him, and the treats ----
  const MAT = { x: 1.25, y: 0.25 };
  const mat = solid(new THREE.CylinderGeometry(420, 430, 18, 48), 0x6E7355); mat.rotation.x = Math.PI / 2; mat.position.set(MAT.x * 1000, MAT.y * 1000, 9); scene.add(mat);
  const line = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0x5C6145, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }));
  scene.add(line);
  const SPINE = 0.24, DOG_R = 0.13, BOT_R = 0.107;
  let drawn = 0;
  const drawLine = d => {                       // where the robot's nose has to stop
    if (Math.abs(d - drawn) < 1e-4) return;
    drawn = d;
    const r = (DOG_R + d) * 1000, l = SPINE * 1000, s = new THREE.Shape(), k = new THREE.Path();
    for (const [p, q] of [[s, r + 7], [k, r - 7]]) { p.absarc(l, 0, q, -Math.PI / 2, Math.PI / 2, false); p.absarc(-l, 0, q, Math.PI / 2, Math.PI * 1.5, false); p.closePath(); }
    s.holes.push(k);
    line.geometry.dispose(); line.geometry = new THREE.ShapeGeometry(s, 40);
  };
  const treats = [];

  // ---- state ----
  const drive = createDrive(), bot = { x: 0, y: 0, yaw: 0, v: 0, w: 0 };
  const dogs = { x: 1.9, y: 1.1, yaw: Math.PI, mood: 'roam', wait: 1, goal: { x: 1.3, y: 1.1 }, still: 0, gait: 0, pace: 0, lie: 0 };
  let comfort = D_MIN, given = 0, since = COOLDOWN, swing = 0, open = false, lift = 0, info = {}, demo = !calm;
  drive.onStart = () => { demo = false; };
  choice('mood', v => { comfort = v === 'nervous' ? D_MAX : D_MIN; });
  $('cover').addEventListener('click', e => { open = !open; e.target.setAttribute('aria-pressed', open); });
  $('treat').addEventListener('click', () => give());

  function give() {
    if (since < COOLDOWN) return;
    since = 0; given++; swing = 1;
    const c = Math.cos(bot.yaw), s = Math.sin(bot.yaw), lx = -0.056, ly = 0.13;      // out of the chute, on the left side
    const m = solid(new THREE.IcosahedronGeometry(9, 1), 0x8A4B22);
    scene.add(m);
    const t = { m, t: 0, x0: bot.x + c * lx - s * 0.085, y0: bot.y + s * lx + c * 0.085, x: bot.x + c * lx - s * ly, y: bot.y + s * lx + c * ly };
    treats.push(t);
    Object.assign(dogs, { mood: 'treat', wait: 0.9, treat: t });
  }

  /** Closest point of his body to the robot, the gap between them, and its bearing. */
  function gap() {
    const c = Math.cos(dogs.yaw), s = Math.sin(dogs.yaw), k = clamp((bot.x - dogs.x) * c + (bot.y - dogs.y) * s, -SPINE, SPINE);
    const dx = dogs.x + c * k - bot.x, dy = dogs.y + s * k - bot.y;
    return { raw: Math.hypot(dx, dy) - DOG_R - BOT_R, d: Math.max(0, Math.hypot(dx, dy) - DOG_R - BOT_R), dx, dy, bearing: Math.atan2(dy, dx) - bot.yaw };
  }

  function stepDog() {
    const g = dogs, pick = (x, y, mood, wait) => Object.assign(g, { goal: { x, y }, mood, wait });
    g.wait -= DT;
    let reach = 0.05, speed = 0.45;
    if (g.mood === 'treat') {
      const c = Math.cos(g.yaw), s = Math.sin(g.yaw);
      g.goal = { x: g.treat.x, y: g.treat.y }; reach = 0.42;
      if (g.wait < 0 && Math.hypot(g.goal.x - g.x, g.goal.y - g.y) < 0.46) {
        if (g.eat === undefined) g.eat = 1.4;
        if ((g.eat -= DT) < 0) { scene.remove(g.treat.m); treats.splice(treats.indexOf(g.treat), 1); g.eat = undefined; pick(g.x + c * -0.2 + s * 0.8, g.y + s * -0.2 - c * 0.8, 'roam', 4); }
      }
    } else if (g.mood === 'mat') {
      if (g.still > SETTLE && since >= COOLDOWN && gap().d < 2.5) give();
      else if (g.still > 25) pick(bot.x + 1, bot.y, 'roam', 6);
    } else if (g.wait < 0) {
      if (Math.random() < 0.55) pick(MAT.x, MAT.y, 'mat', 0);
      else { const a = Math.random() * 7, r = 1 + Math.random() * 0.8; pick(bot.x + Math.cos(a) * r, bot.y + Math.sin(a) * r, 'roam', 5 + Math.random() * 3); }
    }
    let dx = g.goal.x - g.x, dy = g.goal.y - g.y;
    const far = Math.hypot(dx, dy), go = g.wait < 0.2 || g.mood !== 'treat';
    // he walks round the robot, not through it
    const { d } = gap();
    if (d < 0.12 && g.mood !== 'treat') { dx = g.x - bot.x; dy = g.y - bot.y; }
    const walking = go && far > reach && g.eat === undefined;
    g.pace += ((walking ? speed : 0) - g.pace) * 0.08;
    if (walking) {
      const turn = Math.atan2(Math.sin(Math.atan2(dy, dx) - g.yaw), Math.cos(Math.atan2(dy, dx) - g.yaw));
      g.yaw += clamp(turn, -2.4 * DT, 2.4 * DT);
      const f = Math.max(0, Math.cos(turn)) * g.pace * DT;
      g.x += Math.cos(g.yaw) * f; g.y += Math.sin(g.yaw) * f; g.still = 0;
    } else g.still += DT;
    const hit = gap();
    if (hit.raw < 0) { const n = Math.hypot(hit.dx, hit.dy) || 1; g.x -= hit.dx / n * hit.raw; g.y -= hit.dy / n * hit.raw; }     // solid, so he can't walk through it
    g.gait += g.pace * DT * 11;
    g.lie += ((g.mood === 'mat' && g.still > 0.6 ? 1 : 0) - g.lie) * 0.05;
  }

  function step() {
    since += DT;
    const near = gap(), d = demo ? { x: -clamp(Math.atan2(Math.sin(near.bearing), Math.cos(near.bearing)), -0.6, 0.6), y: 1 } : drive.read();     // until you take over, it heads for Shifu
    const want = { v: d.y * V_MAX, w: -d.x * W_MAX * (d.y < 0 ? -1 : 1) };
    const out = filterCommand(want.v, want.w, near.d - comfort, near.bearing);
    bot.v += (out.v - bot.v) * 0.25; bot.w += (out.w - bot.w) * 0.25;
    if (out.active && bot.v * Math.cos(near.bearing) > out.v * Math.cos(near.bearing)) bot.v = out.v;     // never coast past the line
    bot.yaw += bot.w * DT;
    bot.x += Math.cos(bot.yaw) * bot.v * DT; bot.y += Math.sin(bot.yaw) * bot.v * DT;
    info = { ...near, want, out };
    stepDog();
    for (const t of treats) t.t = Math.min(1, t.t + DT / 0.45);
    swing = Math.max(0, swing - DT * 1.4);
  }

  const set = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };
  let frame = 0;
  const view = { x: 350, y: 0 };
  stage.run(DT, step, s => {
    robot.position.set(bot.x * 1000, bot.y * 1000, 29.5); robot.rotation.z = bot.yaw;
    wheels.forEach((w, i) => { w.rotation.y += (bot.v + (i ? 1 : -1) * bot.w * 0.095) * s / 0.0215; });
    gate.rotation.z = Math.sin(swing * Math.PI) * 1.4;
    lift += ((open ? 1 : 0) - lift) * Math.min(1, s * 7);
    cover.forEach(m => { m.position.z = lift * 130; });
    const g = dogs, bob = Math.sin(g.gait * 2) * 6 * Math.min(1, g.pace * 3);
    dog.position.set(g.x * 1000, g.y * 1000, 0); dog.rotation.z = g.yaw;
    body.position.z = 350 - g.lie * 195 + bob;
    legs.forEach((l, i) => { const front = i < 2; l.rotation.y = Math.sin(g.gait + (i === 0 || i === 3 ? 0 : Math.PI)) * 0.5 * Math.min(1, g.pace * 3) + g.lie * (front ? -1.45 : -1.4); });
    head.rotation.y = g.eat !== undefined ? 0.75 : 0.05; head.position.z = g.eat !== undefined ? 40 : 190;
    tail.rotation.x = Math.sin(performance.now() / 110) * (g.mood === 'treat' || g.lie > 0.5 ? 0.5 : 0.12);
    drawLine(drawn ? drawn + (comfort - drawn) * Math.min(1, s * 6) : comfort);
    line.position.set(g.x * 1000, g.y * 1000, 2); line.rotation.z = g.yaw;
    const holding = info.out?.active && Math.abs(info.want.v - info.out.v) > 0.01;
    line.material.color.set(holding ? 0xB03A24 : 0x5C6145);
    for (const t of treats) t.m.position.set((t.x0 + (t.x - t.x0) * t.t) * 1000, (t.y0 + (t.y - t.y0) * t.t) * 1000, 9 + 40 * (1 - t.t * t.t));
    const pull = clamp(1.4 - Math.hypot(g.x - bot.x, g.y - bot.y) * 0.3, 0, 0.5), mx = (bot.x + (g.x - bot.x) * pull) * 1000, my = (bot.y + (g.y - bot.y) * pull) * 1000;
    view.x += (mx - view.x) * Math.min(1, s * 2.5); view.y += (my - view.y) * Math.min(1, s * 2.5);      // keeps them both in the picture
    stage.follow(view.x, view.y, 90);
    if (frame++ % 6 === 0 && info.out) {
      set('gap', info.d.toFixed(2) + ' m'); set('line', comfort.toFixed(1) + ' m');
      set('ask', info.want.v.toFixed(2) + ' m/s'); set('got', info.out.v.toFixed(2) + ' m/s'); set('count', String(given));
      set('state', holding ? (info.out.v < -0.01 ? 'Too close: backing away' : 'Holding you back') : 'Free to drive');
      const wait = Math.ceil(COOLDOWN - since);
      set('treat', wait > 0 ? `Next treat in ${wait} s` : 'Give a treat'); $('treat').disabled = wait > 0;
    }
  });
  window.sim = { bot, dogs, step, gap, give, get comfort() { return comfort; }, setDemo(v) { demo = v; } };
}
