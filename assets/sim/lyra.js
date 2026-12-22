import { $, THREE, choice, createStage, loadModel, material, note, solid } from './kit.js';

// Each page lists its models as <button value="file" data-eye="x,y,z">
const stage = createStage({ size: 170, eye: [150, -260, 130], floor: false });
if (stage) start();

function start() {
  const { scene, camera, orbit, gl } = stage, cache = {}, box = new THREE.Box3(), size = new THREE.Vector3(), mid = new THREE.Vector3();
  let now, picked, apart = 0, aim = 0, clear = false, busy = 0;
  scene.children.filter(o => o.isDirectionalLight).forEach(l => { l.castShadow = false; });

  async function show(button) {
    const id = button.value, mine = ++busy;
    try {
      cache[id] ??= await loadModel(`../assets/sim/${id}.bin`).then(build);
    } catch { note('The model could not load. Try reloading the page.'); return; }
    if (mine !== busy) return;
    if (now) scene.remove(now.group);
    now = cache[id]; scene.add(now.group); pick(null);
    camera.position.set(...button.dataset.eye.split(',').map(Number)); orbit.target.set(0, 0, 0);
    look();
  }

  /** Scales every model to the same size on screen and centres it. */
  function build(parts) {
    const group = new THREE.Group(), inner = new THREE.Group(), items = new Map();
    group.add(inner);
    for (const p of parts) {
      const m = solid(p.geometry, material(p.color, { side: THREE.DoubleSide, transparent: p.kind === 'glass', opacity: p.kind === 'glass' ? 0.35 : 1, depthWrite: p.kind !== 'glass', roughness: /mirror/i.test(p.name) ? 0.2 : 0.6 }));
      m.userData = p; inner.add(m);
      if (!items.has(p.name)) items.set(p.name, []);
      items.get(p.name).push(m);
    }
    box.setFromObject(inner).getSize(size); box.getCenter(mid);
    inner.position.copy(mid).negate();
    const fit = 150 / size.length(), meshes = [...inner.children];
    meshes.forEach(m => m.position.set(...m.userData.ex));
    const open = 150 / box.setFromObject(inner).getSize(size).length();       // smaller as it comes apart, so it stays in view
    return { group, meshes, items, scale: k => group.scale.setScalar(fit + (open - fit) * k) };
  }

  function look() {
    if (!now) return;
    now.scale(apart);
    for (const m of now.meshes) {
      const p = m.userData, wire = p.kind === 'wire', shell = p.kind === 'shell' || p.kind === 'arm';
      m.position.set(...p.ex).multiplyScalar(apart);
      if (shell) { m.material.transparent = clear; m.material.opacity = clear ? 0.16 : 1; m.material.depthWrite = !clear; m.material.needsUpdate = true; }
      if (wire) m.visible = apart < 0.05;             // wires only make sense while it is together
    }
  }

  function pick(name) {
    if (picked) now?.items.get(picked)?.forEach(m => m.material.emissive.setHex(0));
    picked = now?.items.has(name) ? name : null;
    if (picked) now.items.get(picked).forEach(m => m.material.emissive.setHex(0x55602A));
    $('part').textContent = picked ?? 'Tap a part to see what it is';
  }

  const ray = new THREE.Raycaster(), at = new THREE.Vector2();
  let down = null;
  gl.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
  gl.domElement.addEventListener('pointerup', e => {
    if (!now || !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    const r = gl.domElement.getBoundingClientRect();
    ray.setFromCamera(at.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), camera);
    const see = m => m.visible && !(clear && ['shell', 'arm'].includes(m.userData.kind));      // tap through a see-through case
    pick(ray.intersectObjects(now.meshes.filter(see), false)[0]?.object.userData.name);
  });

  $('apart').addEventListener('input', e => { aim = e.target.value / 100; });
  $('clear').addEventListener('click', e => { clear = !clear; e.target.setAttribute('aria-pressed', clear); look(); });
  const buttons = [...$('model').querySelectorAll('button')];
  choice('model', v => show(buttons.find(b => b.value === v)));
  show(buttons[0]).then(() => stage.run(1 / 60, () => {}, s => {
    if (Math.abs(aim - apart) > 0.001) { apart += (aim - apart) * Math.min(1, s * 9); look(); }
  }));
  window.sim = { get now() { return now; }, pick };
}
