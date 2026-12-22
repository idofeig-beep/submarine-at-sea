// Submarine geometry, built from hull lines, lofted foils and turned parts. Units are metres.
// Bow points to +x, up is +y, starboard is +z. The hull axis is the origin.
import * as THREE from 'three';

export const R = 5.2, BOW = 55, STERN = -52;
const BOW_LEN = 15, TAIL_LEN = 37;
export const MAT = { hull: 0, sail: 1, bronze: 2, steel: 3, foil: 4, glass: 5, deck: 6 };

export function hullRadius(x) {
  const xb = BOW - BOW_LEN, xs = STERN + TAIL_LEN;
  if (x > xb) { const u = Math.min(1, (x - xb) / BOW_LEN); return R * Math.pow(Math.max(0, 1 - Math.pow(u, 2.25)), 1 / 2.05); }
  if (x < xs) { const u = Math.min(1, (xs - x) / TAIL_LEN); return R * (1 - 0.86 * Math.pow(u, 1.95) + 0.03 * Math.pow(u, 8)); }
  return R;
}

class Builder {
  constructor() { this.p = []; this.n = []; this.c = []; this.m = []; this.i = []; }
  // grid[row][col] = {p:[x,y,z], c:[s,t], ao}
  grid(grid, mat, { flip = false, closed = false } = {}) {
    const rows = grid.length, cols = grid[0].length, base = this.p.length / 3;
    const V = (r, c) => grid[r][c].p;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const g = grid[r][c]; let n = g.n;
      if (!n) {
        const r0 = Math.max(0, r - 1), r1 = Math.min(rows - 1, r + 1);
        let c0 = c - 1, c1 = c + 1;
        if (closed) { if (c0 < 0) c0 = cols - 2; if (c1 > cols - 1) c1 = 1; } else { c0 = Math.max(0, c0); c1 = Math.min(cols - 1, c1); }
        const a = V(r1, c), b = V(r0, c), d = V(r, c1), e = V(r, c0);
        const ux = a[0] - b[0], uy = a[1] - b[1], uz = a[2] - b[2], vx = d[0] - e[0], vy = d[1] - e[1], vz = d[2] - e[2];
        n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
        const l = Math.hypot(...n) || 1; n = n.map(q => q / l * (flip ? -1 : 1));
      }
      this.p.push(...g.p); this.n.push(...n); this.c.push(g.c[0], g.c[1]); this.m.push(g.mat ?? mat, g.ao ?? 1);
    }
    if (!grid[0][0].n) {                             // computed normals: make them point out of the part
      const e = this.p.length / 3; let cx = 0, cy = 0, cz = 0, v = 0; for (let k = base; k < e; k++) { cx += this.p[k * 3]; cy += this.p[k * 3 + 1]; cz += this.p[k * 3 + 2]; } const q = e - base; cx /= q; cy /= q; cz /= q;
      for (let k = base; k < e; k++) v += (this.p[k * 3] - cx) * this.n[k * 3] * .02 + (this.p[k * 3 + 1] - cy) * this.n[k * 3 + 1] + (this.p[k * 3 + 2] - cz) * this.n[k * 3 + 2];
      if (v < 0) for (let k = base * 3; k < e * 3; k++) this.n[k] *= -1;
    }
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
      const a = base + r * cols + c, b = a + 1, d = a + cols, e = d + 1;
      if (flip) this.i.push(a, b, d, b, e, d); else this.i.push(a, d, b, b, d, e);
    }
  }
  build() {
    // make every triangle wind the same way as its normals, so hidden back faces can be skipped
    const { p, n, i } = this; const ok = [];
    for (let k = 0; k < i.length; k += 3) {
      const a = i[k] * 3, b = i[k + 1] * 3, c = i[k + 2] * 3, ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; if (x * x + y * y + z * z < 1e-14) continue;
      const d = x * (n[a] + n[b] + n[c]) + y * (n[a + 1] + n[b + 1] + n[c + 1]) + z * (n[a + 2] + n[b + 2] + n[c + 2]);
      if (d < 0) ok.push(i[k], i[k + 2], i[k + 1]); else ok.push(i[k], i[k + 1], i[k + 2]);
    }
    this.i = ok;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('coord', new THREE.Float32BufferAttribute(this.c, 2));
    g.setAttribute('mat', new THREE.Float32BufferAttribute(this.m, 2));
    g.setIndex(this.i);
    return g;
  }
}

const SAIL = { x0: 28.5, chord: 12.5, half: 1.18, top: R + 6.1 };
const naca = t => 5 * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1036 * t ** 4);

// distance to the sail footprint, used for contact darkening on the deck
function sailDist(x, z) {
  const t = (SAIL.x0 - x) / SAIL.chord, tc = Math.min(1, Math.max(0, t));
  const dx = (t - tc) * SAIL.chord, hz = naca(tc) * SAIL.half * 2, dz = Math.max(0, Math.abs(z) - hz);
  return Math.hypot(dx, dz);
}

function hull(b) {
  const xs = [];
  for (let i = 0; i <= 70; i++) xs.push(BOW - BOW_LEN * (1 - Math.cos(i / 70 * Math.PI / 2)));
  for (let i = 1; i <= 150; i++) xs.push(BOW - BOW_LEN + (STERN - BOW + BOW_LEN) * i / 150);
  const g = xs.map(x => {
    const r = Math.max(1e-3, hullRadius(x)), e = 0.02, row = [];
    const dr = (hullRadius(Math.max(STERN, x - e)) - hullRadius(Math.min(BOW, x + e))) / (2 * e); // -dr/dx
    for (let j = 0; j <= 160; j++) {
      const a = j / 160 * Math.PI * 2, y = Math.cos(a), z = Math.sin(a);
      const l = Math.hypot(1, dr);
      const n = x > BOW - 0.004 ? [1, 0, 0] : [dr / l, y / l, z / l];
      let ao = 1;
      if (y > 0) ao -= 0.62 * Math.exp(-sailDist(x, z * r) / 0.75);
      ao -= 0.35 * Math.exp(-Math.abs(x + 45) / 2.2) * Math.pow(Math.max(Math.abs(y), Math.abs(z)), 24);
      row.push({ p: [x, y * r, z * r], n, c: [x, (j / 160 - (j > 80 ? 1 : 0)) * Math.PI * 2 * R], ao });
    }
    // keep the coordinate continuous across the keel
    row.forEach((q, j) => q.c[1] = j / 160 * Math.PI * 2 * R);
    return row;
  });
  b.grid(g, MAT.hull, { flip: true });
}

function sail(b) {
  const N = 72, ring = [];
  for (let i = 0; i <= N * 2; i++) {               // trailing edge -> starboard -> leading edge -> port -> trailing edge
    const s = i <= N ? 1 : -1, k = i <= N ? 1 - i / N : (i - N) / N;
    const t = 0.5 - 0.5 * Math.cos(k * Math.PI), h = Math.max(naca(t) * SAIL.half * 2, 0.018);
    ring.push({ x: SAIL.x0 - t * SAIL.chord, z: s * h, t });
  }
  ring.forEach((q, i) => {
    const a = ring[Math.max(0, i - 1)], c = ring[Math.min(ring.length - 1, i + 1)];
    let nx = -(c.z - a.z), nz = c.x - a.x; const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
    const xr = SAIL.x0 - Math.max(q.t, .1) * SAIL.chord;           // point on the centreline behind this one
    if (nx * (q.x - xr) + nz * q.z < 0) { nx = -nx; nz = -nz; }
    if (q.t < .0005) { nx = 1; nz = 0; }
    if (q.t > .999) { nx = 0; nz = i <= N ? 1 : -1; }
    q.n = [nx, nz];
  });
  const rows = [], Rf = 1.15, Re = 0.42, per = [];
  let acc = 0; ring.forEach((q, i) => { if (i) acc += Math.hypot(q.x - ring[i - 1].x, q.z - ring[i - 1].z); per.push(acc); });
  const push = (off, yfn, ao) => rows.push(ring.map((q, i) => {
    const x = q.x + q.n[0] * off, z = q.z + q.n[1] * off;
    return { p: [x, yfn(x, z, q), z], c: [per[i], 0], ao };
  }));
  const deck = (x, z) => { const r = hullRadius(x); return Math.sqrt(Math.max(0, r * r - z * z)); };
  for (let k = 0; k <= 12; k++) { const a = k / 12 * Math.PI / 2; push(Rf * (1 - Math.sin(a)), (x, z) => deck(x, z) - 0.02 + Rf * (1 - Math.cos(a)), 0.45 + 0.55 * k / 12); }
  for (let k = 1; k <= 26; k++) { const u = k / 26; push(-0.10 * u, (x, z, q) => { const y0 = deck(q.x, q.z) + Rf; return y0 + (SAIL.top - Re - y0) * u; }, 1); }
  for (let k = 1; k <= 8; k++) { const a = k / 8 * Math.PI / 2; push(-0.10 - Re * (1 - Math.cos(a)), () => SAIL.top - Re + Re * Math.sin(a), 1); }
  const last = rows[rows.length - 1];
  for (let k = 1; k <= 8; k++) { const u = 1 - k / 8; rows.push(last.map(q => ({ p: [q.p[0], SAIL.top + 0.06 * (1 - u * u), q.p[2] * u], c: [q.p[0], q.p[2] * u], ao: 1, mat: MAT.deck }))); }
  // thin trailing edge: offsets must not cross the centreline
  rows.forEach(r => r.forEach((q, i) => { const s = i <= N ? 1 : -1; if (q.p[2] * s < 0) q.p[2] = 0; }));
  for (const r of rows) r.forEach((q, i) => { if (q.mat === undefined) q.c = [per[i], q.p[1]]; });
  b.grid(rows, MAT.sail);
}

// Lofted hydrofoil. dir = span direction in the y/z plane.
function foil(b, { x, dir, s0, s1, c0, c1, sweep, th = 0.12, base = [0, 0, 0], mat = MAT.foil }) {
  const N = 28, rows = [], tz = [0, -dir[1], dir[0]]; // thickness axis
  const sec = (s, u, kth, kc) => {
    const ch = (c0 + (c1 - c0) * u) * kc, le = x - sweep * u - (c0 + (c1 - c0) * u) * (1 - kc) * .5, row = [];
    for (let i = 0; i <= N * 2; i++) {
      const sg = i <= N ? 1 : -1, k = i <= N ? 1 - i / N : (i - N) / N, t = 0.5 - 0.5 * Math.cos(k * Math.PI);
      const h = Math.max(naca(t) * th * ch * kth, 0.008 * kth) * sg;
      row.push({ p: [base[0] + le - t * ch, base[1] + dir[0] * s + tz[1] * h, base[2] + dir[1] * s + tz[2] * h], c: [le - t * ch, s], ao: Math.min(1, 0.5 + (s - s0) * .7) });
    }
    return row;
  };
  for (let k = 0; k <= 16; k++) rows.push(sec(s0 + (s1 - s0) * k / 16, k / 16, 1, 1));
  const tip = c1 * th * .55;
  for (let k = 1; k <= 7; k++) { const a = k / 7 * Math.PI / 2; rows.push(sec(s1 + tip * Math.sin(a), 1, Math.cos(a), 1 - .06 * (1 - Math.cos(a)))); }
  b.grid(rows, mat);
}

// Turned part about a vertical (or x) axis. prof = [[radius, height], ...]
function lathe(b, at, prof, mat, { seg = 28, axis = 'y' } = {}) {
  const pts = [];                                  // duplicate corners for crisp edges
  for (let i = 0; i < prof.length - 1; i++) {
    const [r0, h0] = prof[i], [r1, h1] = prof[i + 1], l = Math.hypot(r1 - r0, h1 - h0) || 1, nr = (h1 - h0) / l, nh = -(r1 - r0) / l;
    const g = [[r0, h0], [r1, h1]].map(([r, h]) => {
      const row = [];
      for (let j = 0; j <= seg; j++) {
        const a = j / seg * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
        row.push(axis === 'y' ? { p: [at[0] + r * c, at[1] + h, at[2] + r * s], n: [nr * c, nh, nr * s], c: [a * r, h] }
          : { p: [at[0] + h, at[1] + r * c, at[2] + r * s], n: [nh, nr * c, nr * s], c: [h, a * r] });
      }
      return row;
    });
    b.grid(g, mat, { flip: axis === 'x' });
  }
}

function box(b, c, s, mat) {
  const f = [[0, 1, 2], [1, 2, 0], [2, 0, 1]];
  for (const [a, u, v] of f) for (const sg of [1, -1]) {
    const g = [-1, 1].map(i => [-1, 1].map(j => { const p = [...c], n = [0, 0, 0]; p[a] += sg * s[a] / 2; p[u] += i * s[u] / 2; p[v] += j * s[v] / 2; n[a] = sg; return { p, n, c: [i * s[u] / 2, j * s[v] / 2] }; }));
    b.grid(g, mat, { flip: sg < 0 });
  }
}

export function buildBoat() {
  const b = new Builder(); hull(b); sail(b);
  // fairwater planes
  const py = R + 3.5;
  for (const s of [1, -1]) foil(b, { x: 25.6, dir: [0, s], s0: 0.55, s1: 5.6, c0: 3.7, c1: 2.7, sweep: .75, th: .15, base: [0, py, 0] });
  // rudders and stern planes, with end plates
  foil(b, { x: -40.6, dir: [1, 0], s0: 1.5, s1: 6.9, c0: 5.6, c1: 3.5, sweep: 1.9, th: .12 });
  foil(b, { x: -40.6, dir: [-1, 0], s0: 1.5, s1: 6.1, c0: 5.6, c1: 3.7, sweep: 1.7, th: .12 });
  for (const s of [1, -1]) {
    foil(b, { x: -40.2, dir: [0, s], s0: 1.5, s1: 7.0, c0: 5.8, c1: 3.7, sweep: 1.9, th: .12 });
    foil(b, { x: -41.6, dir: [1, 0], s0: -0.05, s1: 1.7, c0: 4.6, c1: 2.7, sweep: 1.2, th: .07, base: [0, 0, 6.95 * s] });
    foil(b, { x: -41.6, dir: [-1, 0], s0: -0.05, s1: 1.7, c0: 4.6, c1: 2.7, sweep: 1.2, th: .07, base: [0, 0, 6.95 * s] });
  }
  // masts
  const T = SAIL.top, mast = (x, z, r, h, head) => {
    lathe(b, [x, T - .3, z], [[r * 1.7, 0], [r * 1.7, .42], [r * 1.45, .5], [r, .5], [r, h]], MAT.steel);
    head(x, T - .3 + h, z);
  };
  mast(25.3, 0, .15, 3.9, (x, y, z) => { lathe(b, [x, y, z], [[.15, 0], [.24, .1], [.24, .62], [.2, .74], [0, .8]], MAT.steel); box(b, [x + .2, y + .36, z], [.12, .26, .2], MAT.glass); });
  mast(23.6, .22, .19, 3.1, (x, y, z) => { lathe(b, [x, y, z], [[.19, 0], [.31, .14], [.31, .8], [.22, .98], [0, 1.05]], MAT.steel); box(b, [x + .26, y + .5, z], [.14, .3, .26], MAT.glass); });
  mast(22.1, -.18, .13, 2.5, (x, y, z) => { lathe(b, [x, y, z], [[.13, 0], [.17, .05], [.17, .3], [0, .34]], MAT.steel); box(b, [x, y + .44, z], [.24, .2, 2.0], MAT.steel); });
  mast(20.4, 0, .33, 1.7, (x, y, z) => { lathe(b, [x, y, z], [[.33, 0], [.47, .1], [.47, .5], [.36, .72], [0, .8]], MAT.steel); });
  lathe(b, [24.5, T, -.42], [[.022, 0], [.012, 4.6], [0, 4.62]], MAT.steel, { seg: 8 });
  lathe(b, [21.2, T, .4], [[.02, 0], [.01, 3.4], [0, 3.42]], MAT.steel, { seg: 8 });
  // bridge coaming, seen as a raised lip round a dark well
  lathe(b, [26.9, T - .05, 0], [[.62, 0], [.62, .2], [.56, .24], [.52, .24], [.52, .08]], MAT.steel);
  lathe(b, [26.9, T + .04, 0], [[.52, 0], [0, 0.001]], MAT.glass);
  // deck fittings
  const deckY = (x, z = 0) => Math.sqrt(hullRadius(x) ** 2 - z * z);
  for (const [x, r] of [[36.5, .55], [9.5, .82], [-8.5, .82], [-21, .62]]) lathe(b, [x, deckY(x) - .06, 0], [[r * 1.16, 0], [r * 1.12, .12], [r, .15], [r, .2], [r * .93, .24], [0, .25]], MAT.deck, { seg: 48 });
  for (const x of [43, 33, 5, -6, -16, -25]) for (const z of [-1.25, 1.25]) {
    const y = deckY(x, z) - .03;
    for (const dx of [-.22, .22]) lathe(b, [x + dx, y, z], [[.075, 0], [.075, .2], [.11, .23], [.11, .28], [0, .3]], MAT.steel, { seg: 14 });
    lathe(b, [x - .42, y + .2, z], [[0, 0], [.045, .03], [.045, .81], [0, .84]], MAT.steel, { seg: 10, axis: 'x' });
  }
  // towed-array fairing: a long half-round tube down the starboard shoulder
  { const rows = [], a0 = .62, n = 90;
    for (let i = 0; i <= n; i++) {
      const x = 14 - i / n * 52, r = hullRadius(x), rr = .24 * Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(i / n * 2 - 1), 26))), row = [];
      for (let j = 0; j <= 14; j++) { const t = j / 14 * Math.PI, o = Math.cos(t) * rr * 1.25, u = Math.sin(t) * rr - .02; const cy = Math.cos(a0), cz = Math.sin(a0); row.push({ p: [x, cy * (r + u) - cz * o, cz * (r + u) + cy * o], c: [x, t * .3], ao: .55 + .45 * Math.sin(t) }); }
      rows.push(row);
    }
    b.grid(rows, MAT.foil, { flip: false });
  }
  return b.build();
}

export function buildProp() {
  const b = new Builder(), X = STERN - .9;
  lathe(b, [X, 0, 0], [[0, -2.1], [.28, -1.85], [.52, -1.3], [.68, -.6], [.74, 0], [.76, .95]], MAT.bronze, { seg: 48, axis: 'x' });
  for (let k = 0; k < 7; k++) {
    const rows = [], N = 16, M = 26;
    for (let i = 0; i <= M; i++) {
      const u = i / M, r = .6 + 2.35 * u, ch = 1.55 * Math.pow(Math.max(0, Math.sin(Math.PI * (.2 + .8 * Math.pow(u, .9)))), .62) * (1 - .12 * u) + .015;
      const skew = .95 * u * u - .1 * u, pitch = Math.atan(4.1 / (2 * Math.PI * r)), row = [];
      for (let j = 0; j <= N * 2; j++) {
        const sg = j <= N ? 1 : -1, q = j <= N ? 1 - j / N : (j - N) / N, t = .5 - .5 * Math.cos(q * Math.PI);
        const h = naca(t) * ch * (.13 - .08 * u) * sg, c = (.5 - t) * ch;
        const a = k / 7 * Math.PI * 2 + skew + (c * Math.cos(pitch) - h * Math.sin(pitch)) / r;
        row.push({ p: [X + .1 + c * Math.sin(pitch) + h * Math.cos(pitch) - .35 * u * u, Math.cos(a) * r, Math.sin(a) * r], c: [c, r], ao: .5 + .5 * Math.min(1, u * 3) });
      }
      rows.push(row);
    }
    b.grid(rows, MAT.bronze);
  }
  return b.build();
}
