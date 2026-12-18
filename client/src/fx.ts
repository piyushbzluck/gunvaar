import * as THREE from 'three';
import { SMOKE as CLOUD, cloudSize, stepNade, throwNade, type Cloud, type Sim } from '../../shared/sim.ts';
import { LOW, MIN } from './materials.ts';
import { FIELD } from './soldier.ts';
import { PROP_SIZE, type PropKind } from '../../shared/map.ts';

class Particles {
  points: THREE.Points;
  private n = 0; private i = 0;
  private pos: Float32Array; private look: Float32Array; private col: Float32Array;
  private live: { vx: number; vy: number; vz: number; t: number; life: number; s0: number; s1: number; g: number; a: number }[] = [];
  constructor(private max: number, additive: boolean, height: { value: number }) {
    this.pos = new Float32Array(max * 3); this.look = new Float32Array(max * 2); this.col = new Float32Array(max * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('look', new THREE.BufferAttribute(this.look, 2)); g.setAttribute('col', new THREE.BufferAttribute(this.col, 3));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: { h: height }, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: `uniform float h; attribute vec2 look; attribute vec3 col; varying float a; varying vec3 c;
        void main(){ a = look.y; c = col; vec4 p = modelViewMatrix * vec4(position,1.); gl_Position = projectionMatrix * p; gl_PointSize = min(look.x * h * projectionMatrix[1][1] * .5 / max(.1,-p.z), 420.); }`,
      fragmentShader: `varying float a; varying vec3 c; void main(){ float d = length(gl_PointCoord - .5) * 2.; float k = smoothstep(1., .15, d) * a; if(k < .01) discard; gl_FragColor = vec4(c, k); }`,
    }));
    this.points.frustumCulled = false;
    for (let k = 0; k < max; k++) this.live.push({ vx: 0, vy: 0, vz: 0, t: 1, life: 1, s0: 0, s1: 0, g: 0, a: 0 });
  }
  add(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, color: THREE.Color, a = 1, g = 0) {
    const i = this.i; this.i = (i + 1) % this.max; this.n = Math.max(this.n, i + 1);
    this.pos.set([x, y, z], i * 3); this.col.set([color.r, color.g, color.b], i * 3);
    this.busy = Math.max(this.busy, life + 0.1);
    Object.assign(this.live[i], { vx, vy, vz, t: 0, life, s0, s1, g, a });
  }
  private busy = 0;
  update(dt: number) {
    if (this.busy <= 0) return; this.busy -= dt; // nothing in the air
    for (let i = 0; i < this.n; i++) {
      const p = this.live[i]; p.t += dt;
      const f = p.t / p.life;
      if (f >= 1) { this.look[i * 2 + 1] = 0; this.look[i * 2] = 0; continue; }
      p.vy -= p.g * dt; const k = 1 - 1.5 * dt; p.vx *= k; p.vz *= k;
      this.pos[i * 3] += p.vx * dt; this.pos[i * 3 + 1] += p.vy * dt; this.pos[i * 3 + 2] += p.vz * dt;
      this.look[i * 2] = p.s0 + (p.s1 - p.s0) * f; this.look[i * 2 + 1] = p.a * (1 - f) * Math.min(1, f * 12 + 0.3);
    }
    const a = this.points.geometry.attributes; a.position.needsUpdate = a.look.needsUpdate = a.col.needsUpdate = true;
  }
}

const C = (h: number) => new THREE.Color(h);
const FIRE = [C(0xffd27a), C(0xff8a2b), C(0xff5a1a)], SMOKE = C(0x5d5a55), DUST = C(0xa89a80), BLOOD = C(0x7a0f0c), SPARK = C(0xffc766), PUFF = C(0xb8b5ae), CHUNK = C(0x3b3226), DROP = C(0x4a0605);
const LEAF = [C(0x5f8a3a), C(0x7ea04a), C(0x4a6e2d), C(0x2e4a2a), C(0x3c5f33)], SNOWY = C(0xf2f6fb), WOOD = [C(0x8a6638), C(0x735130), C(0x98744a), C(0x5c4129)], METAL_BOX = C(0x59655e), METAL_DARK = C(0x2a2e2c), GLASS = C(0xcfe4ec), V3 = new THREE.Vector3(), V3b = new THREE.Vector3(), S2 = new THREE.Vector3();
export type Surface = 'rock' | 'metal' | 'wood' | 'glass' | 'dirt' | 'snow' | 'sand' | 'rubber' | 'cloth';
const SURF: Record<Surface, { dust: THREE.Color; chip: THREE.Color; haze: number; puff: number; chips: number; sparks: number; fling: number; size: number; hole: number; skip: boolean }> = {
  rock: { dust: C(0xb5b0a6), chip: C(0x7d7a74), haze: 0.5, puff: 6, chips: 5, sparks: 2, fling: 1, size: 0.035, hole: 1, skip: false },
  metal: { dust: C(0x8b8f93), chip: C(0x4a4d50), haze: 0.14, puff: 2, chips: 2, sparks: 9, fling: 1, size: 0.025, hole: 0.7, skip: true },
  wood: { dust: C(0xc9a679), chip: C(0xb98f55), haze: 0.4, puff: 3, chips: 9, sparks: 0, fling: 1.4, size: 0.05, hole: 1, skip: false },
  glass: { dust: C(0xdff0f4), chip: C(0xcfe9f2), haze: 0.18, puff: 1, chips: 12, sparks: 1, fling: 1.8, size: 0.03, hole: 1.2, skip: false },
  dirt: { dust: C(0x8d7a5d), chip: C(0x4d3f2d), haze: 0.5, puff: 7, chips: 5, sparks: 0, fling: 1, size: 0.035, hole: 0, skip: false },
  snow: { dust: C(0xf1f5f8), chip: C(0xe3ebf0), haze: 0.7, puff: 7, chips: 4, sparks: 0, fling: 0.7, size: 0.04, hole: 0, skip: false },
  sand: { dust: C(0xd9c08c), chip: C(0xbfa46e), haze: 0.6, puff: 9, chips: 3, sparks: 0, fling: 0.8, size: 0.03, hole: 0, skip: false },
  rubber: { dust: C(0x3a3a3a), chip: C(0x222222), haze: 0.35, puff: 3, chips: 2, sparks: 0, fling: 0.6, size: 0.04, hole: 0.8, skip: false },
  cloth: { dust: C(0xc2bcae), chip: C(0xa39d90), haze: 0.3, puff: 3, chips: 1, sparks: 0, fling: 0.5, size: 0.03, hole: 0.6, skip: false },
};
const r = (k: number) => (Math.random() - 0.5) * 2 * k;
const NONE = new THREE.Matrix4().makeScale(0, 0, 0), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, 1), UP = new THREE.Vector3(0, 1, 0), FW = new THREE.Vector3(0, 0, -1);
const canvas = (w: number, h = w) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')!] as const; };

/** Four different bursts side by side, so automatic fire never repeats the same picture. Burning gas: soft tongues of uneven length around a white core. */
function burstTexture() {
  const [c, g] = canvas(512, 128), blob = (x: number, y: number, q: number, color: string, a: number) => { const k = g.createRadialGradient(x, y, 0, x, y, q); k.addColorStop(0, `rgba(${color},${a})`); k.addColorStop(0.45, `rgba(${color},${a * 0.45})`); k.addColorStop(1, `rgba(${color},0)`); g.fillStyle = k; g.fillRect(-64, -64, 128, 128); };
  for (let v = 0; v < 4; v++) {
    g.save(); g.beginPath(); g.rect(v * 128, 0, 128, 128); g.clip(); g.translate(v * 128 + 64, 64); g.globalCompositeOperation = 'lighter';
    blob(0, 0, 62, '255,120,36', 0.3); const n = 5 + v, off = Math.random() * 6;
    for (let i = 0; i < n; i++) { const a = off + i / n * 6.28 + r(0.35), l = 20 + Math.random() * 26, bend = r(0.35); for (let k = 0; k < 9; k++) { const f = k / 8, d = 7 + f * l, w = (1 - f) * 11 + 3; blob(Math.cos(a + bend * f) * d, Math.sin(a + bend * f) * d, w, f < 0.35 ? '255,226,160' : f < 0.7 ? '255,166,70' : '255,104,28', 0.5 - f * 0.28); } }
    for (let i = 0; i < 16; i++) { const a = Math.random() * 6.28, d = 24 + Math.random() * 32; blob(Math.cos(a) * d, Math.sin(a) * d, 1.6 + Math.random() * 1.6, '255,214,140', 0.9); }
    blob(0, 0, 27, '255,240,205', 1); blob(r(3), r(3), 15, '255,255,250', 1); g.restore();
  }
  return c;
}
/** A tongue of flame seen from the side, muzzle on the left. */
function flameTexture() {
  const [c, g] = canvas(128, 64); g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 26; i++) { const x = 10 + i * 3.6, w = 13 * Math.sin(Math.min(1, i / 9) * 1.57) * (1 - i / 30), k = g.createRadialGradient(x, 32 + r(2), 0, x, 32, w + 3); k.addColorStop(0, `rgba(255,${240 - i * 5},${190 - i * 7},.5)`); k.addColorStop(1, 'rgba(255,90,10,0)'); g.fillStyle = k; g.fillRect(0, 0, 128, 64); }
  return c;
}
/** A soft, lumpy ball of smoke, lit from above. */
function puffTexture() {
  const [c, g] = canvas(128);
  for (let i = 0; i < 70; i++) { const a = Math.random() * 6.28, d = Math.sqrt(Math.random()) * 34, x = 64 + Math.cos(a) * d, y = 64 + Math.sin(a) * d, q = 12 + Math.random() * 17, s = Math.round(214 - (y - 30) * 0.75 + r(12)), k = g.createRadialGradient(x, y, 0, x, y, q); k.addColorStop(0, `rgba(${s},${s},${s},.34)`); k.addColorStop(1, `rgba(${s},${s},${s},0)`); g.fillStyle = k; g.fillRect(0, 0, 128, 128); }
  return c;
}

/** Smoke grenades: every cloud is a heap of soft balls that always face the camera. */
class Clouds {
  readonly mesh: THREE.Mesh; private each = MIN ? 10 : LOW ? 17 : 28; private max = this.each * 8;
  private at = new THREE.InstancedBufferAttribute(new Float32Array(this.max * 4), 4); private look = new THREE.InstancedBufferAttribute(new Float32Array(this.max * 3), 3); private geo = new THREE.InstancedBufferGeometry();
  readonly tint = { value: new THREE.Color(0.75, 0.76, 0.77) }; private list: { x: number; y: number; z: number; s: number; a: number; r: number; d: number; l: number }[] = []; private time = 0;
  constructor() {
    const q = new THREE.PlaneGeometry(1, 1); this.geo.setAttribute('position', q.attributes.position); this.geo.setAttribute('uv', q.attributes.uv); this.geo.setIndex(q.index); this.geo.setAttribute('at', this.at); this.geo.setAttribute('look', this.look); this.geo.instanceCount = 0;
    const map = new THREE.CanvasTexture(puffTexture());
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
      uniforms: { map: { value: map }, tint: this.tint, sun: { value: FIELD.sun } }, transparent: true, depthWrite: false,
      vertexShader: `attribute vec4 at; attribute vec3 look; uniform vec3 sun; varying vec2 u; varying vec2 k; varying vec2 q; varying vec3 l; void main() { u = uv; l = mat3(viewMatrix) * sun; vec4 p = viewMatrix * vec4(at.xyz, 1.); float c = cos(look.y), s = sin(look.y);
        q = mat2(c, s, -s, c) * position.xy; p.xy += q * at.w; k = vec2(look.x * smoothstep(.2, 2.2, -p.z), look.z); gl_Position = projectionMatrix * p; }`,
      fragmentShader: `uniform sampler2D map; uniform vec3 tint; varying vec2 u; varying vec2 k; varying vec2 q; varying vec3 l; void main() { vec4 t = texture2D(map, u); float a = min(1., t.a * 1.25) * k.x; if (a < .01) discard; 
        vec3 n = vec3(q * 2., sqrt(max(0., 1. - dot(q, q) * 4.))); float lit = dot(normalize(n), l) * .5 + .5, lump = t.r / max(t.a, .05); // each ball is lit like a ball
        gl_FragColor = vec4(tint * mix(vec3(.4, .43, .49), vec3(1.06, 1.04, 1.), lit * .72 + lump * .42 - .06) * k.y, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    })); this.mesh.frustumCulled = false; this.mesh.renderOrder = 9; this.mesh.visible = false;
  }
  update(dt: number, clouds: Cloud[], cam: THREE.Vector3) {
    this.time += dt; this.mesh.visible = clouds.length > 0; if (!clouds.length) return;
    const l = this.list; l.length = 0;
    for (const c of clouds.slice(0, 8)) {
      const R = cloudSize(c.age), fade = Math.min(1, c.age * 2.5) * Math.min(1, Math.max(0, (CLOUD.life - c.age) / CLOUD.fade));
      for (let i = 0; i < this.each; i++) {
        const f = (i + 0.5) / this.each, a = i * 2.39996 + c.id, up = 1 - f, o = Math.sqrt(Math.max(0, 1 - up * up * 0.9)) * R * 0.72, w = this.time * 0.12 + i * 1.7;
        const x = c.x + Math.cos(a) * o + Math.sin(w) * 0.3, z = c.z + Math.sin(a) * o + Math.cos(w * 0.9) * 0.3, y = c.y + 0.5 + up * R * 0.78 + Math.sin(w * 1.3) * 0.15;
        l.push({ x, y, z, s: R * (MIN ? 1.35 : 1.05) * (0.85 + ((i * 7) % 5) * 0.09), a: fade * (MIN ? 0.98 : 0.94), r: a + w * 0.35 * (i % 2 ? 1 : -1), l: 0.6 + up * 0.36 + ((i * 5) % 7) * 0.035, d: (x - cam.x) ** 2 + (y - cam.y) ** 2 + (z - cam.z) ** 2 });
      }
    }
    l.sort((p, q) => q.d - p.d); l.forEach((p, i) => { this.at.setXYZW(i, p.x, p.y, p.z, p.s); this.look.setXYZ(i, p.a, p.r, p.l); });
    this.geo.instanceCount = l.length; this.at.needsUpdate = this.look.needsUpdate = true;
  }
}

/** Flying bullets: glowing streaks that always turn their flat side to the camera, all in one draw call. */
const STREAKS = 72, STYLE = [{ v: 290, len: 7.5, w: 0.028 }, { v: 230, len: 2.6, w: 0.016 }, { v: 420, len: 16, w: 0.034 }, { v: 60, len: 2, w: 0.03 }];
class Streaks {
  readonly mesh: THREE.Mesh; private geo = new THREE.InstancedBufferGeometry(); private a = new THREE.InstancedBufferAttribute(new Float32Array(STREAKS * 3), 3); private b = new THREE.InstancedBufferAttribute(new Float32Array(STREAKS * 3), 3); private c = new THREE.InstancedBufferAttribute(new Float32Array(STREAKS * 3), 3);
  private list = Array.from({ length: STREAKS }, () => ({ from: new THREE.Vector3(), dir: new THREE.Vector3(), len: 0, t: 9, w: 0, glow: 1, air: false })); private i = 0; private on = false;
  constructor() {
    const q = new THREE.PlaneGeometry(1, 1); this.geo.setAttribute('position', q.attributes.position); this.geo.setIndex(q.index); this.geo.setAttribute('a', this.a); this.geo.setAttribute('b', this.b); this.geo.setAttribute('c', this.c); this.geo.instanceCount = 0;
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec3 a, b, c; varying vec2 u; varying vec2 k; void main() { u = vec2(position.x * 2., position.y + .5); k = c.yz; vec3 p = (viewMatrix * vec4(a, 1.)).xyz, q = (viewMatrix * vec4(b, 1.)).xyz, v = mix(p, q, u.y);
        vec3 s = cross(q - p, v); v += s / max(length(s), 1e-5) * position.x * max(c.x * 2., -v.z * .0034); gl_Position = projectionMatrix * vec4(v, 1.); }`,
      fragmentShader: `varying vec2 u; varying vec2 k; void main() { float d = 1. - abs(u.x), core = smoothstep(.55, .95, d), tail = k.y > .5 ? 1. : pow(u.y, 1.7) * smoothstep(1., .985, u.y);
        vec3 col = k.y > .5 ? vec3(.8, .82, .85) * d * d : mix(vec3(1., .42, .1) * d * d * .8, vec3(1., .93, .74) * 1.5, core * u.y); gl_FragColor = vec4(col * tail * k.x, 1.); }` }));
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 8;
  }
  add(from: THREE.Vector3, to: THREE.Vector3, w: number, glow: number, air: boolean) {
    const s = this.list[this.i = (this.i + 1) % STREAKS]; s.dir.copy(to).sub(from); s.len = s.dir.length(); if (s.len < 1) { s.t = 9; return; } s.from.copy(from); s.dir.divideScalar(s.len); s.t = 0.004; s.w = w; s.glow = glow; s.air = air; this.on = true;
  }
  update(dt: number) {
    if (!this.on) return; let n = 0;
    for (const s of this.list) {
      if (s.t > 8) continue; s.t += dt;
      if (s.air) { const f = s.t / 0.5; if (f >= 1) { s.t = 9; continue; } this.a.setXYZ(n, s.from.x, s.from.y + f * 0.05, s.from.z); this.b.setXYZ(n, s.from.x + s.dir.x * s.len, s.from.y + s.dir.y * s.len + f * 0.05, s.from.z + s.dir.z * s.len); this.c.setXYZ(n++, 0.02 + f * 0.05, (1 - f) * (1 - f) * 0.2, 1); continue; }
      const k = STYLE[s.w], head = s.t * k.v, a = Math.max(0, head - k.len), b = Math.min(s.len, head); if (a >= s.len) { s.t = 9; continue; }
      this.a.setXYZ(n, s.from.x + s.dir.x * a, s.from.y + s.dir.y * a, s.from.z + s.dir.z * a); this.b.setXYZ(n, s.from.x + s.dir.x * b, s.from.y + s.dir.y * b, s.from.z + s.dir.z * b); this.c.setXYZ(n++, k.w, s.glow, 0);
    }
    this.geo.instanceCount = n; this.mesh.visible = this.on = n > 0; this.a.needsUpdate = this.b.needsUpdate = this.c.needsUpdate = true;
  }
}

/** Pieces thrown out of something that broke: they tumble, bounce off the ground and stay where they land. */
class Chunks {
  readonly mesh: THREE.InstancedMesh; private items: { p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; axis: THREE.Vector3; spin: number; s: THREE.Vector3; floor: number; t: number; roll: boolean; live: boolean }[] = []; private n = 0; private any = false;
  constructor(geo: THREE.BufferGeometry, private max: number, mat: THREE.Material) {
    this.mesh = new THREE.InstancedMesh(geo, mat, max); this.mesh.frustumCulled = false;
    for (let i = 0; i < max; i++) { this.mesh.setMatrixAt(i, NONE); this.mesh.setColorAt(i, FIRE[0]); this.items.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), axis: new THREE.Vector3(), spin: 0, s: new THREE.Vector3(1, 1, 1), floor: 0, t: 99, roll: false, live: false }); }
  }
  /** size: x, y (the thin side, which ends up facing up) and z. roll: a wheel, which keeps rolling a while. */
  add(p: THREE.Vector3, v: THREE.Vector3, size: THREE.Vector3, color: THREE.Color, floor: number, spin = 8, roll = false) {
    const i = this.n = (this.n + 1) % this.max, c = this.items[i]; c.p.copy(p); c.v.copy(v); c.s.copy(size); c.floor = floor; c.t = 0; c.live = true; c.roll = roll;
    c.axis.set(r(1), r(1), r(1)).normalize(); c.spin = spin * (0.5 + Math.random()); c.q.setFromAxisAngle(UP, Math.random() * 6.28).multiply(Q.setFromAxisAngle(c.axis, Math.random() * 6));
    this.mesh.setColorAt(i, color); this.mesh.instanceColor!.needsUpdate = true; this.any = true;
  }
  clear() { for (let i = 0; i < this.max; i++) { this.items[i].live = false; this.mesh.setMatrixAt(i, NONE); } this.mesh.instanceMatrix.needsUpdate = true; this.any = false; }
  update(dt: number) {
    if (!this.any) return; let alive = false;
    this.items.forEach((c, i) => {
      if (!c.live) return; alive = true; c.t += dt; const half = c.s.y * 0.5;
      if (c.spin) {
        c.v.y -= 12 * dt; c.p.addScaledVector(c.v, dt); c.q.premultiply(Q.setFromAxisAngle(c.axis, c.spin * dt));
        if (c.p.y < c.floor + half) {
          c.p.y = c.floor + half;
          if (c.v.y < -1.2) { c.v.y *= -0.3; c.v.x *= 0.6; c.v.z *= 0.6; c.spin *= 0.55; }
          else { c.v.y = 0; c.spin = 0; if (!c.roll) { c.v.set(0, 0, 0); c.q.setFromEuler(new THREE.Euler(0, new THREE.Euler().setFromQuaternion(c.q, 'YXZ').y, 0)); } }
        }
      } else if (c.roll && c.v.lengthSq() > 0.02) { c.p.addScaledVector(c.v, dt); c.v.multiplyScalar(Math.max(0, 1 - dt * 1.2)); }
      const fade = c.t > 50 ? Math.max(0, 1 - (c.t - 50) / 4) : 1;
      if (fade <= 0) { c.live = false; this.mesh.setMatrixAt(i, NONE); } else this.mesh.setMatrixAt(i, M.compose(c.p, c.q, S.copy(c.s).multiplyScalar(fade)));
    });
    this.mesh.instanceMatrix.needsUpdate = true; if (!alive) this.any = false;
  }
}

const CASES = MIN ? 14 : 40, DOTS = 26;
/** Size of the flash for each gun: burst, length of the flame, lumps of smoke. */
const FLASH = [[0.3, 0.42, 1], [0.62, 0.62, 4], [0.66, 0.8, 3], [0.5, 0.5, 6]];

export class Fx {
  private height = { value: 800 };
  private glow = new Particles(700, true, this.height);
  private dust = new Particles(900, false, this.height);
  private streaks = new Streaks();
  private flash = new THREE.PointLight(0xffb45e, 0, 14, 1.6);
  private boomLight = new THREE.PointLight(0xff9a3d, 0, 45, 1.4);
  readonly smoke = new Clouds();
  constructor(private scene: THREE.Scene) {
    scene.add(this.dust.points, this.glow.points, this.smoke.mesh, this.streaks.mesh); this.extras();
    if (!LOW) scene.add(this.flash, this.boomLight); // every light is paid for on every pixel
  }
  // Muzzle flash: a burst that faces the camera and a flame along the barrel. Bullet holes and scorch marks: flat decals that get reused.
  private stars: { m: THREE.Sprite; f: THREE.Group; t: number; life: number }[] = []; private star = 0;
  private leaks = new Map<number, { p: THREE.Vector3; stage: number }>(); private fires: { p: THREE.Vector3; t: number }[] = []; private wrecks: THREE.Mesh[] = []; private wreck = 0; private lid!: THREE.Mesh; private lidV = new THREE.Vector3(); private lidT = 0;
  private holes!: THREE.InstancedMesh; private hole = 0; private burns!: THREE.InstancedMesh; private burn = 0;
  private cases!: THREE.InstancedMesh; private shells: { p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; axis: THREE.Vector3; spin: number; floor: number; t: number; big: number }[] = []; private shell = 0;
  private ring!: THREE.Mesh; private ringT = 9; private ball!: THREE.Sprite; private ballT = 9;
  private dots!: THREE.InstancedMesh; private land!: THREE.Mesh; private pieces!: Chunks; private tyres!: Chunks;
  private extras() {
    const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } as const, flame = new THREE.MeshBasicMaterial({ ...add, map: new THREE.CanvasTexture(flameTexture()), side: THREE.DoubleSide }), bursts = burstTexture();
    // The first three belong to my own gun and are drawn with it, in front of the world
    const front = (m: THREE.Material) => { m.customProgramCacheKey = () => 'front'; m.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace(/}\s*$/, 'gl_Position.z = (gl_Position.z + gl_Position.w) * .03 - gl_Position.w; }'); }; return m; }, close = front(flame.clone());
    const maps = [0, 1, 2, 3].map((i) => { const t = new THREE.CanvasTexture(bursts); t.repeat.x = 0.25; t.offset.x = i / 4; return t; });
    const side = new THREE.PlaneGeometry(1, 0.46).translate(0.46, 0, 0).rotateY(Math.PI / 2), up = side.clone().rotateZ(Math.PI / 2);
    for (let i = 0; i < 8; i++) { const m = new THREE.Sprite(new THREE.SpriteMaterial({ ...add, map: maps[i % 4], color: 0xffe6bf })), f = new THREE.Group(), fl = i < 3 ? close : flame; f.add(new THREE.Mesh(side, fl), new THREE.Mesh(up, fl)); if (i < 3) { front(m.material); for (const o of [m, ...f.children]) o.renderOrder = 10; } m.visible = f.visible = false; this.scene.add(m, f); this.stars.push({ m, f, t: 0, life: 1 }); }
    const decal = (size: number, n: number, draw: (g: CanvasRenderingContext2D) => void) => { const [c, g] = canvas(64); draw(g); const k = new THREE.InstancedMesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), n); for (let i = 0; i < n; i++) k.setMatrixAt(i, NONE); k.frustumCulled = false; this.scene.add(k); return k; };
    this.holes = decal(0.16, 90, (g) => { const k = g.createRadialGradient(32, 32, 0, 32, 32, 30); k.addColorStop(0, 'rgba(8,8,8,1)'); k.addColorStop(0.24, 'rgba(14,13,12,.95)'); k.addColorStop(0.34, 'rgba(120,115,105,.55)'); k.addColorStop(1, 'rgba(120,115,105,0)'); g.fillStyle = k; g.fillRect(0, 0, 64, 64); });
    this.burns = decal(5, 12, (g) => { const k = g.createRadialGradient(32, 32, 0, 32, 32, 31); k.addColorStop(0, 'rgba(6,5,4,.85)'); k.addColorStop(0.45, 'rgba(12,10,8,.5)'); k.addColorStop(1, 'rgba(12,10,8,0)'); g.fillStyle = k; g.fillRect(0, 0, 64, 64); });
    // A real bottle-necked case: rim, body, shoulder, open neck
    this.cases = new THREE.InstancedMesh(new THREE.LatheGeometry([[0, -0.0215], [0.0054, -0.0215], [0.0054, -0.0195], [0.0046, -0.0185], [0.0054, -0.017], [0.0051, 0.009], [0.0034, 0.0135], [0.0034, 0.0215]].map(([x, y]) => new THREE.Vector2(x, y)), MIN ? 6 : 9), new THREE.MeshLambertMaterial({ emissive: 0x2a1c06, side: THREE.DoubleSide }), CASES); this.cases.frustumCulled = false; this.scene.add(this.cases);
    for (let i = 0; i < CASES; i++) { this.cases.setMatrixAt(i, NONE); this.cases.setColorAt(i, FIRE[0]); this.shells.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), axis: new THREE.Vector3(1, 0, 0), spin: 0, floor: 0, t: 9, big: 1 }); }
    const [rc, rg] = canvas(128), k = rg.createRadialGradient(64, 64, 30, 64, 64, 63); k.addColorStop(0, 'rgba(255,220,170,0)'); k.addColorStop(0.75, 'rgba(255,214,160,.5)'); k.addColorStop(0.9, 'rgba(255,240,215,.9)'); k.addColorStop(1, 'rgba(255,220,170,0)'); rg.fillStyle = k; rg.fillRect(0, 0, 128, 128);
    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ ...add, map: new THREE.CanvasTexture(rc), side: THREE.DoubleSide })); this.ring.visible = false;
    this.ball = new THREE.Sprite(new THREE.SpriteMaterial({ ...add, map: maps[3], color: 0xffd9a0 })); this.ball.visible = false;
    this.dots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.028, 6, 5), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }), DOTS); this.dots.frustumCulled = false; this.dots.visible = false; for (let i = 0; i < DOTS; i++) this.dots.setMatrixAt(i, NONE);
    this.land = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.42, 28).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffc52e, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide })); this.land.visible = false;
    this.scene.add(this.ring, this.ball, this.dots, this.land);
    const stuff = LOW ? new THREE.MeshLambertMaterial() : new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.25 }), rubber = LOW ? new THREE.MeshLambertMaterial({ color: 0x17181a }) : new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.85 });
    this.pieces = new Chunks(new THREE.BoxGeometry(1, 1, 1), MIN ? 90 : 240, stuff); this.tyres = new Chunks(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 14).rotateZ(Math.PI / 2), 24, rubber); this.scene.add(this.pieces.mesh, this.tyres.mesh);
    const iron = new THREE.MeshStandardMaterial({ color: 0x1d1a18, roughness: 0.9, metalness: 0.5 }), cyl = new THREE.CylinderGeometry(0.28, 0.28, 0.86, 14);
    for (let i = 0; i < 8; i++) { const m = new THREE.Mesh(cyl, iron); m.visible = false; m.scale.set(1, 0.9, 1); this.wrecks.push(m); this.scene.add(m); }
    this.lid = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.03, 14), iron); this.lid.visible = false; this.scene.add(this.lid);
  }
  /** bright: a tracer round. The others leave only a faint streak. */
  tracer(from: THREE.Vector3, to: THREE.Vector3, w = 0, bright = true) { this.streaks.add(from, to, w, bright ? 1 : 0.3, false); if (w === 2) this.streaks.add(from, to, w, 1, true); }
  /** near: seen through my own eyes, so smaller and lighter. */
  muzzle(p: THREE.Vector3, dir: THREE.Vector3, w: number, near = false) {
    this.star = (this.star + 1) % 15; const s = this.stars[near ? this.star % 3 : 3 + this.star % 5], [size, len, puffs] = FLASH[w], k = near ? 0.62 : 1.05; s.t = s.life = w ? 0.07 : 0.045;
    s.m.position.copy(p).addScaledVector(dir, 0.03); s.m.material.rotation = Math.random() * 6.28; s.m.userData.s = size * k * (0.8 + Math.random() * 0.45); s.m.scale.setScalar(s.m.userData.s); s.m.visible = true;
    s.f.position.copy(p); s.f.quaternion.setFromUnitVectors(FW, dir); s.f.scale.setScalar(len * k * (0.8 + Math.random() * 0.5)); s.f.visible = true; s.f.updateMatrixWorld(true);
    for (let i = 0; i < (w === 1 ? 7 : 3); i++) { const v = 3 + Math.random() * 7; this.glow.add(p.x, p.y, p.z, dir.x * v + r(1.2), dir.y * v + r(1.2), dir.z * v + r(1.2), 0.05 + Math.random() * 0.07, near ? 0.02 : 0.05, 0.01, FIRE[i % 3]); }
    for (let i = 0; i < puffs; i++) { const v = 0.8 + i * 0.7; this.dust.add(p.x, p.y, p.z, dir.x * v + r(0.2), dir.y * v + 0.35, dir.z * v + r(0.2), 0.55 + i * 0.12, near ? 0.03 : 0.08, near ? 0.32 + i * 0.04 : 0.6, PUFF, near ? 0.09 : 0.16); }
    if (near) { this.flash.position.copy(p); this.flash.intensity = [3, 6, 6, 7][w]; } // only my own gun lights the scene, softly; other people's shots never strobe the light on me
  }
  /** An empty case flies out to the right of the gun. yaw: where the shooter looks. */
  eject(p: THREE.Vector3, yaw: number, w: number, floor: number, vx = 0, vz = 0) {
    const i = this.shell = (this.shell + 1) % CASES, s = this.shells[i], k = 1.5 + Math.random() * 0.9, back = 0.5 + r(0.4);
    s.p.copy(p); s.v.set(Math.cos(yaw) * k + Math.sin(yaw) * back + vx, 1.5 + Math.random() * 0.8, -Math.sin(yaw) * k + Math.cos(yaw) * back + vz); s.axis.set(r(1), r(1), r(1)).normalize(); s.spin = 14 + Math.random() * 18; s.q.setFromAxisAngle(UP, yaw).multiply(Q.setFromAxisAngle(P.set(1, 0, 0), Math.PI / 2)); s.floor = floor + 0.008; s.t = 0; s.big = w === 1 ? 1.5 : w === 2 ? 1.55 : 1.05; for (let n = 0; n < 2; n++) this.dust.add(p.x, p.y, p.z, s.v.x * 0.25 + r(0.1), 0.35, s.v.z * 0.25 + r(0.1), 0.35, 0.015, 0.09, PUFF, 0.14);
    this.cases.setColorAt(i, w === 1 ? C(0xb03024) : C(0xd6a648)); this.cases.instanceColor!.needsUpdate = true;
  }
  /** A bullet hits something. n: which way the surface faces. hole: it leaves a mark. surf: what it is made of, so concrete, steel, wood, glass and snow each answer differently. */
  impact(p: THREE.Vector3, n: THREE.Vector3, hole: boolean, surf: Surface = 'rock') {
    const k = SURF[surf], few = MIN ? 0.5 : 1;
    if (hole && k.hole) {
      const i = this.hole = (this.hole + 1) % 90, q = (0.7 + Math.random() * 0.6) * k.hole;
      this.holes.setMatrixAt(i, M.compose(P.copy(p).addScaledVector(n, 0.012), Q.setFromUnitVectors(Z, n), S.set(q, q, q))); this.holes.instanceMatrix.needsUpdate = true;
    }
    // A jet of dust straight out of the surface, chips that fall, and sparks off something hard
    if (k.puff) for (let i = 0; i < Math.ceil(k.puff * few); i++) { const v = 0.5 + i * 0.5; this.dust.add(p.x, p.y, p.z, n.x * v + r(0.35), n.y * v + 0.25 + r(0.2), n.z * v + r(0.35), 0.45 + i * 0.09, 0.05, 0.2 + i * 0.07, k.dust, k.haze, 0.6); }
    for (let i = 0; i < Math.ceil(k.chips * few); i++) { const v = 1.5 + Math.random() * 2.5 * k.fling; this.dust.add(p.x, p.y, p.z, n.x * v + r(1.3), n.y * v + 0.8 + r(0.8), n.z * v + r(1.3), 0.55, k.size, k.size * 0.6, k.chip, 1, 11); }
    for (let i = 0; i < Math.ceil(k.sparks * few); i++) { const v = 2 + Math.random() * 4; this.glow.add(p.x, p.y, p.z, n.x * v + r(3), n.y * v + r(3) + 0.5, n.z * v + r(3), 0.12 + Math.random() * 0.2, 0.03, 0.01, SPARK, 1, 10); }
    // Steel throws the round back off: a streak that skips away at a slant, with a little whine of its own
    if (k.skip && Math.random() < 0.5) { const o = P.copy(p).addScaledVector(n, 0.03), d = new THREE.Vector3(r(1), 0.2 + Math.random() * 0.5, r(1)).addScaledVector(n, 1.6).normalize(); this.streaks.add(o, o.clone().addScaledVector(d, 2 + Math.random() * 3), 1, 0.6, false); }
  }
  /** A barrel or bottle takes a hit: bright sparks and a short puff of whatever it holds. */
  struck(p: THREE.Vector3, n: THREE.Vector3) { this.impact(p, n, true, 'metal'); for (let i = 0; i < (MIN ? 3 : 8); i++) this.glow.add(p.x, p.y, p.z, n.x * 3 + r(3), n.y * 3 + r(3) + 1, n.z * 3 + r(3), 0.2 + Math.random() * 0.25, 0.035, 0.01, SPARK, 1, 12); }
  /** A damaged barrel keeps leaking: smoke at first, then flames. Called every frame while it stands. */
  leak(i: number, p: THREE.Vector3, stage: number) { if (stage) this.leaks.set(i, { p: p.clone(), stage }); else this.leaks.delete(i); }
  /** A barrel goes up: the blast, a ball of fire that keeps burning, burnt iron that stays behind, and a lid that flies off. */
  barrel(p: THREE.Vector3, ground: boolean, i: number) {
    this.leaks.delete(i); this.boom(p, ground);
    this.fires.push({ p: p.clone(), t: 14 });
    const w = this.wrecks[this.wreck = (this.wreck + 1) % this.wrecks.length]; w.position.set(p.x + r(0.2), p.y - 0.4, p.z + r(0.2)); w.rotation.set(r(0.5), Math.random() * 6, Math.PI / 2 * (Math.random() < 0.5 ? 1 : 0) + r(0.2)); w.visible = true;
    const l = this.lid; l.position.copy(p).y += 0.6; this.lidV.set(r(4), 9 + Math.random() * 5, r(4)); this.lidT = 2; l.visible = true;
    for (let k = 0; k < (MIN ? 8 : 22); k++) this.glow.add(p.x, p.y + 0.4, p.z, r(6), 4 + Math.random() * 9, r(6), 0.6 + Math.random() * 0.8, 0.5, 0.15, FIRE[k % 3], 0.9, 6);
  }
  /** A bullet hits a tree: a handful of leaves or needles shaken loose, drifting down. snow: some powder as well. */
  leaves(p: THREE.Vector3, needles: boolean, snow: boolean) {
    for (let i = 0; i < (MIN ? 3 : 9); i++) this.dust.add(p.x + r(0.6), p.y + 0.5 + Math.random() * 2.2, p.z + r(0.6), r(0.5), -0.1 + r(0.2), r(0.5), 1.8 + Math.random() * 1.4, 0.05, 0.05, needles ? LEAF[3 + i % 2] : LEAF[i % 3], 1, 1.1);
    if (snow) for (let i = 0; i < (MIN ? 3 : 8); i++) this.dust.add(p.x + r(0.5), p.y + 1 + Math.random() * 2, p.z + r(0.5), r(0.4), -0.2, r(0.4), 1.6, 0.12, 0.3, SNOWY, 0.7, 0.5);
  }
  /** A crate or box is hit but holds: a few splinters or flakes of paint, and once it is weak, a board or panel hangs off. */
  chip(kind: PropKind, p: THREE.Vector3, floor: number, hp: number) {
    const wood = kind !== 'utility_box_02' && kind !== 'car'; if (kind === 'car') return;
    for (let i = 0; i < (MIN ? 2 : 5); i++) this.pieces.add(p, V3.set(r(2.5), 1.5 + Math.random() * 2.5, r(2.5)), S2.set(0.1 + Math.random() * 0.14, 0.015, 0.025), wood ? WOOD[Math.floor(Math.random() * 4)] : METAL_BOX, floor, 14);
    if (hp < 0.55) this.pieces.add(p, V3.set(r(3), 2 + Math.random() * 2, r(3)), wood ? S2.set(0.5 + Math.random() * 0.3, 0.035, 0.12) : S2.set(0.32, 0.025, 0.28), wood ? WOOD[Math.floor(Math.random() * 4)] : METAL_BOX, floor, 9);
    for (let i = 0; i < (MIN ? 1 : 3); i++) this.dust.add(p.x, p.y, p.z, r(0.8), 0.3 + Math.random() * 0.6, r(0.8), 0.8, 0.1, 0.5, wood ? DUST : PUFF, 0.3);
  }
  /** A crate or box gives way: boards or panels fly apart, dust rises, and the pieces lie where they fall. o: the prop. */
  smash(kind: PropKind, o: { x: number; y: number; z: number; r: number; s: number }, floor: number) {
    const [w, d, h] = PROP_SIZE[kind], wood = kind !== 'utility_box_02', c = new THREE.Vector3(o.x, o.y + h * o.s * 0.5, o.z), sin = Math.sin(o.r), cos = Math.cos(o.r), few = MIN ? 0.5 : 1;
    const inside = (k = 0.8) => V3b.set(c.x + (Math.random() - 0.5) * w * o.s * k * cos + (Math.random() - 0.5) * d * o.s * k * sin, c.y + (Math.random() - 0.3) * h * o.s * 0.8, c.z - (Math.random() - 0.5) * w * o.s * k * sin + (Math.random() - 0.5) * d * o.s * k * cos);
    const long = Math.max(w, d) * o.s;
    for (let i = 0; i < Math.ceil(9 * few); i++) this.pieces.add(inside(), V3.set(r(4), 2.5 + Math.random() * 4, r(4)), wood ? S2.set(long * (0.35 + Math.random() * 0.6), 0.04 + Math.random() * 0.02, 0.1 + Math.random() * 0.06) : S2.set(0.3 + Math.random() * 0.4, 0.03, 0.25 + Math.random() * 0.3), wood ? WOOD[i % 4] : i % 3 ? METAL_BOX : METAL_DARK, floor, 10);
    for (let i = 0; i < Math.ceil(10 * few); i++) this.pieces.add(inside(), V3.set(r(5), 2 + Math.random() * 5, r(5)), S2.set(0.05 + Math.random() * 0.07, 0.03 + Math.random() * 0.03, 0.04 + Math.random() * 0.05), wood ? WOOD[i % 4] : METAL_DARK, floor, 16);
    if (wood) this.pieces.add(c, V3.set(r(1), 3, r(1)), S2.set(0.5 * o.s, 0.05, 0.05), WOOD[3], floor, 6); // the corner post
    for (let i = 0; i < Math.ceil(14 * few); i++) this.dust.add(c.x + r(0.4), c.y + r(0.3), c.z + r(0.4), r(2), 0.8 + Math.random() * 1.6, r(2), 1.1 + Math.random() * 0.8, 0.3, 1.4, wood ? DUST : PUFF, 0.42);
    for (let i = 0; i < Math.ceil(12 * few); i++) this.dust.add(c.x, c.y, c.z, r(5), 2 + Math.random() * 4, r(5), 0.8, wood ? 0.045 : 0.03, 0.02, wood ? WOOD[i % 4] : SPARK, 1, 12);
    if (!wood) for (let i = 0; i < 10 * few; i++) this.glow.add(c.x, c.y, c.z, r(4), 1 + Math.random() * 3, r(4), 0.25 + Math.random() * 0.25, 0.04, 0.01, SPARK, 1, 10);
  }
  /** A car goes up. Hood, doors and wheels leave it, flames and black smoke stay. paint: its colour. */
  car(p: THREE.Vector3, o: { r: number }, paint: THREE.Color, ground: boolean, i: number, floor: number) {
    this.leaks.delete(i); this.boom(p.clone().setY(p.y + 0.3), ground); this.boomLight.intensity = 160;
    const sin = Math.sin(o.r), cos = Math.cos(o.r), at = (f: number, s: number, y: number) => V3b.set(p.x + sin * f + cos * s, y, p.z + cos * f - sin * s).clone();
    this.fires.push({ p: at(1.3, 0, floor + 0.55), t: 45 }, { p: at(-0.3, 0, floor + 0.8), t: 38 }, { p: at(-1.5, 0.3, floor + 0.5), t: 30 });
    const burnt = new THREE.Color(0x201c19);
    this.pieces.add(at(1.4, 0, floor + 1), V3.set(r(3), 9 + Math.random() * 3, r(3)), S2.set(1.35, 0.05, 1.1), paint, floor, 6); // hood
    this.pieces.add(at(-1.6, 0, floor + 1), V3.set(r(3), 8 + Math.random() * 3, r(3)), S2.set(1.3, 0.05, 0.8), paint, floor, 5); // boot lid
    for (const s of [-1, 1]) this.pieces.add(at(0.1, s * 0.9, floor + 0.8), V3.set(cos * s * 7 + r(1), 5 + Math.random() * 3, -sin * s * 7 + r(1)), S2.set(0.05, 0.9, 1.0), paint, floor, 7); // doors
    for (let k = 0; k < Math.ceil(14 * (MIN ? 0.5 : 1)); k++) this.pieces.add(at(r(2), r(0.8), floor + 0.7), V3.set(r(7), 3 + Math.random() * 7, r(7)), S2.set(0.1 + Math.random() * 0.4, 0.03, 0.1 + Math.random() * 0.3), k % 3 ? burnt : paint, floor, 12);
    for (const [f, s] of [[1.36, 1], [1.36, -1], [-1.4, 1], [-1.4, -1]]) this.tyres.add(at(f, s * 0.8, floor + 0.35), V3.set(cos * s * (3 + Math.random() * 4) + sin * r(3), 5 + Math.random() * 5, -sin * s * (3 + Math.random() * 4) + cos * r(3)), S2.set(1, 1, 1), burnt, floor, 9, true);
    for (let k = 0; k < (MIN ? 10 : 30); k++) this.glow.add(p.x, p.y + 0.8, p.z, r(7), 3 + Math.random() * 9, r(7), 0.6 + Math.random() * 0.8, 0.5, 0.15, FIRE[k % 3], 0.9, 6);
    for (let k = 0; k < (MIN ? 8 : 20); k++) this.dust.add(p.x + r(1.5), p.y + 1, p.z + r(1.5), r(3), 3 + Math.random() * 3, r(3), 2.5 + Math.random(), 0.8, 3, SMOKE, 0.55);
    for (let k = 0; k < (MIN ? 6 : 16); k++) this.dust.add(p.x + r(1), p.y + 1, p.z + r(1), r(6), 2 + Math.random() * 6, r(6), 0.7, 0.04, 0.02, GLASS, 1, 11); // glass
  }
  /** A bullet hits somebody: a puff off the clothes, a short mist, and drops that fly on with the bullet. */
  blood(p: THREE.Vector3, d: THREE.Vector3) {
    const few = MIN ? 0.5 : 1;
    for (let i = 0; i < 3 * few; i++) this.dust.add(p.x, p.y, p.z, -d.x * 1.1 + r(0.4), 0.3 + r(0.3), -d.z * 1.1 + r(0.4), 0.3, 0.06, 0.26, PUFF, 0.28);
    for (let i = 0; i < 6 * few; i++) { const v = 0.4 + i * 0.45; this.dust.add(p.x, p.y, p.z, d.x * v + r(0.35), d.y * v + 0.25 + r(0.3), d.z * v + r(0.35), 0.3 + Math.random() * 0.16, 0.1, 0.3 + i * 0.035, BLOOD, 0.72, 1.5); }
    for (let i = 0; i < 9 * few; i++) { const v = 1 + Math.random() * 3.2; this.dust.add(p.x, p.y, p.z, d.x * v + r(0.9), d.y * v + 0.9 + r(0.9), d.z * v + r(0.9), 0.55, 0.045, 0.025, DROP, 1, 10); }
  }
  /** Thin smoke curling from a hot barrel. */
  wisp(p: THREE.Vector3, near: boolean, k: number) { this.dust.add(p.x + r(0.004), p.y, p.z + r(0.004), r(0.05), 0.28 + Math.random() * 0.14, r(0.05), 0.75, near ? 0.012 : 0.03, near ? 0.085 : 0.2, PUFF, 0.15 * k + 0.05); }
  trail(p: THREE.Vector3) {
    this.glow.add(p.x, p.y, p.z, r(0.4), r(0.4), r(0.4), 0.16, 0.4, 0.1, FIRE[1], 0.9);
    this.dust.add(p.x, p.y, p.z, r(0.3), 0.3, r(0.3), 1, 0.2, 0.9, PUFF, 0.3);
  }
  /** A smoke grenade that is about to open, or just has. */
  hiss(p: THREE.Vector3) { for (let i = 0; i < 2; i++) this.dust.add(p.x, p.y + 0.1, p.z, r(1.6), 0.8 + Math.random() * 1.4, r(1.6), 0.8, 0.15, 1.2, this.smoke.tint.value, 0.3); }
  boom(p: THREE.Vector3, ground: boolean) {
    for (let i = 0; i < (MIN ? 16 : 40); i++) this.glow.add(p.x, p.y + 0.3, p.z, r(7), Math.random() * 7, r(7), 0.3 + Math.random() * 0.35, 1.3, 2.8, FIRE[i % 3], 0.8);
    for (let i = 0; i < (MIN ? 12 : 34); i++) this.dust.add(p.x + r(1), p.y + 0.4, p.z + r(1), r(3.5), 1 + Math.random() * 3.5, r(3.5), 1.4 + Math.random() * 1.4, 1.2, 4.4, SMOKE, 0.38);
    for (let i = 0; i < (MIN ? 12 : 26); i++) this.dust.add(p.x, p.y + 0.2, p.z, r(9), 4 + Math.random() * 8, r(9), 1, 0.16, 0.08, CHUNK, 1, 16);
    for (let i = 0; i < (MIN ? 6 : 18); i++) this.glow.add(p.x, p.y + 0.2, p.z, r(13), 3 + Math.random() * 9, r(13), 0.5 + Math.random() * 0.4, 0.09, 0.03, SPARK, 1, 14);
    this.ball.position.copy(p).y += 0.5; this.ball.material.rotation = Math.random() * 6; this.ballT = 0; this.ball.visible = true;
    if (ground) {
      this.ring.position.copy(p).y += 0.08; this.ringT = 0; this.ring.visible = true;
      const i = this.burn = (this.burn + 1) % 12, k = 0.8 + Math.random() * 0.4; this.burns.setMatrixAt(i, M.compose(P.copy(p).setY(p.y + 0.03), Q.setFromUnitVectors(Z, UP), S.set(k, k, k))); this.burns.instanceMatrix.needsUpdate = true;
    }
    this.boomLight.position.copy(p).y += 1; this.boomLight.intensity = 110;
  }
  /** Where the grenade in my hand would fly. null hides it. */
  arc(s: Sim | null, from?: THREE.Vector3) {
    this.dots.visible = this.land.visible = !!s; if (!s) return;
    const n = throwNade(s), x0 = n.x, y0 = n.y, z0 = n.z; let k = 0, i = 0;
    for (; i < 110 && k < DOTS; i++) {
      const vy = n.vy; stepNade(n);
      if (i % 4 === 3) { const f = Math.max(0, 1 - i / 24), d = 0.8 + i * 0.03; this.dots.setMatrixAt(k++, M.compose(P.set(n.x + ((from?.x ?? x0) - x0) * f, n.y + ((from?.y ?? y0) - y0) * f, n.z + ((from?.z ?? z0) - z0) * f), Q.identity(), S.set(d, d, d))); }
      if (vy < 0 && n.vy >= 0) break;
    }
    for (; k < DOTS; k++) this.dots.setMatrixAt(k, NONE);
    this.dots.instanceMatrix.needsUpdate = true; this.land.position.set(n.x, n.y - 0.06, n.z); this.land.scale.setScalar(s.kind ? 2.2 : 1);
  }
  /** Everything visible once, so nothing has to be prepared in the middle of a fight. */
  warm(on: boolean) { for (const s of this.stars) s.m.visible = s.f.visible = on; this.ring.visible = this.ball.visible = this.dots.visible = this.land.visible = this.smoke.mesh.visible = on; this.streaks.mesh.visible = on; }
  /** A new arena: old bullet holes would hang in the air. */
  clear() {
    for (const [m, n] of [[this.holes, 90], [this.burns, 12], [this.cases, CASES]] as const) { for (let i = 0; i < n; i++) m.setMatrixAt(i, NONE); m.instanceMatrix.needsUpdate = true; }
    for (const s of this.shells) s.t = 9; this.arc(null);
    this.pieces.clear(); this.tyres.clear(); this.leaks.clear(); this.fires = []; for (const w of this.wrecks) w.visible = false; this.lid.visible = false;
  }
  update(dt: number, pixelHeight: number) {
    for (const s of this.stars) if (s.m.visible) { s.t -= dt; const on = s.t > 0; s.m.visible = s.f.visible = on; if (on) s.m.scale.setScalar(s.m.userData.s * (0.7 + 0.5 * (1 - s.t / s.life))); }
    if (this.ring.visible) { this.ringT += dt; const f = this.ringT / 0.4; this.ring.visible = f < 1; this.ring.scale.setScalar(1 + 15 * Math.sqrt(f)); (this.ring.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - f) * 0.8; }
    if (this.ball.visible) { this.ballT += dt; const f = this.ballT / 0.16; this.ball.visible = f < 1; this.ball.scale.setScalar(3 + 8 * f); this.ball.material.opacity = Math.max(0, 1 - f * f); }
    let moved = false;
    this.shells.forEach((s, i) => {
      if (s.t > 4) return; s.t += dt; moved = true; if (s.t > 4) return this.cases.setMatrixAt(i, NONE);
      s.v.y -= 11 * dt; s.p.addScaledVector(s.v, dt);
      if (s.p.y < s.floor) { s.p.y = s.floor; if (s.v.y < -0.6) { s.v.y *= -0.35; s.v.x *= 0.55; s.v.z *= 0.55; s.spin *= 0.6; } else { s.v.set(0, 0, 0); s.spin = 0; } }
      if (s.spin) s.q.premultiply(Q.setFromAxisAngle(s.axis, s.spin * dt)); this.cases.setMatrixAt(i, M.compose(s.p, s.q, S.set(s.big, s.big, s.big)));
    });
    if (moved) this.cases.instanceMatrix.needsUpdate = true;
    this.height.value = pixelHeight;
    for (const l of this.leaks.values()) { const p = l.p; if (l.stage > 1) { if (Math.random() < 0.6) this.glow.add(p.x + r(0.1), p.y + 0.75, p.z + r(0.1), r(0.3), 1.6 + Math.random(), r(0.3), 0.35, 0.16, 0.04, FIRE[Math.random() < 0.5 ? 1 : 2], 0.9); } if (Math.random() < 0.5) this.dust.add(p.x + r(0.1), p.y + 0.8, p.z + r(0.1), r(0.2), 0.8 + Math.random() * 0.6, r(0.2), 1.3, 0.1, 0.5, l.stage > 1 ? SMOKE : PUFF, 0.3); }
    for (const f of this.fires) { f.t -= dt; if (f.t <= 0) continue; const p = f.p, k = Math.min(1, f.t / 4); if (Math.random() < 0.7 * k) this.glow.add(p.x + r(0.3), p.y + 0.1, p.z + r(0.3), r(0.4), 1.5 + Math.random() * 1.5, r(0.4), 0.45, 0.45, 0.1, FIRE[Math.floor(Math.random() * 3)], 0.8 * k + 0.2); if (Math.random() < 0.4) this.dust.add(p.x + r(0.3), p.y + 0.5, p.z + r(0.3), r(0.4), 1.3 + Math.random(), r(0.4), 2.2, 0.3, 1.3, SMOKE, 0.34 * k + 0.08); }
    this.fires = this.fires.filter((f) => f.t > 0);
    if (this.lid.visible) { this.lidT -= dt; this.lidV.y -= 18 * dt; this.lid.position.addScaledVector(this.lidV, dt); this.lid.rotation.x += dt * 9; this.lid.rotation.z += dt * 7; if (this.lidT <= 0 || this.lid.position.y < 0 && this.lidV.y < 0) this.lid.visible = false; else if (Math.random() < 0.7) this.dust.add(this.lid.position.x, this.lid.position.y, this.lid.position.z, 0, 0.2, 0, 0.5, 0.1, 0.35, PUFF, 0.3); }
    this.pieces.update(dt); this.tyres.update(dt); this.glow.update(dt); this.dust.update(dt);
    this.flash.intensity *= Math.exp(-dt * 60); this.boomLight.intensity *= Math.exp(-dt * 11);
    this.streaks.update(dt);
  }
}
