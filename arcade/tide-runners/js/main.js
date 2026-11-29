// Tide Runners: rendering, input, sound and menus. The rules are in sim.js.
import { COURSES, SKILLS, LAPS, TIDES, WORLD, SURF, DT, GATE_RADIUS, buildCourse, planRoutes, passage, Race } from './sim.js';

const T = window.THREE, $ = id => document.getElementById(id);
const show = (id, on) => { $(id).hidden = !on; };
const store = {
  get(k) { try { return localStorage.getItem('tide-runners.' + k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('tide-runners.' + k, v); } catch { /* private window */ } },
};
const clock = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
const ordinal = n => ['', 'st', 'nd', 'rd'][n] || 'th';
const lerp = (a, b, t) => a + (b - a) * t;

let renderer, scene, camera, dome, water, terrain, level, race, courseDef, skill = SKILLS[store.get('skill')] ? store.get('skill') : 'breezy';
let running = false, paused = false, acc = 0, last = 0, bannerTimer = 0, resultAt = 0, shownTide = -9, mapShut = '';
const keys = new Set(), uniforms = {
  tide: { value: 0 }, time: { value: 0 }, heights: { value: null }, fogColor: { value: null }, sun: { value: null },
};
const sky = 0xffc9a3;

function fail(text) { $('brokenText').textContent = text; show('menu', false); show('broken', true); }

// ---- World
const H_MIN = -6, H_RANGE = 22, MAP_N = 512;
const fogGlsl = `float fog = smoothstep(190.0, 620.0, vDist);`;
const vert = `varying vec3 vWorld; varying vec3 vN; varying float vDist;
  void main(){ vec4 w = modelMatrix * vec4(position,1.0); vWorld = w.xyz; vN = normalize(mat3(modelMatrix)*normal);
  vec4 v = viewMatrix * w; vDist = -v.z; gl_Position = projectionMatrix * v; }`;

function buildLevel(course) {
  const group = new T.Group(), g = course.ground;

  const geo = new T.PlaneGeometry(WORLD * 2.3, WORLD * 2.3, 300, 300);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, g(pos.getX(i), pos.getZ(i), 0));
  geo.computeVertexNormals();
  terrain = new T.Mesh(geo, new T.ShaderMaterial({
    uniforms, vertexShader: vert,
    fragmentShader: `uniform float tide, time; uniform vec3 fogColor, sun; varying vec3 vWorld, vN; varying float vDist;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
      void main(){
        float h = vWorld.y, slope = normalize(vN).y, d = h - tide;
        vec3 c = mix(vec3(0.02,0.22,0.30), vec3(0.96,0.80,0.52), smoothstep(-3.5, 0.6, h));
        c = mix(c, vec3(0.33,0.58,0.27), smoothstep(4.2, 6.0, h) * smoothstep(0.75, 0.92, slope));
        c = mix(c, vec3(0.45,0.31,0.30), 1.0 - smoothstep(0.62, 0.90, slope));
        c *= 0.94 + 0.12 * hash(floor(vWorld.xz * 1.5));
        c *= mix(0.72, 1.0, smoothstep(0.0, 1.0, d));
        c *= 0.50 + 0.66 * max(dot(normalize(vN), sun), 0.0);
        float line = (1.0 - smoothstep(0.0, ${SURF.toFixed(2)}, abs(d))) * step(0.0, d);
        c += vec3(0.10, 0.95, 0.75) * line * (0.55 + 0.25 * sin(time * 4.0 + vWorld.x * 0.4));
        ${fogGlsl} gl_FragColor = vec4(mix(c, fogColor, fog), 1.0); }`,
  }));
  group.add(terrain);

  // Seabed heights as a texture, so the water can draw foam exactly where Surge fills.
  const data = new Uint8Array(MAP_N * MAP_N * 4);
  for (let j = 0, k = 0; j < MAP_N; j++) for (let i = 0; i < MAP_N; i++, k += 4) {
    const h = g((i + 0.5) / MAP_N * 2 * WORLD - WORLD, (j + 0.5) / MAP_N * 2 * WORLD - WORLD, 0);
    data[k] = Math.max(0, Math.min(255, (h - H_MIN) / H_RANGE * 255)); data[k + 3] = 255;
  }
  const tex = new T.DataTexture(data, MAP_N, MAP_N, T.RGBAFormat);
  tex.magFilter = tex.minFilter = T.LinearFilter; tex.needsUpdate = true;
  uniforms.heights.value = tex;

  water = new T.Mesh(new T.PlaneGeometry(2600, 2600).rotateX(-Math.PI / 2), new T.ShaderMaterial({
    uniforms, vertexShader: vert, transparent: true, depthWrite: false,
    fragmentShader: `uniform float tide, time; uniform sampler2D heights; uniform vec3 fogColor, sun; varying vec3 vWorld; varying float vDist;
      void main(){
        vec2 p = vWorld.xz, uv = p / ${(WORLD * 2).toFixed(1)} + 0.5;
        float h = -5.0;
        if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) h = texture2D(heights, uv).r * ${H_RANGE.toFixed(1)} + ${H_MIN.toFixed(1)};
        float depth = tide - h;
        float near = 1.0 - smoothstep(60.0, 320.0, vDist);
        vec2 s = vec2(0.0), q = p; float f = 0.16, amp = 0.085, a = 0.4;
        for (int i = 0; i < 6; i++) {
          vec2 dir = vec2(cos(a), sin(a));
          q += dir * sin(dot(p, dir.yx) * f * 0.7 + time) * 0.6;
          s += dir * cos(dot(q, dir) * f + time * (0.9 + float(i) * 0.45)) * amp;
          f *= 1.72; amp *= 0.86; a += 1.93;
        }
        float nearFine = 1.0 - smoothstep(20.0, 170.0, vDist);
        s *= near * (0.45 + 0.55 * nearFine);
        vec3 n = normalize(vec3(s.x, 1.0, s.y));
        vec3 eye = normalize(cameraPosition - vWorld);
        float fres = pow(1.0 - max(dot(n, eye), 0.0), 3.0);
        vec3 c = mix(vec3(0.16,0.80,0.74), vec3(0.02,0.34,0.46), smoothstep(0.2, 5.0, depth));
        c += vec3(0.06, 0.16, 0.16) * (s.x + s.y) * 1.6;
        c = mix(c, vec3(1.0, 0.86, 0.74), fres * 0.42);
        c += vec3(0.85, 1.0, 0.96) * smoothstep(0.17, 0.30, s.x - s.y) * 0.16 * nearFine;
        c += vec3(1.0,0.86,0.62) * pow(max(dot(reflect(-sun, n), eye), 0.0), 160.0) * 0.8;
        float band = (1.0 - smoothstep(${SURF.toFixed(2)} * 0.6, ${SURF.toFixed(2)} * 1.25, depth));
        float ripple = 0.6 + 0.4 * sin(depth * 14.0 + time * 3.2);
        c = mix(c, vec3(0.25, 1.0, 0.82), band * ripple * 0.9);
        float alpha = mix(0.50, 0.93, smoothstep(0.0, 4.0, depth)) + band * 0.35;
        ${fogGlsl} gl_FragColor = vec4(mix(c, fogColor, fog), clamp(max(alpha, fog), 0.0, 1.0)); }`,
  }));
  group.add(water);

  const lit = (color, emissive = 0) => new T.MeshLambertMaterial({ color, emissive });
  const gates = course.gates.map((gate, i) => {
    const holder = new T.Group(), sx = Math.cos(gate.heading), sz = -Math.sin(gate.heading);
    const mat = lit(i ? 0xff7a59 : 0xffffff, 0x000000);
    for (const side of [-1, 1]) {
      const buoy = new T.Group();
      const float = new T.Mesh(new T.CylinderGeometry(2.6, 3.4, 2.4, 12), mat);
      const mast = new T.Mesh(new T.CylinderGeometry(0.5, 1.1, 10, 8), lit(0xf7fbf8)); mast.position.y = 6;
      const lamp = new T.Mesh(new T.OctahedronGeometry(1.9), mat); lamp.position.y = 12.6;
      buoy.add(float, mast, lamp);
      buoy.position.set(gate.x + sx * side * GATE_RADIUS * 0.82, 0, gate.z + sz * side * GATE_RADIUS * 0.82);
      holder.add(buoy);
    }
    const beam = new T.Mesh(new T.CylinderGeometry(GATE_RADIUS * 0.82, GATE_RADIUS * 0.82, 30, 32, 1, true),
      new T.MeshBasicMaterial({ color: 0x3dffd0, transparent: true, opacity: 0.17, side: T.DoubleSide, depthWrite: false }));
    beam.position.set(gate.x, 15, gate.z);
    holder.add(beam);
    group.add(holder);
    return { holder, beam, mat };
  });

  const lamps = [];
  for (const r of course.reefs) {
    if (r.type === 'flat') continue;
    const yaw = Math.atan2(r.px, r.pz);
    if (r.type === 'arch') {
      const span = new T.Mesh(new T.BoxGeometry(17, 6.4, 46), lit(0x7d5750));
      span.position.set(r.x, 5.5, r.z); span.rotation.y = yaw; group.add(span);
      const cap = new T.Mesh(new T.BoxGeometry(19, 1.5, 48), lit(0x5f9149));
      cap.position.set(r.x, 9.2, r.z); cap.rotation.y = yaw; group.add(cap);
    }
    const mat = new T.MeshBasicMaterial({ color: 0xffffff });
    for (const s of [-1, 1]) {
      const post = new T.Mesh(new T.CylinderGeometry(0.5, 0.7, 9, 8), lit(0xf7fbf8)), bulb = new T.Mesh(new T.SphereGeometry(2, 14, 10), mat);
      post.position.set(r.x + r.px * s * 23, 11, r.z + r.pz * s * 23); bulb.position.copy(post.position); bulb.position.y = 17;
      group.add(post, bulb);
    }
    lamps.push({ reef: r, mat });
  }

  // Palms on the high ground.
  const trunks = [], around = 620;
  for (let i = 0; i < around && trunks.length < 130; i++) {
    const a = i * 2.39996, d = Math.sqrt(i / around) * 170, x = Math.cos(a) * d, z = Math.sin(a) * d, h = g(x, z, 0);
    if (h > 5.6 && h < 13) trunks.push([x, h, z, 0.8 + ((i * 37) % 10) / 18, a]);
  }
  const trunk = new T.InstancedMesh(new T.CylinderGeometry(0.3, 0.6, 9, 6), lit(0x8d5f3d), trunks.length);
  const fronds = new T.InstancedMesh(new T.ConeGeometry(4.2, 2.2, 7), lit(0x2f8f55), trunks.length);
  const m = new T.Object3D();
  trunks.forEach(([x, h, z, s, r], i) => {
    m.position.set(x, h + 4.2 * s, z); m.rotation.set(0.1, r, 0.06); m.scale.setScalar(s); m.updateMatrix(); trunk.setMatrixAt(i, m.matrix);
    m.position.y = h + 9 * s; m.updateMatrix(); fronds.setMatrixAt(i, m.matrix);
  });
  group.add(trunk, fronds);
  return { group, gates, lamps, tex };
}

function makeCraft(color) {
  const group = new T.Group(), body = new T.Group();
  const paint = new T.MeshPhongMaterial({ color, shininess: 60 }), dark = new T.MeshLambertMaterial({ color: 0x12323c }), pale = new T.MeshLambertMaterial({ color: 0xf3f7ef });
  const add = (geo, mat, x, y, z) => { const o = new T.Mesh(geo, mat); o.position.set(x, y, z); body.add(o); return o; };
  const skirt = add(new T.TorusGeometry(1.75, 0.5, 10, 32), dark, 0, 0.5, 0); skirt.rotation.x = Math.PI / 2; skirt.scale.set(1, 1.6, 1);
  const deck = add(new T.CylinderGeometry(1.65, 2.1, 0.75, 32), paint, 0, 1.15, 0); deck.scale.z = 1.6;
  const trim = add(new T.TorusGeometry(1.72, 0.12, 8, 32), pale, 0, 1.5, 0); trim.rotation.x = Math.PI / 2; trim.scale.set(1, 1.6, 1);
  const cabin = add(new T.SphereGeometry(1.05, 18, 12), new T.MeshPhongMaterial({ color: 0x0b4250, shininess: 120 }), 0, 1.65, 0.75); cabin.scale.set(1, 0.85, 1.35);
  add(new T.BoxGeometry(0.3, 0.16, 2.6), pale, 0, 1.56, -1);
  const fans = [-1, 1].map(s => {
    add(new T.TorusGeometry(0.92, 0.17, 8, 22), paint, s * 1.05, 2.35, -2.1);
    add(new T.BoxGeometry(0.16, 1.2, 0.5), pale, s * 1.05, 1.55, -2.1);
    const fan = new T.Group();
    for (const r of [0, Math.PI / 2]) { const b = new T.Mesh(new T.BoxGeometry(1.6, 0.2, 0.07), dark); b.rotation.z = r; fan.add(b); }
    fan.position.set(s * 1.05, 2.35, -2.1); body.add(fan);
    return fan;
  });
  const jet = add(new T.ConeGeometry(0.75, 4.4, 14, 1, true), new T.MeshBasicMaterial({ color: 0x3dffd0, transparent: true, opacity: 0.75, depthWrite: false }), 0, 1.5, -4.9);
  jet.rotation.x = -Math.PI / 2; jet.visible = false;
  group.add(body);
  group.scale.setScalar(1.25);
  return { group, body, fans, jet };
}

// ---- Spray: one pool of points, reused in a ring
const SPRAY = 700, spray = { next: 0, pos: new Float32Array(SPRAY * 3), vel: new Float32Array(SPRAY * 3), life: new Float32Array(SPRAY) };
function softDot() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 2, 32, 32, 31);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.45, 'rgba(255,255,255,.65)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return new T.CanvasTexture(c);
}
function makeSky() {
  const dome = new T.Mesh(new T.SphereGeometry(1400, 32, 20), new T.ShaderMaterial({
    uniforms, side: T.BackSide, depthWrite: false,
    vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 fogColor, sun; uniform float time; varying vec3 vDir;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
      void main(){
        vec3 d = normalize(vDir); float h = max(d.y, 0.0);
        vec3 c = mix(fogColor, vec3(0.97, 0.60, 0.56), smoothstep(0.0, 0.22, h));
        c = mix(c, vec3(0.27, 0.42, 0.66), smoothstep(0.12, 0.75, h));
        vec2 p = d.xz / (h + 0.14) * 1.5 + time * 0.006; float n = 0.0, a = 0.5;
        for (int i = 0; i < 5; i++) { n += noise(p) * a; p = p * 2.03 + 7.1; a *= 0.5; }
        c = mix(c, vec3(1.0, 0.90, 0.80), smoothstep(0.50, 0.78, n) * smoothstep(0.03, 0.22, h) * 0.8);
        float s = max(dot(d, normalize(vec3(sun.x, 0.16, sun.z))), 0.0);
        c += vec3(1.0, 0.72, 0.38) * (pow(s, 14.0) * 0.28 + smoothstep(0.9972, 0.9982, s));
        gl_FragColor = vec4(c, 1.0); }`,
  }));
  dome.frustumCulled = false; dome.renderOrder = -1;
  scene.add(dome);
  return dome;
}
function makeSpray() {
  const geo = new T.BufferGeometry();
  spray.pos.fill(-999);
  geo.setAttribute('position', new T.BufferAttribute(spray.pos, 3));
  spray.points = new T.Points(geo, new T.PointsMaterial({ color: 0xf4fffc, size: 1.5, map: softDot(), transparent: true, opacity: 0.85, depthWrite: false }));
  spray.points.frustumCulled = false;
  scene.add(spray.points);
}
function puff(c, y) {
  const i = spray.next = (spray.next + 1) % SPRAY, k = i * 3, side = (Math.random() - 0.5) * 5;
  spray.pos[k] = c.x - Math.sin(c.heading) * 3 + Math.cos(c.heading) * side; spray.pos[k + 1] = y + 0.3; spray.pos[k + 2] = c.z - Math.cos(c.heading) * 3 - Math.sin(c.heading) * side;
  spray.vel[k] = (Math.random() - 0.5) * 5; spray.vel[k + 1] = 2 + Math.random() * 4; spray.vel[k + 2] = (Math.random() - 0.5) * 5;
  spray.life[i] = 0.7;
}
function moveSpray(dt) {
  for (let i = 0, k = 0; i < SPRAY; i++, k += 3) {
    if (spray.life[i] <= 0) continue;
    spray.life[i] -= dt;
    if (spray.life[i] <= 0) { spray.pos[k + 1] = -999; continue; }
    spray.vel[k + 1] -= 12 * dt;
    for (let a = 0; a < 3; a++) spray.pos[k + a] += spray.vel[k + a] * dt;
  }
  spray.points.geometry.attributes.position.needsUpdate = true;
}

// ---- Sound, all synthesised
const sound = { muted: store.get('muted') === '1' };
function startSound() {
  if (sound.ctx) { sound.ctx.resume(); return; }
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  const ctx = sound.ctx = new Ctx(), out = sound.out = ctx.createGain();
  out.gain.value = sound.muted ? 0 : 0.5; out.connect(ctx.destination);
  sound.hum = ctx.createOscillator(); sound.hum.type = 'sawtooth';
  const low = ctx.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 420;
  sound.humGain = ctx.createGain(); sound.humGain.gain.value = 0;
  sound.hum.connect(low).connect(sound.humGain).connect(out); sound.hum.start();
  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const wash = ctx.createBufferSource(); wash.buffer = buf; wash.loop = true;
  const band = ctx.createBiquadFilter(); band.type = 'bandpass'; band.frequency.value = 900;
  sound.washGain = ctx.createGain(); sound.washGain.gain.value = 0;
  wash.connect(band).connect(sound.washGain).connect(out); wash.start();
}
function tone(freq, length, type = 'sine', volume = 0.25, delay = 0) {
  const { ctx, out } = sound;
  if (!ctx) return;
  const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + delay;
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(volume, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + length);
  o.connect(g).connect(out); o.start(t); o.stop(t + length + 0.05);
}
function engine(c) {
  if (!sound.ctx) return;
  const t = sound.ctx.currentTime, v = c ? Math.hypot(c.vx, c.vz) : 0;
  sound.hum.frequency.setTargetAtTime(62 + v * 1.9 + (c?.boosting ? 30 : 0), t, 0.08);
  sound.humGain.gain.setTargetAtTime(c ? 0.12 : 0, t, 0.1);
  sound.washGain.gain.setTargetAtTime(c ? Math.min(0.2, v / 260) + (c.surfing ? 0.1 : 0) : 0, t, 0.1);
}

// ---- HUD
const VIEW = 318; // half-width of the sea the maps show
function banner(text, seconds = 2) { $('banner').textContent = text; $('banner').classList.add('on'); bannerTimer = seconds; }

function drawMap(ctx, size, course, tide, n = 112) {
  const img = ctx.createImageData(n, n);
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k += 4) {
    const d = course.ground((i + 0.5) / n * 2 * VIEW - VIEW, (j + 0.5) / n * 2 * VIEW - VIEW, tide) - tide;
    const c = d > 2.2 ? [92, 84, 70] : d > 0 ? [255, 218, 150] : d > -1.5 ? [70, 205, 195] : [12, 104, 128];
    img.data.set([...c, 255], k);
  }
  const tmp = document.createElement('canvas'); tmp.width = tmp.height = n; tmp.getContext('2d').putImageData(img, 0, 0);
  ctx.drawImage(tmp, 0, 0, size, size);
  const at = p => [(p.x + VIEW) / (2 * VIEW) * size, (p.z + VIEW) / (2 * VIEW) * size];
  for (const r of course.reefs) {
    if (r.type === 'flat') continue;
    const [x, y] = at(r), s = size * 0.024;
    ctx.lineWidth = size * 0.012;
    if (passage(r, tide) === 'shut') {
      ctx.strokeStyle = '#ff4d3d'; ctx.beginPath(); ctx.moveTo(x - s, y - s); ctx.lineTo(x + s, y + s); ctx.moveTo(x + s, y - s); ctx.lineTo(x - s, y + s); ctx.stroke();
    } else { ctx.strokeStyle = '#eafffa'; ctx.beginPath(); ctx.arc(x, y, s, 0, 7); ctx.stroke(); }
  }
  course.gates.forEach((g, i) => { const [x, y] = at(g); ctx.fillStyle = i ? '#ff7a59' : '#fff'; ctx.beginPath(); ctx.arc(x, y, size * 0.019, 0, 7); ctx.fill(); });
  return at;
}

const mapBase = document.createElement('canvas'); mapBase.width = mapBase.height = 336;
function updateHud() {
  const p = race.player, t = Math.max(0, p.finish ?? race.time), size = 336;
  $('place').innerHTML = `${p.place}<sup>${ordinal(p.place)}</sup>`;
  $('lap').textContent = `Lap ${Math.min(LAPS, p.lap + 1)} of ${LAPS}`;
  $('clock').textContent = clock(t);
  $('speed').innerHTML = `${Math.round(Math.hypot(p.vx, p.vz) * 1.9)} <small>knots</small>`;
  $('surge').style.width = `${p.surge * 100}%`;
  $('note').textContent = p.surfing ? 'Riding the waterline: Surge filling' : p.land > 0.4 ? 'On sand: slower, but more grip' : p.boosting ? 'Surge!' : '';
  $('tide').textContent = race.tide < TIDES[race.tideStep] ? 'Tide rising…' : ['Low tide', 'Mid tide', 'High tide'][race.tideStep];

  const state = race.course.reefs.map(r => passage(r, race.tide)).join();
  if (Math.abs(race.tide - shownTide) > 0.2 || state !== mapShut || (race.tide === TIDES[race.tideStep] && shownTide !== race.tide)) {
    shownTide = race.tide; mapShut = state;
    drawMap(mapBase.getContext('2d'), size, race.course, race.tide);
    for (const l of level.lamps) l.mat.color.set(passage(l.reef, race.tide) === 'shut' ? 0xff3b2f : 0x3dffa0);
  }
  const ctx = $('map').getContext('2d');
  ctx.drawImage(mapBase, 0, 0);
  const at = q => [(q.x + VIEW) / (2 * VIEW) * size, (q.z + VIEW) / (2 * VIEW) * size];
  const [gx, gy] = at(race.course.gates[p.gate]);
  ctx.strokeStyle = '#3dffd0'; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(gx, gy, 14, 0, 7); ctx.stroke();
  for (const c of [...race.craft].reverse()) {
    const [x, y] = at(c);
    ctx.fillStyle = '#' + c.color.toString(16).padStart(6, '0'); ctx.strokeStyle = '#06222b'; ctx.lineWidth = 2;
    ctx.save(); ctx.translate(x, y); ctx.beginPath();
    if (c.player) { ctx.rotate(Math.PI - c.heading); ctx.moveTo(0, -14); ctx.lineTo(9, 10); ctx.lineTo(-9, 10); ctx.closePath(); ctx.fillStyle = '#fff'; } else ctx.arc(0, 0, 6, 0, 7);
    ctx.fill(); ctx.stroke(); ctx.restore();
  }
  const a = $('arrow').getContext('2d'), g = race.course.gates[p.gate];
  const turn = Math.atan2(g.x - p.x, g.z - p.z) - p.heading;
  a.clearRect(0, 0, 104, 104); a.save(); a.translate(52, 52); a.rotate(-turn);
  a.beginPath(); a.moveTo(0, -42); a.lineTo(30, 30); a.lineTo(0, 14); a.lineTo(-30, 30); a.closePath();
  a.fillStyle = '#3dffd0'; a.strokeStyle = '#06222b'; a.lineWidth = 5; a.fill(); a.stroke(); a.restore();
}

// ---- Flow
const cache = new Map();
function courseFor(def) {
  if (!cache.has(def.id)) { const course = buildCourse(def); cache.set(def.id, { course, routes: planRoutes(course) }); }
  return cache.get(def.id);
}
function dispose(root) {
  root.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
}
function loadLevel(def) {
  if (level) { scene.remove(level.group); dispose(level.group); level.tex.dispose(); }
  level = buildLevel(courseFor(def).course);
  level.id = def.id;
  scene.add(level.group);
}
function start(def, autopilot = false) {
  courseDef = def;
  const { course, routes } = courseFor(def);
  if (level?.id !== def.id) loadLevel(def);
  if (race) for (const v of race.views) { scene.remove(v.group); dispose(v.group); }
  race = new Race(course, routes, skill, autopilot);
  race.views = race.craft.map(c => { const v = makeCraft(c.color); scene.add(v.group); return v; });
  race.prev = race.craft.map(c => ({ x: c.x, z: c.z, heading: c.heading }));
  race.count = 4;
  keys.clear(); acc = 0; resultAt = 0; shownTide = -9; running = true; paused = false;
  for (const id of ['menu', 'pause', 'results']) show(id, false);
  show('hud', true);
  document.activeElement?.blur();
  snapCamera = true;
}
function toMenu() {
  running = false; paused = false; engine(null);
  for (const id of ['pause', 'results', 'hud']) show(id, false);
  $('banner').classList.remove('on');
  show('menu', true); buildMenu();
}
function setPaused(on) {
  if (!running || !$('results').hidden) return;
  paused = on; show('pause', on); keys.clear(); engine(on ? null : race.player);
  if (on) $('resume').focus();
}
function finish() {
  const p = race.player, key = 'best.' + courseDef.id, old = parseFloat(store.get(key)), best = !(old <= p.finish);
  if (best) store.set(key, String(p.finish));
  $('resultTitle').textContent = p.place === 1 ? 'You beat the tide' : `${p.place}${ordinal(p.place)} place`;
  $('resultText').textContent = `${courseDef.name}: ${clock(p.finish)}, best lap ${clock(p.bestLap)}. ${best ? 'That’s your best time here.' : `Your best is ${clock(old)}.`}`;
  $('resultRows').replaceChildren(...race.order.map(c => {
    const tr = document.createElement('tr'); if (c.player) tr.className = 'me';
    for (const text of [`${c.place}`, c.name, c.finish === null ? 'Still racing' : clock(c.finish)]) { const td = document.createElement('td'); td.textContent = text; tr.append(td); }
    return tr;
  }));
  running = false; engine(null); bannerTimer = 0; $('banner').classList.remove('on');
  show('hud', false); show('results', true);
  document.querySelector('#results [data-again]').focus();
}
function buildMenu() {
  $('courses').replaceChildren(...COURSES.map(def => {
    const b = document.createElement('button'), c = document.createElement('canvas'), name = document.createElement('b'), small = document.createElement('small');
    b.className = 'course'; b.dataset.course = def.id; c.width = c.height = 240;
    drawMap(c.getContext('2d'), 240, courseFor(def).course, 0, 120);
    const best = parseFloat(store.get('best.' + def.id));
    name.textContent = def.name; small.textContent = def.blurb + (best ? ` Best: ${clock(best)}` : '');
    b.append(c, name, small);
    b.onclick = () => { startSound(); start(def); };
    return b;
  }));
  $('skills').replaceChildren($('skills').firstElementChild, ...Object.entries(SKILLS).map(([id, s]) => {
    const b = document.createElement('button');
    b.className = 'pill'; b.textContent = s.label; b.setAttribute('aria-pressed', String(id === skill));
    b.onclick = () => { skill = id; store.set('skill', id); [...$('skills').querySelectorAll('button')].forEach(o => o.setAttribute('aria-pressed', String(o === b))); };
    return b;
  }));
}

const has = (...k) => k.some(x => keys.has(x));
function input() {
  return {
    throttle: has('ArrowUp', 'KeyW', 'go') ? 1 : has('ArrowDown', 'KeyS') ? -1 : 0,
    steer: (has('ArrowLeft', 'KeyA', 'left') ? 1 : 0) - (has('ArrowRight', 'KeyD', 'right') ? 1 : 0),
    boost: has('Space', 'ShiftLeft', 'ShiftRight', 'boost'),
  };
}
function onEvent(e) {
  if (e === 'gate') { tone(660, 0.18); tone(990, 0.25, 'sine', 0.2, 0.08); }
  if (e === 'lap') { tone(523, 0.2); tone(784, 0.35, 'sine', 0.25, 0.12); if (race.player.lap === LAPS - 1) banner('Final lap'); }
  if (e === 'tide') { banner('The tide is rising!', 3); tone(147, 1.5, 'sawtooth', 0.16); tone(110, 1.8, 'sawtooth', 0.16, 0.25); }
  if (e === 'thud') tone(70, 0.25, 'square', 0.2);
  if (e === 'rescue') banner('Back to your last buoys', 1.5);
  if (e === 'finish') { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.4, 'triangle', 0.25, i * 0.13)); banner('Finished!', 3); resultAt = race.time + 2.4; }
}

let snapCamera = true;
const look = { x: 0, y: 0, z: 0 };
function drawRace(alpha, dt, now) {
  uniforms.tide.value = water.position.y = race.tide;
  race.craft.forEach((c, i) => {
    const v = race.views[i], q = race.prev[i], x = lerp(q.x, c.x, alpha), z = lerp(q.z, c.z, alpha);
    const heading = q.heading + Math.atan2(Math.sin(c.heading - q.heading), Math.cos(c.heading - q.heading)) * alpha;
    const under = race.course.ground(x, z, race.tide), y = Math.max(race.tide, under) + 0.15 + Math.sin(now * 2.4 + i * 1.7) * 0.14;
    v.y = v.y === undefined ? y : lerp(v.y, y, Math.min(1, dt * 12));
    v.group.position.set(x, v.y, z); v.group.rotation.y = heading;
    v.body.rotation.z = lerp(v.body.rotation.z, -c.spin * 0.16, Math.min(1, dt * 8));
    v.body.rotation.x = lerp(v.body.rotation.x, c.boosting ? -0.1 : 0, Math.min(1, dt * 6));
    const speed = Math.hypot(c.vx, c.vz);
    for (const f of v.fans) f.rotation.z += dt * (8 + speed * 0.6);
    v.jet.visible = c.boosting;
    if (!paused && speed > 9 && c.land < 0.7 && Math.random() < dt * (c.surfing ? 85 : 32)) puff(c, v.y);
  });
  level.gates.forEach((g, i) => {
    const next = i === race.player.gate;
    g.holder.children.forEach((o, n) => { if (n < 2) o.position.y = race.tide + Math.sin(now * 1.6 + i + n) * 0.25; });
    g.beam.visible = next; g.mat.emissive.setHex(next ? 0x167a64 : 0x000000);
  });
  const p = race.views[0].group.position, h = race.views[0].group.rotation.y, v = Math.hypot(race.player.vx, race.player.vz);
  const back = (15 + v * 0.07) * (camera.aspect < 1 ? 1.45 : 1), k = snapCamera ? 1 : 1 - Math.exp(-5 * dt);
  const cx = p.x - Math.sin(h) * back, cz = p.z - Math.cos(h) * back;
  const cy = Math.max(p.y + 7.5, race.course.ground(cx, cz, race.tide) + 3);
  camera.position.set(lerp(camera.position.x, cx, k), lerp(camera.position.y, cy, k), lerp(camera.position.z, cz, k));
  look.x = lerp(look.x, p.x + Math.sin(h) * 14, k); look.y = lerp(look.y, p.y + 2, k); look.z = lerp(look.z, p.z + Math.cos(h) * 14, k);
  camera.lookAt(look.x, look.y, look.z);
  const fov = 62 + Math.min(12, v * 0.13) + (race.player.boosting ? 5 : 0);
  camera.fov = lerp(camera.fov, fov, Math.min(1, dt * 4)); camera.updateProjectionMatrix();
  snapCamera = false;
}

function frame(ms) {
  requestAnimationFrame(frame);
  const now = ms / 1000, dt = Math.min(0.1, Math.max(0, now - last)); last = now;
  if (!paused) uniforms.time.value += dt;
  if (bannerTimer > 0 && !paused && (bannerTimer -= dt) <= 0) $('banner').classList.remove('on');
  if (race && $('menu').hidden) {
    if (running && !paused) {
      acc += dt;
      const ctl = input();
      while (acc >= DT) {
        race.craft.forEach((c, i) => { race.prev[i].x = c.x; race.prev[i].z = c.z; race.prev[i].heading = c.heading; });
        race.step(ctl); acc -= DT;
        for (const e of race.events.splice(0)) onEvent(e);
        const count = Math.ceil(-race.time);
        if (count < race.count && race.count > 0) {
          race.count = Math.max(0, count);
          if (count > 0) { banner(String(count), 0.9); tone(392, 0.2); } else { banner('Go!', 1); tone(784, 0.5); }
        }
      }
      engine(race.player);
      updateHud();
      moveSpray(dt);
      if (resultAt && race.time > resultAt) { resultAt = 0; finish(); }
    }
    drawRace(running ? acc / DT : 1, paused ? 0 : dt, uniforms.time.value);
  } else {
    // Behind the menu: circle the island while the tide goes in and out.
    const a = now * 0.07;
    uniforms.tide.value = water.position.y = 1.6 - 1.6 * Math.cos(now * 0.3);
    camera.position.set(Math.cos(a) * 250, 52, Math.sin(a) * 250); camera.lookAt(0, 4, 0);
  }
  dome.position.copy(camera.position);
  renderer.render(scene, camera);
}

function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75));
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
}

function init() {
  if (!T) return fail('The 3D library didn’t load. Check your connection, then reload the page.');
  try { renderer = new T.WebGLRenderer({ canvas: $('view'), antialias: true }); }
  catch { return fail('This game needs WebGL, and this browser has it turned off or doesn’t support it.'); }
  scene = new T.Scene(); scene.background = new T.Color(sky);
  camera = new T.PerspectiveCamera(62, 1, 0.5, 1600);
  uniforms.fogColor.value = new T.Color(sky); uniforms.sun.value = new T.Vector3(-0.45, 0.62, 0.64).normalize();
  scene.add(new T.HemisphereLight(0xfff0dd, 0x2f7f86, 0.85));
  const sun = new T.DirectionalLight(0xffe2b8, 0.85); sun.position.copy(uniforms.sun.value); scene.add(sun);
  scene.fog = new T.Fog(sky, 190, 620);
  dome = makeSky(); makeSpray(); loadLevel(COURSES[0]); buildMenu(); resize();

  addEventListener('resize', resize);
  addEventListener('keydown', e => {
    if (e.code === 'KeyM' && !e.repeat) { sound.muted = !sound.muted; store.set('muted', sound.muted ? '1' : '0'); if (sound.out) sound.out.gain.value = sound.muted ? 0 : 0.5; }
    if (e.code === 'Escape' && !e.repeat) setPaused(!paused);
    if (!running || paused) return;
    if (/^(Arrow|Space|Shift)/.test(e.code)) e.preventDefault();
    if (e.code === 'KeyR' && !e.repeat && race.time > 0 && race.player.finish === null) race.rescue(race.player);
    keys.add(e.code);
  });
  addEventListener('keyup', e => keys.delete(e.code));
  addEventListener('blur', () => { keys.clear(); setPaused(true); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) setPaused(true); });
  if (matchMedia('(pointer: coarse)').matches) { show('touch', true); document.body.classList.add('touch'); }
  for (const b of document.querySelectorAll('#touch button')) {
    b.onpointerdown = e => { e.preventDefault(); b.setPointerCapture(e.pointerId); keys.add(b.dataset.k); };
    b.onpointerup = b.onpointercancel = () => keys.delete(b.dataset.k);
    b.oncontextmenu = e => e.preventDefault();
  }
  $('pauseBtn').onclick = () => setPaused(true);
  $('resume').onclick = () => setPaused(false);
  for (const b of document.querySelectorAll('[data-again]')) b.onclick = () => start(courseDef);
  for (const b of document.querySelectorAll('[data-menu]')) b.onclick = toMenu;
  window.tideRunners = { get race() { return race; }, get running() { return running; }, start: (id, auto) => start(COURSES.find(c => c.id === id), auto) };
  requestAnimationFrame(frame);
}
init();
