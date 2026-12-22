import { $, THREE, calm, choice, createDrive, createStage, loadModel, material, note, solid, INK } from './kit.js';
import { DT, Gait } from './lynx-gait.js';

const stage = createStage({ size: 260, eye: [330, -430, 260], target: [0, 0, 70], cell: 50 });
if (stage) loadModel('../assets/sim/lynx.bin').then(start).catch(() => note('The robot could not load. Try reloading the page.'));

function start(parts) {
  // ---- the robot, joined the way cad/assembly.py joins it ----
  const robot = new THREE.Group(), hood = [], rad = Math.PI / 180;
  const make = p => solid(p.geometry, p.mat ??= material(new THREE.Color().setRGB(...p.color, THREE.SRGBColorSpace)));
  for (const p of parts.filter(p => p.link === 'body')) {
    const m = make(p);
    robot.add(m);
    if (p.name === 'hood') hood.push(m);
  }
  const legs = [0, 1, 2, 3].map(i => {
    const side = new THREE.Group(), roll = new THREE.Group(), thigh = new THREE.Group(), knee = new THREE.Group();
    const front = i < 2;
    side.scale.y = i % 2 ? -1 : 1;
    roll.position.y = 40;
    thigh.position.x = front ? 80 : -80;
    knee.position.z = -60;
    const fill = (group, link, x, y, z, mirror) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      if (mirror) g.scale.x = -1;
      parts.filter(p => p.link === link).forEach(p => g.add(make(p)));
      group.add(g);
    };
    fill(roll, 'hip', 0, -40, 0, !front);
    fill(thigh, 'femur', -80, -40, 0);
    fill(knee, 'tibia', -80, -40, 60);
    thigh.add(knee); roll.add(thigh); side.add(roll); robot.add(side);
    return { roll, thigh, knee };
  });
  stage.scene.add(robot);

  // ---- where it has walked ----
  const TRAIL = 400, dots = new THREE.InstancedMesh(new THREE.CircleGeometry(3.2, 12), new THREE.MeshBasicMaterial({ color: INK, transparent: true, opacity: 0.28 }), TRAIL);
  dots.count = 0; dots.frustumCulled = false;
  stage.scene.add(dots);
  let stamp = 0;

  const gait = new Gait(), drive = createDrive();
  const world = { x: 0, y: 0, yaw: 0 };
  let speed = 0, was = [true, true, true, true], history = [], tick = 0, demo = !calm;
  drive.onStart = () => { demo = false; };

  /** Slides the robot along the floor so that the feet that are down stay where they are. */
  function step() {
    const d = demo ? { y: 0.55, x: 0.28, side: 0 } : drive.read();
    if (d.x || d.y || d.side) gait.walk(d.y, d.side, d.x);
    else if (gait.walking) gait.walk(0, 0, 0);
    const before = gait.feet;
    gait.step();
    const down = [0, 1, 2, 3].filter(i => gait.onGround(i) && was[i]), n = down.length;
    let mx = 0, my = 0, rx = 0, ry = 0, spin = 0, arm = 0;
    for (const i of down) {
      mx += (before[i][0] - gait.feet[i][0]) / n; my += (before[i][2] - gait.feet[i][2]) / n;
      rx += before[i][0] / n; ry += before[i][2] / n;
    }
    for (const i of down) {
      const x = before[i][0] - rx, y = before[i][2] - ry;
      spin += x * (before[i][2] - gait.feet[i][2] - my) - y * (before[i][0] - gait.feet[i][0] - mx);
      arm += x * x + y * y;
    }
    const turn = arm > 1e-9 ? spin / arm : 0;
    mx += turn * ry; my -= turn * rx;                  // as seen from the middle of the robot
    const c = Math.cos(world.yaw), s = Math.sin(world.yaw);
    world.x += (c * mx - s * my) * 1000; world.y += (s * mx + c * my) * 1000; world.yaw += turn;
    speed += (Math.hypot(mx, my) * 1000 / DT - speed) * 0.03;
    for (let i = 0; i < 4; i++) {
      const on = gait.onGround(i);
      if (on && !was[i]) {
        const [x, , y] = gait.feet[i];
        const at = new THREE.Matrix4().setPosition(world.x + (c * x - s * y) * 1000, world.y + (s * x + c * y) * 1000, 0.4);
        dots.setMatrixAt(stamp++ % TRAIL, at);
        dots.count = Math.min(stamp, TRAIL);
        dots.instanceMatrix.needsUpdate = true;
      }
      was[i] = on;
    }
    if (tick++ % 3 === 0) { history.push([...was]); if (history.length > 100) history.shift(); }
  }

  const chart = $('falls'), g2 = chart.getContext('2d'), NAMES = ['Front left', 'Front right', 'Rear left', 'Rear right'];
  function readout() {
    $('speed').textContent = Math.round(speed) + ' mm/s';
    $('down').textContent = was.filter(Boolean).length;
    g2.clearRect(0, 0, 460, 152);
    g2.font = '600 22px "General Sans", system-ui, sans-serif';
    NAMES.forEach((name, r) => {
      const y = r * 38;
      g2.fillStyle = '#5F5E57'; g2.fillText(name, 0, y + 25);
      g2.fillStyle = 'rgba(20,20,19,0.1)'; g2.fillRect(140, y + 6, 320, 24);
      g2.fillStyle = '#141413';
      history.forEach((h, k) => { if (h[r]) g2.fillRect(140 + (k + 100 - history.length) * 3.2, y + 6, 3.4, 24); });
    });
  }

  let lift = 0, open = false, frame = 0;
  $('cover').addEventListener('click', e => { open = !open; e.target.setAttribute('aria-pressed', open); });
  choice('gait', v => { gait.setGait(v); });

  stage.run(DT, step, s => {
    const c = Math.cos(world.yaw), sn = Math.sin(world.yaw), b = gait.body;
    // the printed foot is rounded and reaches 2 mm past the point the leg maths uses
    robot.position.set(world.x + (c * b.x - sn * b.z) * 1000, world.y + (sn * b.x + c * b.z) * 1000, b.y * 1000 + 2);
    robot.rotation.z = world.yaw;
    gait.angles().forEach(([t1, t2, t3], i) => {
      legs[i].roll.rotation.x = t1 * rad; legs[i].thigh.rotation.y = -t2 * rad; legs[i].knee.rotation.y = -t3 * rad;
    });
    lift += ((open ? 1 : 0) - lift) * Math.min(1, s * 7);
    hood.forEach(m => { m.position.z = lift * 90; });
    stage.follow(world.x, world.y, 70);
    if (frame++ % 4 === 0) readout();
  });
  window.sim = { gait, world, robot, legs, step, get was() { return was; } };
}
