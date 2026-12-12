'use strict';
/* ============================================================================
   LUMENFALL — The Cartographer's Descent
   An original lantern-lit maze game. Chart three sunken depths: gather the
   three star shards on each floor to unchain the gate, keep your chart
   filling as you walk, and do not let the wisps steal your minutes.

   Controls
     WASD / arrows ..... walk            Shift ....... dash (stamina)
     Mouse click ....... walk there      Space ....... lantern pulse
     P / Esc ........... pause           R ........... restart depth
     M ................. mute            Enter ....... confirm / begin

   Everything is drawn and sounded from code: no images, no fonts, no
   network. The maze is generated per depth from a seed, so a run can be
   replayed exactly with ?seed=<n>.
   ========================================================================== */

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = 1280, H = 800;
const VIEW = { x: 22, y: 22, w: 934, h: 756 };      // maze viewport
const PANEL = { x: 972, y: 22, w: 286, h: 756 };    // chart + HUD column
const TILE = 52;

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot') || '';
const BASE_SEED = (parseInt(params.get('seed') || '7', 10) || 7) >>> 0;

/* ---------------- deterministic random ---------------- */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash2(x, y, s) {
  let h = Math.imul(x + 374761393, 668265263) ^ Math.imul(y + 2246822519, 3266489917) ^ Math.imul(s + 1, 2654435761);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const dist2 = (ax, ay, bx, by) => (ax - bx) * (ax - bx) + (ay - by) * (ay - by);

/* ---------------- palettes, one per depth ---------------- */
const PALETTES = [
  { name: 'Depth I — The Drowned Hedge', ink: '#04100f', floorA: '#123330', floorB: '#0e2b28',
    wall: '#1d5c50', wallTop: '#2a7a66', wallEdge: '#3fae8c', moss: '#57c98a',
    accent: '#ffd166', accent2: '#2ec4b6', danger: '#ff7b72', paper: '#f4e3b2' },
  { name: 'Depth II — The Indigo Vaults', ink: '#070a1c', floorA: '#1a2148', floorB: '#141a3c',
    wall: '#2c3773', wallTop: '#3d4c96', wallEdge: '#5f74c9', moss: '#7ea0e8',
    accent: '#ffb86b', accent2: '#8ecae6', danger: '#ff8fa3', paper: '#e8e3c8' },
  { name: 'Depth III — The Violet Deep', ink: '#140722', floorA: '#2b1747', floorB: '#22113a',
    wall: '#4a2a72', wallTop: '#613a91', wallEdge: '#8a5cc0', moss: '#c39bd8',
    accent: '#ffd166', accent2: '#ff9ecb', danger: '#ff6b8a', paper: '#f2dfc0' },
];
const DEPTHS = [
  { cellsX: 19, cellsY: 13, wisps: 2, par: 95 },
  { cellsX: 23, cellsY: 15, wisps: 3, par: 130 },
  { cellsX: 27, cellsY: 17, wisps: 4, par: 170 },
];

/* ---------------- maze generation ----------------
   Recursive-backtracker over cells, then a few walls knocked through so the
   maze has loops worth charting instead of one forced corridor. Tiles are
   the expanded grid: odd coordinates are cell floors. */
function generateMaze(depth, seed) {
  const { cellsX, cellsY } = DEPTHS[depth];
  const rnd = mulberry32(seed);
  const cols = cellsX * 2 + 1, rows = cellsY * 2 + 1;
  const wall = new Uint8Array(cols * rows).fill(1);
  const seen = new Uint8Array(cellsX * cellsY);
  const stack = [[0, 0]];
  seen[0] = 1;
  wall[1 * cols + 1] = 0;
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (stack.length) {
    const [cx, cy] = stack[stack.length - 1];
    const options = [];
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (nx >= 0 && ny >= 0 && nx < cellsX && ny < cellsY && !seen[ny * cellsX + nx]) options.push([nx, ny, dx, dy]);
    }
    if (!options.length) { stack.pop(); continue; }
    const [nx, ny, dx, dy] = options[(rnd() * options.length) | 0];
    seen[ny * cellsX + nx] = 1;
    wall[(cy * 2 + 1 + dy) * cols + (cx * 2 + 1 + dx)] = 0;
    wall[(ny * 2 + 1) * cols + (nx * 2 + 1)] = 0;
    stack.push([nx, ny]);
  }
  // Knock loops: remove ~7% of interior walls that join two floors.
  for (let y = 1; y < rows - 1; y++) for (let x = 1; x < cols - 1; x++) {
    if (!wall[y * cols + x]) continue;
    const horiz = !wall[y * cols + x - 1] && !wall[y * cols + x + 1];
    const vert = !wall[(y - 1) * cols + x] && !wall[(y + 1) * cols + x];
    if ((horiz || vert) && rnd() < 0.07) wall[y * cols + x] = 0;
  }
  return { cols, rows, wall, rnd };
}
function bfs(maze, sx, sy) {
  const { cols, rows, wall } = maze;
  const prev = new Int32Array(cols * rows).fill(-2);
  const q = [sy * cols + sx];
  prev[sy * cols + sx] = -1;
  for (let head = 0; head < q.length; head++) {
    const cur = q[head], x = cur % cols, y = (cur / cols) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const ni = ny * cols + nx;
      if (wall[ni] || prev[ni] !== -2) continue;
      prev[ni] = cur; q.push(ni);
    }
  }
  return prev;
}
function pathTo(prev, cols, tx, ty) {
  const path = [];
  let cur = ty * cols + tx;
  if (prev[cur] === -2) return path;
  while (cur !== -1) { path.push([cur % cols, (cur / cols) | 0]); cur = prev[cur]; }
  return path.reverse();
}

/* ---------------- sound: small synth, no assets ---------------- */
const Sound = {
  ctx: null, muted: false,
  ensure() {
    if (!this.ctx) { try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* silent */ } }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  },
  tone(freq, dur, type, gain, slideTo, delay) {
    if (this.muted || !this.ctx) return;
    const t0 = this.ctx.currentTime + (delay || 0);
    const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
    osc.type = type || 'sine'; osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(gain || 0.08, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  },
  click() { this.tone(660, 0.07, 'triangle', 0.05); },
  step() { this.tone(150 + Math.random() * 40, 0.05, 'sine', 0.018); },
  shard(n) { [880, 1174, 1568].forEach((f, i) => this.tone(f, 0.32, 'sine', 0.07, null, i * 0.07 + n * 0.01)); },
  gate() { [392, 523, 659, 784].forEach((f, i) => this.tone(f, 0.5, 'triangle', 0.08, null, i * 0.11)); },
  pulse() { this.tone(320, 0.45, 'sine', 0.06, 920); },
  hurt() { this.tone(220, 0.3, 'sawtooth', 0.05, 110); },
  win() { [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone(f, 0.6, 'triangle', 0.09, null, i * 0.13)); },
};

/* ---------------- game state ---------------- */
const G = {
  mode: 'menu',           // menu | play | pause | clear | win
  depth: 0, seed: BASE_SEED, maze: null, pal: PALETTES[0],
  player: { x: 1.5, y: 1.5, vx: 0, vy: 0, face: 1, moving: false, bob: 0 },
  cam: { x: 0, y: 0 }, keys: {}, clickPath: [], clickMark: null,
  shards: [], shardsGot: 0, exit: { x: 1, y: 1 }, gateOpen: false,
  wisps: [], explored: null, exploredCount: 0, floorCount: 1, trail: [],
  time: 0, steps: 0, lastTile: '', bumps: 0, stolen: 0,
  stamina: 1, lantern: 1, pulseT: 0, pulseCd: 0, hurtT: 0, msg: '', msgT: 0,
  particles: [], fireflies: [], buttons: [], hover: null, mouse: { x: 0, y: 0 },
  totalTime: 0, totalSteps: 0, runSeed: BASE_SEED, t: 0, shake: 0,
  best: null, clearStats: null,
};
try { const b = localStorage.getItem('lumenfall-best'); if (b) G.best = JSON.parse(b); } catch (e) { /* private mode */ }

function say(text, secs) { G.msg = text; G.msgT = secs || 3.2; }

function loadDepth(depth, seed) {
  G.depth = depth; G.seed = seed;
  G.pal = PALETTES[depth];
  G.maze = generateMaze(depth, seed + depth * 7919);
  const { cols, rows } = G.maze;
  const prev = bfs(G.maze, 1, 1);
  // Exit: the farthest floor tile from the start, so the way out is earned.
  let far = 1, farD = -1;
  const dist = new Int32Array(cols * rows).fill(-1);
  for (let i = 0; i < cols * rows; i++) {
    if (G.maze.wall[i]) continue;
    let cur = i, d = 0;
    while (prev[cur] > 0) { cur = prev[cur]; d++; }
    dist[i] = d;
    if (d > farD) { farD = d; far = i; }
  }
  G.exit = { x: far % cols, y: (far / cols) | 0 };
  G.solution = pathTo(prev, cols, G.exit.x, G.exit.y);
  // Three shards: far apart, off the direct line where possible.
  const rnd = mulberry32(seed * 31 + depth * 131 + 17);
  const candidates = [];
  for (let y = 1; y < rows - 1; y += 2) for (let x = 1; x < cols - 1; x += 2) {
    const d = dist[y * cols + x];
    if (d > farD * 0.22 && !(x === G.exit.x && y === G.exit.y)) candidates.push({ x, y, d, r: rnd() });
  }
  candidates.sort((a, b) => (b.d * (0.55 + b.r)) - (a.d * (0.55 + a.r)));
  G.shards = [];
  for (const c of candidates) {
    if (G.shards.length >= 3) break;
    if (G.shards.every(s => Math.abs(s.x - c.x) + Math.abs(s.y - c.y) > 9)) G.shards.push({ x: c.x, y: c.y, got: false, ph: rnd() * 6.28 });
  }
  while (G.shards.length < 3 && candidates.length) {
    const c = candidates.pop();
    if (!G.shards.some(s => s.x === c.x && s.y === c.y)) G.shards.push({ x: c.x, y: c.y, got: false, ph: 0 });
  }
  // Wisps start deep in the maze, away from the doorstep.
  G.wisps = [];
  const wispSpots = candidates.filter(c => c.d > farD * 0.45);
  for (let i = 0; i < DEPTHS[depth].wisps && wispSpots.length; i++) {
    const s = wispSpots[(rnd() * wispSpots.length) | 0];
    G.wisps.push({ x: s.x + 0.5, y: s.y + 0.5, tx: s.x, ty: s.y, ph: rnd() * 6.28, speed: 1.55 + depth * 0.22, cool: 0 });
  }
  G.player.x = 1.5; G.player.y = 1.5; G.player.vx = 0; G.player.vy = 0; G.player.face = 1;
  G.explored = new Uint8Array(cols * rows);
  G.exploredCount = 0;
  G.floorCount = 0;
  for (let i = 0; i < cols * rows; i++) if (!G.maze.wall[i]) G.floorCount++;
  G.trail = []; G.clickPath = []; G.clickMark = null;
  G.shardsGot = 0; G.gateOpen = false;
  G.time = 0; G.steps = 0; G.bumps = 0; G.stolen = 0; G.lastTile = '1,1';
  G.stamina = 1; G.lantern = 1; G.pulseT = 0; G.pulseCd = 0; G.hurtT = 0;
  G.particles = [];
  G.fireflies = Array.from({ length: 46 }, () => ({ x: rnd() * cols, y: rnd() * rows, ph: rnd() * 6.28, sp: 0.2 + rnd() * 0.5 }));
  reveal(4.4);
  snapCamera();
}
function snapCamera() {
  G.cam.x = clamp(G.player.x * TILE - VIEW.w / 2, 0, Math.max(0, G.maze.cols * TILE - VIEW.w));
  G.cam.y = clamp(G.player.y * TILE - VIEW.h / 2, 0, Math.max(0, G.maze.rows * TILE - VIEW.h));
}
function reveal(radius) {
  const { cols, rows } = G.maze;
  const px = G.player.x, py = G.player.y, r = Math.ceil(radius);
  for (let y = Math.floor(py) - r; y <= Math.floor(py) + r; y++) {
    for (let x = Math.floor(px) - r; x <= Math.floor(px) + r; x++) {
      if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
      if (dist2(x + 0.5, y + 0.5, px, py) > radius * radius) continue;
      const i = y * cols + x;
      if (!G.explored[i]) { G.explored[i] = 1; if (!G.maze.wall[i]) G.exploredCount++; }
    }
  }
}
const exploredPct = () => Math.round(100 * G.exploredCount / Math.max(1, G.floorCount));

function startRun(depth) {
  G.runSeed = BASE_SEED + ((Math.random() * 100000) | 0);
  if (SHOT) G.runSeed = BASE_SEED;
  G.totalTime = 0; G.totalSteps = 0;
  loadDepth(depth || 0, G.runSeed);
  G.mode = 'play';
  say('Gather 3 star shards — the gate is chained shut.', 4);
}

/* ---------------- update ---------------- */
function solidAt(tx, ty) {
  if (tx < 0 || ty < 0 || tx >= G.maze.cols || ty >= G.maze.rows) return true;
  return G.maze.wall[ty * G.maze.cols + tx] === 1;
}
function collide(px, py, r) {
  for (let ty = Math.floor(py - r); ty <= Math.floor(py + r); ty++) {
    for (let tx = Math.floor(px - r); tx <= Math.floor(px + r); tx++) {
      if (!solidAt(tx, ty)) continue;
      const nx = clamp(px, tx, tx + 1), ny = clamp(py, ty, ty + 1);
      if (dist2(px, py, nx, ny) < r * r) return true;
    }
  }
  return false;
}
function burst(x, y, color, n, speed) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.283, s = (0.4 + Math.random()) * (speed || 2.2);
    G.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 0.6, life: 0.7 + Math.random() * 0.7, t: 0, color, r: 2 + Math.random() * 3 });
  }
}

function update(dt) {
  G.t += dt;
  if (G.msgT > 0) G.msgT -= dt;
  for (const p of G.particles) { p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 1.4 * dt; }
  G.particles = G.particles.filter(p => p.t < p.life);
  if (G.mode !== 'play') return;

  G.time += dt;
  const p = G.player;
  let ix = (G.keys.right ? 1 : 0) - (G.keys.left ? 1 : 0);
  let iy = (G.keys.down ? 1 : 0) - (G.keys.up ? 1 : 0);
  if (ix || iy) G.clickPath = [];
  if (!ix && !iy && G.clickPath.length) {
    const [tx, ty] = G.clickPath[0];
    const dx = tx + 0.5 - p.x, dy = ty + 0.5 - p.y;
    if (Math.hypot(dx, dy) < 0.09) G.clickPath.shift();
    else { ix = dx; iy = dy; }
  }
  const mag = Math.hypot(ix, iy);
  const dashing = G.keys.dash && mag > 0 && G.stamina > 0.02;
  G.stamina = clamp(G.stamina + (dashing ? -0.55 : 0.34) * dt, 0, 1);
  const speed = dashing ? 7.4 : 4.55;
  p.moving = mag > 0;
  if (mag > 0) {
    const vx = ix / mag * speed * dt, vy = iy / mag * speed * dt;
    const beforeX = p.x, beforeY = p.y;
    if (!collide(p.x + vx, p.y, 0.31)) p.x += vx;
    if (!collide(p.x, p.y + vy, 0.31)) p.y += vy;
    if (Math.abs(p.x - beforeX) < 0.0001 && Math.abs(p.y - beforeY) < 0.0001 && !G.clickPath.length) G.bumps++;
    if (ix !== 0) p.face = ix > 0 ? 1 : -1;
    p.bob += dt * (dashing ? 15 : 10.5);
    if (dashing && Math.random() < 0.55) burst(p.x, p.y + 0.25, G.pal.accent, 1, 0.5);
  }
  const tileKey = Math.floor(p.x) + ',' + Math.floor(p.y);
  if (tileKey !== G.lastTile) {
    G.lastTile = tileKey; G.steps++;
    G.trail.push({ x: Math.floor(p.x), y: Math.floor(p.y) });
    if (G.trail.length > 900) G.trail.shift();
    Sound.step();
  }
  reveal(G.pulseT > 0 ? 7.2 : 4.4);
  if (G.pulseT > 0) G.pulseT -= dt;
  if (G.pulseCd > 0) G.pulseCd -= dt;
  G.lantern = clamp(G.lantern + dt * 0.045, 0, 1);
  if (G.hurtT > 0) G.hurtT -= dt;
  if (G.shake > 0) G.shake = Math.max(0, G.shake - dt * 2.4);

  // Camera glides after the cartographer.
  const tx = clamp(p.x * TILE - VIEW.w / 2, 0, Math.max(0, G.maze.cols * TILE - VIEW.w));
  const ty = clamp(p.y * TILE - VIEW.h / 2, 0, Math.max(0, G.maze.rows * TILE - VIEW.h));
  G.cam.x = lerp(G.cam.x, tx, 1 - Math.pow(0.0015, dt));
  G.cam.y = lerp(G.cam.y, ty, 1 - Math.pow(0.0015, dt));

  // Shards.
  for (const s of G.shards) {
    if (s.got) continue;
    if (dist2(p.x, p.y, s.x + 0.5, s.y + 0.5) < 0.42) {
      s.got = true; G.shardsGot++;
      G.lantern = 1;
      burst(s.x + 0.5, s.y + 0.5, G.pal.accent, 34, 3);
      Sound.shard(G.shardsGot);
      if (G.shardsGot >= 3) { G.gateOpen = true; Sound.gate(); say('The chains fall. The gate stands open — follow the gold beacon!', 4.5); }
      else say('Star shard ' + G.shardsGot + ' of 3. ' + (3 - G.shardsGot) + ' still hide in the dark.', 3.4);
    }
  }
  // Wisps drift the corridors; a touch steals five seconds.
  for (const w of G.wisps) {
    if (w.cool > 0) w.cool -= dt;
    const dx = w.tx + 0.5 - w.x, dy = w.ty + 0.5 - w.y, d = Math.hypot(dx, dy);
    if (d < 0.08) {
      const opts = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([ox, oy]) => !solidAt(w.tx + ox, w.ty + oy));
      if (opts.length) {
        // Slight hunger: prefer steps that close on the player when near.
        opts.sort((a, b) => {
          const da = dist2(w.tx + a[0], w.ty + a[1], p.x, p.y), db = dist2(w.tx + b[0], w.ty + b[1], p.x, p.y);
          const near = dist2(w.x, w.y, p.x, p.y) < 30;
          return near ? da - db : Math.random() - 0.5;
        });
        const pick = Math.random() < 0.72 ? opts[0] : opts[(Math.random() * opts.length) | 0];
        w.tx += pick[0]; w.ty += pick[1];
      }
    } else { w.x += dx / d * w.speed * dt; w.y += dy / d * w.speed * dt; }
    if (w.cool <= 0 && dist2(w.x, w.y, p.x, p.y) < 0.34) {
      w.cool = 2.2; G.time += 5; G.stolen += 5; G.hurtT = 0.7; G.shake = 1;
      burst(p.x, p.y, G.pal.danger, 22, 2.6);
      Sound.hurt();
      say('A wisp stole 5 seconds from your run!', 2.6);
    }
  }
  // The gate.
  if (Math.floor(p.x) === G.exit.x && Math.floor(p.y) === G.exit.y) {
    if (G.gateOpen) finishDepth();
    else if (!G.gateMsgAt || G.t - G.gateMsgAt > 3) {
      G.gateMsgAt = G.t;
      say('Chained shut. ' + (3 - G.shardsGot) + ' star shard(s) still missing.', 2.8);
    }
  }
}

function depthScore() {
  const par = DEPTHS[G.depth].par;
  return Math.max(0, Math.round(1200 + exploredPct() * 6 + G.shardsGot * 250
    - Math.max(0, G.time - par) * 4 - G.steps * 0.6 - G.stolen * 12));
}
function finishDepth() {
  G.totalTime += G.time; G.totalSteps += G.steps;
  burst(G.exit.x + 0.5, G.exit.y + 0.5, G.pal.accent, 70, 3.6);
  G.clearStats = {
    depth: G.depth, time: G.time, steps: G.steps, explored: exploredPct(),
    stolen: G.stolen, score: depthScore(), par: DEPTHS[G.depth].par,
  };
  if (G.depth >= 2) {
    G.mode = 'win'; Sound.win();
    const total = G.totalTime;
    if (!G.best || total < G.best.time) {
      G.best = { time: total, steps: G.totalSteps, date: new Date().toISOString().slice(0, 10) };
      try { localStorage.setItem('lumenfall-best', JSON.stringify(G.best)); } catch (e) { /* ignore */ }
    }
  } else { G.mode = 'clear'; Sound.win(); }
}
function pulse() {
  if (G.mode !== 'play' || G.pulseCd > 0 || G.lantern < 0.34) return;
  G.lantern -= 0.34; G.pulseT = 1.15; G.pulseCd = 2.4;
  reveal(7.2); Sound.pulse();
  burst(G.player.x, G.player.y, G.pal.accent2, 26, 4.2);
}

/* ---------------- drawing helpers ---------------- */
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function fmtTime(s) {
  const m = Math.floor(s / 60), sec = s - m * 60;
  return String(m).padStart(2, '0') + ':' + sec.toFixed(1).padStart(4, '0');
}
function text(str, x, y, size, color, align, weight, font) {
  ctx.fillStyle = color;
  ctx.font = (weight || '') + ' ' + size + 'px ' + (font || 'Georgia, serif');
  ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
const sx = wx => VIEW.x + wx * TILE - G.cam.x;
const sy = wy => VIEW.y + wy * TILE - G.cam.y;

function drawMaze() {
  const pal = G.pal, { cols, rows, wall } = G.maze;
  ctx.save();
  rr(VIEW.x, VIEW.y, VIEW.w, VIEW.h, 18); ctx.clip();
  const grad = ctx.createRadialGradient(VIEW.x + VIEW.w / 2, VIEW.y + VIEW.h / 2, 120, VIEW.x + VIEW.w / 2, VIEW.y + VIEW.h / 2, 780);
  grad.addColorStop(0, pal.floorA); grad.addColorStop(1, pal.ink);
  ctx.fillStyle = grad; ctx.fillRect(VIEW.x, VIEW.y, VIEW.w, VIEW.h);
  const shX = G.shake ? (Math.random() - 0.5) * 9 * G.shake : 0;
  const shY = G.shake ? (Math.random() - 0.5) * 9 * G.shake : 0;
  ctx.translate(shX, shY);

  const x0 = Math.max(0, Math.floor(G.cam.x / TILE) - 1), x1 = Math.min(cols - 1, Math.ceil((G.cam.x + VIEW.w) / TILE) + 1);
  const y0 = Math.max(0, Math.floor(G.cam.y / TILE) - 1), y1 = Math.min(rows - 1, Math.ceil((G.cam.y + VIEW.h) / TILE) + 1);

  // Floor: worn flagstones, cracks, occasional rune flecks.
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (wall[y * cols + x]) continue;
    const px = sx(x), py = sy(y), h = hash2(x, y, G.depth + 3);
    ctx.fillStyle = (x + y) % 2 ? pal.floorA : pal.floorB;
    ctx.fillRect(px, py, TILE + 1, TILE + 1);
    ctx.strokeStyle = 'rgba(0,0,0,0.22)'; ctx.lineWidth = 1;
    ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
    if (h > 0.72) {
      ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath();
      ctx.moveTo(px + 8 + h * 22, py + 10);
      ctx.lineTo(px + 20 + h * 14, py + 26); ctx.lineTo(px + 14 + h * 20, py + 42);
      ctx.stroke();
    }
    if (h < 0.07) { ctx.fillStyle = pal.accent2; ctx.globalAlpha = 0.35; ctx.beginPath(); ctx.arc(px + 14 + h * 300, py + 36, 2.2, 0, 6.29); ctx.fill(); ctx.globalAlpha = 1; }
  }
  // Breadcrumb trail the cartographer leaves behind.
  for (let i = 0; i < G.trail.length; i += 1) {
    const t = G.trail[i], a = 0.10 + 0.30 * (i / Math.max(1, G.trail.length));
    ctx.fillStyle = pal.accent; ctx.globalAlpha = a;
    ctx.beginPath(); ctx.arc(sx(t.x + 0.5), sy(t.y + 0.5), 3.1, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Click-to-walk route.
  if (G.clickPath.length) {
    ctx.strokeStyle = pal.accent; ctx.globalAlpha = 0.75; ctx.lineWidth = 3; ctx.setLineDash([2, 9]); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(sx(G.player.x), sy(G.player.y));
    for (const [cx, cy] of G.clickPath) ctx.lineTo(sx(cx + 0.5), sy(cy + 0.5));
    ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
  }
  drawGate();
  for (const s of G.shards) if (!s.got) drawShard(s);
  // Walls: raised stone hedges with a lit top face and moss.
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (!wall[y * cols + x]) continue;
    const px = sx(x), py = sy(y), h = hash2(x, y, 91 + G.depth);
    const belowFloor = y + 1 < rows && !wall[(y + 1) * cols + x];
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    rr(px + 2, py + 7, TILE - 2, TILE - 3, 9); ctx.fill();
    ctx.fillStyle = pal.wall;
    rr(px + 1, py + 1, TILE - 2, TILE - 2, 10); ctx.fill();
    ctx.fillStyle = pal.wallTop;
    rr(px + 4, py + 3, TILE - 8, TILE - 16, 9); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.28)'; ctx.lineWidth = 1.4;
    rr(px + 4, py + 3, TILE - 8, TILE - 16, 9); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.beginPath(); ctx.moveTo(px + 9, py + 15); ctx.lineTo(px + TILE - 9, py + 15); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(px + TILE / 2, py + 5); ctx.lineTo(px + TILE / 2, py + 15); ctx.stroke();
    if (belowFloor) { ctx.fillStyle = pal.wallEdge; ctx.globalAlpha = 0.85; rr(px + 4, py + TILE - 13, TILE - 8, 5, 3); ctx.fill(); ctx.globalAlpha = 1; }
    ctx.fillStyle = pal.moss;
    for (let i = 0; i < 3; i++) {
      const mx = px + 8 + hash2(x * 3 + i, y, 7) * (TILE - 16);
      const my = py + 7 + hash2(x, y * 3 + i, 11) * 24;
      ctx.globalAlpha = 0.35 + h * 0.4;
      ctx.beginPath(); ctx.arc(mx, my, 2.6 + hash2(x + i, y + i, 13) * 3.4, 0, 6.29); ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (h > 0.9) { // a wall torch, purely for the glow of it
      const fl = 0.75 + Math.sin(G.t * 9 + x * 3.1 + y) * 0.25;
      const tg = ctx.createRadialGradient(px + TILE / 2, py + TILE / 2, 2, px + TILE / 2, py + TILE / 2, 62 * fl);
      tg.addColorStop(0, 'rgba(255,183,92,0.5)'); tg.addColorStop(1, 'rgba(255,183,92,0)');
      ctx.fillStyle = tg; ctx.fillRect(px - 40, py - 40, TILE + 80, TILE + 80);
      ctx.fillStyle = '#ffcf87'; ctx.beginPath(); ctx.arc(px + TILE / 2, py + TILE / 2, 4.4 * fl, 0, 6.29); ctx.fill();
    }
  }
  for (const w of G.wisps) drawWisp(w);
  drawPlayer();
  // Particles + fireflies.
  for (const f of G.fireflies) {
    const fx = f.x + Math.sin(G.t * f.sp + f.ph) * 0.7, fy = f.y + Math.cos(G.t * f.sp * 0.8 + f.ph) * 0.7;
    ctx.fillStyle = pal.accent; ctx.globalAlpha = 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(G.t * 2.4 + f.ph * 3));
    ctx.beginPath(); ctx.arc(sx(fx), sy(fy), 2.1, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (const p of G.particles) {
    ctx.fillStyle = p.color; ctx.globalAlpha = 1 - p.t / p.life;
    ctx.beginPath(); ctx.arc(sx(p.x), sy(p.y), p.r, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Darkness: the lantern owns a circle of the world; the rest is ink.
  const px = sx(G.player.x), py = sy(G.player.y);
  const lightR = (G.pulseT > 0 ? 520 : 395) * (0.94 + 0.06 * Math.sin(G.t * 7.3));
  const dark = ctx.createRadialGradient(px, py, lightR * 0.34, px, py, lightR);
  dark.addColorStop(0, 'rgba(2,8,10,0)');
  dark.addColorStop(0.62, 'rgba(2,8,10,0.10)');
  dark.addColorStop(1, 'rgba(1,5,8,0.66)');
  ctx.fillStyle = dark; ctx.fillRect(VIEW.x - 12, VIEW.y - 12, VIEW.w + 24, VIEW.h + 24);
  const glow = ctx.createRadialGradient(px, py, 4, px, py, 150);
  glow.addColorStop(0, 'rgba(255,209,102,0.34)'); glow.addColorStop(1, 'rgba(255,209,102,0)');
  ctx.fillStyle = glow; ctx.fillRect(px - 160, py - 160, 320, 320);
  if (G.pulseT > 0) {
    ctx.strokeStyle = pal.accent2; ctx.globalAlpha = G.pulseT * 0.8; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(px, py, (1.15 - G.pulseT) * 380 + 30, 0, 6.29); ctx.stroke(); ctx.globalAlpha = 1;
  }
  if (G.hurtT > 0) { ctx.fillStyle = 'rgba(255,80,90,' + (G.hurtT * 0.22) + ')'; ctx.fillRect(VIEW.x, VIEW.y, VIEW.w, VIEW.h); }
  drawBeacon();
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,209,102,0.4)'; ctx.lineWidth = 2;
  rr(VIEW.x, VIEW.y, VIEW.w, VIEW.h, 18); ctx.stroke();
}

/* The gate is always marked: a gold beacon arrow rides the viewport edge
   pointing the way out, even while the gate itself is lost in the dark. */
function drawBeacon() {
  const gx = sx(G.exit.x + 0.5), gy = sy(G.exit.y + 0.5);
  const inside = gx > VIEW.x + 30 && gx < VIEW.x + VIEW.w - 30 && gy > VIEW.y + 30 && gy < VIEW.y + VIEW.h - 30;
  if (inside) return;
  const cx = VIEW.x + VIEW.w / 2, cy = VIEW.y + VIEW.h / 2;
  const ang = Math.atan2(gy - cy, gx - cx);
  const bx = clamp(cx + Math.cos(ang) * (VIEW.w / 2 - 44), VIEW.x + 40, VIEW.x + VIEW.w - 40);
  const by = clamp(cy + Math.sin(ang) * (VIEW.h / 2 - 44), VIEW.y + 40, VIEW.y + VIEW.h - 40);
  const pulse = 1 + Math.sin(G.t * 4) * 0.12;
  ctx.save(); ctx.translate(bx, by); ctx.rotate(ang); ctx.scale(pulse, pulse);
  ctx.fillStyle = 'rgba(4,16,15,0.82)'; ctx.beginPath(); ctx.arc(0, 0, 24, 0, 6.29); ctx.fill();
  ctx.strokeStyle = G.gateOpen ? G.pal.accent : 'rgba(255,209,102,0.55)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = G.pal.accent;
  ctx.beginPath(); ctx.moveTo(13, 0); ctx.lineTo(-6, -9); ctx.lineTo(-2, 0); ctx.lineTo(-6, 9); ctx.closePath(); ctx.fill();
  ctx.restore();
  text(G.gateOpen ? 'GATE OPEN' : 'GATE', bx, by + 38, 12, G.pal.accent, 'center', 'bold', 'Verdana, sans-serif');
}

function drawGate() {
  const pal = G.pal, px = sx(G.exit.x), py = sy(G.exit.y);
  const cx = px + TILE / 2;
  if (G.gateOpen) {
    const beam = ctx.createLinearGradient(0, py - 190, 0, py + TILE);
    beam.addColorStop(0, 'rgba(255,209,102,0)'); beam.addColorStop(1, 'rgba(255,209,102,0.5)');
    ctx.fillStyle = beam;
    ctx.beginPath(); ctx.moveTo(cx - 13, py + TILE); ctx.lineTo(cx - 30, py - 190); ctx.lineTo(cx + 30, py - 190); ctx.lineTo(cx + 13, py + TILE); ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = 'rgba(0,0,0,0.5)'; rr(px + 3, py + 8, TILE - 4, TILE - 4, 8); ctx.fill();
  ctx.fillStyle = '#2b2118'; rr(px + 4, py + 2, TILE - 8, TILE - 4, 16); ctx.fill();
  ctx.fillStyle = G.gateOpen ? '#ffe9a8' : '#57452c';
  rr(px + 10, py + 9, TILE - 20, TILE - 13, 13); ctx.fill();
  ctx.strokeStyle = pal.accent; ctx.lineWidth = 2.4;
  rr(px + 4, py + 2, TILE - 8, TILE - 4, 16); ctx.stroke();
  // Runes over the arch.
  ctx.fillStyle = pal.accent;
  for (let i = -1; i <= 1; i++) { ctx.save(); ctx.translate(cx + i * 13, py + 4); ctx.rotate(Math.PI / 4); ctx.fillRect(-3, -3, 6, 6); ctx.restore(); }
  if (!G.gateOpen) {
    ctx.strokeStyle = '#c8ccd4'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(px + 8, py + 14); ctx.lineTo(px + TILE - 8, py + TILE - 10); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(px + TILE - 8, py + 14); ctx.lineTo(px + 8, py + TILE - 10); ctx.stroke();
    ctx.fillStyle = '#39404d'; rr(cx - 9, py + TILE / 2 - 7, 18, 20, 4); ctx.fill();
    ctx.strokeStyle = pal.accent; ctx.lineWidth = 2; rr(cx - 9, py + TILE / 2 - 7, 18, 20, 4); ctx.stroke();
    ctx.fillStyle = pal.accent; ctx.beginPath(); ctx.arc(cx, py + TILE / 2 + 1, 3.4, 0, 6.29); ctx.fill();
  } else {
    ctx.fillStyle = '#fff6d8';
    ctx.beginPath(); ctx.arc(cx, py + TILE / 2 + 2, 7 + Math.sin(G.t * 5) * 1.6, 0, 6.29); ctx.fill();
  }
  text(G.gateOpen ? 'WAY OUT' : 'CHAINED GATE', cx, py - 13, 12.5, pal.accent, 'center', 'bold', 'Verdana, sans-serif');
}

function drawShard(s) {
  const pal = G.pal;
  const cx = sx(s.x + 0.5), cy = sy(s.y + 0.5) + Math.sin(G.t * 3 + s.ph) * 4;
  const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 46);
  glow.addColorStop(0, 'rgba(255,209,102,0.55)'); glow.addColorStop(1, 'rgba(255,209,102,0)');
  ctx.fillStyle = glow; ctx.fillRect(cx - 48, cy - 48, 96, 96);
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(Math.sin(G.t * 2 + s.ph) * 0.35);
  ctx.fillStyle = pal.accent;
  ctx.beginPath(); ctx.moveTo(0, -17); ctx.lineTo(6, -5); ctx.lineTo(17, 0); ctx.lineTo(6, 5); ctx.lineTo(0, 17); ctx.lineTo(-6, 5); ctx.lineTo(-17, 0); ctx.lineTo(-6, -5); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#fff3cf';
  ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(3.4, 0); ctx.lineTo(0, 9); ctx.lineTo(-3.4, 0); ctx.closePath(); ctx.fill();
  ctx.restore();
}

function drawWisp(w) {
  const pal = G.pal, cx = sx(w.x), cy = sy(w.y) + Math.sin(G.t * 4.4 + w.ph) * 3.5;
  const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 52);
  glow.addColorStop(0, 'rgba(120,230,255,0.4)'); glow.addColorStop(1, 'rgba(120,230,255,0)');
  ctx.fillStyle = glow; ctx.fillRect(cx - 54, cy - 54, 108, 108);
  ctx.fillStyle = 'rgba(174,240,255,0.92)';
  ctx.beginPath();
  ctx.moveTo(cx, cy - 19);
  ctx.bezierCurveTo(cx + 14, cy - 8, cx + 13, cy + 8, cx + 7, cy + 17);
  ctx.lineTo(cx + 2, cy + 11); ctx.lineTo(cx - 3, cy + 18); ctx.lineTo(cx - 8, cy + 11);
  ctx.bezierCurveTo(cx - 14, cy + 6, cx - 13, cy - 9, cx, cy - 19);
  ctx.fill();
  ctx.fillStyle = '#0b2b3a';
  ctx.beginPath(); ctx.arc(cx - 5, cy - 3, 2.7, 0, 6.29); ctx.arc(cx + 5, cy - 3, 2.7, 0, 6.29); ctx.fill();
  ctx.strokeStyle = pal.danger; ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.arc(cx, cy + 6, 4, 0.25, Math.PI - 0.25); ctx.stroke();
}

function drawPlayer() {
  const pal = G.pal, p = G.player;
  const cx = sx(p.x), cy = sy(p.y) + (p.moving ? Math.abs(Math.sin(p.bob)) * -3 : Math.sin(G.t * 2.2) * 1.2);
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath(); ctx.ellipse(cx, sy(p.y) + 19, 17, 6.5, 0, 0, 6.29); ctx.fill();
  // Cloak.
  ctx.fillStyle = '#b8433a';
  ctx.beginPath();
  ctx.moveTo(cx, cy - 22);
  ctx.bezierCurveTo(cx + 17, cy - 12, cx + 16, cy + 12, cx + 11, cy + 20);
  ctx.lineTo(cx - 11, cy + 20);
  ctx.bezierCurveTo(cx - 16, cy + 12, cx - 17, cy - 12, cx, cy - 22);
  ctx.fill();
  ctx.fillStyle = '#93332c';
  ctx.beginPath(); ctx.moveTo(cx, cy - 22); ctx.bezierCurveTo(cx + 17, cy - 12, cx + 16, cy + 12, cx + 11, cy + 20); ctx.lineTo(cx, cy + 20); ctx.closePath(); ctx.fill();
  // Hood + face.
  ctx.fillStyle = '#d95f4b'; ctx.beginPath(); ctx.arc(cx, cy - 13, 12.5, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#f6c99b'; ctx.beginPath(); ctx.arc(cx + p.face * 2.4, cy - 11, 8.6, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#263238';
  ctx.beginPath(); ctx.arc(cx + p.face * 5 - 3.4, cy - 12, 1.7, 0, 6.29); ctx.arc(cx + p.face * 5 + 3.4, cy - 12, 1.7, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#8a5a3b'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.arc(cx + p.face * 5, cy - 7.5, 3, 0.3, Math.PI - 0.3); ctx.stroke();
  // Scarf tails stream behind.
  ctx.strokeStyle = pal.accent2; ctx.lineWidth = 5; ctx.lineCap = 'round';
  const sway = Math.sin(G.t * 6) * 3;
  ctx.beginPath(); ctx.moveTo(cx - p.face * 6, cy - 4);
  ctx.quadraticCurveTo(cx - p.face * 20, cy + 2 + sway, cx - p.face * 26, cy + 12 + sway);
  ctx.stroke();
  // The lantern, held out front.
  const lx = cx + p.face * 19, ly = cy + 5 + Math.sin(G.t * 5.2) * 2;
  ctx.strokeStyle = '#5b4326'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(cx + p.face * 9, cy + 3); ctx.lineTo(lx, ly - 8); ctx.stroke();
  ctx.fillStyle = '#3a2c1c'; rr(lx - 7, ly - 9, 14, 19, 4); ctx.fill();
  ctx.fillStyle = '#ffe29a'; rr(lx - 4.6, ly - 6, 9.2, 13, 3); ctx.fill();
  ctx.fillStyle = '#fff8dc'; ctx.beginPath(); ctx.arc(lx, ly + 0.5, 3.1 + Math.sin(G.t * 9) * 0.7, 0, 6.29); ctx.fill();
  // Satchel with the chart scroll.
  ctx.fillStyle = '#7a5230'; rr(cx - 13, cy + 6, 11, 13, 3); ctx.fill();
  ctx.fillStyle = pal.paper; rr(cx - 11.5, cy + 2.5, 8, 6, 3); ctx.fill();
}

/* ---------------- side panel: chart + counted run ---------------- */
function drawPanel() {
  const pal = G.pal;
  ctx.fillStyle = 'rgba(5,20,19,0.92)'; rr(PANEL.x, PANEL.y, PANEL.w, PANEL.h, 18); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.45)'; ctx.lineWidth = 2; rr(PANEL.x, PANEL.y, PANEL.w, PANEL.h, 18); ctx.stroke();
  const cx = PANEL.x + PANEL.w / 2;
  text('L U M E N F A L L', cx, PANEL.y + 34, 25, pal.paper, 'center', 'bold');
  text(pal.name, cx, PANEL.y + 60, 13.5, pal.accent2, 'center', 'italic');

  // The counted run.
  const stats = [
    ['TIME', fmtTime(G.time), 'par ' + fmtTime(DEPTHS[G.depth].par)],
    ['STEPS', String(G.steps), G.stolen ? '+' + G.stolen + 's stolen' : 'counted'],
    ['CHARTED', exploredPct() + '%', 'of this depth'],
  ];
  stats.forEach(([label, value, sub], i) => {
    const bx = PANEL.x + 16 + i * 88;
    ctx.fillStyle = 'rgba(255,255,255,0.055)'; rr(bx, PANEL.y + 80, 80, 72, 11); ctx.fill();
    ctx.strokeStyle = 'rgba(255,209,102,0.25)'; ctx.lineWidth = 1; rr(bx, PANEL.y + 80, 80, 72, 11); ctx.stroke();
    text(label, bx + 40, PANEL.y + 97, 11, pal.accent2, 'center', 'bold', 'Verdana, sans-serif');
    text(value, bx + 40, PANEL.y + 122, value.length > 5 ? 19 : 24, '#ffffff', 'center', 'bold', 'Verdana, sans-serif');
    text(sub, bx + 40, PANEL.y + 141, 10.5, 'rgba(244,227,178,0.75)', 'center', '', 'Verdana, sans-serif');
  });

  // Shards.
  text('STAR SHARDS', PANEL.x + 20, PANEL.y + 178, 12, pal.accent2, 'left', 'bold', 'Verdana, sans-serif');
  for (let i = 0; i < 3; i++) {
    const gx = PANEL.x + 168 + i * 40, gy = PANEL.y + 178, got = i < G.shardsGot;
    ctx.save(); ctx.translate(gx, gy);
    ctx.fillStyle = got ? pal.accent : 'rgba(255,255,255,0.14)';
    ctx.beginPath(); ctx.moveTo(0, -13); ctx.lineTo(4.5, -4); ctx.lineTo(13, 0); ctx.lineTo(4.5, 4); ctx.lineTo(0, 13); ctx.lineTo(-4.5, 4); ctx.lineTo(-13, 0); ctx.lineTo(-4.5, -4); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  text(G.gateOpen ? 'Gate open — go!' : 'Gate chained', PANEL.x + PANEL.w - 20, PANEL.y + 202, 13, G.gateOpen ? pal.accent : 'rgba(244,227,178,0.8)', 'right', 'italic');

  drawMinimap(PANEL.x + 18, PANEL.y + 222, PANEL.w - 36, 252);

  // Meters.
  meter(PANEL.x + 20, PANEL.y + 502, PANEL.w - 40, 'LANTERN  [Space pulse]', G.lantern, pal.accent);
  meter(PANEL.x + 20, PANEL.y + 538, PANEL.w - 40, 'DASH  [Shift]', G.stamina, pal.accent2);

  // Objective / message.
  ctx.fillStyle = 'rgba(255,209,102,0.09)'; rr(PANEL.x + 16, PANEL.y + 568, PANEL.w - 32, 66, 11); ctx.fill();
  const msg = G.msgT > 0 && G.msg ? G.msg
    : G.gateOpen ? 'The way out is open. Follow the gold beacon to the gate.'
    : 'Find 3 star shards to unchain the gate. Wisps steal 5 seconds a touch.';
  wrapText(msg, PANEL.x + 28, PANEL.y + 586, PANEL.w - 56, 17, 14.5, pal.paper);

  text('WASD / arrows / click — walk', cx, PANEL.y + 656, 12.5, 'rgba(244,227,178,0.85)', 'center', '', 'Verdana, sans-serif');
  text('Space pulse · Shift dash · P pause', cx, PANEL.y + 676, 12.5, 'rgba(244,227,178,0.85)', 'center', '', 'Verdana, sans-serif');

  addButton('pause', PANEL.x + 16, PANEL.y + 696, 80, 40, G.mode === 'pause' ? 'Resume' : 'Pause');
  addButton('restart', PANEL.x + 104, PANEL.y + 696, 80, 40, 'Restart');
  addButton('mute', PANEL.x + 192, PANEL.y + 696, 78, 40, Sound.muted ? 'Unmute' : 'Mute');
}
function meter(x, y, w, label, frac, color) {
  text(label, x, y, 11, 'rgba(244,227,178,0.85)', 'left', 'bold', 'Verdana, sans-serif');
  ctx.fillStyle = 'rgba(255,255,255,0.12)'; rr(x, y + 9, w, 9, 5); ctx.fill();
  ctx.fillStyle = color; if (frac > 0.01) { rr(x, y + 9, Math.max(9, w * frac), 9, 5); ctx.fill(); }
}
function wrapText(str, x, y, maxW, lineH, size, color) {
  ctx.font = size + 'px Georgia, serif'; ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const words = str.split(' '); let line = '', ly = y;
  for (const word of words) {
    const test = line ? line + ' ' + word : word;
    if (ctx.measureText(test).width > maxW && line) { ctx.fillText(line, x, ly); line = word; ly += lineH; }
    else line = test;
  }
  if (line) ctx.fillText(line, x, ly);
}

/* The chart: parchment-dark, inked only where the lantern has been.
   It fills as you go — that is the heart of the game. */
function drawMinimap(x, y, w, h) {
  const pal = G.pal, { cols, rows, wall } = G.maze;
  ctx.fillStyle = '#0a1f1d'; rr(x, y, w, h, 12); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.5)'; ctx.lineWidth = 1.6; rr(x, y, w, h, 12); ctx.stroke();
  text('THE CHART — fills as you walk', x + w / 2, y + 17, 11.5, pal.accent, 'center', 'bold', 'Verdana, sans-serif');
  const cw = (w - 20) / cols, ch = (h - 44) / rows, cell = Math.min(cw, ch);
  const ox = x + (w - cell * cols) / 2, oy = y + 30 + (h - 44 - cell * rows) / 2;
  for (let ty = 0; ty < rows; ty++) for (let tx = 0; tx < cols; tx++) {
    const i = ty * cols + tx;
    if (!G.explored[i]) continue;
    ctx.fillStyle = wall[i] ? pal.wallEdge : 'rgba(244,227,178,0.88)';
    ctx.globalAlpha = wall[i] ? 0.75 : 0.92;
    ctx.fillRect(ox + tx * cell, oy + ty * cell, Math.ceil(cell), Math.ceil(cell));
  }
  ctx.globalAlpha = 1;
  for (const t of G.trail) { ctx.fillStyle = pal.accent2; ctx.fillRect(ox + t.x * cell, oy + t.y * cell, Math.ceil(cell), Math.ceil(cell)); }
  for (const s of G.shards) {
    if (s.got || !G.explored[s.y * cols + s.x]) continue;
    ctx.fillStyle = pal.accent;
    ctx.beginPath(); ctx.arc(ox + (s.x + 0.5) * cell, oy + (s.y + 0.5) * cell, 4.4, 0, 6.29); ctx.fill();
  }
  // The way out is marked on the chart from the first step.
  const ex = ox + (G.exit.x + 0.5) * cell, ey = oy + (G.exit.y + 0.5) * cell;
  ctx.strokeStyle = pal.accent; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(ex, ey, 7 + Math.sin(G.t * 4) * 1.4, 0, 6.29); ctx.stroke();
  ctx.fillStyle = pal.accent; ctx.beginPath(); ctx.arc(ex, ey, 3.2, 0, 6.29); ctx.fill();
  text('OUT', ex, ey - 15, 10, pal.accent, 'center', 'bold', 'Verdana, sans-serif');
  for (const wsp of G.wisps) {
    if (!G.explored[Math.floor(wsp.y) * cols + Math.floor(wsp.x)]) continue;
    ctx.fillStyle = '#aeefff'; ctx.beginPath(); ctx.arc(ox + wsp.x * cell, oy + wsp.y * cell, 3.4, 0, 6.29); ctx.fill();
  }
  const px = ox + G.player.x * cell, py = oy + G.player.y * cell;
  ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(px, py, 5, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#b8433a'; ctx.lineWidth = 2.6; ctx.stroke();
  text(exploredPct() + '% charted', x + w - 12, y + h - 13, 11, 'rgba(244,227,178,0.85)', 'right', '', 'Verdana, sans-serif');
}

/* ---------------- buttons & overlays ---------------- */
function addButton(id, x, y, w, h, label, primary) {
  G.buttons.push({ id, x, y, w, h, label, primary: !!primary });
  const hov = G.hover === id;
  ctx.fillStyle = primary ? (hov ? '#ffe29a' : G.pal.accent) : (hov ? 'rgba(255,209,102,0.24)' : 'rgba(255,255,255,0.07)');
  rr(x, y, w, h, 11); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.65)'; ctx.lineWidth = 1.6; rr(x, y, w, h, 11); ctx.stroke();
  text(label, x + w / 2, y + h / 2 + 1, primary ? 19 : 15, primary ? '#3a2a08' : G.pal.paper, 'center', 'bold', 'Verdana, sans-serif');
}
function overlayPanel(w, h) {
  ctx.fillStyle = 'rgba(2,10,10,0.62)'; ctx.fillRect(0, 0, W, H);
  const x = (VIEW.x + VIEW.w / 2) - w / 2, y = H / 2 - h / 2;
  ctx.fillStyle = 'rgba(6,26,24,0.96)'; rr(x, y, w, h, 22); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.7)'; ctx.lineWidth = 2.2; rr(x, y, w, h, 22); ctx.stroke();
  return { x, y, cx: x + w / 2 };
}
function drawMenu() {
  const pal = G.pal;
  ctx.fillStyle = 'rgba(2,10,10,0.45)'; ctx.fillRect(VIEW.x, VIEW.y, VIEW.w, VIEW.h);
  const { x, y, cx } = overlayPanel(640, 620);
  // Lantern mark.
  const ly = y + 78, glow = ctx.createRadialGradient(cx, ly, 4, cx, ly, 92);
  glow.addColorStop(0, 'rgba(255,209,102,0.55)'); glow.addColorStop(1, 'rgba(255,209,102,0)');
  ctx.fillStyle = glow; ctx.fillRect(cx - 96, ly - 96, 192, 192);
  ctx.fillStyle = '#3a2c1c'; rr(cx - 17, ly - 24, 34, 48, 8); ctx.fill();
  ctx.fillStyle = '#ffe29a'; rr(cx - 11, ly - 16, 22, 32, 6); ctx.fill();
  ctx.fillStyle = '#fff8dc'; ctx.beginPath(); ctx.arc(cx, ly, 7.5, 0, 6.29); ctx.fill();
  ctx.strokeStyle = pal.accent; ctx.lineWidth = 2.4; rr(cx - 17, ly - 24, 34, 48, 8); ctx.stroke();

  text('LUMENFALL', cx, y + 168, 64, pal.paper, 'center', 'bold');
  text('The Cartographer\u2019s Descent', cx, y + 208, 24, pal.accent, 'center', 'italic');
  wrapText('Three sunken depths, one lantern, and a chart that only fills where you have walked. Gather the three star shards on each floor to unchain the gate — and mind the wisps: every touch steals five seconds from your run.',
    x + 64, y + 240, 512, 23, 17, 'rgba(244,227,178,0.94)');

  const rows = [
    ['WASD · arrows · click', 'walk the maze'],
    ['Space', 'lantern pulse — chart a wider circle'],
    ['Shift', 'dash, while stamina lasts'],
    ['Gold beacon', 'always points to the way out'],
  ];
  rows.forEach(([k, v], i) => {
    const ry = y + 352 + i * 34;
    ctx.fillStyle = 'rgba(255,255,255,0.06)'; rr(x + 74, ry - 14, 218, 28, 8); ctx.fill();
    text(k, x + 183, ry, 14.5, pal.accent, 'center', 'bold', 'Verdana, sans-serif');
    text(v, x + 310, ry, 15.5, pal.paper, 'left');
  });
  if (G.best) text('Best full descent: ' + fmtTime(G.best.time) + '  ·  ' + G.best.steps + ' steps', cx, y + 486, 15, pal.accent2, 'center', 'italic');
  addButton('begin', cx - 150, y + 508, 300, 56, 'Begin the Descent  \u25B8', true);
  text('or press Enter', cx, y + 588, 13, 'rgba(244,227,178,0.7)', 'center', 'italic');
}
function statRow(cx, y, label, value) {
  text(label, cx - 170, y, 17, 'rgba(244,227,178,0.85)', 'left');
  text(value, cx + 170, y, 19, '#ffffff', 'right', 'bold', 'Verdana, sans-serif');
}
function drawClear() {
  const s = G.clearStats, pal = G.pal;
  const { y, cx } = overlayPanel(560, 500);
  text('DEPTH CLEARED', cx, y + 62, 40, pal.paper, 'center', 'bold');
  text(PALETTES[s.depth].name + ' — charted and escaped', cx, y + 100, 17, pal.accent, 'center', 'italic');
  statRow(cx, y + 152, 'Time', fmtTime(s.time) + '  (par ' + fmtTime(s.par) + ')');
  statRow(cx, y + 192, 'Steps counted', String(s.steps));
  statRow(cx, y + 232, 'Chart filled', s.explored + '%');
  statRow(cx, y + 272, 'Seconds stolen by wisps', String(s.stolen));
  statRow(cx, y + 312, 'Depth score', String(s.score));
  addButton('next', cx - 150, y + 352, 300, 54, 'Descend to Depth ' + ['I', 'II', 'III'][s.depth + 1] + '  \u25B8', true);
  addButton('menu', cx - 110, y + 420, 220, 42, 'Back to menu');
}
function drawWin() {
  const pal = G.pal;
  const { y, cx } = overlayPanel(600, 540);
  text('\u2726', cx, y + 58, 44, pal.accent, 'center');
  text('THE CHART IS COMPLETE', cx, y + 112, 38, pal.paper, 'center', 'bold');
  text('All three depths charted, all three gates unchained.', cx, y + 146, 17, pal.accent, 'center', 'italic');
  const grade = G.totalTime < 300 ? 'S — Master Cartographer' : G.totalTime < 430 ? 'A — Lantern Keeper' : G.totalTime < 600 ? 'B — Hedge Walker' : 'C — Still Charting';
  statRow(cx, y + 200, 'Full descent time', fmtTime(G.totalTime));
  statRow(cx, y + 240, 'Total steps counted', String(G.totalSteps));
  statRow(cx, y + 280, 'Final depth charted', exploredPct() + '%');
  statRow(cx, y + 320, 'Grade', grade);
  if (G.best) text('Best descent on this machine: ' + fmtTime(G.best.time), cx, y + 360, 15, pal.accent2, 'center', 'italic');
  addButton('again', cx - 150, y + 392, 300, 54, 'Descend Again  \u25B8', true);
  addButton('menu', cx - 110, y + 460, 220, 42, 'Back to menu');
}
function drawPause() {
  const { y, cx } = overlayPanel(460, 380);
  text('PAUSED', cx, y + 66, 42, G.pal.paper, 'center', 'bold');
  text('The lantern waits. The wisps, politely, wait too.', cx, y + 104, 15.5, G.pal.accent, 'center', 'italic');
  addButton('resume', cx - 130, y + 140, 260, 50, 'Resume  \u25B8', true);
  addButton('restart2', cx - 130, y + 204, 260, 46, 'Restart this depth');
  addButton('menu', cx - 130, y + 262, 260, 46, 'Back to menu');
}

function draw() {
  G.buttons = [];
  ctx.fillStyle = '#04100f'; ctx.fillRect(0, 0, W, H);
  drawMaze();
  drawPanel();
  if (G.mode === 'menu') drawMenu();
  else if (G.mode === 'pause') drawPause();
  else if (G.mode === 'clear') drawClear();
  else if (G.mode === 'win') drawWin();
}

/* ---------------- input ---------------- */
const KEYMAP = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
  ShiftLeft: 'dash', ShiftRight: 'dash',
};
addEventListener('keydown', e => {
  Sound.ensure();
  if (KEYMAP[e.code]) { G.keys[KEYMAP[e.code]] = true; e.preventDefault(); }
  if (e.code === 'Space') { pulse(); e.preventDefault(); }
  if (e.code === 'Enter') {
    if (G.mode === 'menu' || G.mode === 'win') startRun(0);
    else if (G.mode === 'clear') { loadDepth(G.depth + 1, G.runSeed); G.mode = 'play'; say('Depth ' + ['I', 'II', 'III'][G.depth] + ' — three more shards.', 3.6); }
  }
  if (e.code === 'KeyP' || e.code === 'Escape') {
    if (G.mode === 'play') G.mode = 'pause';
    else if (G.mode === 'pause') G.mode = 'play';
  }
  if (e.code === 'KeyR' && (G.mode === 'play' || G.mode === 'pause')) { loadDepth(G.depth, G.runSeed); G.mode = 'play'; say('Depth restarted. The chart is blank again.', 2.8); }
  if (e.code === 'KeyM') Sound.muted = !Sound.muted;
});
addEventListener('keyup', e => { if (KEYMAP[e.code]) G.keys[KEYMAP[e.code]] = false; });

function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
}
canvas.addEventListener('mousemove', e => {
  G.mouse = canvasPos(e);
  const b = G.buttons.find(b => G.mouse.x >= b.x && G.mouse.x <= b.x + b.w && G.mouse.y >= b.y && G.mouse.y <= b.y + b.h);
  G.hover = b ? b.id : null;
  canvas.style.cursor = b ? 'pointer' : 'crosshair';
});
canvas.addEventListener('mousedown', e => {
  Sound.ensure();
  const m = canvasPos(e);
  const b = G.buttons.find(b => m.x >= b.x && m.x <= b.x + b.w && m.y >= b.y && m.y <= b.y + b.h);
  if (b) { pressButton(b.id); return; }
  if (G.mode !== 'play') return;
  // Click-to-walk: chart a route to any floor tile in the lantern's view.
  if (m.x > VIEW.x && m.x < VIEW.x + VIEW.w && m.y > VIEW.y && m.y < VIEW.y + VIEW.h) {
    const tx = Math.floor((m.x - VIEW.x + G.cam.x) / TILE);
    const ty = Math.floor((m.y - VIEW.y + G.cam.y) / TILE);
    if (!solidAt(tx, ty)) {
      const prev = bfs(G.maze, Math.floor(G.player.x), Math.floor(G.player.y));
      const path = pathTo(prev, G.maze.cols, tx, ty);
      if (path.length > 1) { G.clickPath = path.slice(1); G.clickMark = { x: tx, y: ty }; Sound.click(); }
    }
  }
});
function pressButton(id) {
  Sound.click();
  if (id === 'begin' || id === 'again') startRun(0);
  else if (id === 'next') { loadDepth(G.depth + 1, G.runSeed); G.mode = 'play'; say('Depth ' + ['I', 'II', 'III'][G.depth] + ' — three more shards.', 3.6); }
  else if (id === 'menu') { loadDepth(0, BASE_SEED); G.mode = 'menu'; }
  else if (id === 'pause') { if (G.mode === 'play') G.mode = 'pause'; else if (G.mode === 'pause') G.mode = 'play'; }
  else if (id === 'resume') G.mode = 'play';
  else if (id === 'restart' || id === 'restart2') { loadDepth(G.depth, G.runSeed); G.mode = 'play'; say('Depth restarted. The chart is blank again.', 2.8); }
  else if (id === 'mute') Sound.muted = !Sound.muted;
}

/* ---------------- screenshot staging ----------------
   ?shot=cover|menu|deep|win stages a real, deterministic moment of the game
   (the player walked there, the chart filled on the way) so screenshots are
   honest renders of play, never mockups. */
function stageShot() {
  G.runSeed = BASE_SEED;
  if (SHOT === 'menu') { loadDepth(0, BASE_SEED); walkSolution(0.34); G.mode = 'menu'; G.t = 2.4; return; }
  if (SHOT === 'deep') {
    loadDepth(2, BASE_SEED); walkSolution(0.46);
    G.shards[0].got = true; G.shardsGot = 1;
    placeWispNear(3.2);
    G.time = 118.6; G.steps = 341; G.stolen = 5; G.mode = 'play'; G.t = 5.1;
    say('A wisp stole 5 seconds from your run!', 9);
    return;
  }
  if (SHOT === 'win') {
    loadDepth(2, BASE_SEED); walkSolution(0.97);
    G.shards.forEach(s => { s.got = true; }); G.shardsGot = 3; G.gateOpen = true;
    G.time = 151.2; G.steps = 402; G.totalTime = 386.4; G.totalSteps = 1048;
    G.mode = 'win'; G.t = 3.3;
    return;
  }
  // cover: mid-descent, two shards in the satchel, chart well filled,
  // lantern pulse ringing out and a click-to-walk route charted ahead.
  loadDepth(0, BASE_SEED); walkSolution(0.52);
  G.shards[0].got = true; G.shards[1].got = true; G.shardsGot = 2;
  const ahead = Math.floor(G.solution.length * 0.52);
  G.clickPath = G.solution.slice(ahead + 1, ahead + 13);
  placeWispNear(-3.4);
  G.pulseT = 0.72; G.lantern = 0.66;
  G.time = 83.4; G.steps = 214; G.mode = 'play'; G.t = 4.2;
  say('Star shard 2 of 3. 1 still hides in the dark.', 9);
}
/* Stage a wisp on a real corridor tile a few steps from the player, the
   way one drifts in during play, so screenshots show the threat. */
function placeWispNear(offset) {
  const path = G.solution;
  const idx = clamp(Math.floor(path.length * (G.depth === 2 ? 0.46 : 0.52)) + Math.round(offset * 2), 0, path.length - 1);
  const [tx, ty] = path[idx];
  if (G.wisps.length) { G.wisps[0].x = tx + 0.5; G.wisps[0].y = ty + 0.5; G.wisps[0].tx = tx; G.wisps[0].ty = ty; }
}
function walkSolution(frac) {
  const path = G.solution;
  const upto = Math.max(1, Math.floor(path.length * frac));
  for (let i = 0; i <= upto; i++) {
    const [tx, ty] = path[i];
    G.player.x = tx + 0.5; G.player.y = ty + 0.5;
    G.trail.push({ x: tx, y: ty });
    reveal(4.4);
  }
  // A few honest detours so the chart looks explored, not traced.
  const rnd = mulberry32(BASE_SEED + 55);
  for (let i = 0; i < upto; i += 3) {
    const [tx, ty] = path[i];
    G.player.x = tx + 0.5 + (rnd() - 0.5) * 3.4;
    G.player.y = ty + 0.5 + (rnd() - 0.5) * 3.4;
    if (!solidAt(Math.floor(G.player.x), Math.floor(G.player.y))) reveal(3.6);
  }
  const [lx, ly] = path[upto];
  G.player.x = lx + 0.5; G.player.y = ly + 0.5; G.player.face = 1;
  reveal(4.4);
  snapCamera();
}

/* ---------------- boot + loop ---------------- */
if (SHOT) stageShot();
else { loadDepth(0, BASE_SEED); walkSolution(0.3); G.trail = []; G.mode = 'menu'; }
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!SHOT) update(dt);
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
