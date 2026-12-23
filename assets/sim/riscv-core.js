/* The five-stage pipeline from pipelined/riscv_pipeline.v, one clock() per cycle. Same stalls, forwarding and flushes. */
const X = ['zero', 'ra', 'sp', 'gp', 'tp', 't0', 't1', 't2', 's0', 's1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11', 't3', 't4', 't5', 't6'];
const R = 0x33, I = 0x13, LOAD = 3, STORE = 0x23, BRANCH = 0x63, JAL = 0x6f, JALR = 0x67, LUI = 0x37, AUIPC = 0x17, MMIO = 0x10000000;
export const REG = X;

export function decode(ir) {
  const op = ir & 0x7f, f3 = ir >>> 12 & 7, f7 = ir >>> 25;
  const imm = op === STORE ? ir >> 25 << 5 | ir >>> 7 & 31
    : op === BRANCH ? ir >> 31 << 12 | (ir >>> 7 & 1) << 11 | (ir >>> 25 & 63) << 5 | (ir >>> 8 & 15) << 1
    : op === LUI || op === AUIPC ? ir & 0xfffff000
    : op === JAL ? ir >> 31 << 20 | (ir >>> 12 & 255) << 12 | (ir >>> 20 & 1) << 11 | (ir >>> 21 & 1023) << 1
    : op === I || op === LOAD || op === JALR ? ir >> 20 : 0;
  return { ir, op, f3, f7, imm, rd: ir >>> 7 & 31, rs1: ir >>> 15 & 31, rs2: ir >>> 20 & 31,
    writes: [R, I, LOAD, JAL, JALR, LUI, AUIPC].includes(op), load: op === LOAD, store: op === STORE, branch: op === BRANCH, jump: op === JAL, jalr: op === JALR,
    uses1: [R, I, LOAD, STORE, BRANCH, JALR].includes(op), uses2: [R, STORE, BRANCH].includes(op) };
}

function alu(d, a, b) {
  if (d.op === LUI) return b;
  if (d.op !== R && d.op !== I) return a + b | 0;
  const A = a >>> 0, B = b >>> 0, big = (x, y) => Number(BigInt.asIntN(32, BigInt(x) * BigInt(y) >> 32n));
  if (d.op === R && d.f7 === 1) switch (d.f3) {
    case 0: return Math.imul(a, b);
    case 1: return big(a, b);
    case 2: return big(a, B);
    case 3: return big(A, B);
    case 4: return b === 0 ? -1 : a / b | 0;
    case 5: return b === 0 ? -1 : A / B | 0;
    case 6: return b === 0 ? a : a % b | 0;
    default: return b === 0 ? a : A % B | 0;
  }
  switch (d.f3) {
    case 0: return d.op === R && d.f7 & 32 ? a - b | 0 : a + b | 0;
    case 1: return a << (b & 31);
    case 2: return a < b ? 1 : 0;
    case 3: return A < B ? 1 : 0;
    case 4: return a ^ b;
    case 5: return d.f7 & 32 ? a >> (b & 31) : a >>> (b & 31) | 0;
    case 6: return a | b;
    default: return a & b;
  }
}
const taken = (f3, a, b) => [a === b, a !== b, false, false, a < b, a >= b, a >>> 0 < b >>> 0, a >>> 0 >= b >>> 0][f3];

export class Cpu {
  constructor(prog, data = []) {
    this.prog = prog; this.x = new Int32Array(32); this.mem = new Int32Array(256); this.mem.set(data);
    this.pc = 0; this.cycle = 0; this.done = 0; this.ids = 0; this.out = ''; this.halted = false;
    this.ifid = this.idex = this.exmem = this.memwb = null;       // null is a bubble
    this.fetch = this.grab();
  }
  grab() { const ir = this.prog[this.pc >>> 2] ?? 0; return { id: ++this.ids, pc: this.pc, d: decode(ir) }; }
  read(f3, at) {
    if (at >>> 0 >= MMIO) return (at & 31) === 4 ? this.cycle : 0;
    const w = this.mem[(at >>> 2) % 256], b = w >>> (at & 3) * 8 & 255, h = at & 2 ? w >>> 16 : w & 0xffff;
    return [b << 24 >> 24, h << 16 >> 16, w, w, b, h][f3] ?? w;
  }
  write(f3, at, v, ev) {
    if (at >>> 0 >= MMIO) {
      const r = at & 31;
      if (r === 0 || r === 12) { ev.print = String.fromCharCode(v & 255); this.out += ev.print; }
      if (r === 8) this.halted = true;
      return;
    }
    const i = (at >>> 2) % 256, s = f3 === 0 ? (at & 3) * 8 : at & 2 ? 16 : 0, mask = f3 === 0 ? 255 << s : f3 === 1 ? 0xffff << s : -1;
    this.mem[i] = f3 < 2 ? this.mem[i] & ~mask | v << s & mask : v;
  }
  /** Runs one clock cycle and says what happened in it. */
  clock() {
    const { ifid, idex, exmem, memwb } = this, ev = { wb: memwb, mem: exmem, ex: idex, id: ifid };
    // WB writes in the first half of the cycle, so ID can read the new value in the second
    const wb = memwb ? memwb.d.load ? memwb.loaded : memwb.d.jump || memwb.d.jalr ? memwb.pc + 4 : memwb.result : 0;
    if (memwb) { this.done++; if (memwb.d.writes && memwb.d.rd) { this.x[memwb.d.rd] = wb; ev.saved = memwb.d.rd; } }
    // EX, taking newer values from MEM or WB when it needs them
    let flush = false, target = 0;
    if (idex) {
      const { d } = idex, from = r => exmem?.d.writes && exmem.d.rd && exmem.d.rd === r ? 'mem' : memwb?.d.writes && memwb.d.rd && memwb.d.rd === r ? 'wb' : '';
      const value = (r, old) => ({ mem: exmem?.result, wb, '': old })[from(r)];
      const a = value(d.rs1, idex.a), b = value(d.rs2, idex.b);
      ev.fwdA = d.uses1 ? from(d.rs1) : ''; ev.fwdB = d.uses2 ? from(d.rs2) : '';
      idex.in = [d.op === AUIPC ? idex.pc : a, d.op === R || d.branch ? b : d.imm];
      idex.result = alu(d, ...idex.in); idex.data = b;
      flush = d.jump || d.jalr || d.branch && taken(d.f3, a, b);
      target = d.jalr ? a + d.imm & ~1 : idex.pc + d.imm;
    }
    const stall = !!(idex?.d.load && idex.d.rd && ifid && (idex.d.rd === ifid.d.rs1 || idex.d.rd === ifid.d.rs2));
    // MEM
    if (exmem) {
      if (exmem.d.load) exmem.loaded = this.read(exmem.d.f3, exmem.result);
      if (exmem.d.store) this.write(exmem.d.f3, exmem.result, exmem.data, ev);
    }
    if (ifid) { ifid.a = this.x[ifid.d.rs1]; ifid.b = this.x[ifid.d.rs2]; }
    // the clock edge
    ev.stall = stall && !flush; ev.flush = flush; ev.lost = flush ? [this.fetch, ifid].filter(Boolean) : [];
    this.memwb = exmem; this.exmem = idex;
    this.idex = stall || flush ? null : ifid;
    if (flush) { this.ifid = null; this.pc = target; this.fetch = this.grab(); }
    else if (!stall) { this.ifid = this.fetch; this.pc += 4; this.fetch = this.grab(); }
    this.cycle++;
    return ev;
  }
}

/** Assembly text for one instruction, with the usual short forms. Jumps show the line they go to. */
export function text(d, pc = 0) {
  const to = 'line ' + ((pc + d.imm >>> 2) + 1);
  const [rd, a, b] = [X[d.rd], X[d.rs1], X[d.rs2]], n = d.imm;
  switch (d.op) {
    case R: return `${(d.f7 === 1 ? ['mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu'] : [d.f7 & 32 ? 'sub' : 'add', 'sll', 'slt', 'sltu', 'xor', d.f7 & 32 ? 'sra' : 'srl', 'or', 'and'])[d.f3]} ${rd}, ${a}, ${b}`;
    case I: return d.f3 === 0 && !d.rs1 ? d.rd ? `li ${rd}, ${n}` : 'nop' : d.f3 === 0 && !n ? `mv ${rd}, ${a}` : `${['addi', 'slli', 'slti', 'sltiu', 'xori', d.f7 & 32 ? 'srai' : 'srli', 'ori', 'andi'][d.f3]} ${rd}, ${a}, ${d.f3 === 1 || d.f3 === 5 ? n & 31 : n}`;
    case LOAD: return `${['lb', 'lh', 'lw', '', 'lbu', 'lhu'][d.f3]} ${rd}, ${n}(${a})`;
    case STORE: return `${['sb', 'sh', 'sw'][d.f3]} ${b}, ${n}(${a})`;
    case BRANCH: { const o = ['beq', 'bne', '', '', 'blt', 'bge', 'bltu', 'bgeu'][d.f3]; return d.rs2 ? `${o} ${a}, ${b}, ${to}` : `${o}z ${a}, ${to}`; }
    case JAL: return d.rd ? `call ${to}` : `j ${to}`;
    case JALR: return !d.rd && d.rs1 === 1 && !n ? 'ret' : `jalr ${rd}, ${n}(${a})`;
    case LUI: return `lui ${rd}, 0x${(n >>> 12).toString(16)}`;
    case AUIPC: return `auipc ${rd}, 0x${(n >>> 12).toString(16)}`;
    default: return '–';
  }
}
