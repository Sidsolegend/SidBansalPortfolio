/* Shared base for the 3D pages: stage, model loader, controls. Units are millimetres, z is up. */
import * as THREE from '../vendor/three/three.module.min.js';
import { OrbitControls } from '../vendor/three/OrbitControls.js';
export { THREE };

export const $ = id => document.getElementById(id);
export const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const INK = 0x141413, PAPER = 0xE7E3D9, SAGE = 0xC8CDB0, MOSS = 0x6E7355;

/** Sets up the canvas. `size` is roughly how big the subject is, in mm. */
export function createStage({ size, eye, target = [0, 0, 0], floor = true, cell = size / 5 }) {
  const el = $('stage');
  let gl;
  try { gl = new THREE.WebGLRenderer({ antialias: true }); }
  catch { note('This page needs WebGL, which this browser has turned off.'); return null; }
  gl.setPixelRatio(Math.min(devicePixelRatio, 2));
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = THREE.PCFSoftShadowMap;
  gl.domElement.setAttribute('role', 'img');
  gl.domElement.setAttribute('aria-label', el.dataset.label);
  el.prepend(gl.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(PAPER);
  const camera = new THREE.PerspectiveCamera(36, 1, size / 50, size * 60);
  camera.up.set(0, 0, 1);
  camera.position.set(...eye);
  const orbit = new OrbitControls(camera, gl.domElement);
  Object.assign(orbit, { enableDamping: true, enablePan: false, minDistance: size * 0.6, maxDistance: size * 12 });
  if (floor) orbit.maxPolarAngle = Math.PI * 0.495;
  orbit.target.set(...target);

  scene.add(new THREE.HemisphereLight(0xffffff, 0xb9b39f, 1.9));
  const sun = new THREE.DirectionalLight(0xfff6e6, 2.6), r = size * 2.2;
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: size * 14 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = size / 400;
  scene.add(sun, sun.target);
  if (floor) {
    scene.fog = new THREE.Fog(PAPER, size * 9, size * 24);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(size * 200, size * 200), new THREE.ShadowMaterial({ opacity: 0.22 }));
    ground.receiveShadow = true;
    const n = 80, grid = new THREE.GridHelper(n * cell, n, 0xb5b09f, 0xd2cdbf);
    grid.rotation.x = Math.PI / 2;
    ground.position.z = -size / 2000;
    scene.add(ground, grid);
    scene.userData.grid = { grid, cell };
  }

  let shown = true;
  new IntersectionObserver(([e]) => { shown = e.isIntersecting; }).observe(el);
  new ResizeObserver(() => {
    const w = el.clientWidth, h = el.clientHeight;
    gl.setSize(w, h);
    camera.aspect = w / h;
    camera.fov = w < h ? 62 : 36;         // step back on a tall phone screen
    camera.updateProjectionMatrix();
  }).observe(el);

  return {
    THREE, scene, camera, orbit, gl, el,
    /** Moves the view with the subject, keeping whatever angle the visitor chose. */
    follow(x, y, z) {
      const d = new THREE.Vector3(x, y, z).sub(orbit.target);
      orbit.target.add(d); camera.position.add(d);
      const g = scene.userData.grid;
      if (g) { g.grid.position.x = Math.round(x / g.cell) * g.cell; g.grid.position.y = Math.round(y / g.cell) * g.cell; }
    },
    /** Runs step(dt) at a fixed rate and draw(seconds) once per frame. Sleeps when off screen. */
    run(dt, step, draw) {
      let last = performance.now(), owed = 0;
      gl.setAnimationLoop(now => {
        const s = Math.min((now - last) / 1000, 0.1);
        last = now;
        if (!shown) return;
        owed += s;
        while (owed >= dt) { step(dt); owed -= dt; }
        draw(s);
        sun.target.position.copy(orbit.target);
        sun.position.copy(orbit.target).add(new THREE.Vector3(-size * 2.2, size * 1.6, size * 4.5));
        orbit.update();
        gl.render(scene, camera);
      });
      $('load')?.remove();
    },
  };
}

export function note(text) { const n = $('load'); if (n) n.textContent = text; }

export function material(color, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.04, ...extra });
}

export function solid(geometry, mat) {
  const m = new THREE.Mesh(geometry, typeof mat === 'object' ? mat : material(mat));
  m.castShadow = m.receiveShadow = true;
  return m;
}

/** Smooths round surfaces but keeps edges sharper than 30 degrees crisp, as a CAD program does. */
function creased(pos, idx) {
  const n = idx.length, P = new Float32Array(n * 3), N = new Float32Array(n * 3), F = new Float32Array(n), at = new Map();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    P.set(pos.subarray(idx[i] * 3, idx[i] * 3 + 3), i * 3);
    (at.get(idx[i]) ?? at.set(idx[i], []).get(idx[i])).push(i - i % 3);
  }
  for (let i = 0; i < n; i += 3) {
    a.fromArray(P, i * 3); b.fromArray(P, i * 3 + 3).sub(a); c.fromArray(P, i * 3 + 6).sub(a);
    F.set(b.cross(c).toArray(), i);           // length = twice the area, so big faces count more
  }
  for (let i = 0; i < n; i++) {
    const f = i - i % 3;
    a.fromArray(F, f); c.set(0, 0, 0);
    for (const g of at.get(idx[i])) { b.fromArray(F, g); if (a.dot(b) > 0.866 * a.length() * b.length()) c.add(b); }
    N.set(c.normalize().toArray(), i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  return g;
}

/** Reads a packed model: JSON header, then 1/50 mm integer vertices and triangles for each part. */
export async function loadModel(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(url + ' ' + res.status);
  const buf = await res.arrayBuffer(), size = new DataView(buf).getUint32(0, true);
  let at = 4 + size;
  return JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, size))).map(p => {
    const v = Float32Array.from(new Int16Array(buf.slice(at, at += p.nv * 6)), x => x / 50);
    const f = new Uint16Array(buf.slice(at, at += p.nf * 6));
    return { ...p, geometry: creased(v, f) };
  });
}

/** Arrow keys / WASD plus an on-screen stick. Returns { x, y, turn }, each -1 to 1. */
export function createDrive() {
  const keys = new Set(), stick = $('stick'), knob = stick.firstElementChild, s = { x: 0, y: 0 };
  let started = false, onStart = () => {};
  const start = () => { if (!started) { started = true; onStart(); } };
  const inView = () => $('stage').getBoundingClientRect().bottom > innerHeight * 0.5;
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input,select,textarea') || !inView()) return;
    const k = e.key.toLowerCase();
    if (!/^(arrow(up|down|left|right)|[wasdqe])$/.test(k)) return;
    e.preventDefault(); keys.add(k); start();
  });
  addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
  addEventListener('blur', () => keys.clear());
  const move = e => {
    const r = stick.getBoundingClientRect(), R = r.width / 2;
    let x = (e.clientX - r.left - R) / (R * 0.7), y = (r.top + R - e.clientY) / (R * 0.7);
    const l = Math.max(1, Math.hypot(x, y));
    s.x = x / l; s.y = y / l;
    knob.style.transform = `translate(${s.x * R * 0.6}px,${-s.y * R * 0.6}px)`;
    start();
  };
  const stop = () => { s.x = s.y = 0; knob.style.transform = ''; };
  stick.addEventListener('pointerdown', e => { stick.setPointerCapture(e.pointerId); move(e); });
  stick.addEventListener('pointermove', e => { if (stick.hasPointerCapture(e.pointerId)) move(e); });
  for (const t of ['pointerup', 'pointercancel']) stick.addEventListener(t, stop);
  const on = (...k) => k.some(n => keys.has(n)) ? 1 : 0;
  return {
    get started() { return started; },
    set onStart(f) { onStart = f; },
    start,
    read: () => ({
      x: clamp(on('d', 'arrowright') - on('a', 'arrowleft') + s.x, -1, 1),
      y: clamp(on('w', 'arrowup') - on('s', 'arrowdown') + s.y, -1, 1),
      side: on('e') - on('q'),
    }),
  };
}

/** A row of buttons where one is chosen. */
export function choice(id, pick) {
  const all = [...$(id).querySelectorAll('button')];
  const set = v => all.forEach(b => b.setAttribute('aria-pressed', b.value === v));
  all.forEach(b => b.addEventListener('click', () => { set(b.value); pick(b.value); }));
  return set;
}
