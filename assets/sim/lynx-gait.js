/*
 * LYNX gait and leg maths for the browser.
 *
 * A JavaScript port of the gait planner and inverse kinematics from SpotMicroESP32-Leika
 * (https://github.com/runeharlyk/SpotMicroESP32-Leika): walk_state.h, stand_state.h, kinematics.h.
 *
 * MIT License
 *
 * Copyright (c) 2023 Rune Harlyk
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
export const DIM = { coxa: 0.035, femur: 0.060, tibia: 0.060, L: 0.160, W: 0.080 };   // metres
export const DT = 0.01;                          // the robot's control loop runs every 10 ms
const REACH = DIM.femur + DIM.tibia;
const H_MIN = REACH * 0.45, H_RANGE = REACH * 0.45, STEP_MAX = REACH * 0.8, LIFT_MAX = REACH / 2;
const SMOOTH = 0.03, DEPTH = 0.002;
const MOUNT = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([x, z]) => [x * DIM.L / 2, z * DIM.W / 2]);
export const HOME = MOUNT.map(([x, z]) => [x, z + Math.sign(z) * DIM.coxa]);
const BINOMIAL = [1, 11, 55, 165, 330, 462, 462, 330, 165, 55, 11, 1];
const B_STEP = [-1, -1.4, -1.5, -1.5, -1.5, 0, 0, 0, 1.5, 1.5, 1.4, 1];
const B_LIFT = [0, 0, 0.9, 0.9, 0.9, 0.9, 0.9, 1.1, 1.1, 1.1, 0, 0];
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const f32 = Math.fround;                         // phases are 32-bit on the robot, so they are here
const mod1 = v => f32(f32(v) % 1);

/** Joint angles in degrees for one foot, given relative to its hip mount. */
function legIK(x, y, z) {
  const F = Math.sqrt(Math.max(0, x * x + y * y - DIM.coxa ** 2)), H = Math.hypot(F, z);
  const t1 = -Math.atan2(y, x) - Math.atan2(F, -DIM.coxa);
  const D = (H * H - DIM.femur ** 2 - DIM.tibia ** 2) / (2 * DIM.femur * DIM.tibia);
  const t3 = Math.acos(clamp(D, -1, 1));
  const t2 = Math.atan2(z, F) - Math.atan2(DIM.tibia * Math.sin(t3), DIM.femur + DIM.tibia * Math.cos(t3));
  return [t1, t2, t3].map(a => a * 180 / Math.PI);
}

export class Gait {
  constructor() {
    this.body = { x: 0, y: H_MIN + H_RANGE / 2, z: 0 };
    this.feet = HOME.map(([x, z]) => [x, 0, z]);
    this.goal = { h: 0.5, lift: 0.3, x: 0, z: 0, turn: 0, speed: 0 };
    this.now = { x: 0, z: 0, turn: 0, depth: DEPTH };
    this.phase = 0;
    this.walking = false;
    this.shift = { leg: -1, x0: 0, z0: 0, x1: 0, z1: 0, t: 0 };
    this.setGait('trot');
  }

  setGait(name) {
    this.gait = name;
    const crawl = name === 'crawl';
    this.offset = crawl ? [0.25, 0.75, 0.5, 0] : [0, 0.5, 0.5, 0];
    this.stance = crawl ? f32(0.85) : 0.75;
    this.rate = crawl ? 0.5 : 2;
  }

  /** forward, right and turn-right, each from -1 to 1: the same three numbers the Pi sends. */
  walk(fwd, right, turn) {
    this.walking = true;
    Object.assign(this.goal, { x: fwd * STEP_MAX, z: -right * STEP_MAX, turn: -turn,
      speed: Math.max(Math.abs(fwd), Math.abs(right), Math.abs(turn)) });
  }

  stand() { this.walking = false; }

  step() {
    const b = this.body, height = H_MIN + this.goal.h * H_RANGE;
    if (!this.walking) {
      b.x = lerp(b.x, 0, SMOOTH); b.y = lerp(b.y, height, SMOOTH); b.z = lerp(b.z, 0, SMOOTH);
      this.feet = HOME.map(([x, z]) => [x, 0, z]);
      return;
    }
    b.y = lerp(b.y, height, SMOOTH);
    for (const k of ['x', 'z', 'turn']) this.now[k] = lerp(this.now[k], this.goal[k], SMOOTH);
    const moving = ['x', 'z', 'turn'].some(k => Math.abs(this.now[k]) >= 0.001);
    this.phase = moving ? mod1(this.phase + f32(DT) * Math.max(this.goal.speed, 0.5) * this.rate) : 0;
    if (moving && this.gait === 'crawl') this.leanAway();
    this.feet = HOME.map((home, i) => this.foot(home, i));
  }

  legPhase(i) { return mod1(this.phase + this.offset[i]); }
  onGround(i) { return !this.walking || this.legPhase(i) <= this.stance; }

  /** Crawl moves the body over the three feet that will stay down before it lifts the next one. */
  leanAway() {
    let next = -1, t = Infinity;
    for (let i = 0; i < 4; i++) {
      if (!this.onGround(i)) return;
      const left = f32(this.stance - this.legPhase(i));
      if (left < t) { t = left; next = i; }
    }
    const s = this.shift;
    if (s.leg !== next) {
      const stay = HOME.filter((_, i) => i !== next);
      Object.assign(s, { leg: next, x0: this.body.x, z0: this.body.z, t,
        x1: stay.reduce((a, p) => a + p[0], 0) / 3, z1: stay.reduce((a, p) => a + p[1], 0) / 3 });
    }
    const p = clamp(s.t > 0 ? 1 - t / s.t : 1, 0, 1), e = p * p * (3 - 2 * p);
    this.body.x = lerp(s.x0, s.x1, e);
    this.body.z = lerp(s.z0, s.z1, e);
  }

  foot([hx, hz], i) {
    const sx = this.now.x - this.now.turn * hz, sz = this.now.z + this.now.turn * hx;
    const stroke = Math.hypot(sx, sz), len = stroke / 2, p = this.legPhase(i);
    if (!stroke) return [hx, 0, hz];
    const cx = sx / stroke, cz = sz / stroke;
    let along = 0, y = 0;
    if (p <= this.stance) {
      along = len * (1 - 2 * p / this.stance);
      y = -DEPTH * Math.cos(Math.PI * along * (cx + cz) / (2 * len));
    } else {
      const t = clamp((p - this.stance) / (1 - this.stance), 1e-4, 1 - 1e-4);
      for (let k = 0; k < 12; k++) {
        const w = BINOMIAL[k] * t ** k * (1 - t) ** (11 - k);
        along += w * B_STEP[k] * len;
        y += w * B_LIFT[k] * this.goal.lift * LIFT_MAX;
      }
    }
    return [hx + along * cx, y, hz + along * cz];
  }

  /** Twelve joint angles in degrees: hip roll, thigh, knee for each leg. */
  angles() {
    const { x, y, z } = this.body;
    return this.feet.map(([fx, fy, fz], i) => {
      const px = fx - x - MOUNT[i][0], pz = fz - z - MOUNT[i][1];
      return legIK(i % 2 ? pz : -pz, fy - y, px);
    });
  }
}
