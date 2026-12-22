// Submarine at sea: real-time renderer. Three.js is used only for WebGL plumbing and matrices.
import * as THREE from 'three';
import * as S from './shaders.js?v=3';
import { buildBoat, buildProp, R } from './submarine.js?v=3';

const T = THREE, $ = s => document.querySelector(s), V3 = (x, y, z) => new T.Vector3(x, y, z), lerp = (a, b, t) => a + (b - a) * t, clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const TEST = window.__TEST || null;
const canvas = $('#view');
const say = (t, p) => { const e = $('#status'); if (t) e.textContent = t; if (p != null) $('#bar i').style.width = Math.round(p * 100) + '%'; };
const fail = m => { $('#load').classList.add('fail'); say(m); };

/* ---------- light: each preset is a photographed sky plus a matching sun ---------- */
const RAD = Math.PI / 180;
const LIGHT = {
  golden: { file: 'sky_golden.jpg', u: .6123, el: 8.5, az: 212, sun: [11.5, 6.6, 3.0], gain: 1.0, sat: 1.32, irr: [1.45, 1.65, 2.05], top: [.0024, .0098, .0150], water: [.0034, .0255, .0520], hs: 1.7, wind: 10, fetch: 90e3, swell: .8, thr: .78, foam: 1.2, chop: 1.25, glit: .9, sss: .8, exp: .66, expW: 3.1, tint: [1.02, 1, .97], tsat: 1.26, con: 1.34, haze: [1, 1, 1], disc: 0, shaft: .92, bloom: .05 },
  day: { file: 'sky_day.jpg', u: .5947, el: 48, az: 236, sun: [12.5, 11.9, 10.9], gain: .98, sat: 1.12, irr: [1.6, 1.95, 2.6], top: [.0018, .0092, .0150], water: [.0020, .0195, .0470], hs: 1.4, wind: 9, fetch: 80e3, swell: .6, thr: .80, foam: 1.3, chop: 1.22, glit: .9, sss: .8, exp: .54, expW: 1.3, tint: [.985, 1, 1.0], tsat: 1.2, con: 1.36, haze: [.92, .97, 1.05], disc: 1, shaft: .92, bloom: .04 },
  storm: { file: 'sky_storm.jpg', u: .4668, el: 38, az: 236, sun: [.75, .74, .70], gain: .85, sat: .35, irr: [1.45, 1.52, 1.6], top: [.0055, .0145, .0170], water: [.0085, .0360, .0480], hs: 4.2, wind: 17, fetch: 160e3, swell: 1.4, thr: .80, foam: 1.05, chop: 1.35, glit: .12, sss: 1.2, exp: 1.38, expW: 3.4, tint: [.955, 1, 1.03], tsat: 1.05, con: 1.4, haze: [.95, .97, 1], disc: 0, shaft: .7, bloom: .03 },
};

/* ---------- views, in the boat's own frame. az is measured from the bow towards starboard ---------- */
const VIEW = {
  surface: { az: 33, pol: 2.6, dist: 128, tgt: [9, 2.6, 0], fov: 25, dive: 0 },
  aerial: { az: 46, pol: 15, dist: 175, tgt: [-12, 0, 0], fov: 32, dive: 0 },
  waterline: { az: 52, pol: 0, dist: 58, tgt: [17, .1, 0], fov: 50, dive: 0, follow: 1 },
  below: { az: -57, pol: 4, dist: 84, tgt: [9, -20.5, 0], fov: 46, dive: 1 },
  stern: { az: 203, pol: 9, dist: 30, tgt: [-43, -23, 0], fov: 46, dive: 1 },
};
const Y_UP = -2.72, Y_DOWN = -23;

const U = {}; const u = (k, v) => (U[k] = { value: v });
let fc = 0, lite = false;
let renderer, W = 2, H = 2, scale = 1, gl;
const tri = new T.BufferGeometry(); tri.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
const quad = new T.Mesh(tri); quad.frustumCulled = false; const qScene = new T.Scene(); qScene.add(quad); const qCam = new T.Camera();
const shader = (vs, fs, extra = {}, opt = {}) => new T.RawShaderMaterial({ glslVersion: T.GLSL3, vertexShader: vs, fragmentShader: fs, uniforms: { ...U, ...extra }, depthTest: false, depthWrite: false, ...opt });
const boatSide = s => { M.sub.side = s; };
const pass = (m, target) => { quad.material = m; renderer.setRenderTarget(target); renderer.render(qScene, qCam); };
const rt = (w, h, o = {}) => new T.WebGLRenderTarget(w, h, { type: T.HalfFloatType, format: T.RGBAFormat, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: false, generateMipmaps: false, ...o });
const val = v => ({ value: v });

/* ---------- ocean ---------- */
const N = 256, LS = [341, 61, 11], KC = [0, 6 * 2 * Math.PI / 61, 6 * 2 * Math.PI / 11, 1e9];
class Ocean {
  constructor() {
    const f = () => new T.WebGLRenderTarget(N, N, { count: 2, type: T.FloatType, minFilter: T.NearestFilter, magFilter: T.NearestFilter, depthBuffer: false });
    const o = () => { const t = new T.WebGLRenderTarget(N, N, { count: 2, type: T.HalfFloatType, minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter, wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping, generateMipmaps: true, depthBuffer: false, anisotropy: 4 }); return t; };
    this.a = f(); this.b = f(); this.out = LS.map(() => [o(), o()]); this.flip = 0;
    this.h0 = LS.map(() => { const t = new T.DataTexture(new Float32Array(N * N * 4), N, N, T.RGBAFormat, T.FloatType); return t; });
    this.mE = shader(S.FS_VERT, S.EVOLVE, { uH0: val(null), uL: val(1), uT: val(0) });
    this.mF = shader(S.FS_VERT, S.FFT, { uA: val(null), uB: val(null), uSub: val(2), uDir: val(0) });
    this.mA = shader(S.FS_VERT, S.ASSEMBLE, { uA: val(null), uB: val(null), uPrev: val(null), uChop: val(1), uDt: val(0), uThr: val(.5) });
  }
  spectrum(L) {
    let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed + .5) / 4294967296; }, gs = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
    const g = 9.81, F = L.fetch, wp = 22 * Math.cbrt(g * g / (L.wind * F)), wdir = 205 * RAD, sdir = 158 * RAD, wps = .62;
    const jon = (w, wp, ga) => { const s = w <= wp ? .07 : .09, r = Math.exp(-((w - wp) ** 2) / (2 * s * s * wp * wp)); return .0081 * g * g / w ** 5 * Math.exp(-1.25 * (wp / w) ** 4) * ga ** r; };
    const spread = (th, s) => { const c = Math.cos(th / 2); return Math.sqrt(s + .28) / (2 * Math.sqrt(Math.PI)) * Math.pow(c * c, s); };
    const P = LS.map(() => [new Float64Array(N * N), new Float64Array(N * N)]); const sum = [0, 0];
    LS.forEach((Lc, c) => { const dk = 2 * Math.PI / Lc; for (let m = 0; m < N; m++) for (let n = 0; n < N; n++) {
      const kx = (n < N / 2 ? n : n - N) * dk, kz = (m < N / 2 ? m : m - N) * dk, k = Math.hypot(kx, kz); if (k < 1e-4 || k < KC[c] || k >= KC[c + 1] || n === N / 2 || m === N / 2) continue;
      const w = Math.sqrt(g * k), J = g / (2 * w) / k, th = Math.atan2(kz, kx), s = w > wp ? Math.max(.7, 9 * Math.pow(w / wp, -1.9)) : 9 * Math.pow(w / wp, 4);
      const a = jon(w, wp, 3.3) * spread(th - wdir, s) * J * dk * dk / 2 * Math.exp(-((k * .012) ** 2)), b = jon(w, wps, 6) * spread(th - sdir, 22) * J * dk * dk / 2;
      P[c][0][m * N + n] = a; P[c][1][m * N + n] = b; sum[0] += 2 * a; sum[1] += 2 * b;
    } });
    const ka = (L.hs / 4) ** 2 / sum[0], kb = (L.swell / 4) ** 2 / sum[1];
    LS.forEach((_, c) => { const d = this.h0[c].image.data, h = new Float32Array(N * N * 2);
      for (let i = 0; i < N * N; i++) { const p = Math.sqrt((P[c][0][i] * ka + P[c][1][i] * kb) / 2); h[i * 2] = gs() * p; h[i * 2 + 1] = gs() * p; }
      for (let m = 0; m < N; m++) for (let n = 0; n < N; n++) { const i = m * N + n, j = ((N - m) % N) * N + (N - n) % N; d[i * 4] = h[i * 2]; d[i * 4 + 1] = h[i * 2 + 1]; d[i * 4 + 2] = h[j * 2]; d[i * 4 + 3] = -h[j * 2 + 1]; }
      this.h0[c].needsUpdate = true; });
  }
  update(t, dt, L) {
    const { mE, mF, mA } = this; const nxt = 1 - this.flip;
    LS.forEach((Lc, c) => {
      mE.uniforms.uH0.value = this.h0[c]; mE.uniforms.uL.value = Lc; mE.uniforms.uT.value = t; pass(mE, this.a);
      let s = this.a, d = this.b;
      for (let dir = 0; dir < 2; dir++) for (let q = 4; q <= N; q *= 4) { mF.uniforms.uA.value = s.textures[0]; mF.uniforms.uB.value = s.textures[1]; mF.uniforms.uSub.value = q; mF.uniforms.uDir.value = dir; pass(mF, d);[s, d] = [d, s]; }
      mA.uniforms.uA.value = s.textures[0]; mA.uniforms.uB.value = s.textures[1]; mA.uniforms.uPrev.value = this.out[c][this.flip].textures[0]; mA.uniforms.uChop.value = L.chop; mA.uniforms.uDt.value = dt; mA.uniforms.uThr.value = L.thr + (c === 1 ? .06 : c === 2 ? -.2 : .12);
      pass(mA, this.out[c][nxt]); const o = this.out[c][nxt].textures; U['uD' + c].value = o[0]; U['uS' + c].value = o[1];
    });
    this.flip = nxt;
  }
}

/* ---------- state ---------- */
const st = { t: 40, scroll: 0, dive: 0, diveTo: 0, y: Y_UP, light: 'golden', view: 'surface', speed: 6.6, h: [0, 0, 0, 0], pitch: 0, roll: 0, heave: 0 };
const cam = { az: 0, pol: 0, dist: 100, tgt: V3(0, 0, 0), fov: 30, follow: 0, fy: 0 }, goal = { ...cam, tgt: V3(0, 0, 0) };
let tween = 1, from = null, idle = 0;
const camera = new T.PerspectiveCamera(30, 1, 1, 60000);
let ocean, M = {}, RT = {}, boat, boatScene, waterScene, snowScene, sprayScene, shCam, probeBusy = false, skyTex = {};

function setView(k, snap) {
  const v = VIEW[k]; st.view = k; st.diveTo = v.dive; from = { az: cam.az, pol: cam.pol, dist: cam.dist, tgt: cam.tgt.clone(), fov: cam.fov, follow: cam.follow };
  const portrait = clamp(1.68 / (innerWidth / innerHeight), 1, 3);
  let az = v.az; while (az - from.az > 180) az -= 360; while (az - from.az < -180) az += 360;
  Object.assign(goal, { az, pol: v.pol, dist: v.dist * Math.pow(portrait, k === 'waterline' ? .22 : .8), fov: v.fov, follow: v.follow || 0 }); goal.tgt.set(...v.tgt);
  tween = snap ? 1 : 0; if (snap) { Object.assign(cam, { az: goal.az, pol: goal.pol, dist: goal.dist, fov: goal.fov, follow: goal.follow }); cam.tgt.copy(goal.tgt); st.dive = st.diveTo; }
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', b.dataset.view === k));
}

async function loadSky(k) {
  if (skyTex[k]) return skyTex[k];
  const res = await fetch(LIGHT[k].file); if (!res.ok) throw new Error('sky'); const total = +res.headers.get('content-length') || 1.2e6, rd = res.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; say(null, Math.min(1, got / total)); }
  const img = new Image(); img.src = URL.createObjectURL(new Blob(parts, { type: 'image/jpeg' })); await img.decode();
  let src = img; const mx = Math.min(renderer.capabilities.maxTextureSize, 8192); if (img.width > mx) { src = document.createElement('canvas'); src.width = mx; src.height = mx / 4; src.getContext('2d').drawImage(img, 0, 0, mx, mx / 4); }
  const t = new T.Texture(src); t.colorSpace = T.NoColorSpace; t.wrapS = T.RepeatWrapping; t.generateMipmaps = true; t.minFilter = T.LinearMipmapLinearFilter; t.needsUpdate = true; renderer.initTexture(t);
  return skyTex[k] = t;
}
async function setLight(k) {
  const L = LIGHT[k]; const tex = await loadSky(k); st.light = k;
  const el = L.el * RAD, az = L.az * RAD, sd = V3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)), h = Math.cos(el) / 1.333; // Snell
  U.uSky.value = tex; U.uSkyRot.value = L.u - L.az / 360; U.uSkyGain.value = L.gain; U.uSkySat.value = L.sat;
  U.uSunDir.value.copy(sd); U.uSunW.value.set(Math.cos(az) * h, Math.sqrt(1 - h * h), Math.sin(az) * h); U.uSunCol.value.set(...L.sun); { const m = (L.sun[0] * .21 + L.sun[1] * .72 + L.sun[2] * .07) * 1.05; U.uSunU.value.set(lerp(L.sun[0], m * .9, .75), lerp(L.sun[1], m, .75), lerp(L.sun[2], m * 1.12, .8)); } U.uSkyIrr.value.set(...L.irr); U.uTopCol.value.set(...L.top); U.uWaterCol.value.set(...L.water); U.uChopFoam.value = L.foam;
  M.sky.uniforms.uDisc.value = L.disc; M.water.uniforms.uGlit.value = L.glit; M.water.uniforms.uSSS.value = L.sss; M.water.uniforms.uHaze.value.set(...L.haze);
  M.comp.uniforms.uExpA.value = L.exp; M.comp.uniforms.uExpW.value = L.expW; M.vol.uniforms.uShaft.value = L.shaft;
  Object.assign(M.tone.uniforms, { uSat: val(L.tsat), uCon: val(L.con), uBloom: val(L.bloom) }); M.tone.uniforms.uTint.value.set(...L.tint);
  ocean.spectrum(L); for (let i = 0; i < 14; i++) ocean.update(st.t - 1.4 + i * .1, .1, L);
  document.querySelectorAll('[data-light]').forEach(b => b.setAttribute('aria-pressed', b.dataset.light === k));
}

function init() {
  renderer = new T.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' }); gl = renderer.getContext();
  renderer.autoClear = false; renderer.outputColorSpace = T.LinearSRGBColorSpace; renderer.toneMapping = T.NoToneMapping; renderer.setPixelRatio(1);
  if (!gl.getExtension('EXT_color_buffer_float') || !gl.getExtension('OES_texture_float_linear') && !gl.getExtension('OES_texture_half_float_linear')) throw new Error('This device’s graphics chip can’t draw the scene. Try a computer or a newer phone.');
  for (const k of ['uSky', 'uD0', 'uD1', 'uD2', 'uS0', 'uS1', 'uS2', 'uWake', 'uCaus', 'uNoise', 'uFoamTex', 'uShA', 'uShW', 'uPlate']) u(k, null);
  for (const k of ['uSkyRot', 'uSkyGain', 'uSkySat', 'uTime', 'uScroll', 'uSurf', 'uSubY', 'uChopFoam', 'uNear', 'uFar', 'uPx', 'uCamH']) u(k, 0);
  for (const k of ['uSunU', 'uSunDir', 'uSunCol', 'uSunW', 'uSkyIrr', 'uCam', 'uWaterCol', 'uTopCol']) u(k, V3(0, 1, 0));
  u('uSigma', V3(.052, .0125, .0092)); u('uKd', V3(.058, .0190, .0125)); u('uShAM', new T.Matrix4()); u('uShWM', new T.Matrix4()); u('uInvVP', new T.Matrix4()); u('uRes', new T.Vector2());

  // one-time textures
  const tex = (w, h, fs, ex = {}, o = {}) => { const t = rt(w, h, { type: T.UnsignedByteType, wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping, minFilter: T.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 4, ...o }); const m = shader(S.FS_VERT, fs, ex); pass(m, t); m.dispose(); return t.texture; };
  U.uNoise.value = tex(1024, 1024, S.NOISE, {}, { anisotropy: 1 }); U.uFoamTex.value = tex(2048, 2048, S.FOAM); U.uPlate.value = tex(2048, 2048, S.PLATE, {}, { anisotropy: 8 });
  const half = { type: T.HalfFloatType, wrapS: T.ClampToEdgeWrapping, wrapT: T.ClampToEdgeWrapping, minFilter: T.LinearFilter, generateMipmaps: false };
  U.uWake.value = tex(1080, 540, S.WAKE2, { uA: val(tex(1080, 540, S.WAKE, { uU: val(st.speed) }, half)) }, half);

  ocean = new Ocean();
  M.sky = shader(S.FS_VERT, S.SKY_F, { uDisc: val(0) });
  M.sub = shader(S.SUB_V, S.SUB_F, { uMir: val(1) }, { side: T.FrontSide, depthTest: true, depthWrite: true });
  M.depth = shader(S.SUB_V, S.DEPTH_F, { uMir: val(1) }, { side: T.DoubleSide, depthTest: true, depthWrite: true });
  M.water = shader(S.WATER_V, S.WATER_F, { uYaw: val(0), uHalf: val(1), uRings: val(1), uSpokes: val(1), uR0: val(0), uOpaque: val(null), uOpaqueZ: val(null), uRefl: val(null), uGlit: val(1), uReflK: val(1), uSSS: val(1), uHaze: val(V3(1, 1, 1)) }, { side: T.DoubleSide, depthTest: true, depthWrite: true });
  M.copy = shader(S.FS_VERT, S.COPY_F, { uA: val(null), uZ: val(null) }, { depthTest: true, depthWrite: true, depthFunc: T.AlwaysDepth });
  M.caus = shader(S.CAUS_V, S.CAUS_F, { uDepth: val(6.5), uTexel: val(61 / 768) }, { blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, side: T.DoubleSide, transparent: true });
  M.probe = shader(S.FS_VERT, S.PROBE, { uPts: val([new T.Vector4(), new T.Vector4()]) });
  M.vol = shader(S.FS_VERT, S.VOL_F, { uZ: val(null), uCheck: val(0), uSteps: val(28), uShaft: val(.8) });
  M.vblur = shader(S.FS_VERT, S.VBLUR_F, { uA: val(null), uPx: val(new T.Vector2()) });
  M.comp = shader(S.FS_VERT, S.COMP_F, { uScene: val(null), uZ: val(null), uVol: val(null), uCheck: val(0), uH0: val(0), uExpA: val(1), uExpW: val(1), uVolPx: val(new T.Vector2()) });
  M.down = shader(S.FS_VERT, S.DOWN_F, { uA: val(null), uPx: val(new T.Vector2()), uFirst: val(0) });
  M.up = shader(S.FS_VERT, S.UP_F, { uA: val(null), uPx: val(new T.Vector2()), uK: val(1) }, { blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, transparent: true });
  M.tone = shader(S.FS_VERT, S.TONE_F, { uA: val(null), uB: val(null), uBloom: val(.04), uSat: val(1), uCon: val(1), uFade: val(TEST ? 1 : 0), uTint: val(V3(1, 1, 1)) });
  M.fxaa = shader(S.FS_VERT, S.FXAA_F, { uA: val(null), uPx: val(new T.Vector2()) });
  M.out = shader(S.FS_VERT, S.OUT_F, { uA: val(null), uPx: val(new T.Vector2()), uSharp: val(.3) });
  M.snow = shader(S.SNOW_V, S.SNOW_F, { uBox: val(46) }, { depthTest: true, transparent: true, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor });
  M.spray = shader(S.SPRAY_V, S.SPRAY_F, {}, { depthTest: true, transparent: true, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor });

  // boat
  boatScene = new T.Scene(); boat = new T.Group(); const hull = new T.Mesh(buildBoat(), M.sub), prop = new T.Mesh(buildProp(), M.sub); boat.add(hull, prop); boat.prop = prop; hull.frustumCulled = prop.frustumCulled = false; boatScene.add(boat);
  // sea surface: a fan of rings that always sits in front of the camera
  const RG = 760, SP = 400, pos = new Float32Array((RG + 1) * (SP + 1) * 3), ix = new Uint32Array(RG * SP * 6); let k = 0;
  for (let j = 0; j <= RG; j++) for (let i = 0; i <= SP; i++) { pos[k++] = i / SP; pos[k++] = j / RG; pos[k++] = 0; } k = 0;
  for (let j = 0; j < RG; j++) for (let i = 0; i < SP; i++) { const a = j * (SP + 1) + i, b = a + 1, c = a + SP + 1, d = c + 1; ix[k++] = a; ix[k++] = b; ix[k++] = c; ix[k++] = b; ix[k++] = d; ix[k++] = c; }
  const wg = new T.BufferGeometry(); wg.setAttribute('position', new T.BufferAttribute(pos, 3)); wg.setIndex(new T.BufferAttribute(ix, 1)); M.water.uniforms.uRings.value = RG; M.water.uniforms.uSpokes.value = SP;
  const wm = new T.Mesh(wg, M.water); wm.frustumCulled = false; waterScene = new T.Scene(); waterScene.add(wm);
  // caustic sheet
  const cg = new T.PlaneGeometry(1, 1, 320, 320); cg.translate(.5, .5, 0); const cm = new T.Mesh(cg, M.caus); cm.frustumCulled = false; M.causScene = new T.Scene(); M.causScene.add(cm);
  RT.caus = rt(768, 768, { wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping, minFilter: T.LinearMipmapLinearFilter, generateMipmaps: true }); U.uCaus.value = RT.caus.texture;
  // particles
  const pts = (n, m, seed) => { const r = () => Math.random(), g = new T.BufferGeometry(), a = new Float32Array(n * (seed ? 4 : 3)); for (let i = 0; i < a.length; i++) a[i] = r(); g.setAttribute('position', new T.BufferAttribute(a, seed ? 4 : 3)); if (seed) g.setAttribute('seed', new T.BufferAttribute(a.slice().reverse(), 4)); const p = new T.Points(g, m); p.frustumCulled = false; const s = new T.Scene(); s.add(p); return s; };
  snowScene = pts(9000, M.snow); sprayScene = pts(5200, M.spray, true);
  // shadows
  shCam = new T.OrthographicCamera(-1, 1, 1, -1, 1, 400);
  for (const s of ['A', 'W']) { const t = rt(4096, 1024, { depthBuffer: true, type: T.UnsignedByteType, minFilter: T.NearestFilter, magFilter: T.NearestFilter, depthTexture: new T.DepthTexture(4096, 1024, T.UnsignedIntType) }); RT['sh' + s] = t; U['uSh' + s].value = t.depthTexture; }
  RT.probe = new T.WebGLRenderTarget(4, 1, { type: T.FloatType, minFilter: T.NearestFilter, magFilter: T.NearestFilter, depthBuffer: false });
}

function resize() {
  const pr = TEST ? 1 : Math.min(devicePixelRatio || 1, 2), sw = Math.max(2, Math.round(innerWidth * pr)), sh = Math.max(2, Math.round(innerHeight * pr)); if (canvas.width !== sw || canvas.height !== sh) renderer.setSize(sw, sh, false);
  const w = Math.max(2, Math.round(innerWidth * scale)), h = Math.max(2, Math.round(innerHeight * scale)); if (w === W && h === H && RT.op) return; W = w; H = h;
  M.out.uniforms.uSharp.value = clamp(.22 + .38 * (pr / scale - 1), .22, .6);
  for (const k of ['op', 'wa', 'refl', 'vol', 'vol2', 'comp', 'ldr', 'ldr2']) if (RT[k]) { RT[k].depthTexture?.dispose(); RT[k].dispose(); } RT.bl?.forEach(b => b.dispose());
  RT.op = rt(W, H, { depthBuffer: true, samples: lite ? 2 : 4, depthTexture: new T.DepthTexture(W, H, T.UnsignedIntType) });
  RT.wa = rt(W, H, { depthBuffer: true, depthTexture: new T.DepthTexture(W, H, T.UnsignedIntType) });
  RT.refl = rt(W >> 1, H >> 1, { depthBuffer: true, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter });
  RT.vol = rt(W >> 1, H >> 1); RT.vol2 = rt(W >> 1, H >> 1); RT.comp = rt(W, H); RT.ldr = rt(W, H, { type: T.UnsignedByteType }); RT.ldr2 = rt(W, H, { type: T.UnsignedByteType }); RT.bl = []; let a = W >> 1, b = H >> 1; for (let i = 0; i < 7 && Math.min(a, b) > 4; i++) { RT.bl.push(rt(a, b)); a >>= 1; b >>= 1; }
  U.uRes.value.set(W, H); camera.aspect = W / H;
}

const tmp = new T.Matrix4(), bias = new T.Matrix4().set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1);
function shadowPass(dir, target, mat) {
  const c = V3(1, st.y + 1.5, 0); shCam.position.copy(c).addScaledVector(dir, 200); shCam.up.set(0, 1, 0); shCam.lookAt(c); shCam.updateMatrixWorld(); let mx = 0, my = 0; const v = V3(0, 0, 0);
  for (const x of [-56, 56]) for (const y of [-9, 16]) for (const z of [-8.5, 8.5]) { v.set(x, st.y + y, z).applyMatrix4(shCam.matrixWorldInverse); mx = Math.max(mx, Math.abs(v.x)); my = Math.max(my, Math.abs(v.y)); }
  Object.assign(shCam, { left: -mx - 1, right: mx + 1, bottom: -my - 1, top: my + 1, near: 60, far: 340 }); shCam.updateProjectionMatrix();
  mat.multiplyMatrices(shCam.projectionMatrix, shCam.matrixWorldInverse).premultiply(bias);
  boatScene.overrideMaterial = M.depth; renderer.setRenderTarget(target); renderer.clear(); renderer.render(boatScene, shCam); boatScene.overrideMaterial = null;
}

const ease = x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
function moveCamera(dt) {
  if (tween < 1) { tween = Math.min(1, tween + dt / 4.2); const e = ease(tween); for (const k of ['az', 'pol', 'dist', 'fov', 'follow']) cam[k] = lerp(from[k], goal[k], e); cam.tgt.lerpVectors(from.tgt, goal.tgt, e); }
  else { const e = 1 - Math.exp(-dt * 22); for (const k of ['az', 'pol', 'dist', 'fov']) cam[k] += (goal[k] - cam[k]) * e; cam.follow = goal.follow; cam.tgt.lerp(goal.tgt, e); }
  const drift = still ? 0 : 1, az = (cam.az + Math.sin(st.t * .045) * 2.2 * drift) * RAD, pol = cam.pol * RAD, d = cam.dist;
  camera.position.set(cam.tgt.x + Math.cos(az) * Math.cos(pol) * d, cam.tgt.y + Math.sin(pol) * d, cam.tgt.z + Math.sin(az) * Math.cos(pol) * d);
  cam.fy += (st.h[0] - cam.fy) * (1 - Math.exp(-dt * 7)); camera.position.y += cam.follow * (cam.fy + .05);
  // keep clear of the hull
  const p = camera.position, ax = clamp(p.x, -50, 50), q = V3(p.x - ax, p.y - st.y, p.z), l = q.length(), mn = R + 4; if (l < mn) { q.multiplyScalar(mn / Math.max(l, .01)); p.set(ax + q.x, st.y + q.y, q.z); }
  camera.up.set(Math.sin(st.t * .31) * .006 * drift, 1, 0); camera.fov = cam.fov; camera.near = 1; camera.far = 60000; camera.updateProjectionMatrix(); camera.lookAt(cam.tgt.x, cam.tgt.y + cam.follow * cam.fy * .6, cam.tgt.z); camera.updateMatrixWorld();
}

function frame(dt) {
  const L = LIGHT[st.light]; st.t += dt;
  const dv = st.diveTo - st.dive; st.dive += Math.sign(dv) * Math.min(Math.abs(dv), dt / 7.5); const e = st.dive * st.dive * (3 - 2 * st.dive); st.y = lerp(Y_UP, Y_DOWN, e);
  const surf = 1 - clamp((Y_UP - st.y) / 8, 0, 1), sp = lerp(st.speed, 3.2, e); st.scroll = (st.scroll + sp * dt) % (341 * 61 * 11);
  U.uTime.value = st.t; U.uScroll.value = st.scroll; U.uSurf.value = surf; U.uNear.value = 1; U.uFar.value = 60000;
  // the boat answers the longer waves
  const k = 1 - Math.exp(-dt * .55), damp = Math.exp((st.y - Y_UP) * .12); st.heave += ((st.h[1] + st.h[2] + st.h[3]) / 3 * .35 - st.heave) * k; st.pitch += ((st.h[1] - st.h[3]) / 80 * .30 - st.pitch) * k;
  st.roll = Math.sin(st.t * .52) * .012 + Math.sin(st.t * .33 + 1) * .008; const by = st.y + st.heave * damp; U.uSubY.value = by;
  boat.position.y = by; boat.rotation.set(st.roll * damp, 0, st.pitch * damp + (st.diveTo > st.dive ? -1 : st.diveTo < st.dive ? 1 : 0) * Math.sin(Math.PI * st.dive) * .07); boat.prop.rotation.x = -st.t * 3.4; boat.updateMatrixWorld(true);
  moveCamera(dt); U.uCam.value.copy(camera.position);
  ocean.update(st.t, dt, L);
  if (TEST || !probeBusy) pass(M.probe, RT.probe); { const p = M.probe.uniforms.uPts.value; p[0].set(camera.position.x, camera.position.z, 40, 0); p[1].set(0, 0, -40, 0); }
  if (TEST) { const b = new Float32Array(16); renderer.readRenderTargetPixels(RT.probe, 0, 0, 4, 1, b); st.h = [b[0], b[4], b[8], b[12]]; }
  else if (!probeBusy) { probeBusy = true; const b = new Float32Array(16); renderer.readRenderTargetPixelsAsync(RT.probe, 0, 0, 4, 1, b).then(() => { st.h = [b[0], b[4], b[8], b[12]].map(x => Number.isFinite(x) ? clamp(x, -8, 8) : 0); }).catch(() => {}).finally(() => probeBusy = false); }
  const camH = camera.position.y - st.h[0], wet = camH < 2.2, air = camH > -2.2;
  U.uCamH.value = camH; renderer.setClearColor(0, 0);
  const every = (n, o) => TEST || fc < 8 || fc % n === o; fc++;
  if (every(wet ? 2 : 6, 0)) { renderer.setRenderTarget(RT.caus); renderer.clear(); renderer.render(M.causScene, qCam); }
  if (air && every(2, 1)) shadowPass(U.uSunDir.value, RT.shA, U.uShAM.value);
  if (every(wet ? 2 : 6, wet ? 0 : 3)) shadowPass(U.uSunW.value, RT.shW, U.uShWM.value);
  const vp = tmp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); U.uInvVP.value.copy(vp).invert(); U.uPx.value = H / (2 * Math.tan(camera.fov * RAD / 2));
  // reflection of the boat
  renderer.setRenderTarget(RT.refl); renderer.clear(); if (air && surf > 0) { M.sub.uniforms.uMir.value = -1; boatSide(T.BackSide); renderer.render(boatScene, camera); boatSide(T.FrontSide); M.sub.uniforms.uMir.value = 1; }
  // boat and sky
  renderer.setRenderTarget(RT.op); renderer.clear(); pass(M.sky, RT.op); renderer.render(boatScene, camera);
  // sea
  M.copy.uniforms.uA.value = RT.op.texture; M.copy.uniforms.uZ.value = RT.op.depthTexture; renderer.setRenderTarget(RT.wa); renderer.clear(); pass(M.copy, RT.wa);
  { const f = camera.getWorldDirection(V3(0, 0, 0)), cp = Math.hypot(f.x, f.z), sn = Math.abs(f.y), tv = Math.tan(camera.fov * RAD / 2), den = cp - sn * tv; const w = M.water.uniforms; w.uYaw.value = Math.atan2(f.z, f.x); w.uHalf.value = den <= .05 ? Math.PI : Math.min(Math.PI, Math.atan2(tv * camera.aspect, den) + .12); w.uReflK.value = 8 / tv; { const down = Math.asin(clamp(camH > 0 ? -f.y : f.y, -1, 1)) + Math.atan(tv), hh = Math.abs(camH) - 2.5; w.uR0.value = hh > 0 && down > 0 && down < 1.5 ? clamp(hh / Math.tan(down) * .8 - 5, 0, 600) : 0; } w.uOpaque.value = RT.op.texture; w.uOpaqueZ.value = RT.op.depthTexture; w.uRefl.value = RT.refl.texture; }
  renderer.render(waterScene, camera); if (surf > .2 && air) renderer.render(sprayScene, camera); if (wet) renderer.render(snowScene, camera);
  if (wet) { M.vol.uniforms.uCheck.value = Math.abs(camH) < 2.2 ? 1 : 0; M.vol.uniforms.uSteps.value = lite ? 20 : 28; M.vol.uniforms.uZ.value = RT.wa.depthTexture; pass(M.vol, RT.vol); const b = M.vblur.uniforms; b.uA.value = RT.vol.texture; b.uPx.value.set(2 / W, 0); pass(M.vblur, RT.vol2); b.uA.value = RT.vol2.texture; b.uPx.value.set(0, 2 / H); pass(M.vblur, RT.vol); }
  const c = M.comp.uniforms; c.uScene.value = RT.wa.texture; c.uZ.value = RT.wa.depthTexture; c.uVol.value = RT.vol.texture; c.uVolPx.value.set(2 / W, 2 / H); c.uH0.value = st.h[0]; c.uCheck.value = Math.abs(camH) < 2.2 ? 1 : 0; const ew = L.expW; c.uExpW.value = ew * lerp(.85, 1.25, clamp(-camH / 30, 0, 1)); if (camH >= 2.2) c.uCheck.value = 0; else if (camH <= -2.2) c.uCheck.value = 0;
  pass(M.comp, RT.comp);
  let src = RT.comp; RT.bl.forEach((b, i) => { M.down.uniforms.uA.value = src.texture; M.down.uniforms.uPx.value.set(1 / src.width, 1 / src.height); M.down.uniforms.uFirst.value = i ? 0 : 1; pass(M.down, b); src = b; });
  for (let i = RT.bl.length - 1; i > 0; i--) { M.up.uniforms.uA.value = RT.bl[i].texture; M.up.uniforms.uPx.value.set(1 / RT.bl[i].width, 1 / RT.bl[i].height); M.up.uniforms.uK.value = .85; pass(M.up, RT.bl[i - 1]); }
  M.tone.uniforms.uA.value = RT.comp.texture; M.tone.uniforms.uB.value = RT.bl[0].texture; pass(M.tone, RT.ldr);
  M.fxaa.uniforms.uA.value = RT.ldr.texture; M.fxaa.uniforms.uPx.value.set(1 / W, 1 / H); pass(M.fxaa, RT.ldr2); M.out.uniforms.uA.value = RT.ldr2.texture; M.out.uniforms.uPx.value.set(1 / W, 1 / H); pass(M.out, null);
}

/* ---------- controls ---------- */
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
function controls() {
  const ptr = new Map(); let pinch = 0;
  const grab = () => { if (tween < 1) { tween = 1; Object.assign(goal, { az: cam.az, pol: cam.pol, dist: cam.dist, fov: cam.fov, follow: goal.follow }); goal.tgt.copy(cam.tgt); } };
  const turn = (dx, dy) => { grab(); goal.az += dx; if (goal.follow && Math.abs(dy) > .02) { goal.follow = 0; goal.tgt.y += cam.fy; cam.tgt.y += cam.fy; } goal.pol = clamp(goal.pol + dy, -70, 78); };
  const zoom = f => { grab(); goal.dist = clamp(goal.dist * f, 16, 420); };
  canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); ptr.set(e.pointerId, [e.clientX, e.clientY]); wake(); });
  canvas.addEventListener('pointermove', e => { wake(); const p = ptr.get(e.pointerId); if (!p) return; const dx = e.clientX - p[0], dy = e.clientY - p[1]; ptr.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptr.size === 1) turn(dx * .16 * cam.fov / 36, dy * .13 * cam.fov / 36); else { const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom(pinch / d); pinch = d; } });
  const up = e => { ptr.delete(e.pointerId); pinch = 0; }; canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(clamp(e.deltaY, -120, 120) * .0011)); wake(); }, { passive: false });
  canvas.addEventListener('keydown', e => { const k = { ArrowLeft: [-4, 0], ArrowRight: [4, 0], ArrowUp: [0, 3], ArrowDown: [0, -3] }[e.key]; if (k) { turn(...k); e.preventDefault(); } if (e.key === '+' || e.key === '=') zoom(.9); if (e.key === '-') zoom(1.1); wake(); });
  document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => setView(b.dataset.view));
  document.querySelectorAll('[data-light]').forEach(b => b.onclick = async () => { if (b.dataset.light === st.light) return; fadeTo = 0; await new Promise(r => setTimeout(r, 420)); try { await setLight(b.dataset.light); } catch { } fadeTo = 1; });
  $('#full').onclick = () => { (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())?.catch?.(() => {}); };
  addEventListener('resize', () => { resize(); });
  addEventListener('focusin', wake);
}
let fadeTo = 1, fade = 0; const wake = () => { idle = 0; document.body.classList.remove('quiet'); };

// Keeps motion smooth: reads the graphics chip's own timing and picks the sharpest scene size that leaves headroom.
const gov = { q: null, ext: null, ms: [], wait: 12, cap: 9, frame: [] };
const med = a => a.slice().sort((x, y) => x - y)[a.length >> 1];
function timed(fn) {
  if (gov.ext === null) gov.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') || false;
  if (!gov.ext) return fn();
  if (gov.q) { if (gl.getQueryParameter(gov.q, gl.QUERY_RESULT_AVAILABLE)) { if (!gl.getParameter(gov.ext.GPU_DISJOINT_EXT)) gov.ms.push(gl.getQueryParameter(gov.q, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(gov.q); gov.q = null; } return fn(); }
  gov.q = gl.createQuery(); gl.beginQuery(gov.ext.TIME_ELAPSED_EXT, gov.q); try { fn(); } finally { gl.endQuery(gov.ext.TIME_ELAPSED_EXT); }
}
function tune(ms) {
  if (ms > 500) return; if (gov.wait-- > 0) { gov.ms.length = gov.frame.length = 0; return; } gov.frame.push(ms); if (gov.frame.length < (gov.seen ? 40 : 18)) return; gov.seen = 1;
  const f = med(gov.frame), g = gov.ms.length > 5 ? med(gov.ms) : 0; gov.frame.length = gov.ms.length = 0;
  const top = Math.min(devicePixelRatio || 1, 1.5, gov.cap), old = scale; let k = 1;
  if (f > 19.5) k = clamp(Math.sqrt(14 / Math.max(g, f * .9)), .72, .93);        // missing frames: step down
  else if (g > 14) k = clamp(Math.sqrt(12 / g), .8, .96);
  else if (scale < top && (g ? g < 8.5 : f < 17.5)) k = g ? clamp(Math.sqrt(11 / Math.max(g, 1)), 1.05, g < 4 ? 2.4 : 1.3) : 1.1;
  if (k < 1 && gov.rose) gov.cap = gov.rose; gov.rose = 0;
  scale = clamp(scale * k, .5, Math.max(.5, top)); const wasLite = lite; if (scale <= .5 && k < 1 && f > 24) lite = true;
  if (Math.abs(scale - old) > .03 || lite !== wasLite) { if (scale > old) gov.rose = old; if (lite !== wasLite) W = 0; resize(); gov.wait = 20; } else scale = old;
}

async function start() {
  try { init(); } catch (e) { return fail(/graphics chip/.test(e.message) ? e.message : 'This browser can’t start 3D graphics. Turn on hardware acceleration, or open the page on another device.'); }
  scale = TEST ? 1 : clamp(Math.sqrt(1.15e6 / (innerWidth * innerHeight)), .6, Math.min(devicePixelRatio || 1, 1.25)); resize(); controls();
  try { await setLight(TEST?.light || 'golden'); say('Filling the sea', 1); await new Promise(r => setTimeout(r, 40)); } catch (e) { return fail('The sky image did not load. Reload the page to try again.'); }
  setView(TEST?.view || 'waterline', true);
  if (TEST) { window.SUB = { ocean, st, cam, goal, LIGHT, VIEW, U, M, RT, frame, setView, setLight, resize, camera, renderer }; document.body.classList.add('ready'); return; }
  await new Promise(r => setTimeout(r, 30)); frame(.016); document.body.classList.add('ready');
  let last = performance.now(), sm = 1 / 60;
  const loop = now => { requestAnimationFrame(loop); const ms = now - last; last = now; sm += (Math.min(ms / 1000, .1) - sm) * .25; const dt = Math.min(sm, .1); fade += (fadeTo - fade) * (1 - Math.exp(-dt * 5)); M.tone.uniforms.uFade.value = fade; idle += dt; if (idle > 5) document.body.classList.add('quiet'); timed(() => frame(dt)); tune(ms); };
  requestAnimationFrame(loop);
}
start();
