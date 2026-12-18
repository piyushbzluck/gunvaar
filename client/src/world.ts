import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BREAKABLE, EXPLOSIVE, HALF, boxes, decor, groundHeight, lamps, nearby, props, roofs, trees, useMap, water, type Box, type MapId, type Mat, type PropKind, type Tree } from '../../shared/map.ts';
import { METRES, boxGeometry, covered, lampAt, lampsNear, openness } from './bake.ts';
import { FIELD, makeLevels, useGuns } from './soldier.ts';
import { BODIES, buildCar, paintOf } from './carmodel.ts';
import { LOW, MIN, clock, extend, surface, type Extra } from './materials.ts';

export interface Look {
  sun: [number, number, number]; sunColor: number; sunPower: number; sky: number; bounce: number; ambient: number; env: number; exposure: number;
  fog: number; near: number; far: number; skyTurn?: number;
  /** Tint of the uniforms. */ cloth: [number, number, number];
  ground: [string, string]; tintA: number; tintB: number; metres: [number, number]; grass: number; grassTint: number; bush: number; snow: number; far_trees: number; weather: 'snow' | 'dust' | null;
  /** Colour of rocks. */ rock?: number; /** Ferns, how many. */ fern?: number; /** Broad-leaved forest around the arena. */ jungle?: boolean; /** No trodden paths. */ paths?: boolean;
  /** Minimap: ground, trees, small things. */ plan?: [string, string, string]; /** Water, deep and shallow. */ sea?: [number, number]; /** Colour of smoke grenades. */ smoke?: number;
  /** Where the squad stands while you are in the menus, and where the camera is. */
  stage: { at: [number, number]; yaw: number; y?: number };
}
export const LOOKS: Record<MapId, Look> = {
  valley: {
    sun: [0.553, 0.743, 0.377], sunColor: 0xffe3b8, sunPower: 3.5, sky: 0xbcd0ea, bounce: 0x6d6b4a, ambient: 1.75, env: 0.75, exposure: 0.98, fog: 0xb3c3d2, near: 20, far: 330,
    ground: ['grass', 'sand'], tintA: 0xb3c4a0, tintB: 0xcdc3b2, metres: [4, 3.4], grass: 1, grassTint: 0xa9b888, bush: 0.5, snow: 0, far_trees: 420, weather: null, stage: { at: [-9, -17], yaw: 2.5 }, cloth: [0.66, 0.72, 0.45],
  },
  desert: {
    sun: [0.764, 0.4, 0.556], sunColor: 0xffc27a, sunPower: 4.3, sky: 0xa9bfe0, bounce: 0xb48a5c, ambient: 1.5, env: 0.7, exposure: 0.98, fog: 0xdcc4a2, near: 12, far: 240,
    ground: ['dune2', 'dune'], tintA: 0xd2d6dc, tintB: 0xd6cdc2, metres: [5, 4], grass: 0.06, grassTint: 0xe2cf9a, bush: 1, snow: 0, far_trees: 0, weather: 'dust', stage: { at: [-3, -11.5], yaw: 2.6 }, cloth: [1.22, 0.98, 0.66],
  },
  snow: {
    sun: [0.75, 0.46, 0.47], sunColor: 0xdfe6f2, sunPower: 1.7, sky: 0xb9c9de, bounce: 0x8d98a6, ambient: 2.1, env: 0.85, exposure: 0.95, fog: 0xb4c0cc, near: 6, far: 170,
    ground: ['snow', 'slush'], tintA: 0xf2f6ff, tintB: 0xb8bcc4, metres: [6, 3.6], grass: 0.05, grassTint: 0xd9d2bd, bush: 0.12, snow: 0.94, far_trees: 520, weather: 'snow', stage: { at: [-27, 13], yaw: 2.3 }, cloth: [1.12, 1.14, 1.16],
  },
  port: {
    sun: [0.72, 0.36, 0.59], sunColor: 0xffc48a, sunPower: 3.6, sky: 0xb4c6e6, bounce: 0x6e7076, ambient: 1.7, env: 0.8, exposure: 0.98, fog: 0xaab9cf, near: 30, far: 400,
    ground: ['paving', 'asphalt'], tintA: 0xd6d6d4, tintB: 0xb9bcc2, metres: [4, 4], grass: 0, grassTint: 0xb3b07c, bush: 0, snow: 0, far_trees: 0, weather: null, stage: { at: [-4, 22], yaw: 2.6 }, cloth: [0.72, 0.82, 1.0],
    rock: 0x7c7f82, paths: false, plan: ['#707780', '#4d5a48', '#8b8f92'], sea: [0x0d3550, 0x2d7078], smoke: 0xbfc3c9,
  },
  temple: {
    sun: [0.527, 0.696, 0.487], sunColor: 0xfff0d0, sunPower: 2.9, sky: 0xc3d2dc, bounce: 0x5d6a3c, ambient: 2, env: 0.8, exposure: 1.06, fog: 0xb0beb6, near: 14, far: 230,
    ground: ['jungle', 'mud'], tintA: 0x9fb088, tintB: 0xd8c4ac, metres: [4.5, 3.6], grass: 0.75, grassTint: 0x8fb06c, bush: 0.35, snow: 0, far_trees: 1100, weather: null, stage: { at: [-4, 25], yaw: -0.55 }, cloth: [0.56, 0.72, 0.42],
    rock: 0x6d7262, fern: 1500, jungle: true, plan: ['#4b5a35', '#33441f', '#7f8070'], smoke: 0xc6cbc2,
  },
  city: {
    sun: [0.72, 0.34, 0.6], sunColor: 0xffa98a, sunPower: 0.85, sky: 0x8d93c8, bounce: 0x4a4252, ambient: 1.15, env: 0.6, exposure: 1.12, fog: 0x8d7c9c, near: 20, far: 260,
    ground: ['asphalt', 'paving'], tintA: 0xa0a3ac, tintB: 0x9a9aa2, metres: [4, 4], grass: 0, grassTint: 0xa9b888, bush: 0, snow: 0, far_trees: 0, weather: null, stage: { at: [-3.4, 6], yaw: 0.35 }, cloth: [0.7, 0.72, 0.86],
    rock: 0x77736a, paths: false, plan: ['#4a5060', '#39502f', '#70737a'], smoke: 0x9c98aa,
  },
  island: {
    sun: [0.591, 0.683, 0.43], sunColor: 0xfff0d2, sunPower: 4, sky: 0xb0d0f4, bounce: 0xb59c6c, ambient: 1.8, env: 0.8, exposure: 0.97, fog: 0xa7bcd2, near: 40, far: 430,
    ground: ['jungle', 'beach'], tintA: 0xa9bd86, tintB: 0xffe9c4, metres: [4.5, 4], grass: 0.45, grassTint: 0xb4c274, bush: 0.5, snow: 0, far_trees: 0, weather: null, stage: { at: [-6, 17.5], yaw: 2.6 }, cloth: [1.1, 1.0, 0.78],
    rock: 0xa08d74, fern: 500, plan: ['#d8bf8e', '#5d7a3a', '#9a8a6c'], sea: [0x0b4f74, 0x3fb7b4], smoke: 0xdadcd8,
  },
};

/** Very low graphics: smaller pictures need a quarter of the memory. */
function shrink(t: THREE.Texture | null, max: number) {
  const i = t?.image as HTMLImageElement | undefined; if (!MIN || !t || !i?.width || Math.max(i.width, i.height) <= max) return;
  const k = max / Math.max(i.width, i.height), c = document.createElement('canvas'); c.width = Math.round(i.width * k); c.height = Math.round(i.height * k);
  const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(i, 0, 0, c.width, c.height); (i as unknown as ImageBitmap).close?.(); t.image = c; t.needsUpdate = true;
}
const A = '/assets/';
let seed = 7;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const UP = new THREE.Vector3(0, 1, 0), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3();
const NOTHING = new THREE.Matrix4().makeScale(0, 0, 0);
const place = (mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, r: number, sx: number, sy = sx, sz = sx) =>
  mesh.setMatrixAt(i, M.compose(P.set(x, y, z), Q.setFromAxisAngle(UP, r), S.set(sx, sy, sz)));

function bag(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(0.88, 0.27, 0.52, 4, 2, 2), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) / 0.44, y = p.getY(i) / 0.135, z = p.getZ(i) / 0.26;
    const k = 1 - 0.3 * (x * x * 0.5 + z * z * 0.5), w = 1 - 0.1 * y * y;
    p.setXYZ(i, p.getX(i) * w * (1 - 0.1 * z * z), p.getY(i) * k + 0.12, p.getZ(i) * w * (1 - 0.14 * x * x));
  }
  const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) * 1.6, (p.getZ(i) + p.getY(i)) * 1.6);
  g.computeVertexNormals(); return g;
}
/** A one metre crate: planks with a frame around every face. */
function crate(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [new THREE.BoxGeometry(0.94, 0.94, 0.94)], t = 0.11, h = 0.5 - t / 2;
  for (const a of [-1, 1]) for (const b of [-1, 1]) parts.push(new THREE.BoxGeometry(t, 1, t).translate(a * h, 0, b * h), new THREE.BoxGeometry(1, t, t).translate(0, a * h, b * h), new THREE.BoxGeometry(t, t, 1).translate(a * h, b * h, 0));
  for (const a of [-1, 1]) { parts.push(new THREE.BoxGeometry(t * 0.9, 1.16, 0.04).rotateZ(0.78).translate(0, 0, a * 0.475), new THREE.BoxGeometry(0.04, 1.16, t * 0.9).rotateX(0.78).translate(a * 0.475, 0, 0)); }
  return mergeGeometries(parts)!.translate(0, 0.5, 0);
}

/** A pitched roof with overhanging edges, both sides drawn. */
function gable(r: { x: number; y: number; z: number; w: number; d: number; h: number; tint: number }, scale: number): THREE.BufferGeometry {
  const long = r.w > r.d, L = (long ? r.w : r.d) / 2, W = (long ? r.d : r.w) / 2, slope = Math.hypot(W, r.h), pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [], t = 0.16;
  // Local axes: a along the ridge, c across
  const put = (a: number, y: number, c: number, na: number, ny: number, nc: number, u: number, v: number) => { pos.push(...(long ? [r.x + a, r.y + y, r.z + c] : [r.x + c, r.y + y, r.z - a])); nor.push(...(long ? [na, ny, nc] : [nc, ny, -na])); uv.push(u, v); };
  const quad = (p: [number, number, number][], n: [number, number, number], uvs: [number, number][]) => { const f = pos.length / 3; p.forEach((q, i) => put(...q, ...n, ...uvs[i])); idx.push(f, f + 1, f + 2, f, f + 2, f + 3); };
  for (const s of [-1, 1]) for (const [dy, up] of [[t, 1], [0, -1]]) {
    const n: [number, number, number] = [0, up * W / slope, up * s * r.h / slope], a0 = -L * s * up;
    const N = 4; for (let i = 0; i < N; i++) { const p0 = a0 - 2 * a0 * i / N, p1 = a0 - 2 * a0 * (i + 1) / N; quad([[p0, dy, s * W], [p1, dy, s * W], [p1, r.h + dy, 0], [p0, r.h + dy, 0]], n, [[p0 / scale, 0], [p1 / scale, 0], [p1 / scale, slope / scale], [p0 / scale, slope / scale]]); }
  }
  for (const e of [-1, 1]) { // edges, and the triangle that closes each end
    for (const s of [-1, 1]) { const a: [number, number, number][] = [[e * L, 0, s * W], [e * L, t, s * W], [e * L, r.h + t, 0], [e * L, r.h, 0]]; if (s * e > 0) a.reverse(); quad(a, [e, 0, 0], [[0, 0], [0, t / scale], [slope / scale, t / scale], [slope / scale, 0]]); }
    const f = pos.length / 3, b = e * (L - 0.5); put(b, 0, -W + 0.3, e, 0, 0, -W / scale, 0); put(b, 0, W - 0.3, e, 0, 0, W / scale, 0); put(b, r.h - 0.1, 0, e, 0, 0, 0, r.h / scale); if (e > 0) idx.push(f, f + 2, f + 1); else idx.push(f, f + 1, f + 2);
  }
  for (const s of [-1, 1]) { const a: [number, number, number][] = [[-L, 0, s * W], [L, 0, s * W], [L, t, s * W], [-L, t, s * W]]; if (s < 0) a.reverse(); quad(a, [0, 0, s], [[0, 0], [2 * L / scale, 0], [2 * L / scale, t / scale], [0, t / scale]]); }
  const g = new THREE.BufferGeometry(), n = pos.length / 3, c = new THREE.Color(r.tint), lit: number[] = [], lc = new THREE.Color(), near = lampsNear(r.x - r.w, r.y, r.z - r.d, r.x + r.w, r.y + r.h, r.z + r.d);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3)); g.setAttribute('aAO', new THREE.Float32BufferAttribute(Array.from({ length: n }, (_, i) => (nor[i * 3 + 1] < -0.1 ? 0.45 : 1)), 1)); g.setIndex(idx);
  if (lamps.length) { for (let i = 0; i < n; i++) { lampAt(near, pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], nor.slice(i * 3, i * 3 + 3), lc); lit.push(lc.r, lc.g, lc.b); } g.setAttribute('aLamp', new THREE.Float32BufferAttribute(lit, 3)); }
  return g;
}
/** House fronts by night: four storeys of windows, some of them lit. */
let fronts: THREE.CanvasTexture | null = null;
function facade(): THREE.Texture {
  if (fronts) return fronts; const n = 512, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d')!; let k = 11; const rnd = () => (k = (k * 16807) % 2147483647) / 2147483647;
  g.fillStyle = '#5c5e66'; g.fillRect(0, 0, n, n); for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(${rnd() < 0.5 ? '20,22,28' : '150,150,160'},.06)`; g.fillRect(rnd() * n, rnd() * n, 4 + rnd() * 60, 2 + rnd() * 8); }
  for (let y = 0; y < 4; y++) { g.fillStyle = '#3e4048'; g.fillRect(0, y * 128 + 112, n, 10); for (let x = 0; x < 6; x++) {
    const X = x * n / 6 + 15, Y = y * 128 + 24, W = 56, H = 74, on = rnd(); g.fillStyle = '#33353c'; g.fillRect(X - 5, Y - 5, W + 10, H + 10);
    g.fillStyle = on < 0.36 ? `hsl(${32 + rnd() * 14},${70 + rnd() * 25}%,${62 + rnd() * 14}%)` : on < 0.43 ? '#bcd4ff' : `hsl(225,22%,${11 + rnd() * 9}%)`; g.fillRect(X, Y, W, H);
    if (on < 0.43) { g.fillStyle = 'rgba(60,34,18,.35)'; if (rnd() < 0.6) g.fillRect(X, Y, W * (0.15 + rnd() * 0.3), H); g.fillRect(X, Y + H * 0.7, W, H * 0.3); } else { g.fillStyle = 'rgba(170,160,220,.16)'; g.beginPath(); g.moveTo(X, Y + H); g.lineTo(X, Y + 20); g.lineTo(X + W, Y); g.lineTo(X + W, Y + 34); g.fill(); }
    g.fillStyle = '#33353c'; g.fillRect(X + W / 2 - 2, Y, 4, H); } }
  fronts = new THREE.CanvasTexture(c); fronts.wrapS = fronts.wrapT = THREE.RepeatWrapping; fronts.colorSpace = THREE.SRGBColorSpace; fronts.anisotropy = MIN ? 2 : 8; return fronts;
}
/** The sea: moving ripples that mirror the sky, clear and shallow towards the shore. */
function sea(k: Look, level: number): THREE.Mesh {
  const rings = 56, around = 96, pos = new Float32Array((rings + 1) * around * 3), deep = new Float32Array((rings + 1) * around), idx: number[] = [];
  for (let i = 0; i <= rings; i++) for (let j = 0; j < around; j++) {
    const r = HALF * 0.55 + Math.pow(i / rings, 2.2) * 420, a = j / around * Math.PI * 2, x = Math.cos(a) * r, z = Math.sin(a) * r, n = i * around + j, m = (j + 1) % around;
    pos.set([x, level, z], n * 3); deep[n] = level - groundHeight(x, z); if (i < rings) idx.push(n, n + around + m - j, n + around, n, n + m - j, n + around + m - j);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('deep', new THREE.BufferAttribute(deep, 1)); g.setIndex(idx);
  const sun = new THREE.Vector3(...k.sun).normalize(), c = (h: number) => ({ value: new THREE.Color(h) });
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uTime: clock, map: SKY.uniforms.map, sun: { value: sun }, sunC: { value: new THREE.Color(k.sunColor) }, far: c(k.sea![0]), near: c(k.sea![1]), haze: c(k.fog), span: { value: new THREE.Vector2(k.near, k.far) } },
    vertexShader: 'attribute float deep; varying vec3 w; varying float d; void main() { w = position; d = deep; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }',
    fragmentShader: `uniform float uTime; uniform sampler2D map; uniform vec3 sun, sunC, far, near, haze; uniform vec2 span; varying vec3 w; varying float d;
      vec2 wave(vec2 p, vec2 dir, float f, float v, float a) { return dir * cos(dot(p, dir) * f + uTime * v) * a; }
      void main() {
        vec3 to = w - cameraPosition; float l = length(to); to /= l; float calm = 1. / (1. + l * .02);
        vec2 s = wave(w.xz, vec2(.8, .6), .9, 1.3, .05) + wave(w.xz, vec2(-.5, .87), 1.7, 1.9, .05) + wave(w.xz + s.yx * 2., vec2(.95, -.31), 3.1, 2.6, .05)${MIN ? '' : ' + wave(w.xz, vec2(.2, .98), 6.3, 3.4, .045) + wave(w.xz, vec2(-.9, .43), 9.7, 4.3, .035)'};
        vec3 n = normalize(vec3(-s.x * calm, 1., -s.y * calm)); float f = .03 + .97 * pow(1. - max(0., dot(n, -to)), 5.); vec3 r = reflect(to, n); r.y = abs(r.y);
        vec3 sky = ${MIN ? 'haze * 1.05' : 'texture2D(map, vec2(atan(r.z, r.x) * .15915494 + .5, asin(clamp(r.y, 0., 1.)) * .31830989 + .5)).rgb'};
        vec3 c = mix(mix(near, far, smoothstep(.2, 4.5, d)) * .8, sky, clamp(f, 0., .85)) + sunC * pow(max(0., dot(r, sun)), 180.) * 1.6;
        float edge = smoothstep(.28, .0, d + sin(uTime * .9 + w.x * .25 + w.z * .2) * .1), foam = edge * (.55 + .45 * sin(w.x * 3.1 + sin(w.z * 2.3) * 2.)); c = mix(c, vec3(.92, .95, .95), clamp(foam, 0., .8));
        gl_FragColor = vec4(mix(c, haze, smoothstep(span.x, span.y, l)), smoothstep(-.08, .05, d) * mix(.45, .94, smoothstep(0., 1.6, d)));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`.replace("wave(w.xz + s.yx * 2.,", "wave(w.xz,"),
  })); m.renderOrder = 6; m.frustumCulled = false; return m;
}

// Draw order is nearest first (hands, buildings, trees, ground, sky), so hidden pixels are never shaded.
// The built-in scene background is painted first, under everything, so the sky is its own mesh.
const SKY = new THREE.ShaderMaterial({
  uniforms: { map: { value: null } }, side: THREE.BackSide, depthWrite: false, fog: false,
  vertexShader: 'varying vec3 d; void main() { d = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.); gl_Position = p.xyww; }',
  fragmentShader: `uniform sampler2D map; varying vec3 d;
    void main() { vec3 n = normalize(d); gl_FragColor = vec4(texture2D(map, vec2(atan(n.z, n.x) * .15915494 + .5, asin(clamp(n.y, -1., 1.)) * .31830989 + .5)).rgb * 1.08, 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});

export class World {
  readonly scene = new THREE.Scene();
  readonly sun = new THREE.DirectionalLight(0xffffff, 3);
  private hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 1.5);
  soldiers: GLTF[] = []; guns!: GLTF; map: MapId | null = null;
  readonly time = clock;
  private level = new THREE.Group(); private built = new Map<MapId, { group: THREE.Group; near: THREE.InstancedMesh[]; env: THREE.Texture; sky: THREE.Texture; own: THREE.Texture[] }>();
  private textures = new Map<string, THREE.Texture>(); private waits: Promise<unknown>[] = []; private models = new Map<string, THREE.Mesh[]>();
  private near: THREE.InstancedMesh[] = [];
  onProgress: (f: number) => void = () => {};
  private asked = 0; private got = 0;

  constructor(private renderer: THREE.WebGLRenderer) {
    this.scene.fog = new THREE.Fog(0xffffff, 10, 200);
    const sky = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), SKY); sky.frustumCulled = false; sky.renderOrder = 5;
    this.scene.add(this.level, sky, this.sun, this.sun.target, this.hemi);
    this.sun.castShadow = true; this.sun.shadow.mapSize.setScalar(matchMedia('(pointer: coarse)').matches || MIN ? 2048 : 4096);
    this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.06;
    // The whole arena is lit once into one big shadow map, so shadows cost nothing while playing
    renderer.shadowMap.autoUpdate = false;
    this.scene.matrixWorldAutoUpdate = false; // refresh() does it
  }
  /** Bring everything that moves and can be seen up to date. three.js would also walk through hidden things and the whole arena. */
  refresh(o: THREE.Object3D = this.scene) {
    if (!o.visible || o === this.level) return;
    if (!o.children.length && o !== this.scene) return o.updateMatrixWorld(true);
    if (o.matrixAutoUpdate) o.updateMatrix();
    if (o.parent) o.matrixWorld.multiplyMatrices(o.parent.matrixWorld, o.matrix); else o.matrixWorld.copy(o.matrix);
    for (const c of o.children) this.refresh(c);
  }

  private wait<T>(p: Promise<T>): Promise<T> { this.asked++; this.waits.push(p); void p.then(() => this.onProgress(++this.got / this.asked)); return p; }
  private ready: Promise<void> | null = null;
  assets(): Promise<void> { return (this.ready ??= this.models3d()); }
  private async models3d() {
    const gl = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const [a, b, guns, props, sniper] = await Promise.all(['soldier_a', 'soldier_b', 'guns', 'props', 'sniper'].map((n) => this.wait(gl.loadAsync(`${A}${n}.glb`))));
    this.soldiers = [a, b]; this.guns = guns;
    const bodies: THREE.BufferGeometry[] = [], seen = new Set<THREE.Texture>();
    for (const m of [a, b, guns, props, sniper]) m.scene.traverse((o) => {
      const k = o as THREE.Mesh; if (!k.isMesh) return; if (m === a || m === b) bodies.push(k.geometry);
      const s = k.material as THREE.MeshStandardMaterial; for (const t of [s.map, s.normalMap, s.roughnessMap, s.metalnessMap]) if (t && !seen.has(t)) { seen.add(t); shrink(t, 512); }
    });
    await makeLevels([...bodies, ...useGuns(guns, sniper)]);
    for (const n of props.scene.children) { const l: THREE.Mesh[] = []; n.traverse((o) => { if ((o as THREE.Mesh).isMesh) l.push(o as THREE.Mesh); }); this.models.set(n.name, l); }
  }
  private tex(path: string, color = true): THREE.Texture {
    let t = this.textures.get(path); if (t) return t;
    this.wait(new Promise<void>((ok, no) => { t = new THREE.TextureLoader().load(A + path, (t) => { shrink(t, path.startsWith('sky') ? 2048 : 512); ok(); }, undefined, () => no(new Error(`Missing ${path}`))); }));
    t!.wrapS = t!.wrapT = THREE.RepeatWrapping; t!.anisotropy = MIN ? 2 : LOW ? 4 : 8; if (color) t!.colorSpace = THREE.SRGBColorSpace;
    this.textures.set(path, t!); return t!;
  }
  private card(n: string) { const t = this.tex(`cards/${n}.webp`); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.premultiplyAlpha = true; return t; }
  private normal(n: string) { return LOW ? null : this.tex(`tex/${n}_n.jpg`, false); }

  /** Show an arena, building it on first use. */
  async load(id: MapId) {
    useMap(id);
    let b = this.built.get(id);
    if (!b) {
      if (LOW) this.textures = new Map(); // weak computers keep one arena in memory, see forget()
      const look = LOOKS[id], sky = this.tex(`sky/${id}.jpg`); sky.mapping = THREE.EquirectangularReflectionMapping; sky.wrapS = THREE.RepeatWrapping; sky.wrapT = THREE.ClampToEdgeWrapping; sky.generateMipmaps = false; sky.minFilter = THREE.LinearFilter;
      const hdr = await this.wait(new HDRLoader().loadAsync(`${A}sky/${id}.hdr`)); hdr.mapping = THREE.EquirectangularReflectionMapping;
      const pm = new THREE.PMREMGenerator(this.renderer), env = pm.fromEquirectangular(hdr).texture; hdr.dispose(); pm.dispose();
      await this.assets();
      useMap(id); // another arena may have been shown while the sky was loading
      const near: THREE.InstancedMesh[] = [], group = this.build(look, near);
      b = this.built.get(id) ?? { group, near, env, sky, own: [...this.textures.values()] }; this.built.set(id, b);
      await Promise.all(this.waits);
      useMap(id);
    }
    this.map = id; this.near = b.near; this.level.clear(); this.level.add(b.group); this.level.updateMatrixWorld(true); this.thin(this.lean); if (LOW) this.forget(id);
    const k = LOOKS[id], s = this.scene; SKY.uniforms.map.value = b.sky; s.environment = b.env; s.environmentIntensity = k.env;
    const fog = s.fog as THREE.Fog; fog.color.setHex(k.fog); fog.near = k.near; fog.far = k.far;
    this.renderer.toneMappingExposure = k.exposure;
    FIELD.cloth.setRGB(...k.cloth); FIELD.sun.set(...k.sun).normalize(); FIELD.dark = k.snow ? 0.34 : 0.5;
    // Soldiers walk through the light of the lamps
    const lit = [...lamps]; FIELD.lamp = lit.length ? (x, y, z, to) => lampAt(lit, x, y, z, null, to) : null;
    this.sun.color.setHex(k.sunColor); this.sun.intensity = k.sunPower; this.sun.position.set(...k.sun).normalize().multiplyScalar(150);
    this.hemi.color.setHex(k.sky); this.hemi.groundColor.setHex(k.bounce); this.hemi.intensity = LOW ? k.ambient * 1.35 : k.ambient;
    const c = this.sun.shadow.camera, e = HALF * 1.32 + 4; c.left = c.bottom = -e; c.right = c.top = e; c.near = 10; c.far = 300; c.updateProjectionMatrix();
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Give back the memory of every arena except the one on screen. */
  private forget(keep: MapId) {
    for (const [id, b] of this.built) {
      if (id === keep) continue;
      b.group.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh && !(o as THREE.Points).isPoints) return; m.geometry.dispose(); (m.material as THREE.Material).dispose(); (o as THREE.InstancedMesh).dispose?.(); m.customDepthMaterial?.dispose(); });
      b.env.dispose(); for (const t of b.own) t.dispose(); this.built.delete(id);
    }
    this.waits = [];
  }

  private lean = 0;
  /** Less undergrowth while the frame rate is poor: 0 all of it, 3 none. */
  thin(lean: number) { this.lean = lean; for (const m of this.near) { const all = m.userData.all ??= m.count; m.count = Math.ceil(all * [1, 0.5, 0.25, 0][lean]); } }

  private build(k: Look, near: THREE.InstancedMesh[]): THREE.Group {
    seed = 7;
    const g = new THREE.Group(), snow = k.snow;
    const solid = (o: THREE.Object3D) => { o.castShadow = o.receiveShadow = true; o.renderOrder = -3; g.add(o); };

    // Ground: two blended textures; paths and the surroundings of buildings use the second one
    const ext = HALF + 22, seg = MIN ? 84 : LOW ? 120 : 170, gg = new THREE.PlaneGeometry(ext * 2, ext * 2, seg, seg).rotateX(-Math.PI / 2), gp = gg.attributes.position;
    const mix = new Float32Array(gp.count), ao = new Float32Array(gp.count), lit = new Float32Array(gp.count * 3), lc = new THREE.Color(), UPN = [0, 1, 0], town = k.ground[0] === 'dune2';
    const walls = boxes.filter((b) => b.mat !== 'none' && b.mat !== 'wood');
    for (let i = 0; i < gp.count; i++) {
      const x = gp.getX(i), z = gp.getZ(i), y = groundHeight(x, z); gp.setY(i, y);
      let d = 99; for (const b of walls) d = Math.min(d, Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.z0 - z, 0, z - b.z1)));
      const path = k.paths === false ? 9 : Math.min(Math.abs(x - z * 0.9 + Math.sin(z * 0.1) * 6), Math.abs(x + z * 1.05 + Math.sin(x * 0.12) * 5));
      const n = Math.sin(x * 0.9) * Math.cos(z * 0.8) * 0.25;
      mix[i] = Math.max(0, Math.min(1, Math.max((town ? 0.75 : 1.2) - d / (town ? 2.5 : 4), (snow ? 0.95 : 1.15) - path / 2.6) + n));
      if (k.sea && k.sea.length && k.ground[1] === 'beach') mix[i] = Math.max(mix[i], Math.min(1, (2.05 - y) / 0.7 + n)); // sand along the water
      if (lamps.length) { lampAt(lampsNear(x, y, z, x, y, z), x, y + 0.05, z, UPN, lc); lit.set([lc.r, lc.g, lc.b], i * 3); }
      ao[i] = d < 8 ? Math.max(0.15, openness(x, y + 0.05, z, 0, 1, 0, [...nearby(x, z, 7)].filter((b) => b.mat !== 'none'), false)) : 1;
    }
    // Soft shade under the trees
    for (const t of trees) for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
      const cx = Math.round((t.x + ext) / (2 * ext) * seg) + i, cz = Math.round((t.z + ext) / (2 * ext) * seg) + j; if (cx < 0 || cz < 0 || cx > seg || cz > seg) continue;
      const q = cz * (seg + 1) + cx, d = Math.hypot(gp.getX(q) - t.x, gp.getZ(q) - t.z); ao[q] = Math.min(ao[q], 0.62 + d * 0.11);
    }
    gg.setAttribute('aMix', new THREE.BufferAttribute(mix, 1)); gg.setAttribute('aAO', new THREE.BufferAttribute(ao, 1)); gg.computeVertexNormals(); if (lamps.length) gg.setAttribute('aLamp', new THREE.BufferAttribute(lit, 3));
    const groundMat = (far: boolean) => {
      const m = extend(LOW ? new THREE.MeshLambertMaterial({ map: this.tex(`tex/${k.ground[0]}_d.jpg`) }) : new THREE.MeshStandardMaterial({ map: this.tex(`tex/${k.ground[0]}_d.jpg`), normalMap: far ? null : this.normal(k.ground[0]), roughness: 0.96 }), { ao: !far, lamp: !far && !!lamps.length });
      const base = m.onBeforeCompile, B = this.tex(`tex/${k.ground[1]}_d.jpg`);
      m.customProgramCacheKey = () => `ground${far}${k.ground[0]}${lamps.length > 0}`;
      m.onBeforeCompile = (s, r) => {
        base.call(m, s, r);
        Object.assign(s.uniforms, { uB: { value: B }, tA: { value: new THREE.Color(k.tintA) }, tB: { value: new THREE.Color(k.tintB) }, uS: { value: new THREE.Vector2(1 / k.metres[0], 1 / k.metres[1]) } });
        s.vertexShader = 'varying vec3 vW;\n' + (far ? '' : 'attribute float aMix; varying float vMix;\n') + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\nvW = position;${far ? '' : 'vMix = aMix;'}`);
        s.fragmentShader = 'uniform sampler2D uB; uniform vec3 tA, tB; uniform vec2 uS; varying vec3 vW;\n' + (far ? '' : 'varying float vMix;\n') + s.fragmentShader.replace('#include <map_fragment>', `
          vec2 p = vW.xz * uS.x; vec3 a = texture2D(map, p).rgb${MIN ? '' : ', big = texture2D(map, p * .11 + .3).rgb'};
          float lum = ${MIN ? '1.' : 'dot(big, vec3(.33)) / max(.06, dot(textureLod(map, p, 8.).rgb, vec3(.33)))'};
          a = mix(vec3(dot(a, vec3(.3, .6, .1))), a, ${k.ground[0] === 'grass' ? '.5' : '.85'}) * tA * mix(1., lum, .75);
          ${far ? 'vec3 c = a;' : `vec3 b = texture2D(uB, vW.xz * uS.y).rgb * tB;
          float k = smoothstep(.3, .7, vMix + (dot(a, vec3(.33)) - dot(b, vec3(.33))) * -.6 + (lum - 1.) * .4);
          vec3 c = mix(a, b, k);`}
          diffuseColor.rgb *= c;`);
        if (!LOW && !far) s.fragmentShader = s.fragmentShader.replaceAll('vNormalMapUv', '(vW.xz * uS.x)');
      };
      return m;
    };
    const ground = new THREE.Mesh(gg, groundMat(false)); ground.receiveShadow = true; ground.renderOrder = 3; g.add(ground);
    // Hills beyond the arena: coarse mesh, tucked under the detailed one
    const fg = new THREE.PlaneGeometry(760, 760, 76, 76).rotateX(-Math.PI / 2), fp = fg.attributes.position;
    for (let i = 0; i < fp.count; i++) { const x = fp.getX(i), z = fp.getZ(i); fp.setY(i, groundHeight(x, z) - (Math.max(Math.abs(x), Math.abs(z)) < ext - 1 ? 8 : 0)); }
    fg.computeVertexNormals(); const hills = new THREE.Mesh(fg, groundMat(true)); hills.renderOrder = 4; g.add(hills);

    // Buildings, one mesh per material
    const order: Mat[] = ['concrete', 'brick', 'metal', 'wood', 'container', 'floor', 'plaster', 'worn', 'sheet', 'tiles', 'cloth', 'asphalt', 'stone', 'facade', 'thatch'];
    for (const m of order) {
      const a = boxes.filter((b) => b.mat === m), d = decor.filter((b) => b.mat === m), top = roofs.filter((r) => r.mat === m); if (!a.length && !d.length && !top.length) continue;
      const parts = [a.length ? boxGeometry(a, METRES[m], LOW ? 1.5 : 1.1, true) : null, d.length ? boxGeometry(d, METRES[m], 9, false) : null, ...top.map((r) => gable(r, METRES[m]))].filter(Boolean) as THREE.BufferGeometry[];
      const cloth = m === 'cloth', map = m === 'cloth' ? 'plaster' : m;
      const x: Extra = { ao: true, streak: ['plaster', 'concrete', 'brick', 'sheet', 'container'].includes(m), lamp: !!lamps.length, lit: m === 'facade' ? 1.5 : 0, vary: !cloth && m !== 'facade' && m !== 'tiles' && m !== 'container' && m !== 'sheet', snow: m === 'floor' && !snow ? 0 : snow };
      solid(new THREE.Mesh(parts.length > 1 ? mergeGeometries(parts)! : parts[0], surface({
        map: m === 'facade' ? facade() : this.tex(`tex/${map}_d.jpg`), normalMap: m === 'facade' ? null : this.normal(map), vertexColors: true, color: m === 'stone' ? (k.jungle ? 0xfff6e2 : 0xffffff) : m === 'thatch' ? 0xffdf9c : m === 'concrete' ? 0xc6c9e6 : m === 'brick' ? (k.ground[0] === 'asphalt' ? 0xb9d4e0 : 0x9fb0b8) : 0xffffff, side: cloth ? THREE.DoubleSide : THREE.FrontSide,
        roughness: m === 'metal' || m === 'container' || m === 'sheet' ? 0.6 : 0.92, metalness: m === 'metal' || m === 'sheet' ? 0.35 : m === 'container' ? 0.15 : 0,
      }, x)));
    }

    // Lamps, neon signs and window panes: they shine by themselves
    const shine = decor.concat(boxes).filter((b) => b.mat === 'glow');
    if (shine.length) {
      const geo = boxGeometry(shine, 1, 9, false), c = geo.attributes.color as THREE.BufferAttribute; for (let i = 0; i < c.count; i++) { const top = Math.max(c.getX(i), c.getY(i), c.getZ(i)), q = top > 0.3 ? 1.7 : 1; c.setXYZ(i, c.getX(i) * q + (q > 1 ? 0.12 : 0), c.getY(i) * q + (q > 1 ? 0.12 : 0), c.getZ(i) * q + (q > 1 ? 0.12 : 0)); }
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true })); m.renderOrder = -3; g.add(m);
    }
    if (water !== null && k.sea) g.add(sea(k, water));

    // Props
    const kinds = new Map<PropKind, typeof props>(); for (const p of props) kinds.get(p.kind)?.push(p) ?? kinds.set(p.kind, [p]);
    const col = new THREE.Color();
    for (const [kind, all] of kinds) for (const list of kind === 'car' ? BODIES.map((_, b) => all.filter((p) => (p.v ?? 0) % 4 === b)).filter((l) => l.length) : [all]) {
      const draw: [THREE.BufferGeometry, THREE.Material, '' | 'paint' | 'wreck' | 'wreckpaint'][] = [];
      if (kind === 'car') {
        const body = BODIES[(list[0].v ?? 0) % 4], whole = buildCar(body), burnt = buildCar(body, true), sx = { snow, roof: true };
        draw.push([whole.paint, surface({ vertexColors: true, roughness: 0.3, metalness: 0.55, envMapIntensity: 1.15 }, sx), 'paint'], [whole.glass, surface({ vertexColors: true, roughness: 0.06, metalness: 0.85, envMapIntensity: 1.7 }, {}), ''], [whole.trim, surface({ vertexColors: true, roughness: 0.55, metalness: 0.15 }, {}), '']);
        draw.push([burnt.paint, surface({ vertexColors: true, color: 0x5a534c, roughness: 0.95, metalness: 0.1 }, {}), 'wreckpaint'], [burnt.trim, surface({ vertexColors: true, color: 0x8a8076, roughness: 0.95, metalness: 0.05 }, {}), 'wreck']);
      } else if (kind === 'bag') draw.push([bag(), surface({ map: this.tex('tex/plaster_d.jpg'), color: snow ? 0xb5b2a4 : 0xc2ad86, roughness: 1 }, { snow, roof: true }), '']);
      else if (kind === 'crate') draw.push([crate(), surface({ map: this.tex('tex/wood_d.jpg'), normalMap: this.normal('wood'), color: 0xe6d8c2, roughness: 0.9 }, { snow, roof: true }), '']);
      else for (const src of this.models.get(kind)!) {
        const o = src.material as THREE.MeshStandardMaterial, rock = kind.includes('rock_') || kind.includes('boulder'), palm = kind === 'quiver_tree_02';
        draw.push([src.geometry, surface({ map: o.map, normalMap: LOW ? null : o.normalMap, roughness: 0.88, side: palm || rock ? THREE.DoubleSide : THREE.FrontSide },
          { snow: palm ? 0 : snow, roof: true, dye: rock ? new THREE.Color(k.rock ?? (snow ? 0x6b7078 : town ? 0xa98862 : 0x77736a)) : undefined }), '']);
      }
      const shade = list.map((p) => {
        const near = [...nearby(p.x, p.z, 7)].filter((b) => b.mat !== 'none'), open = kind === 'bag' ? 0.82 + rnd() * 0.3 : 0.45 + 0.55 * openness(p.x, p.y + 1.2 * Math.min(1, p.s), p.z, 0, 1, 0, near, false);
        return covered(p.x, p.y + 0.5, p.z, near) ? Math.min(0.6, open) : open;
      });
      for (const [geo, mat, flag] of draw) {
        const mesh = new THREE.InstancedMesh(geo, mat, list.length), idx = list.map((p) => props.indexOf(p));
        list.forEach((p, i) => {
          if (kind === 'old_tyre') mesh.setMatrixAt(i, M.compose(P.set(p.x, p.y, p.z), Q.setFromEuler(new THREE.Euler(Math.PI / 2, 0, p.r)), S.setScalar(p.s)).multiply(new THREE.Matrix4().makeTranslation(0, -0.3, 0)));
          else place(mesh, i, p.x, p.y, p.z, p.r, p.s);
          mesh.setColorAt(i, col.setScalar(shade[i])); if (lamps.length) { lampAt(lampsNear(p.x, p.y, p.z, p.x, p.y, p.z), p.x, p.y + 0.9, p.z, null, lc); col.r += lc.r * 0.7; col.g += lc.g * 0.7; col.b += lc.b * 0.7; mesh.setColorAt(i, col); }
          if (flag === 'paint') { col.setScalar(shade[i]); if (lamps.length) col.add(lc.clone().multiplyScalar(0.7)); mesh.setColorAt(i, col.multiply(paintOf(p.v))); }
        });
        if (flag.startsWith('wreck')) { // burnt-out shell, hidden until the car goes up
          mesh.userData.widx = idx; const real = (mesh.userData.keep = new Map<number, THREE.Matrix4>()) as Map<number, THREE.Matrix4>;
          list.forEach((_, i) => { const a = new THREE.Matrix4(); mesh.getMatrixAt(i, a); real.set(i, a); mesh.setMatrixAt(i, NOTHING); });
        } else if (EXPLOSIVE[kind] || BREAKABLE[kind]) mesh.userData.pidx = idx; // so a prop that breaks can vanish
        solid(mesh);
      }
    }

    this.forest(k, g);
    this.undergrowth(k, g, near, mix, ext, seg);
    if (k.weather) g.add(this.weather(k.weather));
    return g;
  }

  /** Show the arena with exactly these props missing (barrels that have blown up). */
  breakProps(gone: ReadonlySet<number>) {
    this.level.traverse((o) => {
      const idx = o.userData.pidx as number[] | undefined, wreck = o.userData.widx as number[] | undefined; if (!idx && !wreck) return;
      const m = o as THREE.InstancedMesh, keep = (m.userData.keep ??= new Map<number, THREE.Matrix4>()) as Map<number, THREE.Matrix4>;
      if (wreck) wreck.forEach((pi, j) => m.setMatrixAt(j, gone.has(pi) ? keep.get(j)! : NOTHING));
      else idx!.forEach((pi, j) => {
        if (gone.has(pi) && !keep.has(j)) { const a = new THREE.Matrix4(); m.getMatrixAt(j, a); keep.set(j, a); m.setMatrixAt(j, NOTHING); }
        else if (!gone.has(pi) && keep.has(j)) { m.setMatrixAt(j, keep.get(j)!); keep.delete(j); }
      });
      m.instanceMatrix.needsUpdate = true;
    });
  }

  private forest(k: Look, g: THREE.Group) {
    const bark = surface({ map: this.tex('tex/bark_d.jpg'), color: k.snow ? 0x7d7d82 : 0xa8a59c, normalMap: this.normal('bark'), roughness: 1 }, { snow: k.snow });
    const cards = (list: THREE.BufferGeometry[]) => mergeGeometries(list)!, tiles = new Map<string, Tree[]>();
    /** Round shading for a card, plus darker leaves towards the middle of the crown. */
    const round = (q: THREE.BufferGeometry, cy: number, flat: number, dark: (x: number, y: number, z: number) => number) => {
      const p = q.attributes.position, n = q.attributes.normal, c = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) { P.set(p.getX(i), (p.getY(i) - cy) * flat + 0.8, p.getZ(i)).normalize(); n.setXYZ(i, P.x, P.y, P.z); const d = dark(p.getX(i), p.getY(i), p.getZ(i)); c.set([d, d, d], i * 3); }
      q.setAttribute('color', new THREE.BufferAttribute(c, 3)); return q;
    };
    const leafMat = (n: string, sway: number) => { const map = this.card(n), m = surface({ map, alphaTest: 0.4, side: THREE.DoubleSide, vertexColors: true, roughness: 0.9 }, { leaf: true, sway }); return { m, depth: new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.4, side: THREE.DoubleSide }) }; };

    const s = k.snow ? '_snow' : '', leaf = leafMat('leaf', 0.006), fir = leafMat('fir' + s, 0.004), core = leafMat('fircore' + s, 0.003);
    /** A trunk that is not a pipe: roots spread at the foot, it leans, bulges and thins towards the top. */
    const trunkAt = (y: number, h: number, bx: number, bz: number, seed: number): [number, number] => { const t = y / h; return [bx * t * t + 0.1 * Math.sin(y * 1.3 + seed) * t, bz * t * t + 0.1 * Math.cos(y * 1.1 + seed * 2) * t]; };
    const trunkGeo = (h: number, r0: number, r1: number, bx: number, bz: number, seed: number, flare = 0.9) => {
      const g = new THREE.CylinderGeometry(r1, r0, h, MIN ? 6 : 10, MIN ? 5 : 12, true).translate(0, h / 2, 0), p = g.attributes.position, uv = g.attributes.uv;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i), ang = Math.atan2(z, x), roots = 1 + flare * Math.exp(-y * 2.4) * (0.55 + 0.45 * Math.sin(ang * 5 + seed)), k = roots * (1 + 0.05 * Math.sin(y * 4.2 + seed * 3 + ang)), [ox, oz] = trunkAt(y, h, bx, bz, seed);
        p.setXYZ(i, x * k + ox, y, z * k + oz); uv.setY(i, uv.getY(i) * h * 0.35);
      }
      g.computeVertexNormals(); return g;
    };
    /** A limb leaving the trunk at height y, tapering, with a small fork near its end. Returns the tip. */
    const limb = (out: THREE.BufferGeometry[], from: THREE.Vector3, dir: THREE.Vector3, len: number, r0: number, depth = 0): THREE.Vector3 => {
      const g = new THREE.CylinderGeometry(r0 * 0.28, r0, len, 6, 1, true).translate(0, len / 2, 0).applyQuaternion(Q.setFromUnitVectors(UPV, dir)).translate(from.x, from.y, from.z); out.push(g);
      const tip = from.clone().addScaledVector(dir, len);
      if (depth < 1 && !LOW) for (const sgn of [-1, 1]) { const d2 = dir.clone().add(new THREE.Vector3(sgn * (0.5 + rnd() * 0.4), 0.25 + rnd() * 0.3, (rnd() - 0.5) * 0.8)).normalize(); limb(out, from.clone().addScaledVector(dir, len * 0.62), d2, len * 0.5, r0 * 0.3, 1); }
      return tip;
    };
    const UPV = new THREE.Vector3(0, 1, 0);
    /** One broadleaf tree: trunk and limbs, and clumps of leafy twigs on the limb ends. Several are made, so a wood is not a row of copies. */
    const broadleaf = () => {
      const h = 4.6 + rnd() * 1.4, seed = rnd() * 9, bx = (rnd() - 0.5) * 0.9, bz = (rnd() - 0.5) * 0.9, wood: THREE.BufferGeometry[] = [trunkGeo(h, 0.3 + rnd() * 0.06, 0.1, bx, bz, seed)], crown: THREE.BufferGeometry[] = [];
      const clump = (c: THREE.Vector3, n: number, spread: number) => {
        for (let i = 0; i < n; i++) { const a = rnd() * 6.28, rr = spread * Math.sqrt(rnd()), sz = 2.3 + rnd() * 1.3;
          crown.push(round(new THREE.PlaneGeometry(sz, sz).rotateX((rnd() - 0.5) * 1.1).rotateY(rnd() * 6.28).translate(c.x + Math.cos(a) * rr, c.y + (rnd() - 0.3) * spread * 0.8, c.z + Math.sin(a) * rr), 5, 1, (x, y, z) => Math.min(0.98, 0.38 + Math.hypot(x, z) * 0.1 + (y - 4) * 0.1))); }
      };
      const nl = MIN ? 4 : LOW ? 5 : 7;
      for (let i = 0; i < nl; i++) {
        const y0 = h * (0.5 + 0.4 * (i / nl)) + rnd() * 0.3, a = i * 2.4 + rnd() * 0.8, pitch = 0.55 + rnd() * 0.5, [ox, oz] = trunkAt(y0, h, bx, bz, seed);
        const dir = new THREE.Vector3(Math.cos(a) * Math.sin(pitch), Math.cos(pitch), Math.sin(a) * Math.sin(pitch)).normalize(), tip = limb(wood, new THREE.Vector3(ox, y0, oz), dir, 2.4 + rnd() * 1.6, 0.11 + rnd() * 0.04);
        clump(tip, MIN ? 4 : 6, 1.25);
      }
      const [tx, tz] = trunkAt(h, h, bx, bz, seed); clump(new THREE.Vector3(tx, h + 1.2, tz), MIN ? 5 : 9, 1.5);
      return { trunk: mergeGeometries(wood)!, parts: [{ geo: cards(crown), ...leaf }] };
    };
    // Fir: whorls of drooping branches around crossed silhouettes
    const rings = MIN ? 6 : LOW ? 7 : 9, spruce = () => {
      const boughs: THREE.BufferGeometry[] = [], off = rnd() * 6.28;
      for (let l = 0; l < rings; l++) for (let i = 0; i < 5; i++) {
        const f = l / (rings - 1), len = (3 - f * 2.2) * (0.9 + rnd() * 0.25), w = len * 0.72;
        boughs.push(round(new THREE.PlaneGeometry(w, len, 1, 1).translate(0, len * 0.46, 0).rotateX(Math.PI / 2 + 0.28 - f * 0.5 + (rnd() - 0.5) * 0.25).rotateY(i * 1.257 + l * 0.7 + off + (rnd() - 0.5) * 0.35).translate(0, 2.75 + f * 5.9, 0), 4, 0.25, (x, _y, z) => 0.5 + Math.hypot(x, z) * 0.28));
      }
      const heart = [0, 1.05, 2.1].map((r) => round(new THREE.PlaneGeometry(5.4, 9.2).translate(0, 5.5, 0).rotateY(r + off), 4, 0.2, (x, y, z) => 0.5 + Math.hypot(x, z) * 0.16 + y * 0.02));
      const stubs: THREE.BufferGeometry[] = [trunkGeo(9.4, 0.24, 0.03, (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.5, rnd() * 9, 0.8)]; // bare lower branches, dead and thin
      if (!LOW) for (let i = 0; i < 8; i++) limb(stubs, new THREE.Vector3(0, 0.8 + i * 0.3, 0), new THREE.Vector3(Math.cos(i * 2.4), -0.1 + rnd() * 0.3, Math.sin(i * 2.4)).normalize(), 0.9 + rnd() * 0.5, 0.025, 1);
      return { trunk: mergeGeometries(stubs)!, parts: [{ geo: cards(boughs), ...fir }, { geo: cards(heart), ...core }], heart };
    };
    const woods = Array.from({ length: LOW ? 1 : 3 }, broadleaf), spruces = Array.from({ length: LOW ? 1 : 2 }, spruce), heart = spruces[0].heart;
    // Palm: a bent trunk and long fronds that hang over
    const bend = (t: number) => 0.9 * t * t, stem = new THREE.CylinderGeometry(0.13, 0.22, 7, MIN ? 6 : 9, 7).translate(0, 3.5, 0), sp = stem.attributes.position;
    for (let i = 0; i < sp.count; i++) { const t = sp.getY(i) / 7; sp.setX(i, sp.getX(i) * (1 + 0.5 * Math.max(0, 0.12 - t) * 8) + bend(t)); } stem.computeVertexNormals(); const su = stem.attributes.uv; for (let i = 0; i < su.count; i++) su.setY(i, su.getY(i) * 3);
    const fronds: THREE.BufferGeometry[] = [], nf = MIN ? 11 : LOW ? 14 : 20;
    for (let i = 0; i < nf; i++) {
      const f = new THREE.PlaneGeometry(1.15, 3.5, 2, MIN ? 3 : 5).translate(0, 1.75, 0), p = f.attributes.position, up = 1.15 - (i / nf) * 1.5, len = 0.9 + rnd() * 0.25;
      for (let j = 0; j < p.count; j++) { const s = p.getY(j) / 3.5, x = p.getX(j), out = s * 3.5 * len, a = up - s * 1.25; p.setXYZ(j, x, Math.sin(a) * out * 0.85 - Math.abs(x) * 0.42, -Math.cos(a * 0.8) * out * 0.95); }
      f.computeVertexNormals(); f.rotateY(i * 2.4 + rnd() * 0.3).translate(bend(1), 6.95, 0); fronds.push(round(f, 5, 0.5, (x, _y, z) => 0.62 + Math.hypot(x - 0.9, z) * 0.14));
    }
    const kinds = new Set(trees.map((t) => t.kind)), palm = kinds.has('palm') ? leafMat('palm', 0.008) : leaf;
    const set = { palm: [{ trunk: stem, parts: [{ geo: cards(fronds), ...palm }] }], leaf: woods, fir: spruces };
    for (const t of trees) { const n = set[t.kind].length, v = Math.abs(Math.floor(t.x * 7.3 + t.z * 3.1)) % n, key = `${t.kind},${v},${Math.floor(t.x / 36)},${Math.floor(t.z / 36)}`; tiles.get(key)?.push(t) ?? tiles.set(key, [t]); }
    const tint = new THREE.Color();
    for (const list of tiles.values()) {
      const kind = list[0].kind, d = set[kind][Math.abs(Math.floor(list[0].x * 7.3 + list[0].z * 3.1)) % set[kind].length], trunk = new THREE.InstancedMesh(d.trunk, bark, list.length); trunk.castShadow = trunk.receiveShadow = true;
      list.forEach((t, i) => place(trunk, i, t.x, t.y - 0.2, t.z, t.r, t.s * (kind === 'fir' ? 1.05 : 1))); trunk.computeBoundingSphere(); g.add(trunk);
      for (const q of d.parts) {
        const m = new THREE.InstancedMesh(q.geo, q.m, list.length); m.castShadow = true; m.receiveShadow = !LOW; m.customDepthMaterial = q.depth;
        list.forEach((t, i) => { const h = t.s * (kind === 'fir' ? 1.05 : 1); place(m, i, t.x, t.y - 0.2, t.z, t.r, h, h * (0.94 + (i % 5) * 0.04), h); const j = 0.85 + ((i * 7) % 10) * 0.035; m.setColorAt(i, kind === 'palm' ? tint.setRGB(0.62 * j, 0.6 * j, 0.5 * j) : kind === 'leaf' ? (k.jungle || k.plan ? tint.setRGB(0.42 * j, 0.62 * j, 0.32 * j) : tint.setRGB(0.56 * j, 0.64 * j, 0.42 * j)) : tint.setScalar(j * (k.snow ? 1 : 0.95))); });
        m.computeBoundingSphere(); g.add(m);
      }
    }
    // Forest on the hills around the arena: silhouettes only
    if (k.far_trees) {
      const count = Math.round(k.far_trees * (MIN ? 0.55 : 1)), wild = k.jungle, m = new THREE.InstancedMesh(wild ? cards(Array.from({ length: 6 }, (_, i) => round(new THREE.PlaneGeometry(6.4, 6.4).rotateX((rnd() - 0.5) * 0.7).rotateY(i * 1.05).translate(Math.cos(i * 2) * 1.2, 4.2 + (i % 3) * 1.5, Math.sin(i * 2) * 1.2), 3, 1, (_x, y) => 0.3 + y * 0.07))) : cards(heart), wild ? leaf.m : core.m, count);
      for (let i = 0; i < count; i++) {
        const a = rnd() * 6.28, r = HALF + 8 + Math.pow(rnd(), 1.3) * 95, c = Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))), x = Math.cos(a) / c * r, z = Math.sin(a) / c * r, h = (wild ? 1.25 : 0.9) + rnd() * 0.8;
        place(m, i, x, groundHeight(x, z) - (wild ? 3 * h : 0.5), z, rnd() * 6.28, h, h * (0.9 + rnd() * 0.4), h); const j = (0.75 + rnd() * 0.35) * (k.snow ? 1 : 0.9); m.setColorAt(i, wild ? tint.setRGB(0.42 * j, 0.6 * j, 0.34 * j) : tint.setScalar(j));
      }
      g.add(m);
    } else if (k.ground[0] === 'dune2') {
      // Desert rim: weathered outcrops
      const src = this.models.get('namaqualand_boulder_04')![0], m = new THREE.InstancedMesh(src.geometry, surface({ map: (src.material as THREE.MeshStandardMaterial).map }, { dye: new THREE.Color(0xb08a60) }), 60);
      for (let i = 0; i < 60; i++) { const a = i / 60 * 6.28 + rnd() * 0.1, r = HALF + 22 + rnd() * 80, x = Math.cos(a) * r * 1.2, z = Math.sin(a) * r * 1.2, h = 3 + rnd() * 9; place(m, i, x, groundHeight(x, z) - h * 0.5, z, rnd() * 6.28, h * (1 + rnd()), h, h * (1 + rnd() * 0.6)); }
      g.add(m);
    }
  }

  private undergrowth(k: Look, g: THREE.Group, near: THREE.InstancedMesh[], mix: Float32Array, ext: number, seg: number) {
    const kinds = [
      { card: 'grass', w: 1.7, h: 0.85, count: (MIN ? 2000 : LOW ? 5200 : 15000) * k.grass, far: MIN ? 26 : LOW ? 38 : 62, tint: k.grassTint, min: 0.5, gap: 0.4 },
      { card: 'fern', w: 1.9, h: 1.0, count: (k.fern ?? 0) * (MIN ? 0.3 : LOW ? 0.6 : 1), far: MIN ? 30 : LOW ? 45 : 70, tint: 0xb9c79a, min: 0.6, gap: 0.5 },
      { card: 'bush', w: 1.7, h: 1.6, count: (MIN ? 240 : 420) * k.bush, far: MIN ? 40 : LOW ? 60 : 90, tint: k.snow ? 0xdde2ea : 0xfff2d8, min: 0.45, gap: 0.8 },
    ];
    const c = new THREE.Color();
    for (const t of kinds) {
      if (t.count < 1) continue;
      const geo = mergeGeometries([0, 1.2, 2.3].map((r) => new THREE.PlaneGeometry(t.w, t.h).translate(0, t.h * 0.47, 0).rotateY(r)))!, p = geo.attributes.position, nn = geo.attributes.normal, col = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) { nn.setXYZ(i, 0, 1, 0); col.fill(p.getY(i) < 0.2 ? 0.55 : 1.15, i * 3, i * 3 + 3); } // roots sit in shade
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const mat = surface({ map: this.card(t.card), alphaTest: 0.3, side: THREE.DoubleSide, vertexColors: true, roughness: 1 }, { leaf: true, sway: 0.05, fade: t.far });
      const tiles = new Map<string, [number, number][]>();
      for (let i = 0, n = 0; i < t.count * 4 && n < t.count; i++) {
        const x = (rnd() * 2 - 1) * (HALF + 6), z = (rnd() * 2 - 1) * (HALF + 6), gi = Math.round((z + ext) / (2 * ext) * seg) * (seg + 1) + Math.round((x + ext) / (2 * ext) * seg);
        if (mix[gi] > 0.35 || [...nearby(x, z, t.gap)].some((b) => x > b.x0 - t.gap && x < b.x1 + t.gap && z > b.z0 - t.gap && z < b.z1 + t.gap)) continue;
        // Grow in patches
        if (Math.sin(x * 0.21 + 1) * Math.cos(z * 0.19) + rnd() * 0.9 < 0.1) continue;
        n++; const key = `${Math.floor(x / 18)},${Math.floor(z / 18)}`; tiles.get(key)?.push([x, z]) ?? tiles.set(key, [[x, z]]);
      }
      for (const list of tiles.values()) {
        const m = new THREE.InstancedMesh(geo, mat, list.length); m.receiveShadow = true; m.userData.far = t.far;
        list.forEach(([x, z], i) => { const s = t.min + rnd() * 0.75; place(m, i, x, groundHeight(x, z) - 0.04, z, rnd() * 6.28, s); m.setColorAt(i, c.setHex(t.tint).multiplyScalar(0.8 + rnd() * 0.45)); });
        m.computeBoundingSphere(); g.add(m); near.push(m);
      }
    }
  }

  /** Snowflakes or drifting dust in a box that follows the camera. */
  private weather(kind: 'snow' | 'dust'): THREE.Points {
    const n = kind === 'snow' ? (MIN ? 500 : LOW ? 1400 : 2600) : MIN ? 90 : 260, pos = new Float32Array(n * 3); for (let i = 0; i < pos.length; i++) pos[i] = rnd() * 40;
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uTime: clock, c: { value: new THREE.Color(kind === 'snow' ? 0xf4f8ff : 0xffe2b0) } },
      vertexShader: `uniform float uTime; varying float a; void main(){
        vec3 v = ${kind === 'snow' ? 'vec3(1.1, -2.1, .6)' : 'vec3(1.6, .15, .5)'}; vec3 p = position + v * uTime + vec3(sin(uTime + position.z), 0., cos(uTime * .8 + position.x)) * .35;
        p = mod(p - cameraPosition, 40.) - 20. + cameraPosition; vec4 q = viewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * q;
        a = smoothstep(20., 12., length(q.xyz)) * smoothstep(.4, 1.6, -q.z); gl_PointSize = ${kind === 'snow' ? '42.' : '26.'} * fract(position.x * 7.) / max(.5, -q.z) + 1.; }`,
      fragmentShader: `uniform vec3 c; varying float a; void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(c, a * smoothstep(.5, .1, d) * ${kind === 'snow' ? '.85' : '.4'}); }`,
    });
    const p = new THREE.Points(geo, m); p.frustumCulled = false; return p;
  }

  /** Undergrowth outside its fade distance is skipped entirely. */
  follow(p: THREE.Vector3) { for (const m of this.near) m.visible = m.boundingSphere!.center.distanceTo(p) < m.userData.far + m.boundingSphere!.radius; }
}

/** Top-down drawing of the arena for the minimap. */
export function mapImage(size: number, k: Look): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d')!, s = size / (HALF * 2), snow = k.snow > 0, dry = k.ground[0] === 'dune2';
  g.fillStyle = k.plan?.[0] ?? (snow ? '#8e9aa6' : dry ? '#a58d69' : '#5c6546'); g.fillRect(0, 0, size, size);
  if (water !== null && k.ground[1] === 'beach') for (let i = 0; i < 120; i++) for (let j = 0; j < 120; j++) { const h = groundHeight((i + 0.5) / 120 * HALF * 2 - HALF, (j + 0.5) / 120 * HALF * 2 - HALF); if (h < water || h > 1.9) { g.fillStyle = h < water ? '#3f93a6' : '#7f8f52'; g.fillRect(i * size / 120, j * size / 120, size / 120 + 1, size / 120 + 1); } }
  g.fillStyle = k.plan?.[1] ?? (snow ? '#6d7c84' : '#434b2f'); for (const t of trees) { g.beginPath(); g.arc((t.x + HALF) * s, (t.z + HALF) * s, 1.7 * s, 0, 7); g.fill(); }
  const col: Partial<Record<Mat, string>> = { floor: '#8d8a80', concrete: '#e2e2dc', brick: '#d59a7d', metal: '#aab3b6', wood: '#8a6b45', plaster: '#f0dfbf', worn: '#f0dfbf', sheet: '#dfe6e8', asphalt: '#5b6a73', stone: '#cfcab8', thatch: '#c8aa72' };
  for (const r of roofs) { g.fillStyle = col[r.mat] ?? '#ccc'; g.fillRect((r.x - r.w / 2 + HALF) * s, (r.z - r.d / 2 + HALF) * s, r.w * s, r.d * s); }
  for (const b of [...boxes].sort((a: Box, d: Box) => a.y1 - d.y1)) {
    g.fillStyle = b.mat === 'none' && k.plan ? k.plan[2] : b.mat === 'none' ? (snow ? '#5f6a72' : dry ? '#7a6548' : '#85826f') : b.mat === 'container' ? '#' + b.tint.toString(16).padStart(6, '0') : col[b.mat] ?? '#ccc';
    if (b.mat === 'none' && b.x1 - b.x0 < 0.6 && b.z1 - b.z0 < 0.6) continue;
    g.fillRect((b.x0 + HALF) * s, (b.z0 + HALF) * s, Math.max(1.5, (b.x1 - b.x0) * s), Math.max(1.5, (b.z1 - b.z0) * s));
  }
  return c;
}
