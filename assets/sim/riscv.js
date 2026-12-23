import { $, THREE, calm, choice, createStage, material, solid } from './kit.js';
import { Cpu, REG, text } from './riscv-core.js';

const words = s => s.trim().split(/\s+/).map(h => parseInt(h, 16) | 0);
// Machine code built by tools/asm.py from the programs folder of the project
const PROGRAMS = {
  sum: [words('00000093 00100113 00B00193 00310863 002080B3 00110113 FF5FF06F 00102023 00000293 00002283 0000006F')],
  hello: [words('100002b7 00028293 00000337 00030313 00034383 00038863 00728023 00130313 ff1ff06f 10000e37 008e0e13 000e2023 0000006f'), words('4c4c4548 5246204f 4d204d4f 49522059 562d4353 55504320 00000a21')],
  fib: [words('00f00293 00000513 00100313 00028c63 006503b3 00030513 00038313 fff28293 fedff06f 00050493 00000537 00050513 060000ef 00048513 078000ef 00000537 00a50513 03c000ef 00000537 00b50513 040000ef 100002b7 00428293 0002a503 050000ef 00000537 00a50513 014000ef 100002b7 00828293 0002a023 0000006f 10000f37 000f0f13 00af0023 00008067 10000f37 000f0f13 00054f83 000f8863 01ff0023 00150513 ff1ff06f 00008067 000002b7 01428293 00a00313 00000393 02657e33 02655533 030e0e13 00728eb3 01ce8023 00138393 fe0514e3 10000f37 000f0f13 fff38393 00728eb3 000ece03 01cf0023 fe0398e3 00008067'), words('28626966 20293531 6300203d 656c6379 00203a73 0 0 0')],
};
const COLORS = ['#C8CDB0', '#E5B07C', '#A5C3D2', '#E0ADA6', '#E6D38C', '#C2B5D6'], INKS = '#141413', DARK = '#23261F', CREAM = '#F0EEE6';
const NAMES = ['Fetch', 'Decode', 'Execute', 'Memory', 'Save'];
const FONT = "'General Sans',system-ui,sans-serif", MONO = 'ui-monospace,Menlo,Consolas,monospace';

const tall = $('stage').clientWidth < $('stage').clientHeight;
const PITCH = 54;
// on a phone the stages run down the left and the chips sit two to a row beside them
const pad = i => tall ? [-53, (2 - i) * 30] : [(i - 2) * PITCH, -26];
const unit = i => tall ? [i === 4 ? 26 : i % 2 * 52, 49 - (i >> 1) * 49] : [(i - 2) * PITCH, 22];
const stage = createStage(tall ? { size: 150, eye: [0, -84, 280], target: [0, -24, 0] } : { size: 190, eye: [0, -175, 285], target: [0, -8, 0] });
if (stage) document.fonts.load('600 20px "General Sans"').catch(() => {}).then(start);

function start() {
  const { scene, gl } = stage, sharp = gl.capabilities.getMaxAnisotropy();
  scene.children.filter(o => o.material?.type === 'ShadowMaterial' || o.type === 'GridHelper').forEach(o => { o.position.z = -4.1; });   // the board sits on the floor
  /** A flat label drawn with canvas, w by h millimetres. */
  function label(w, h, at, parent = scene) {
    const Q = 12, cv = document.createElement('canvas'); cv.width = w * Q; cv.height = h * Q;
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = sharp;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
    m.position.set(...at); parent.add(m);
    const g = cv.getContext('2d'); g.scale(Q, Q); g.textBaseline = 'middle';
    return { m, draw(f) { g.clearRect(0, 0, w, h); f(g, w, h); tex.needsUpdate = true; } };
  }
  const slab = (w, d, h, color, x, y, z = 0) => { const o = solid(new THREE.BoxGeometry(w, d, h), material(color)); o.position.set(x, y, z + h / 2); scene.add(o); return o; };
  const write = (g, s, x, y, size, color, { align = 'center', mono = false, bold = 600, fit = 99 } = {}) => {
    g.font = `${bold} ${size}px ${mono ? MONO : FONT}`; g.fillStyle = color; g.textAlign = align;
    g.fillText(s, x, y, fit);
  };

  // board, stage pads and the chips behind them
  slab(tall ? 164 : 5 * PITCH + 14, tall ? 154 : 118, 4, '#5F6A4E', 0, tall ? 0 : -1, -4);
  const pads = NAMES.map((n, i) => {
    const [x, y] = pad(i), o = slab(48, tall ? 28 : 34, 1.2, '#4B5540', x, y);
    label(48, 8, [x, y + (tall ? 10 : 12), 1.3]).draw(g => write(g, n, 24, 4, 5, CREAM));
    return o;
  });
  const chip = i => {
    const [x, y] = unit(i), w = tall && i === 4 ? 100 : 48, o = slab(w, 44, 5, DARK, x, y, 1);
    const n = Math.floor(w / 6); for (let k = 0; k < n; k++) for (const s of [-1, 1]) slab(3, 2.4, 2.4, '#B4B7B0', x + (k - (n - 1) / 2) * 5.5, y + s * 22.8, 0);
    return { o, ...label(w, 44, [x, y, 6.1]) };
  };
  const [code, regs, math, ram, screen] = [0, 1, 2, 3, 4].map(chip);
  // two wires that light up when a result is sent straight back to Execute
  const [ex, ey] = pad(2), wires = [3, 4].map(i => {
    const [x, y] = pad(i), h = 13 + (i - 3) * 9, side = tall ? -26 : 0, front = tall ? 0 : -19;
    const c = new THREE.CatmullRomCurve3([[x + side, y + front, 2], [x + side, y + front, h], [ex + side, ey + front, h], [ex + side, ey + front, 2]].map(p => new THREE.Vector3(...p)), false, 'catmullrom', 0.25);
    const m = solid(new THREE.TubeGeometry(c, 60, 0.9, 10), material('#C9512B', { emissive: 0xC9512B, emissiveIntensity: 0.35 })); m.visible = false; scene.add(m); return m;
  });

  let cpu, used = [], name = 'hello', tiles = new Map(), last = {}, going = false, speed = 1.5, owed = 0, over = false, ram0 = '';
  const spot = i => { const [x, y] = pad(i); return new THREE.Vector3(x, y - (tall ? 5 : 4), 3.2); };
  function tile(t, i) {
    const g = new THREE.Group(), color = COLORS[t.id % COLORS.length], s = solid(new THREE.BoxGeometry(44, 17, 3), material(color)); g.add(s);
    label(44, 17, [0, 0, 1.6], g).draw(c => { write(c, text(t.d, t.pc), 22, 7, 5.2, INKS, { mono: true, fit: 41 }); write(c, 'line ' + ((t.pc >>> 2) + 1), 22, 13.2, 3.4, '#4A4A44'); });
    g.position.copy(spot(i)); if (!i) g.position.z = 26;
    scene.add(g); return { g, goal: spot(i), color, gone: 0 };
  }
  function toss(t) { t.g.traverse(o => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); }); scene.remove(t.g); }

  const num = v => { const s = String(v); return s.length < 9 ? s : '0x' + (v >>> 0).toString(16); };
  const letter = c => c === '\n' ? 'a new line' : `“${c}”`;
  function paint() {
    const { ev } = last;
    code.draw((g, w) => {
      write(g, 'Program', 3, 5, 4, '#A8AD90', { align: 'left' });
      const now = cpu.fetch.pc >>> 2, a = Math.max(0, Math.min(now - 3, cpu.prog.length - 7));
      for (let k = 0; k < Math.min(7, cpu.prog.length); k++) {
        const n = a + k; if (n === now) { g.fillStyle = 'rgba(240,238,230,0.16)'; g.fillRect(1.5, 8.4 + k * 4.9, w - 3, 4.9); }
        write(g, String(n + 1), 7, 11 + k * 4.9, 3.2, '#8C9179', { align: 'right' });
        write(g, text(decodeAt(n), n * 4), 9, 11 + k * 4.9, 3.5, CREAM, { align: 'left', mono: true, bold: 500, fit: 37 });
      }
    });
    regs.draw(g => {
      write(g, 'Registers', 3, 5, 4, '#A8AD90', { align: 'left' });
      used.forEach((r, k) => {                       // only the ones this program changes
        const two = used.length > 5, x = 2 + (k % (two ? 2 : 1)) * 22.4, y = 9 + (two ? k >> 1 : k) * 6.6, w = two ? 21.6 : 44, hot = ev?.saved === r;
        if (hot) { g.fillStyle = '#E5B07C'; g.fillRect(x, y, w, 6); }
        write(g, REG[r], x + 1, y + 3.1, 3.8, hot ? INKS : '#A8AD90', { align: 'left' });
        write(g, num(cpu.x[r]), x + w - 1, y + 3.1, 4.3, hot ? INKS : CREAM, { align: 'right', fit: w - 8 });
      });
    });
    math.draw(g => {
      write(g, 'Calculator', 3, 5, 4, '#A8AD90', { align: 'left' });
      const t = ev?.ex; if (!t) return write(g, 'waiting', 24, 24, 5, '#6C7060');
      const { d, in: [a, b], result } = t;
      if (d.jump || d.jalr) { write(g, 'jump to', 24, 19, 4.4, '#A8AD90'); return write(g, 'line ' + (((d.jalr ? a + b : t.pc + d.imm) >>> 2) + 1), 24, 28, 8, CREAM); }
      const o = sign(d);
      write(g, d.op === 0x37 ? num(b) : `${num(a)} ${o} ${num(b)}`, 24, 18, 5, CREAM, { fit: 43 });
      write(g, d.branch ? (ev.flush ? 'yes, jump' : 'no, carry on') : '= ' + num(result), 24, 30, 7.5, d.branch ? '#E5B07C' : CREAM, { fit: 43 });
    });
    const t = ev?.mem, dev = t && t.result >>> 0 >= 0x10000000;
    if (t?.d.load) ram0 = dev ? ['read clock', num(t.loaded)] : ['read from ' + t.result, num(t.loaded)];
    else if (t?.d.store) ram0 = ev.print ? ['send to screen', ev.print === '\n' ? 'new line' : ev.print] : dev ? ['stop signal', 'done'] : ['write to ' + t.result, num(t.d.f3 ? t.data : t.data & 255)];
    else ram0 = null;
    ram.draw(g => {
      write(g, 'Memory', 3, 5, 4, '#A8AD90', { align: 'left' });
      if (!ram0) return write(g, 'not needed', 24, 24, 5, '#6C7060');
      write(g, ram0[0], 24, 18, 4.6, '#A8AD90', { fit: 43 }); write(g, ram0[1], 24, 29, 8, CREAM, { fit: 43 });
    });
    screen.draw((g, w) => {
      write(g, 'Screen', 3, 5, 4, '#A8AD90', { align: 'left' });
      const rows = cpu.out.split('\n').flatMap(l => l.match(tall ? /.{1,38}/g : /.{1,17}/g) ?? ['']).slice(-5);
      if (!cpu.out) return write(g, 'nothing yet', w / 2, 24, 5, '#6C7060');
      rows.forEach((l, i) => write(g, l, 3, 14 + i * 6, 4.1, '#D8E3B4', { align: 'left', mono: true, fit: w - 5 }));
    });
  }
  const seen = {}; function decodeAt(n) { return seen[name + n] ??= new Cpu(cpu.prog.slice(n, n + 1)).fetch.d; }
  const sign = d => d.branch ? ['=', '≠', '', '', '<', '≥', '<', '≥'][d.f3] : d.op === 0x33 && d.f7 === 1 ? ['×', '×', '×', '×', '÷', '÷', 'mod', 'mod'][d.f3]
    : d.op === 0x33 && d.f7 & 32 && !d.f3 ? '−' : d.op === 0x33 || d.op === 0x13 ? ['+', '<<', '<', '<', 'xor', '>>', 'or', 'and'][d.f3] : '+';

  function tell(ev) {
    if (cpu.halted || over) return `Finished in ${cpu.cycle} cycles.`;
    if (ev.flush) return ev.lost.length === 2 ? 'It has to jump, so the two instructions behind it are thrown away.' : 'It has to jump, so the instruction behind it is thrown away.';
    if (ev.stall) return 'The next instruction needs a number that is still in memory, so it waits one cycle.';
    if (ev.fwdA || ev.fwdB) return `“${text(ev.ex.d).split(' ')[0]}” needs a result that isn't saved yet, so it's sent straight back.`;
    if (ev.print) return `Sends ${letter(ev.print)} to the screen.`;
    if (ev.saved) return `Saves ${num(cpu.x[ev.saved])} in ${REG[ev.saved]}.`;
    return 'Each instruction moves one step along.';
  }
  function show() {
    const at = [cpu.fetch, cpu.ifid, cpu.idex, cpu.exmem, cpu.memwb], live = new Set();
    at.forEach((t, i) => { if (!t || !t.d.op) return; live.add(t.id); const k = tiles.get(t.id); if (k) k.goal = spot(i); else tiles.set(t.id, tile(t, i)); });
    for (const [id, k] of tiles) if (!live.has(id) && !k.gone) { k.gone = 1; k.red = last.ev?.lost.some(t => t.id === id); k.goal = k.g.position.clone().setZ(k.red ? 34 : 20); if (k.red) k.g.children[0].material.color.set('#C9512B'); }
    wires[0].visible = !!last.ev && [last.ev.fwdA, last.ev.fwdB].includes('mem');
    wires[1].visible = !!last.ev && [last.ev.fwdA, last.ev.fwdB].includes('wb');
    pads.forEach((p, i) => p.material.color.set(at[i]?.d.op ? '#4B5540' : '#7A5142'));
    $('cycles').textContent = cpu.cycle; $('finished').textContent = cpu.done; $('each').textContent = cpu.done ? (cpu.cycle / cpu.done).toFixed(2) : '–';
    paint();
  }
  function tick(quiet) {
    if (over) return;
    last.ev = cpu.clock();
    const t = cpu.memwb;                              // a jump to itself is how these programs stop
    if (cpu.halted || t && t.d.jump && !t.d.rd && !t.d.imm) over = true;
    if (quiet && !over) return;
    $('what').textContent = tell(last.ev); show();
    if (over) run(false);
  }
  function run(on) { going = on && !over; owed = 0; $('run').textContent = going ? 'Pause' : over ? 'Run again' : 'Run'; $('step').disabled = over; }
  function load(n) {
    name = n; for (const k of tiles.values()) toss(k); tiles = new Map(); last = {}; over = false;
    cpu = new Cpu(...PROGRAMS[n]); used = [...new Set(cpu.prog.map((_, i) => decodeAt(i)).filter(d => d.writes && d.rd).map(d => d.rd))].sort((a, b) => a - b); $('what').textContent = 'Press Step to run one clock cycle.'; run(false); show();
  }
  $('run').addEventListener('click', () => { if (over) load(name); run(!going); });
  $('step').addEventListener('click', () => { run(false); tick(); });
  $('again').addEventListener('click', () => load(name));
  choice('prog', v => { load(v); run(true); });
  choice('speed', v => { speed = +v; });
  load('hello'); if (!calm) run(true);

  stage.run(1 / 60, dt => {
    if (!going) return;
    owed += dt * speed;
    const n = Math.floor(owed); owed -= n;
    for (let i = 0; i < n && !over; i++) tick(i < n - 1);
  }, s => {
    const pull = 1 - Math.exp(-s * Math.max(7, speed * 3));
    for (const [id, k] of tiles) {
      k.g.position.lerp(k.goal, pull);
      if (k.gone && (k.gone += s * Math.max(1.6, speed)) > 2) { toss(k); tiles.delete(id); }
      else if (k.gone) k.g.scale.setScalar(Math.max(0.01, 2 - k.gone));
    }
  });
  window.sim = { get cpu() { return cpu; }, tick, load, run, get over() { return over; }, tiles: () => tiles.size };
}
