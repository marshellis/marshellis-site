// Tide Runners: game rules and physics. No DOM and no rendering, so it can be tested in Node.
//
// The sea rises every time the leader finishes a lap. Each stretch between buoys is crossed by a reef:
//   bar  - a low saddle. A wall at low tide, slow sand at mid tide, open water at high tide. (It opens.)
//   arch - a tunnel under the rock. Open at low tide, flooded shut after that. (It closes.)
//   flat - a wide beach. Slow sand at first, fast water later.
// Skimming the waterline fills your Surge tank, and the waterline moves with the tide.

export const DT = 1 / 60;
export const LAPS = 3;
export const TIDES = [0, 1.6, 3.2];
export const TIDE_RISE_SECONDS = 6;
export const WORLD = 400;
export const GATE_RADIUS = 24;
export const CLIMB = 2.2;        // ground this far above the sea is a wall
export const SURF = 0.6;         // half-height of the waterline band that fills Surge
export const ARCH_LIMIT = 0.9;   // arches flood shut above this tide
const REEF_LENGTH = 74, REEF_WIDTH = 13, NOTCH = 17, SADDLE = 2.75;

export const COURSES = [
  { id: 'lantern', name: 'Lantern Keys', blurb: 'Wide channels and friendly sandbars.', seed: 11, legs: ['flat', 'bar', 'flat', 'arch', 'bar', 'flat'], radius: 235, wobble: 18 },
  { id: 'whalebone', name: 'Whalebone Bay', blurb: 'Cut through the rock arches before they flood.', seed: 29, legs: ['arch', 'flat', 'arch', 'bar', 'arch', 'bar'], radius: 240, wobble: 30 },
  { id: 'glasswater', name: 'Glasswater Reach', blurb: 'The best line changes every lap.', seed: 53, legs: ['bar', 'arch', 'bar', 'arch', 'flat', 'arch'], radius: 245, wobble: 38 },
];

export const SKILLS = {
  calm: { label: 'Calm', pace: 0.84 },
  breezy: { label: 'Breezy', pace: 0.93 },
  stormy: { label: 'Stormy', pace: 1.0 },
};

export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

export function buildCourse(def) {
  const rand = rng(def.seed), n = def.legs.length, gates = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2, r = def.radius + (rand() - 0.5) * 2 * def.wobble;
    gates.push({ x: Math.cos(a) * r, z: Math.sin(a) * r });
  }
  gates.forEach((g, i) => {
    const p = gates[(i + n - 1) % n], q = gates[(i + 1) % n];
    g.heading = Math.atan2(q.x - p.x, q.z - p.z);
  });
  // A reef crosses the middle of each leg. (ux,uz) runs along the leg, (px,pz) along the reef.
  const reefs = def.legs.map((type, i) => {
    const a = gates[i], b = gates[(i + 1) % n], len = Math.hypot(b.x - a.x, b.z - a.z);
    const ux = (b.x - a.x) / len, uz = (b.z - a.z) / len;
    return { type, leg: i, x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, ux, uz, px: -uz, pz: ux };
  });
  const islands = [{ x: 0, z: 0, r: 78, h: 15 }];
  for (let i = 0; i < 5; i++) {
    const a = rand() * Math.PI * 2, d = 35 + rand() * 45;
    islands.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, r: 26 + rand() * 20, h: 5 + rand() * 9 });
  }
  const phase = rand() * 10;

  function ground(x, z, tide) {
    let h = -5 + Math.sin(x * 0.031 + phase) * Math.cos(z * 0.027 - phase) * 0.9;
    for (const s of islands) {
      const d2 = ((x - s.x) ** 2 + (z - s.z) ** 2) / (s.r * s.r);
      if (d2 < 6) h = Math.max(h, -5 + (s.h + 5) * Math.exp(-d2 * 1.15));
    }
    for (const r of reefs) {
      const dx = x - r.x, dz = z - r.z, along = dx * r.ux + dz * r.uz, across = dx * r.px + dz * r.pz;
      if (Math.abs(along) > 62 || Math.abs(across) > 105) continue;
      if (r.type === 'flat') {
        const f = (1 - smooth(20, 52, Math.abs(along))) * (1 - smooth(48, 88, Math.abs(across)));
        h = Math.max(h, mix(-5, 1.05, f));
        continue;
      }
      const f = (1 - smooth(REEF_WIDTH * 0.5, REEF_WIDTH * 1.9, Math.abs(along))) * (1 - smooth(REEF_LENGTH * 0.72, REEF_LENGTH, Math.abs(across)));
      const ridge = mix(-5, 7.5, f), open = 1 - smooth(NOTCH * 0.6, NOTCH, Math.abs(across));
      const shut = r.type === 'arch' && tide > ARCH_LIMIT;
      const floor = r.type === 'bar' ? mix(-5, SADDLE, f) : -4.5;
      h = Math.max(h, shut ? ridge : mix(ridge, floor, open));
    }
    for (const g of gates) {
      const d = Math.hypot(x - g.x, z - g.z);
      if (d < 46) h = mix(Math.min(h, -4), h, smooth(30, 46, d));
    }
    return h;
  }
  return { ...def, gates, reefs, islands, ground };
}

export const passage = (reef, tide) => {
  if (reef.type === 'arch') return tide <= ARCH_LIMIT ? 'open' : 'shut';
  if (reef.type === 'bar') return SADDLE - tide > CLIMB - 0.2 ? 'shut' : SADDLE - tide > 0 ? 'sand' : 'open';
  return 1.05 - tide > 0 ? 'sand' : 'open';
};

// ---- Route planning: one fastest route per tide, so rivals change their line as the sea rises.
const CELL = 8, SIZE = Math.ceil((WORLD * 2) / CELL);
const cellOf = v => clamp(Math.floor((v + WORLD) / CELL), 0, SIZE - 1);
const centre = c => (c + 0.5) * CELL - WORLD;

export function planLeg(course, from, to, tide) {
  const N = SIZE * SIZE, cost = new Float32Array(N);
  const wall = new Uint8Array(N);
  for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
    const x = centre(i), z = centre(j), d = course.ground(x, z, tide) - tide;
    if (Math.hypot(x, z) > WORLD - 14 || d > CLIMB - 0.25) wall[j * SIZE + i] = 1;
    cost[j * SIZE + i] = d <= 0 ? 1 : 1.5 + d * 0.5;
  }
  for (let j = 1; j < SIZE - 1; j++) for (let i = 1; i < SIZE - 1; i++) {
    const k = j * SIZE + i;
    if (!wall[k] && (wall[k - 1] || wall[k + 1] || wall[k - SIZE] || wall[k + SIZE])) cost[k] += 1.3;
  }
  const start = cellOf(from.z) * SIZE + cellOf(from.x), goal = cellOf(to.z) * SIZE + cellOf(to.x);
  const g = new Float32Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1), done = new Uint8Array(N);
  const heap = [], gi = goal % SIZE, gj = (goal / SIZE) | 0;
  const push = (f, k) => {
    let c = heap.push([f, k]) - 1;
    while (c > 0) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let p = 0; ;) {
        let c = 2 * p + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
        if (heap[p][0] <= heap[c][0]) break;
        [heap[p], heap[c]] = [heap[c], heap[p]]; p = c;
      }
    }
    return top;
  };
  g[start] = 0; push(0, start);
  while (heap.length) {
    const k = pop()[1];
    if (k === goal) break;
    if (done[k]) continue;
    done[k] = 1;
    const ki = k % SIZE, kj = (k / SIZE) | 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const i = ki + di, j = kj + dj;
      if ((!di && !dj) || i < 0 || j < 0 || i >= SIZE || j >= SIZE) continue;
      const m = j * SIZE + i;
      if (wall[m] || (di && dj && (wall[kj * SIZE + i] || wall[j * SIZE + ki]))) continue;
      const ng = g[k] + Math.hypot(di, dj) * (cost[k] + cost[m]) / 2;
      if (ng < g[m]) { g[m] = ng; prev[m] = k; push(ng + Math.hypot(i - gi, j - gj), m); }
    }
  }
  if (g[goal] === Infinity) return null;
  const cells = [];
  for (let k = goal; k !== -1; k = prev[k]) cells.push({ x: centre(k % SIZE), z: centre((k / SIZE) | 0) });
  cells.reverse();
  cells[0] = { x: from.x, z: from.z };
  cells[cells.length - 1] = { x: to.x, z: to.z };
  // Average neighbours to round off the grid's corners.
  let path = cells;
  for (let pass = 0; pass < 3; pass++) path = path.map((p, i) => (i === 0 || i === path.length - 1) ? p
    : { x: (path[i - 1].x + 2 * p.x + path[i + 1].x) / 4, z: (path[i - 1].z + 2 * p.z + path[i + 1].z) / 4 });
  return { path, cost: g[goal] };
}

export function planRoutes(course) {
  return TIDES.map(tide => course.gates.map((gate, i) => planLeg(course, gate, course.gates[(i + 1) % course.gates.length], tide)));
}

// ---- Race
const RIVALS = [['Mako', 0xff6b4a], ['Pearl', 0xf4e3ff], ['Bosun', 0xffc53d], ['Juniper', 0x58d68d], ['Dory', 0xb07cff]];

export class Race {
  constructor(course, routes, skill = 'breezy', autopilot = false) {
    Object.assign(this, { course, routes, autopilot });
    this.time = -3.5; this.tide = TIDES[0]; this.tideStep = 0; this.events = []; this.finished = 0;
    const pace = SKILLS[skill].pace, g = course.gates[0], fx = Math.sin(g.heading), fz = Math.cos(g.heading);
    this.craft = [['You', 0x22d3ee], ...RIVALS].map(([name, color], i) => {
      const slot = i === 0 ? 5 : i - 1, back = 3 + Math.floor(slot / 2) * 9, side = (slot % 2 ? 1 : -1) * 6;
      return {
        name, color, player: i === 0, pace: i === 0 ? 1 : pace - (i - 1) * 0.022, offset: i === 0 ? 0 : (i - 3) * 1.6,
        x: g.x - fx * back + fz * side, z: g.z - fz * back - fx * side, heading: g.heading,
        vx: 0, vz: 0, spin: 0, lap: 0, gate: 1, passed: 0, node: 0, surge: 0.35, boosting: false, surfing: false,
        land: 0, stuck: 0, finish: null, place: i + 1, lapStart: 0, bestLap: null,
        safe: { x: g.x, z: g.z, heading: g.heading },
      };
    });
    this.player = this.craft[0];
  }

  steerRival(c) {
    const n = this.course.gates.length, leg = (c.gate + n - 1) % n, route = this.routes[this.tideStep][leg];
    const target = this.course.gates[c.gate];
    if (!route) return { throttle: 1, steer: 0, boost: false };
    const key = this.tideStep * 100 + leg;
    const path = route.path;
    if (c.routeKey !== key) {
      c.routeKey = key;
      let best = Infinity;
      path.forEach((p, i) => { const d = (p.x - c.x) ** 2 + (p.z - c.z) ** 2; if (d < best) { best = d; c.node = i; } });
    }
    while (c.node < path.length - 1 && Math.hypot(path[c.node].x - c.x, path[c.node].z - c.z) < 19) c.node++;
    const p = c.node >= path.length - 1 ? target : path[c.node];
    // Steer the velocity, not only the nose: a hovercraft keeps sliding.
    const want = Math.atan2(p.x + c.offset - c.x - c.vx * 0.22, p.z + c.offset - c.z - c.vz * 0.22);
    const err = wrap(want - c.heading);
    return { throttle: Math.abs(err) > 1.15 ? 0.35 : 1, steer: clamp(err * 2.4, -1, 1), boost: c.surge > 0.55 || (c.boosting && c.surge > 0.05 && Math.abs(err) < 0.35) };
  }

  step(input) {
    this.time += DT;
    const racing = this.time >= 0;
    if (this.tide < TIDES[this.tideStep]) this.tide = Math.min(TIDES[this.tideStep], this.tide + (TIDES[1] - TIDES[0]) / TIDE_RISE_SECONDS * DT);
    for (const c of this.craft) {
      let ctl = { throttle: 0, steer: 0, boost: false };
      if (racing) ctl = c.player && !this.autopilot && c.finish === null ? input : this.steerRival(c);
      this.move(c, ctl);
      if (racing && c.finish === null) this.checkGate(c);
    }
    for (let i = 0; i < this.craft.length; i++) for (let j = i + 1; j < this.craft.length; j++) this.bump(this.craft[i], this.craft[j]);
    const order = [...this.craft].sort((a, b) => {
      if (a.finish !== null || b.finish !== null) return (a.finish ?? Infinity) - (b.finish ?? Infinity);
      return b.passed - a.passed || this.toGate(a) - this.toGate(b);
    });
    order.forEach((c, i) => { c.place = i + 1; });
    this.order = order;
  }

  toGate(c) { const g = this.course.gates[c.gate]; return Math.hypot(g.x - c.x, g.z - c.z); }

  move(c, ctl) {
    const tide = this.tide, course = this.course, fx = Math.sin(c.heading), fz = Math.cos(c.heading);
    const depth = course.ground(c.x, c.z, tide) - tide, land = clamp(depth / 0.8 + 0.25, 0, 1);
    const speed = Math.hypot(c.vx, c.vz);
    c.land = land;
    c.surfing = Math.abs(depth) < SURF && speed > 14;
    if (c.surfing) c.surge = Math.min(1, c.surge + 0.34 * DT);
    c.boosting = !!ctl.boost && ctl.throttle > 0 && c.surge > 0;
    if (c.boosting) c.surge = Math.max(0, c.surge - 0.42 * DT);

    c.spin += (ctl.steer * 1.95 - c.spin) * 7 * DT;
    c.heading = wrap(c.heading + c.spin * DT);
    const thrust = (ctl.throttle >= 0 ? ctl.throttle * 32 : ctl.throttle * 15) * c.pace * (c.boosting ? 1.5 : 1);
    c.vx += fx * thrust * DT; c.vz += fz * thrust * DT;
    const drag = 0.68 + land * 0.62, slip = 1.15 + land * 1.5;
    const side = c.vx * fz - c.vz * fx, keep = Math.exp(-drag * DT), bleed = side * (1 - Math.exp(-slip * DT));
    c.vx = (c.vx - fz * bleed) * keep; c.vz = (c.vz + fx * bleed) * keep;

    const nx = c.x + c.vx * DT, nz = c.z + c.vz * DT;
    const rise = course.ground(nx, nz, tide) - tide;
    if (rise > CLIMB) {
      const e = 1.5;
      let gx = course.ground(nx + e, nz, tide) - course.ground(nx - e, nz, tide), gz = course.ground(nx, nz + e, tide) - course.ground(nx, nz - e, tide);
      const len = Math.hypot(gx, gz) || 1;
      gx /= len; gz /= len;
      const into = c.vx * gx + c.vz * gz;
      if (into > 0) {
        if (c.player && into > 9) this.events.push('thud');
        c.vx -= gx * into * 1.35; c.vz -= gz * into * 1.35;
      }
      c.x -= gx * 9 * DT; c.z -= gz * 9 * DT;
    } else { c.x = nx; c.z = nz; }

    const far = Math.hypot(c.x, c.z);
    if (far > WORLD - 8) {
      const ox = c.x / far, oz = c.z / far, out = c.vx * ox + c.vz * oz;
      c.x = ox * (WORLD - 8); c.z = oz * (WORLD - 8);
      if (out > 0) { c.vx -= ox * out * 1.3; c.vz -= oz * out * 1.3; }
    }
    if (this.time > 1 && c.finish === null) {
      const pinned = rise > CLIMB || (Math.hypot(c.vx, c.vz) < 3 && ctl.throttle > 0);
      c.stuck = pinned ? c.stuck + DT : 0;
      if (c.stuck > 2.2) this.rescue(c);
    }
  }

  rescue(c) {
    Object.assign(c, c.safe, { vx: 0, vz: 0, spin: 0, stuck: 0, routeKey: null });
    if (c.player) this.events.push('rescue');
  }

  bump(a, b) {
    const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
    if (d >= 5 || d < 0.001) return;
    const nx = dx / d, nz = dz / d, push = (5 - d) / 2;
    a.x -= nx * push; a.z -= nz * push; b.x += nx * push; b.z += nz * push;
    const rel = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
    if (rel < 0) { const k = rel * 0.75; a.vx += nx * k; a.vz += nz * k; b.vx -= nx * k; b.vz -= nz * k; }
  }

  checkGate(c) {
    if (this.toGate(c) > GATE_RADIUS) return;
    const g = this.course.gates[c.gate], n = this.course.gates.length;
    c.safe = { x: g.x, z: g.z, heading: g.heading };
    c.passed++;
    const lapDone = c.gate === 0;
    c.gate = (c.gate + 1) % n;
    c.routeKey = null;
    if (c.player) this.events.push(lapDone ? 'lap' : 'gate');
    if (!lapDone) return;
    c.lap++;
    const lapTime = this.time - c.lapStart;
    c.lapStart = this.time;
    c.bestLap = c.bestLap === null ? lapTime : Math.min(c.bestLap, lapTime);
    if (c.lap >= LAPS) { c.finish = this.time; this.finished++; if (c.player) this.events.push('finish'); }
    else if (c.lap > this.tideStep) { this.tideStep = c.lap; this.events.push('tide'); }
  }
}
