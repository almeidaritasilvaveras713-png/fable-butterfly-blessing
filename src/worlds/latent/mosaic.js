// The way in. World 01 ends pushed into the compound eye; this world opens on what that eye delivers.
//
// It used to be a wall of hexagonal facets. It is now a portrait made of light: tens of thousands of points, placed
// where the photograph is bright and where it has edges (eyes, brows, lips, the line of the hair), so the face reads.
// The points start scattered through the room, gather from the outline inwards as the butterfly comes in, and later
// let go from the butterfly outward, drifting off like sand, up and to one side.
//
// Interface unchanged: new Mosaic(ctx, lens), compile(camera), update(time, loosen, fade, eye, hero), dispose().
// Extra, optional: setForm(v) lets the caller drive the gathering by progress instead of by time.

import * as THREE from 'three';
import { LENS_VERT } from './lens.js';

export const WALL = { c: new THREE.Vector3(0.5, 0, -22.6), w: 44, h: 42, pitch: 0.44 };

export const PORTRAIT_SRC = `${import.meta.env?.BASE_URL ?? '/'}images/anchor.png`;
const PARTICLES = 45000; // GPU cost scales with this; 30000 is still readable on weak devices
const FIT = [0.88, 0.92]; // share of what the camera sees of the wall (opening shot) that the portrait may take (width, height)
const SAMPLE_MAX = 512; // the photo is analysed at this size (longest side)
// Where the face is, as fractions of the figure's own bounding box (found from the transparent background), and how wide
// the area is. More points are packed there so the features resolve; move it if your cut-out is framed differently.
const FACE = { x: 0.5, y: 0.27, r: 0.2 };
const FACE_BOOST = 1.5; // 0 = off
const EXPOSURE = 1.8; // brightness of the whole portrait (1 = as bright as the photo; lower it if washed out, raise it if dark)
const COLOR_GAMMA = 2.2; // the photo's colours are converted to linear light for the renderer; if the portrait looks too dark try 1.6, or 1 for 'as is'
const LENS_BLUR = 0.25; // share of the lens' depth-of-field blur applied to the portrait: 1 = all of it, 0 = none
const ASSEMBLE_RATE = 0.75; // gathering speed per second when driven by time (~1.5 s: the world opens on this)
const FORCE_CANVAS = typeof location !== 'undefined' && /[?&]mosaiccanvas/.test(location.search); // force the 2D fallback
const DEBUG = typeof location !== 'undefined' && /[?&]mosaicdebug/.test(location.search); // see the notes in update()

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function loadImage(src) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('portrait: cannot load ' + src));
    im.src = src;
  });
}

/** Separable box blur with clamped edges. */
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h), k = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let s = 0;
    for (let x = -r; x <= r; x++) s += src[o + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[o + x] = s * k;
      s += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s * k;
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/**
 * Turn the photograph into n points: where they sit (wall-local x, y, relief z) and how they look (rgb, size).
 * Density follows brightness plus edge strength, so dark features are drawn by the gaps and the outlines around them.
 */
function samplePortrait(img, rnd, n, box) {
  const sc = SAMPLE_MAX / Math.max(img.naturalWidth, img.naturalHeight);
  const w = Math.max(8, Math.round(img.naturalWidth * sc)), h = Math.max(8, Math.round(img.naturalHeight * sc));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data;
  const P = w * h, A = new Float32Array(P), L = new Float32Array(P);
  let minA = 1;
  for (let i = 0; i < P; i++) {
    A[i] = px[i * 4 + 3] / 255;
    minA = Math.min(minA, A[i]);
    L[i] = (0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2]) / 255;
  }
  // a photo with no transparency at all: knock out the backdrop colour seen in the corners
  if (minA > 0.98) {
    const cs = [0, w - 1, (h - 1) * w, P - 1].map((i) => [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]]);
    const bg = [0, 1, 2].map((c) => cs.reduce((s, v) => s + v[c], 0) / 4);
    for (let i = 0; i < P; i++) {
      const d = Math.max(Math.abs(px[i * 4] - bg[0]), Math.abs(px[i * 4 + 1] - bg[1]), Math.abs(px[i * 4 + 2] - bg[2])) / 255;
      A[i] = smooth(0.06, 0.16, d);
    }
  }
  for (let i = 0; i < P; i++) if (A[i] < 0.16) A[i] = 0;

  // local contrast (unsharp mask against an alpha-aware blur), so features stand out of flat areas like a white jumper
  const LA = new Float32Array(P);
  for (let i = 0; i < P; i++) LA[i] = L[i] * A[i];
  const r = Math.max(3, Math.round(w / 60));
  const bl = boxBlur(LA, w, h, r), ba = boxBlur(A, w, h, r);
  const Q = new Float32Array(P), EN = new Float32Array(P);
  for (let i = 0; i < P; i++) {
    const e = L[i] + 1.1 * (L[i] - bl[i] / Math.max(ba[i], 1e-3));
    EN[i] = e;
    Q[i] = Math.min(1, Math.max(0, (e - 0.04) / 0.9));
  }

  // weights: opaque + brighter + near an edge (of the luminance or of the cut-out) + near the face
  let bx0 = w, bx1 = 0, by0 = h, by1 = 0, opaque = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (A[y * w + x] > 0) { opaque++; if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
    }
  }
  const bw = Math.max(1, bx1 - bx0), bh = Math.max(1, by1 - by0), bs = Math.max(bw, bh);
  const fcx = bx0 + FACE.x * bw, fcy = by0 + FACE.y * bh;
  const face = (x, y) => {
    const dx = (x - fcx) / bs, dy = (y - fcy) / bs;
    return Math.exp(-(dx * dx + dy * dy) / (2 * FACE.r * FACE.r));
  };
  const cum = new Float64Array(P), WT = new Float32Array(P);
  let total = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let wt = 0;
      if (A[i] > 0 && x > 0 && y > 0 && x < w - 1 && y < h - 1) {
        const gx = LA[i + 1] - LA[i - 1] + (A[i + 1] - A[i - 1]) * 0.5;
        const gy = LA[i + w] - LA[i - w] + (A[i + w] - A[i - w]) * 0.5;
        const edge = Math.min(1, Math.hypot(gx, gy) * 2.0);
        wt = A[i] * (0.5 + 0.5 * Q[i]) * (1 + 1.2 * edge) * (1 + FACE_BOOST * face(x, y));
      } else if (A[i] > 0) wt = A[i] * 0.2;
      WT[i] = wt;
      total += wt;
      cum[i] = total;
    }
  }

  const s = Math.min(box[0] / w, box[1] / h); // world units per sample pixel: one scale for both axes, so no distortion
  const reach = 0.5 * Math.hypot(w * s, h * s);
  const wm = total / Math.max(1, opaque); // mean weight, to know how crowded a place is
  const spacing = Math.sqrt((opaque * s * s) / n);
  const point = 0.8 * spacing; // point radius: a little more than the spacing, so the points blend into a smooth picture
  const K = EXPOSURE / (Math.PI * 0.64 * 0.7); // keeps the sum of overlapping points equal to the photo's brightness
  const target = new Float32Array(n * 3), col = new Float32Array(n * 4);
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  for (let i = n - 1; i > 0; i--) {
    const j = (rnd() * (i + 1)) | 0;
    const t = order[i]; order[i] = order[j]; order[j] = t;
  }
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = ((i + rnd()) / n) * total; // systematic sampling: even coverage, no clumps
    while (j < P - 1 && cum[j] < t) j++;
    const x = ((j % w) + rnd() - w / 2) * s, y = (h / 2 - ((j / w) | 0) - rnd()) * s;
    const l = Q[j], k = order[i];
    const rho = WT[j] / wm; // how much denser than average the points are here
    // the photograph's own colour at this spot; local contrast (unsharp) is applied to the brightness only, so hues stay
    const ratio = Math.min(1.7, Math.max(0.55, EN[j] / Math.max(L[j], 0.03)));
    // where points are packed denser each one is dimmer: more points mean more detail, not more light
    const br = K / Math.pow(Math.max(rho, 0.25), 0.9);
    const lin = (c) => Math.pow(Math.min(1, (c / 255) * ratio), COLOR_GAMMA) * br;
    const rr = Math.min(1, (x * x + y * y) / (reach * reach));
    target[k * 3] = x;
    target[k * 3 + 1] = y;
    target[k * 3 + 2] = (l - 0.5) * 1.3 + (rnd() - 0.5) * 0.5 + 1.6 * (1 - rr); // relief: bright and central comes forward
    col[k * 4] = lin(px[j * 4]); col[k * 4 + 1] = lin(px[j * 4 + 1]); col[k * 4 + 2] = lin(px[j * 4 + 2]); col[k * 4 + 3] = 0.9 + 0.2 * rnd();
  }
  return { target, col, reach, point };
}

const VERT = /* glsl */ `
precision highp float;
attribute vec3 aTarget;   // where this point belongs in the portrait (wall-local x, y, relief z)
attribute vec4 aRnd;
attribute vec4 aCol;      // rgb (already weighted by the photo's brightness), size factor
uniform float uLoosen, uTime, uFade, uForm, uReach, uPoint, uBlur;
uniform vec3 uWall;       // centre of the wall
uniform vec4 uDim;        // width, height, pitch, how domed it is
uniform vec2 uOrigin;     // where the letting-go starts from
${LENS_VERT}
varying vec2 vMoLocal;      // across the point, in radii
varying vec4 vMoCol;        // rgb, light
varying float vMoSoft;      // edge softness in radii

void main(){
  vec2 hp = aTarget.xy;
  vec3 home = vec3(hp, aTarget.z - uDim.w * dot(hp, hp));

  // ---- gathering: from the outline inwards, spiralling in from a scatter through the room
  float rn = clamp(length(hp) / max(uReach, 1.0), 0.0, 1.0);
  float dA = 0.34 * (1.0 - rn) + 0.26 * aRnd.x;
  float ta = clamp((uForm - dA) / 0.5, 0.0, 1.0);
  float ea = 1.0 - pow(1.0 - ta, 3.0);
  vec3 sc = vec3((aRnd.y - 0.5) * 56.0, (aRnd.z - 0.5) * 46.0, mix(-26.0, 10.0, aRnd.w));
  sc += vec3(sin(uTime * 0.11 + aRnd.x * 40.0), cos(uTime * 0.09 + aRnd.y * 40.0), sin(uTime * 0.07 + aRnd.z * 40.0)) * 1.6;
  vec3 rel = mix(sc, home, ea);
  float sw = (1.0 - ea) * (1.0 - ea) * (aRnd.x - 0.5) * 2.2;
  rel.xy = mat2(cos(sw), sin(sw), -sin(sw), cos(sw)) * rel.xy;

  // ---- letting go: a ragged front running out from the butterfly; the points drift like sand, outward and up
  float dist = length(hp - uOrigin);
  float delay = 0.62 * clamp(dist / 24.0, 0.0, 1.0) + 0.22 * aRnd.x;
  float t = clamp((uLoosen - delay) / 0.5, 0.0, 1.0);
  float e = t * t * (3.0 - 2.0 * t);
  vec2 away = normalize(hp + vec2(1e-3, 1e-3));
  vec3 drift = vec3(away * (3.0 + 14.0 * aRnd.y) + vec2(4.0, 10.0) * (0.4 + aRnd.z), (aRnd.w - 0.5) * 18.0) * pow(e, 1.5);
  vec3 q = home * 0.13 + uTime * 0.03;
  vec3 curl = vec3(sin(q.y * 3.1 + aRnd.x * 6.0) + sin(q.z * 2.3), sin(q.z * 2.7 + aRnd.y * 6.0) + sin(q.x * 3.3), sin(q.x * 2.9 + aRnd.z * 6.0)) * (1.1 * e);
  vec3 idle = vec3(sin(uTime * 0.6 + aRnd.x * 6.28), cos(uTime * 0.5 + aRnd.y * 6.28), sin(uTime * 0.7 + aRnd.z * 6.28)) * 0.05 * ea;
  vec3 c = uWall + rel + drift + curl + idle;

  float R0 = uPoint * aCol.w;
  float Rh = R0 * mix(1.0, 0.55, smoothstep(0.2, 1.0, t)) * mix(1.25, 1.0, ea);

  vec4 mvc = viewMatrix * vec4(c, 1.0);
  float d = -mvc.z;
  lensHide();
  vMoLocal = vec2(0.0); vMoCol = vec4(0.0); vMoSoft = 0.02;
  if (d < 0.25 || uFade <= 0.0) return;
  float cocW = min(lensCoc(d), 46.0 * uPx) * uBlur * d / uFocalPx;       // blur, in world units at this depth
  float aaW = 0.75 * d / uFocalPx;
  float soft = max(cocW, aaW);
  float ext = Rh * 1.3 + soft * 1.6;
  vec3 rightV = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 upV = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 wp = c + (rightV * position.x + upV * position.y) * ext;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  gl_PointSize = 1.0;
  vMoLocal = position.xy * ext / Rh;

  // a faint shimmer: stronger while the points are still loose, almost still once they have gathered
  float tw = 1.0 + mix(0.3, 0.07, ea) * sin(uTime * (1.3 + 2.2 * aRnd.x) + aRnd.y * 6.2831);
  float blur = soft / Rh;
  float gather = R0 / Rh;                                          // a point that shrinks keeps its light
  float life = 1.0 - 0.5 * smoothstep(0.55, 1.0, t);
  vMoCol = vec4(aCol.rgb, uFade * mix(0.7, 1.0, ea) * life * tw * gather / (1.0 + 1.3 * blur * blur));
  vMoSoft = max(soft / Rh, 0.02);
}`;

const FRAG = /* glsl */ `
precision highp float;
uniform float uGain;
varying vec2 vMoLocal;
varying vec4 vMoCol;
varying float vMoSoft;
void main(){
  float hd = length(vMoLocal);
  // a disc; far out of focus it is the lens' disc that shows, with a soft rim
  float a = 1.0 - smoothstep(max(1.0 - vMoSoft, 0.0), 1.0 + vMoSoft, hd);
  if (a <= 0.002) discard;
  a *= mix(1.0, exp(-hd * hd * 2.0), 0.6);
  gl_FragColor = vec4(vMoCol.rgb * (a * vMoCol.a * uGain), 1.0);
}`;

export class Mosaic {
  constructor(ctx, lens) {
    this.ctx = ctx;
    const rnd = ctx.rng(606);
    const { w, h } = WALL;
    const n = PARTICLES;
    const target = new Float32Array(n * 3);
    const rand = new Float32Array(n * 4);
    const col = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      // a placeholder glow, shown only if the portrait can't be loaded
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 12;
      target[i * 3] = Math.cos(a) * r * 0.8;
      target[i * 3 + 1] = Math.sin(a) * r;
      target[i * 3 + 2] = (rnd() - 0.5) * 0.6;
      for (let c = 0; c < 4; c++) rand[i * 4 + c] = rnd();
      col[i * 4] = 0.25; col[i * 4 + 1] = 0.35; col[i * 4 + 2] = 0.9; col[i * 4 + 3] = 0.9;
    }
    const geo = (this.geometry = ctx.track(new THREE.InstancedBufferGeometry()));
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.setAttribute('aTarget', new THREE.InstancedBufferAttribute(target, 3));
    geo.setAttribute('aRnd', new THREE.InstancedBufferAttribute(rand, 4));
    geo.setAttribute('aCol', new THREE.InstancedBufferAttribute(col, 4));
    geo.instanceCount = n;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.count = n;

    this.uniforms = {
      ...lens,
      uLoosen: { value: 0 },
      uTime: { value: 0 },
      uFade: { value: 1 },
      uForm: { value: 0 },
      uReach: { value: 24 },
      uGain: { value: 1.0 },
      uPoint: { value: 0.08 }, // point radius in world units, set from the portrait's real point spacing
      uBlur: { value: LENS_BLUR },
      uWall: { value: WALL.c.clone() },
      uDim: { value: new THREE.Vector4(w, h, WALL.pitch, 0.0035) },
      uPupil: { value: new THREE.Vector3(-4, -1.8, 5.6) }, // kept for callers; no longer drawn
      uOrigin: { value: new THREE.Vector2(-4, -1.8) },
      uKey: { value: new THREE.Vector3(0.62, 0.5, 1.0) }, // kept for callers; unused
    };
    this.material = ctx.track(
      new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: this.uniforms,
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        side: THREE.DoubleSide,
      }),
    );
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this._n = 0; this._vis = 0; this._drawn = false; this._shaderError = false; this.fb = null; this.camera = null;
    this.mesh.onBeforeRender = () => { this._drawn = true; }; // proof that the renderer really draws this mesh
    const rd = ctx.renderer.debug, prev = rd.onShaderError;
    rd.onShaderError = (gl, program, vs, fs) => {
      try {
        if (gl.getShaderSource(vs).includes('aTarget')) {
          this._shaderError = true;
          console.error('[mosaic] shader failed to compile:\n' + (gl.getShaderInfoLog(vs) || '') + (gl.getShaderInfoLog(fs) || '') + (gl.getProgramInfoLog(program) || ''));
        }
      } catch (e) { /* ignore */ }
      if (typeof prev === 'function') prev(gl, program, vs, fs);
    };
    this.baked = false;
    this.ready = false; // hidden until the portrait is in (or has failed)
    this.form = 0; // 0 scattered … ~1.1 gathered
    this.manual = false;
    this._t = null;
    // start fetching now, in parallel with the rest of the world's set-up
    this._img = loadImage(PORTRAIT_SRC).catch((err) => {
      console.warn('[mosaic] portrait unavailable, using a placeholder glow:', err);
      return null;
    });
  }

  async compile(camera) {
    this.camera = camera;
    // frame the portrait in what the camera actually sees of the wall in the opening shot (the wall is much bigger
    // than the view), centred where the camera is looking
    const ce = camera.matrixWorld.elements, cp = camera.position;
    const fx = -ce[8], fy = -ce[9], fz = -ce[10];
    const dist = Math.max(2, (WALL.c.x - cp.x) * fx + (WALL.c.y - cp.y) * fy + (WALL.c.z - cp.z) * fz);
    let vh = 2 * dist * Math.tan((camera.fov * Math.PI) / 360), vw = vh * camera.aspect;
    if (!isFinite(vh) || !isFinite(vw)) { vh = WALL.h; vw = WALL.w; }
    const box = [Math.min(FIT[0] * WALL.w, FIT[0] * vw), Math.min(FIT[1] * WALL.h, FIT[1] * vh)];
    let ax = WALL.c.x, ay = WALL.c.y;
    if (Math.abs(fz) > 0.05) {
      const k = (WALL.c.z - cp.z) / fz;
      ax = cp.x + fx * k; ay = cp.y + fy * k;
    }
    if (isFinite(ax) && isFinite(ay)) {
      const lx = Math.max(0, WALL.w / 2 - box[0] / 2), ly = Math.max(0, WALL.h / 2 - box[1] / 2);
      ax = WALL.c.x + Math.min(lx, Math.max(-lx, ax - WALL.c.x));
      ay = WALL.c.y + Math.min(ly, Math.max(-ly, ay - WALL.c.y));
    } else { ax = WALL.c.x; ay = WALL.c.y; }
    this.uniforms.uWall.value.set(ax, ay, WALL.c.z);
    console.info('[mosaic] framing', { distance: +dist.toFixed(1), visible: [+vw.toFixed(1), +vh.toFixed(1)], portrait: box.map((v) => +v.toFixed(1)), centre: [+ax.toFixed(1), +ay.toFixed(1)] });
    const img = await this._img;
    if (img) {
      try {
        const d = samplePortrait(img, this.ctx.rng(707), this.count, box);
        const g = this.geometry.attributes;
        g.aTarget.array.set(d.target); g.aTarget.needsUpdate = true;
        g.aCol.array.set(d.col); g.aCol.needsUpdate = true;
        this.uniforms.uReach.value = d.reach;
        this.uniforms.uPoint.value = d.point;
      } catch (err) {
        console.warn('[mosaic] could not read the portrait, using a placeholder glow:', err);
      }
    }
    this.ready = true;
    console.info('[mosaic] ready', { portrait: !!img, particles: this.count, reach: +this.uniforms.uReach.value.toFixed(1), point: +this.uniforms.uPoint.value.toFixed(3), src: PORTRAIT_SRC });
    await this.ctx.renderer.compileAsync(this.mesh, camera);
  }

  /** Nothing to draw any more; kept so older callers don't break. */
  bake() {
    this.baked = true;
  }

  /** Optional: drive the gathering yourself (0 scattered … 1.1 gathered), e.g. from progress. Stops the timer. */
  setForm(v) {
    this.manual = true;
    this.form = v;
  }

  /**
   * @param loosen 0 seated … 1.25 all let go      @param fade 1 … 0
   * @param eye the lens' position   @param hero the butterfly's: the letting-go starts from the wall behind it
   */
  update(time, loosen, fade, eye, hero) {
    const u = this.uniforms;
    if (DEBUG) {
      // ?mosaicdebug in the page address: ignore the timeline and show the finished portrait all the time.
      // If it shows, the drawing is fine and it is the timing (fade / loosen) that hides it; if not, see the console.
      fade = 1; loosen = 0; this.manual = true; this.form = 1.1;
      this._dbg = (this._dbg || 0) + 1;
      if (this._dbg % 120 === 1) console.info('[mosaic] debug', { ready: this.ready, visible: this.mesh.visible, inScene: !!this.mesh.parent, count: this.count, time: +time.toFixed(2) });
    }
    const dt = this._t == null ? 0 : Math.min(0.1, Math.max(0, time - this._t));
    this._t = time;
    if (!this.manual && fade > 0.001) this.form = Math.min(1.1, this.form + dt * ASSEMBLE_RATE);
    u.uForm.value = this.form;
    u.uLoosen.value = loosen;
    u.uTime.value = time;
    u.uFade.value = fade;
    const want = this.ready && fade > 0.001;
    this.mesh.visible = want && !this.fb;
    this._n++;
    if (want && !this.fb) {
      this._vis++;
      if (FORCE_CANVAS) this._fbOn('forced by ?mosaiccanvas');
      else if (this._vis > 60 && (this._shaderError || !this._drawn)) this._fbOn(this._shaderError ? 'the shader failed to compile' : 'the renderer never drew the mesh');
    }
    if (this.fb) this._fbDraw(time, loosen, fade);
    if (DEBUG && this._n % 10 === 0) {
      this._diag(['mosaic debug', 'ready: ' + this.ready, 'portrait loaded: ' + !!this._img, 'webgl mesh visible: ' + this.mesh.visible, 'renderer drew it: ' + this._drawn, 'shader error: ' + this._shaderError,
        '2D fallback: ' + (this.fb ? this.fb.reason : 'off'), 'fade ' + fade.toFixed(2) + '  loosen ' + loosen.toFixed(2) + '  form ' + this.form.toFixed(2)].join('\n'));
    }
    if (!DEBUG && this.mesh.visible && !this._seen) {
      this._seen = true;
      console.info('[mosaic] first visible frame', { fade: +fade.toFixed(3), loosen: +loosen.toFixed(3), form: +this.form.toFixed(3) });
    }
    const wz = WALL.c.z;
    const s = (wz - eye.z) / Math.min(-1e-3, hero.z - eye.z);
    const x = eye.x + (hero.x - eye.x) * s - u.uWall.value.x;
    const y = eye.y + (hero.y - eye.y) * s - u.uWall.value.y;
    u.uPupil.value.x = x;
    u.uPupil.value.y = y;
    u.uOrigin.value.set(x, y);
  }

  // ---- fallback: the same portrait drawn on a plain 2D canvas laid over the scene, used only if the WebGL points
  // can't be drawn (shader error, or the renderer never draws the mesh). Same timing, no lens blur.
  _fbOn(reason) {
    if (this.fb) return;
    console.warn('[mosaic] using the 2D fallback because ' + reason);
    const el = document.createElement('canvas');
    el.style.cssText = 'position:fixed;pointer-events:none;mix-blend-mode:screen';
    this.ctx.renderer.domElement.insertAdjacentElement('afterend', el);
    this.fb = { el, g: el.getContext('2d'), w: 0, h: 0, img: null, u32: null, reason, seen: 0 };
    this.fb.timer = setInterval(() => { if (performance.now() - this.fb.seen > 300) el.style.display = 'none'; }, 150); // world left
  }

  _fbDraw(time, loosen, fade) {
    const fb = this.fb, cam = this.camera;
    if (!cam) return;
    const r = this.ctx.renderer.domElement.getBoundingClientRect();
    const cw = Math.max(2, Math.round(r.width * 0.75)), ch = Math.max(2, Math.round(r.height * 0.75));
    if (cw !== fb.w || ch !== fb.h) {
      fb.w = cw; fb.h = ch; fb.el.width = cw; fb.el.height = ch;
      fb.img = fb.g.createImageData(cw, ch); fb.u32 = new Uint32Array(fb.img.data.buffer);
    }
    const st = fb.el.style;
    st.display = ''; st.left = r.left + 'px'; st.top = r.top + 'px'; st.width = r.width + 'px'; st.height = r.height + 'px';
    fb.seen = performance.now();
    fb.u32.fill(0xff000000);
    if (fade > 0.001) {
      const P = cam.projectionMatrix.elements, V = cam.matrixWorldInverse.elements, buf = fb.img.data;
      const A = this.geometry.attributes, T = A.aTarget.array, R = A.aRnd.array, C = A.aCol.array;
      const reach = Math.max(1, this.uniforms.uReach.value), o = this.uniforms.uOrigin.value, wl = this.uniforms.uWall.value, form = this.form;
      const focal = P[5] * ch * 0.5, gain = this.uniforms.uGain.value * 0.6 * 255;
      for (let i = 0; i < this.count; i++) {
        const i3 = i * 3, i4 = i * 4;
        const tx = T[i3], ty = T[i3 + 1], tz = T[i3 + 2] - 0.0035 * (tx * tx + ty * ty);
        const r0 = R[i4], r1 = R[i4 + 1], r2 = R[i4 + 2], r3 = R[i4 + 3];
        let ta = (form - (0.34 * (1 - Math.min(1, Math.hypot(tx, ty) / reach)) + 0.26 * r0)) / 0.5;
        ta = ta < 0 ? 0 : ta > 1 ? 1 : ta;
        const ea = 1 - Math.pow(1 - ta, 3);
        let x = tx, y = ty, z = tz;
        if (ea < 0.999) {
          const sx = (r1 - 0.5) * 56 + Math.sin(time * 0.11 + r0 * 40) * 1.6, sy = (r2 - 0.5) * 46 + Math.cos(time * 0.09 + r1 * 40) * 1.6, sz = -26 + 36 * r3 + Math.sin(time * 0.07 + r2 * 40) * 1.6;
          x = sx + (tx - sx) * ea; y = sy + (ty - sy) * ea; z = sz + (tz - sz) * ea;
          const k = (1 - ea) * (1 - ea) * (r0 - 0.5) * 2.2, cs = Math.cos(k), sn = Math.sin(k), nx = cs * x - sn * y;
          y = sn * x + cs * y; x = nx;
        }
        let t = (loosen - (0.62 * Math.min(1, Math.hypot(tx - o.x, ty - o.y) / 24) + 0.22 * r0)) / 0.5;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        let life = 1;
        if (t > 0) {
          const e = t * t * (3 - 2 * t), pe = Math.pow(e, 1.5), l = Math.hypot(tx, ty) + 1e-3, w1 = 3 + 14 * r1;
          x += ((tx / l) * w1 + 4 * (0.4 + r2)) * pe; y += ((ty / l) * w1 + 10 * (0.4 + r2)) * pe; z += (r3 - 0.5) * 18 * pe;
          life = 1 - 0.5 * smooth(0.55, 1, t);
        }
        const X = wl.x + x, Y = wl.y + y, Z = wl.z + z;
        const vx = V[0] * X + V[4] * Y + V[8] * Z + V[12], vy = V[1] * X + V[5] * Y + V[9] * Z + V[13], vz = V[2] * X + V[6] * Y + V[10] * Z + V[14];
        const d = -vz;
        if (d < 0.3) continue;
        const w = P[3] * vx + P[7] * vy + P[11] * vz + P[15];
        const px = (((P[0] * vx + P[4] * vy + P[8] * vz + P[12]) / w) * 0.5 + 0.5) * cw, py = (0.5 - ((P[1] * vx + P[5] * vy + P[9] * vz + P[13]) / w) * 0.5) * ch;
        const sz = Math.max(1, Math.min(5, Math.round((2 * this.uniforms.uPoint.value * C[i4 + 3] * focal) / d)));
        const ix = px | 0, iy = py | 0;
        if (ix < 0 || iy < 0 || ix + sz > cw || iy + sz > ch) continue;
        const tw = 1 + (0.3 - 0.23 * ea) * Math.sin(time * (1.3 + 2.2 * r0) + r1 * 6.2831);
        const a = fade * (0.7 + 0.3 * ea) * life * tw * gain;
        const kr = C[i4] * a, kg = C[i4 + 1] * a, kb = C[i4 + 2] * a;
        for (let yy = 0; yy < sz; yy++) {
          let idx = ((iy + yy) * cw + ix) * 4;
          for (let xx = 0; xx < sz; xx++, idx += 4) { buf[idx] += kr; buf[idx + 1] += kg; buf[idx + 2] += kb; }
        }
      }
    }
    fb.g.putImageData(fb.img, 0, 0);
  }

  _diag(text) {
    if (!this._dg) {
      const d = document.createElement('pre');
      d.style.cssText = 'position:fixed;left:12px;top:70px;margin:0;padding:6px 8px;background:rgba(0,0,0,.65);color:#7cfc9a;font:12px/1.4 monospace;z-index:99999;pointer-events:none';
      document.body.appendChild(d);
      this._dg = d;
    }
    this._dg.textContent = text;
  }

  dispose() {
    this._img = null; // geometry and material are released by ctx.track
    if (this.fb) { clearInterval(this.fb.timer); this.fb.el.remove(); this.fb = null; }
    if (this._dg) { this._dg.remove(); this._dg = null; }
  }
}