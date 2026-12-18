import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { groundHeight, rayWorld } from '../../shared/map.ts';
import { THROW, WEAPONS } from '../../shared/sim.ts';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fragGrenade, gunModel, pullRing, smokeGrenade } from './gunmodel.ts';
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';
import { LOW, MIN, extend } from './materials.ts';

export interface Pose {
  x: number; y: number; z: number; yaw: number; pitch: number; vx: number; vz: number;
  ground: boolean; climb: boolean; st: number; lean: number; ads: boolean; reload: boolean; alive: boolean; w: number;
  /** 0 no throw, 1 pin out and arm back, 2 letting go. */ toss: number; kind: number;
}

// --- Guns: models in guns.glb, barrel along -Z, origin at the pistol grip ---
/** muzzle and left hand are distances along the barrel; sight is the line the eye looks along when aiming; optic: aiming fills the screen with the view through it. */
const GUNS = [
  { node: 'rifle', muzzle: -0.64, bore: 0.034, left: [-0.01, 0.035, -0.27], sight: [0, 0.152, -0.1], mag: [0, -0.1, -0.16], optic: false },
  { node: 'shotgun', muzzle: -0.75, bore: 0.083, left: [0.0, 0.016, -0.28], sight: [0, 0.128, -0.2], mag: [0, 0.0, -0.09], optic: false },
  { node: 'sniper', muzzle: -0.61, bore: 0.05, left: [0.0, 0.0, -0.3], sight: [0, 0.13, -0.08], mag: [0, -0.06, -0.06], optic: true },
  { node: 'launcher', muzzle: -0.88, bore: 0.085, left: [0, -0.03, -0.2], sight: [-0.03, 0.172, -0.14], mag: [0, 0.03, -0.62], optic: true },
] as const;
export const optic = (w: number) => GUNS[w].optic;
/** How each gun answers a shot: pushed back, muzzle up, then swinging back like a spring. ease: how fast it settles. */
const RECOIL = [{ back: 0.02, rise: 0.02, side: 0.008, ease: 30 }, { back: 0.075, rise: 0.15, side: 0.03, ease: 17 }, { back: 0.07, rise: 0.13, side: 0.022, ease: 15 }, { back: 0.09, rise: 0.1, side: 0.04, ease: 13 }];
const rise = (a: number, b: number, t: number) => { t = Math.max(0, Math.min(1, (t - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Away and back again between a and d, staying there from b to c. */
const there = (a: number, b: number, c: number, d: number, t: number) => rise(a, b, t) * (1 - rise(c, d, t));
/** What the moving part of a gun does, t seconds after a shot: metres back, and how far the bolt handle is turned up. */
function action(w: number, t: number): [number, number] {
  if (w === 0) return [0.03 * there(0, 0.02, 0.025, 0.08, t), 0];
  if (w === 1) return [0.092 * there(0.22, 0.36, 0.4, 0.56, t), 0];
  if (w === 2) return [0.085 * there(0.48, 0.64, 0.7, 0.86, t), there(0.36, 0.48, 0.86, 0.98, t)];
  return [0, 0];
}
/** Seconds after a shot at which the empty case flies out, 0 for none. */
export const SPENT = [0.02, 0.36, 0.62, 0];

/** The same model in three levels of detail: full, about a third, about a fifth. They share their vertices, so the extra ones cost next to no memory. */
const levels = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry[]>();
export async function makeLevels(list: THREE.BufferGeometry[]) {
  await MeshoptSimplifier.ready;
  for (const g of list) {
    const idx = new Uint32Array(g.index!.array), pos = new Float32Array(g.attributes.position.array);
    levels.set(g, [g, ...[[0.34, 0.02], [0.2, 0.025]].map(([part, error]) => {
      const [out] = MeshoptSimplifier.simplify(idx, pos, 3, Math.floor(idx.length * part / 3) * 3, error), k = new THREE.BufferGeometry();
      for (const n in g.attributes) k.setAttribute(n, g.attributes[n]);
      k.setIndex(new THREE.BufferAttribute(g.index!.array instanceof Uint16Array ? new Uint16Array(out) : out, 1)); k.boundingSphere = g.boundingSphere; return k;
    })]);
  }
}
const level = (g: THREE.BufferGeometry, n: number) => levels.get(g)?.[n] ?? g;

type Paint = THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;
/** Very low graphics: no reflections on soldiers and guns. */
const plain = (m: THREE.MeshStandardMaterial): Paint => MIN ? new THREE.MeshLambertMaterial({ name: m.name, map: m.map, color: m.color, side: m.side }) : m;
type Part = { geo: THREE.BufferGeometry; mat: Paint; part: string; at: THREE.Vector3 };
let gunParts: Part[][] = [], lean: Part[][] = [], nades: THREE.BufferGeometry[] = [], viewMats = new Map<THREE.Material, THREE.Material>();
const NADE_MAT = new THREE.MeshLambertMaterial({ vertexColors: true }), PIN_MAT = extend(new THREE.MeshLambertMaterial({ vertexColors: true }), { view: true });
/** The sniper rifle from its own model file: baked into place (muzzle along -Z, grip at the origin) and drawn with the textures it came with. */
function sniperPart(g: GLTF): Part | null {
  let mesh: THREE.Mesh | null = null; g.scene.updateMatrixWorld(true); g.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh && !mesh) mesh = o as THREE.Mesh; });
  if (!mesh) return null; const m = mesh as THREE.Mesh, src = m.geometry.clone().applyMatrix4(m.matrixWorld), geo = new THREE.BufferGeometry(), n = src.attributes.position.count;
  for (const k of ['position', 'normal', 'uv']) { const a = src.attributes[k], f = new Float32Array(n * a.itemSize); for (let i = 0; i < n; i++) for (let c = 0; c < a.itemSize; c++) f[i * a.itemSize + c] = a.getComponent(i, c); geo.setAttribute(k, new THREE.BufferAttribute(f, a.itemSize)); }
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(src.index!.array), 1));
  geo.translate(SNIPER.grip, SNIPER.lift, 0).scale(SNIPER.scale, SNIPER.scale, SNIPER.scale).rotateY(-Math.PI / 2).translate(0, 0, -SNIPER.fwd); // the model's muzzle is at -X; ours points -Z
  geo.computeBoundingSphere(); geo.computeBoundingBox();
  return { geo, mat: plain(m.material as THREE.MeshStandardMaterial), part: '', at: new THREE.Vector3() };
}
const SNIPER = { grip: 0.28, lift: -0.03, scale: 0.8, fwd: 0.1 };
/** Build the guns and grenades (see gunmodel.ts). Returns the geometry that needs simpler versions for the distance. */
export function useGuns(_unused?: GLTF, sniper?: GLTF): THREE.BufferGeometry[] {
  const body: Paint = LOW ? new THREE.MeshLambertMaterial({ name: 'gun', vertexColors: true, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ name: 'gun', vertexColors: true, roughness: 0.42, metalness: 0.3, side: THREE.DoubleSide, envMapIntensity: 0.7 });
  const glass: Paint = LOW ? new THREE.MeshLambertMaterial({ name: 'lens', color: 0x16324a }) : new THREE.MeshStandardMaterial({ name: 'lens', color: 0x16324a, roughness: 0.12, metalness: 0.8 });
  gunParts = []; lean = [];
  GUNS.forEach(({ node }, i) => {
    if (node === 'sniper' && sniper) { const m = sniperPart(sniper); if (m) { gunParts.push([m]); lean.push([m]); return; } }
    const full: Part[] = gunModel(node).map((m) => ({ geo: m.geo, mat: m.lens ? glass : body, part: m.part, at: new THREE.Vector3(...(m.at ?? [0, 0, 0])) }));
    gunParts.push(full); lean.push(full.filter((p) => p.mat !== glass || GUNS[i].optic));
  });
  nades = [fragGrenade(), smokeGrenade(), pullRing()];
  return gunParts.flat().map((p) => p.geo);
}
/** kind: 0 grenade, 1 smoke, 2 the ring that is pulled out. */
export const makeNade = (kind: number, view = false) => new THREE.Mesh(nades[kind], view ? PIN_MAT : NADE_MAT);
const CLEAR = extend(new THREE.MeshBasicMaterial({ color: 0x5a86b8, transparent: true, opacity: 0.13, depthWrite: false }), { view: true });
export interface Gun extends THREE.Group { slide?: THREE.Group; mag?: THREE.Group }
export function makeGun(w: number, view = false): Gun {
  const g = new THREE.Group() as Gun;
  for (const { geo, mat, part, at } of (view ? gunParts : lean)[w]) {
    let m: THREE.Material = mat, to: THREE.Group = g;
    if (view && mat.name === 'lens' && !GUNS[w].optic) m = CLEAR; // looked through, not at
    else if (view) { m = viewMats.get(mat) ?? extend(mat.clone(), { view: true }); viewMats.set(mat, m); }
    if (part) { const k = part as 'slide' | 'mag'; if (!g[k]) { g[k] = new THREE.Group(); g[k]!.position.copy(at); g[k]!.userData.home = at; g.add(g[k]!); } to = g[k]!; }
    to.add(new THREE.Mesh(geo, m));
  }
  return g;
}
/** Move the bolt, pump, magazine or rocket. */
function work(g: Gun, w: number, t: number, loaded: boolean, off?: THREE.Vector3) {
  const [back, turned] = action(w, t);
  if (g.slide) { g.slide.position.copy(g.slide.userData.home).z += back; g.slide.rotation.z = turned * 1.05; }
  if (g.mag) { g.mag.position.copy(g.mag.userData.home); if (off) g.mag.position.add(off); if (w === 3) { g.mag.visible = loaded && t > 0.42; g.mag.position.z -= 0.34 * (1 - rise(0.42, 0.82, t)); } }
}
/** Side view of every gun as a white cut-out, for the HUD. */
export function gunIcons(renderer: THREE.WebGLRenderer): string[] {
  const W = 360, H = 110, t = new THREE.WebGLRenderTarget(W, H, { samples: 4 }), flat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }), out: string[] = [];
  const cam = new THREE.OrthographicCamera(-0.74, 0.74, 0.226, -0.226, 0.01, 10), px = new Uint8Array(W * H * 4), was = renderer.getClearAlpha();
  for (let i = 0; i < GUNS.length; i++) {
    const s = new THREE.Scene(), g = makeGun(i); s.overrideMaterial = flat; s.add(g);
    const b = new THREE.Box3().setFromObject(g), c = b.getCenter(new THREE.Vector3()); cam.position.set(-5, c.y, c.z); cam.lookAt(0, c.y, c.z);
    renderer.setRenderTarget(t); renderer.setClearAlpha(0); renderer.clear(); renderer.render(s, cam); renderer.readRenderTargetPixels(t, 0, 0, W, H, px);
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d')!, d = x.createImageData(W, H);
    for (let y = 0; y < H; y++) for (let k = 0; k < W; k++) { const a = ((H - 1 - y) * W + k) * 4, q = (y * W + k) * 4; d.data[q] = d.data[q + 1] = d.data[q + 2] = 255; d.data[q + 3] = px[a + 3]; }
    x.putImageData(d, 0, 0); out.push(cv.toDataURL());
  }
  renderer.setRenderTarget(null); renderer.setClearAlpha(was); t.dispose(); return out;
}

const blobGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const blobMat = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!, r = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  r.addColorStop(0, 'rgba(0,0,0,.75)'); r.addColorStop(0.5, 'rgba(0,0,0,.4)'); r.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
})();

const v = () => new THREE.Vector3(), q = () => new THREE.Quaternion();
const S = v(), E = v(), W = v(), D = v(), PL = v(), E2 = v(), T = v(), A1 = v(), A2 = v(), Q1 = q(), Q2 = q(), QA = q(), EU = new THREE.Euler(0, 0, 0, 'YXZ');
const Y = new THREE.Vector3(0, 1, 0);

// Posing touches a bone many times per frame. These work on one bone at a time and trust that its parent is up to date;
// the stock three.js calls walk up to the scene and down to every fingertip each time.
const one = (o: THREE.Object3D) => { o.updateMatrix(); o.matrixWorld.multiplyMatrices(o.parent!.matrixWorld, o.matrix); };
const pos = (o: THREE.Object3D, to: THREE.Vector3) => to.setFromMatrixPosition(o.matrixWorld);
const DP = v(), DS = v(), rot = (o: THREE.Object3D, to: THREE.Quaternion) => { o.matrixWorld.decompose(DP, to, DS); return to; };
/** Every node that leads to one of these bones, parents first. */
function chain(root: THREE.Object3D, ends: THREE.Object3D[]): THREE.Object3D[] {
  const on = new Set<THREE.Object3D>(), out: THREE.Object3D[] = []; for (let o of ends) for (; ; o = o.parent!) { on.add(o); if (o === root) break; }
  root.traverse((o) => { if (on.has(o)) out.push(o); }); return out;
}
/** Rotate a bone by a world-space rotation. */
function turn(bone: THREE.Object3D, world: THREE.Quaternion) {
  rot(bone.parent!, Q1); Q2.copy(Q1).invert();
  bone.quaternion.premultiply(Q1).premultiply(world).premultiply(Q2); one(bone);
}
/** Two-bone IK: put the wrist on target, with the elbow pushed towards pole. */
function reach(up: THREE.Object3D, fore: THREE.Object3D, hand: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3) {
  pos(up, S); pos(fore, E); pos(hand, W);
  const a = E.distanceTo(S), c = W.distanceTo(E);
  D.copy(target).sub(S); const l = Math.min(D.length(), (a + c) * 0.995); D.normalize();
  const cos = Math.max(-1, Math.min(1, (a * a + l * l - c * c) / (2 * a * l)));
  PL.copy(pole).addScaledVector(D, -pole.dot(D)).normalize();
  E2.copy(S).addScaledVector(D, a * cos).addScaledVector(PL, a * Math.sqrt(1 - cos * cos));
  turn(up, QA.setFromUnitVectors(A1.copy(E).sub(S).normalize(), A2.copy(E2).sub(S).normalize()));
  one(fore); one(hand); pos(fore, E); pos(hand, W); T.copy(S).addScaledVector(D, l);
  turn(fore, QA.setFromUnitVectors(A1.copy(W).sub(E).normalize(), A2.copy(T).sub(E).normalize())); one(hand);
}

/** Uniform colour of the arena, and where its sun stands. lamp: light of nearby lamps at a point. */
export const FIELD = { lamp: null as null | ((x: number, y: number, z: number, to: THREE.Color) => void), cloth: new THREE.Color(1, 1, 1), sun: new THREE.Vector3(0.5, 1, 0.3), dark: 0.5 };
/** Put a body texture atlas on a material: cloth takes the arena's colour, skin keeps its own. */
function dress(from: THREE.MeshStandardMaterial, tone: number, glow: { value: THREE.Color }, view = false, cloth = FIELD.cloth) {
  from.color.setScalar(tone); from.roughness = 0.92; from.metalness = 0; from.envMapIntensity = 0.9; if (from.map) from.map.anisotropy = MIN ? 2 : LOW ? 4 : 8;
  const mat = plain(from);
  extend(mat, { view, cloth, glow }); return mat;
}
/** The soldier again, squashed flat onto the ground along the sunlight. */
function shadowMats() {
  const u = { uP: { value: new THREE.Vector3() }, uN: { value: new THREE.Vector3(0, 1, 0) }, uL: { value: new THREE.Vector3(0, 1, 0) } };
  // One for the body and one for the gun: sharing it would make three.js look up the shader again at every switch
  const [m, gun] = ['body', 'gun'].map((part) => { const m = new THREE.MeshBasicMaterial({ color: 0x05070c, transparent: true, opacity: 0.5, depthWrite: false, fog: true, stencilWrite: true, stencilFunc: THREE.EqualStencilFunc, stencilRef: 0, stencilZPass: THREE.IncrementStencilOp, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = 'uniform vec3 uP, uN, uL;\n' + s.vertexShader.replace('#include <project_vertex>', `vec4 wp = modelMatrix * vec4(transformed, 1.); float away = dot(wp.xyz - uP, uN);
      wp.xyz -= uL * max(away, 0.) / max(.2, dot(uL, uN)); wp.xyz += uN * (.025 - min(away, 0.)); vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;`);
  };
  m.customProgramCacheKey = () => 'flat-shadow' + part; return m; });
  return { m, gun, u };
}

const CLIPS = { Idle: 0, Walk: 1.01, Run: 2.88, Sprint: 5.84, Crouch: 0 } as const; // ground speed each was recorded at
type Clip = keyof typeof CLIPS;
/** The clips without what never moves (most positions, every scale) and without the fingers, which hold the gun. */
const slim = new WeakMap<GLTF, Record<string, THREE.AnimationClip>>();
function slimClips(gltf: GLTF) {
  let out = slim.get(gltf); if (out) return out;
  const clips = gltf.animations.filter((c) => c.name in CLIPS), first = new Map<string, THREE.KeyframeTrack>(), moves = new Set<string>();
  for (const c of clips) for (const t of c.tracks) {
    const n = t.getValueSize(), f = first.get(t.name)?.values ?? t.values; if (!first.has(t.name)) first.set(t.name, t);
    if (t.values.some((v, i) => Math.abs(v - f[i % n]) > 2e-4)) moves.add(t.name);
  }
  out = {}; for (const c of clips) out[c.name] = new THREE.AnimationClip(c.name, c.duration, c.tracks.filter((t) => moves.has(t.name) && !FINGER.test(t.name)));
  slim.set(gltf, out); return out;
}
const ARMS = /Arm$|Hand$/, FINGER = /Thumb|Index|Middle|Ring|Pinky/;
/** Metres up to which a soldier is drawn in full and in medium detail. */
const NEAR = MIN ? [4, 16] : LOW ? [9, 26] : [16, 45];
const FWD = v(), SIDE = v(), F1 = v(), F2 = v(), AT = v(), POLE = v(), QR = q(), QB = q(), FQ = [q(), q()], GP = v(), LB = v(), RB = v(), HV = v(), QG = q(), KV = [0, 0, 0, 0, 0, 0], GV = v(), GF = [v(), v()];
const SIDES = ['Left', 'Right'] as const;

/** Everybody stands and holds a gun in their own way.
 * blade: how far the body is turned away from the target. left, right: feet, metres forward and outward. bend: knees. hunch: leaning into the gun.
 * carry: how the gun hangs when there is nothing to shoot at (CARRY). hand: where the left hand goes (GRIP.left). wing: right elbow, 0 tucked in to 1 lifted.
 * tilt: head on the stock. cant: gun turned over. kneel: one knee down when crouched. size: body height. */
interface Stance { blade: number; left: [number, number]; right: [number, number]; bend: number; hunch: number; carry: number; hand: number; wing: number; tilt: number; cant: number; kneel: boolean; size: number; cloth: number }
export const STANCES: Stance[] = [
  { blade: 0.5, left: [0.2, 0.12], right: [-0.17, 0.17], bend: 0.05, hunch: 0.1, carry: 0, hand: 0, wing: 0.35, tilt: 0.2, cant: 0, kneel: true, size: 1, cloth: 0xffffff },
  { blade: 0.16, left: [0.1, 0.2], right: [-0.08, 0.21], bend: 0.1, hunch: 0.2, carry: 1, hand: 1, wing: 0.1, tilt: 0.12, cant: 0, kneel: false, size: 0.985, cloth: 0xf0dcbc },
  { blade: 0.78, left: [0.24, 0.07], right: [-0.2, 0.11], bend: 0.02, hunch: 0.03, carry: 2, hand: 0, wing: 1, tilt: 0.28, cant: 0, kneel: true, size: 1.025, cloth: 0xcfd8c6 },
  { blade: 0.34, left: [0.15, 0.17], right: [-0.22, 0.2], bend: 0.13, hunch: 0.24, carry: 4, hand: 2, wing: 0.25, tilt: 0.16, cant: 0.06, kneel: false, size: 0.97, cloth: 0xdadfe6 },
  { blade: 0.62, left: [0.12, 0.13], right: [-0.12, 0.2], bend: 0.03, hunch: 0.06, carry: 3, hand: 2, wing: 0.7, tilt: 0.24, cant: 0, kneel: true, size: 1.015, cloth: 0xe9e2d2 },
  { blade: 0.25, left: [0.26, 0.15], right: [-0.2, 0.15], bend: 0.12, hunch: 0.17, carry: 5, hand: 1, wing: 0.55, tilt: 0.15, cant: 0.16, kneel: true, size: 0.99, cloth: 0xc8c6b4 },
  { blade: 0.42, left: [0.08, 0.22], right: [-0.06, 0.23], bend: 0.06, hunch: 0.08, carry: 2, hand: 1, wing: 0.8, tilt: 0.18, cant: 0, kneel: false, size: 1.03, cloth: 0xf2ead8 },
  { blade: 0.56, left: [0.17, 0.11], right: [-0.24, 0.14], bend: 0.08, hunch: 0.14, carry: 1, hand: 0, wing: 0.2, tilt: 0.22, cant: -0.05, kneel: true, size: 0.98, cloth: 0xd2dde0 },
];
/** Gun against the right shoulder: right, up, back, then muzzle up, muzzle left, rolled. */
const CARRY = [
  [0.0, -0.06, -0.25, -0.62, 0.3, 0.1], // low ready: stock in the shoulder, muzzle to the ground
  [0.01, -0.2, -0.23, 0.62, 0.12, 0.12], // high ready: muzzle up, stock under the arm
  [-0.06, -0.24, -0.28, 0.5, 0.95, 0.35], // across the chest, muzzle up to the left
  [-0.05, -0.31, -0.26, -0.55, 0.82, 0.15], // hanging across the belly
  [0.04, -0.33, -0.16, -0.04, 0.1, 0.1], // at the hip, level
  [-0.02, -0.14, -0.25, -0.3, 0.5, 0.42], // pulled in close and turned over
];
const RUNNING = [-0.07, -0.26, -0.28, 0.28, 1.05, 0.3], TUBE = [0.0, -0.03, -0.22, 0.34, 0.16, 0.06], MENDING = [-0.03, -0.15, -0.24, 0.2, 0.22, 0.42];
/** Gun in the left hand during a throw: first out in front for balance, then pulled in to the hip. */
const HELD = [-0.24, -0.2, -0.1, 0.55, 0.45, 0.35], TUCKED = [-0.26, -0.36, -0.06, -0.5, 0.6, 0.2];

/** A smooth path through keys of [time, values...]. */
function along(keys: readonly (readonly number[])[], t: number, out: number[]): number[] {
  const n = keys.length; let i = 0; while (i < n - 2 && keys[i + 1][0] < t) i++;
  const a = keys[i], b = keys[i + 1], h = b[0] - a[0], u = Math.max(0, Math.min(1, (t - a[0]) / h)), p = keys[i - 1], z = keys[i + 2], u2 = u * u, u3 = u2 * u;
  for (let k = 1; k < a.length; k++) {
    const m0 = p ? (b[k] - p[k]) / (b[0] - p[0]) * h : 0, m1 = z ? (z[k] - a[k]) / (z[0] - a[0]) * h : 0;
    out[k - 1] = (2 * u3 - 3 * u2 + 1) * a[k] + (u3 - 2 * u2 + u) * m0 + (3 * u2 - 2 * u3) * b[k] + (u3 - u2) * m1;
  } return out;
}
const T1 = THROW.ready, T2 = THROW.release, T3 = THROW.done;
/** Throwing hand, measured from the right shoulder: right, up, forward. Belt, pin, arm cocked, over the top, across the body. */
const OVERHAND = [[0.0, 0.05, -0.3, 0.2], [0.13, 0.1, -0.44, 0.02], [0.27, -0.13, -0.13, 0.3], [T1, 0.26, 0.2, -0.2], [T1 + 0.07, 0.25, 0.3, -0.22], [T2, 0.04, 0.4, 0.34], [T2 + 0.09, -0.12, 0.06, 0.5], [T2 + 0.24, -0.26, -0.34, 0.26], [T3, 0.02, -0.3, 0.2]];
/** Body during a throw: turned right (-) or left, bent forward, left foot ahead, weight forward. */
const WINDUP = [[0, 0, 0, 0, 0], [0.2, -0.05, 0.02, 0, 0], [T1, -0.72, -0.16, 0.06, -0.09], [T1 + 0.05, -0.74, -0.18, 0.2, -0.05], [T2, 0.16, 0.08, 0.26, 0.1], [T2 + 0.1, 0.5, 0.34, 0.26, 0.16], [T2 + 0.25, 0.42, 0.28, 0.2, 0.12], [T3, 0, 0, 0, 0]];

/** Somebody else, or yourself in third person. Legs come from motion capture, everything above the hips follows the gun. */
export class Soldier {
  root = new THREE.Group(); gunRoot = new THREE.Group(); muzzle = new THREE.Vector3(); readonly kind: number;
  private guns = GUNS.map((_, i) => makeGun(i)); private flat: THREE.Mesh[] = []; private flatGuns: THREE.Group[]; private parts: { m: THREE.Mesh; full: THREE.BufferGeometry }[] = [];
  private mixer: THREE.AnimationMixer; private act = {} as Record<Clip, THREE.AnimationAction>; private bone: Record<string, THREE.Object3D> = {};
  private mats: THREE.Material[] = []; private shade = shadowMats(); private lit = 1; private glow = { value: new THREE.Color(0, 0, 0) }; private litT = Math.random() * 10; private cloth = new THREE.Color(); private tint = new THREE.Color();
  private spine: THREE.Object3D[]; private arms: THREE.Object3D[]; private at = v(); private wait = 0; private odd = false; private detail = 0;
  private joints: THREE.Object3D[]; private clean: THREE.Quaternion[]; private eye: THREE.Vector3;
  private blob = new THREE.Mesh(blobGeo, blobMat); private holds: THREE.Quaternion[]; style: Stance = STANCES[0];
  private leg = 0; private raise = 0; private rl = 0; private rt = 0; private phase = Math.random(); private low = 0; private cr = 0; private pr = 0; private up = 0; private crawl = 0;
  private wt: Record<Clip, number> = { Idle: 1, Walk: 0, Run: 0, Sprint: 0, Crouch: 0 }; private time = Math.random() * 100; private run = 0; private still = 1;
  /** Side steps: weight, phase of the cycle, feet at rest relative to the body. */ private gw = 0; private gp = 0; private vy = 0; private rest: { q: THREE.Quaternion; y: number }[] = [];
  private yaw = 0; private pitch = 0; private height = 0; private stride = 1; private airT = 0; private fallV = 0; private air = 0; private vs = new THREE.Vector2(); private lag = new THREE.Vector2();
  // Pushed by shots, hits and landings, they swing back on their own
  private kick = new Spring(); private jump = new Spring(); private twist = new Spring(); private sink = new Spring(); private hx = new Spring(); private hz = new Spring(); private ht = new Spring(); private nx = new Spring(); private nz = new Spring();

  constructor(private scene: THREE.Scene, gltf: GLTF, n: number, kind = 0) {
    this.kind = kind; const model = clone(gltf.scene);
    model.traverse((o) => {
      const m = o as THREE.SkinnedMesh; this.bone[o.name] = o; if (!m.isMesh) return;
      const mat = dress((m.material as THREE.MeshStandardMaterial).clone(), 0.96, this.glow, false, this.cloth);
      m.material = mat; this.mats.push(mat); m.receiveShadow = true; m.frustumCulled = false; this.parts.push({ m, full: m.geometry });
      if (MIN) return; // the soft dark patch has to do
      const f = new THREE.SkinnedMesh(level(m.geometry, 2), this.shade.m); f.bind(m.skeleton, m.bindMatrix); f.frustumCulled = false; f.renderOrder = 6; this.flat.push(f);
    });
    for (const f of this.flat) model.add(f);
    this.root.add(model); this.mats.push(this.shade.m, this.shade.gun);
    const idle = new THREE.AnimationMixer(model); idle.clipAction(gltf.animations.find((x) => x.name === 'Idle')!).play(); idle.update(0.01);
    const clips = slimClips(gltf); this.mixer = new THREE.AnimationMixer(model);
    for (const k of Object.keys(CLIPS) as Clip[]) { const a = this.mixer.clipAction(clips[k]); a.play(); a.setEffectiveWeight(k === 'Idle' ? 1 : 0); this.act[k] = a; }
    this.mixer.update(0.01); this.root.updateMatrixWorld(true);
    this.rest = SIDES.map((k) => ({ q: rot(this.bone[k + 'Foot'], q()), y: pos(this.bone[k + 'Foot'], v()).y }));
    this.joints = Object.values(this.bone).filter((o) => (o as THREE.Bone).isBone && !FINGER.test(o.name)); this.clean = this.joints.map((b) => b.quaternion.clone());
    this.holds = [grasp(this.bone, 'Right', 0.35, GRIP.right), ...GRIP.left.map((g, i) => grasp(this.bone, 'Left', i ? 0 : 0.6, g))];
    for (const o of Object.values(this.bone)) if (FINGER.test(o.name)) { o.updateMatrix(); o.matrixAutoUpdate = false; }
    const B = this.bone; this.spine = chain(this.root, [B.Head, B.LeftHand, B.RightHand, B.LeftFoot, B.RightFoot]); this.arms = chain(B.Spine2, [B.LeftHand, B.RightHand]).slice(1);
    this.eye = B.Head.worldToLocal(pos(B.Head, v()).add(T.set(0.03, 0.085, -0.1)));
    B.RightHand.worldToLocal(pos(B.RightHandMiddle2, PALM).add(pos(B.RightHandThumb2, T)).multiplyScalar(0.5));
    for (const g of this.guns) g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) this.parts.push({ m, full: m.geometry }); });
    this.flatGuns = MIN ? [] : GUNS.map((_, i) => { const g = makeGun(i); g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry = level(m.geometry, 2); m.material = this.shade.gun; m.renderOrder = 6; m.frustumCulled = false; } }); return g; });
    this.gunRoot.add(...this.guns, ...this.flatGuns); this.dressAs(n);
    scene.add(this.root, this.gunRoot, this.blob);
  }
  /** Take over the stance, size and cloth of soldier n. */
  dressAs(n: number) { this.style = STANCES[n % STANCES.length]; this.tint.setHex(this.style.cloth); this.root.scale.setScalar(this.style.size); }

  private since = 9; private tt = 0; private bombs: THREE.Mesh[] = []; private has = true;
  fired(w: number) {
    const r = Math.random() - 0.5; this.kick.hit([0.028, 0.1, 0.1, 0.13][w], [26, 15, 14, 12][w]); this.jump.hit([0.035, 0.2, 0.19, 0.16][w], [24, 14, 13, 11][w]); this.twist.hit([0.025, 0.06, 0.06, 0.08][w] * (r < 0 ? -1 : 1) * (0.5 + Math.abs(r)), 18);
    this.raise = Math.max(this.raise, 0.85); this.since = 0; this.has = true;
  }
  /** A bullet or a blast. dir: the way it pushes. y: height of the hit in the world. */
  struck(dir: THREE.Vector3, y: number, dmg: number, head: boolean) {
    const k = Math.min(1.6, 0.45 + dmg / 45);
    const high = THREE.MathUtils.clamp((y - this.at.y - 0.55) / 0.8, 0, 1), s = Math.sin(this.yaw), c = Math.cos(this.yaw), right = dir.x * c - dir.z * s;
    if (head) { this.nx.hit(dir.x * 0.5 * k, 16); this.nz.hit(dir.z * 0.5 * k, 16); this.hx.hit(dir.x * 0.13 * k, 11); this.hz.hit(dir.z * 0.13 * k, 11); }
    else { this.hx.hit(dir.x * 0.36 * k * high, 11); this.hz.hit(dir.z * 0.36 * k * high, 11); this.nx.hit(-dir.x * 0.26 * k, 13); this.nz.hit(-dir.z * 0.26 * k, 13); this.sink.hit(0.03 + 0.1 * k * (1 - high), 10); }
    this.ht.hit((Math.random() < 0.5 ? -1 : 1) * 0.32 * k * high + right * 0.12, 11); this.jump.hit(-0.22 * k, 12); this.kick.hit(0.03 * k, 13);
  }
  /** Seconds into a throw, 0 for none. */
  private toss(p: Pose, dt: number): number {
    if (p.toss === 1) this.tt = Math.min(THROW.ready, this.tt + dt); else if (p.toss === 2 || this.tt > 0) this.tt = Math.max(this.tt, p.toss === 2 ? THROW.ready : 0) + dt;
    if (this.tt >= THROW.done && p.toss !== 2) this.tt = 0;
    if (!p.alive) this.tt = 0; const t = this.tt, on = t > 0.11 && t < THROW.release; if (on && !this.bombs.length) for (const k of [0, 1]) { const m = makeNade(k); m.visible = false; m.scale.setScalar(1.2); this.scene.add(m); this.bombs.push(m); }
    this.bombs.forEach((m, k) => { m.visible = on && k === p.kind && this.on; }); return t;
  }
  private on = true;
  set visible(on: boolean) { if (!on) for (const m of this.bombs) m.visible = false; this.on = this.root.visible = this.gunRoot.visible = this.blob.visible = on; }

  /** far: how large the soldier looks, as a distance in metres without zoom. seen: anywhere near the picture. Both save work that nobody would notice. */
  update(p: Pose, dt: number, far = 0, seen = true) {
    this.wait = Math.min(0.3, this.wait + dt);
    if (p.alive) this.lived = true; else if (!this.lived) { this.root.visible = this.gunRoot.visible = this.blob.visible = false; return; }
    if (p.alive && this.down) this.rise();
    this.root.visible = this.blob.visible = seen && this.on;
    if (!seen) { this.gunRoot.visible = false; for (const m of this.bombs) m.visible = false; this.muzzle.set(p.x, p.y + 1.35, p.z); this.at.set(p.x, p.y, p.z); this.yaw = p.yaw; this.height = p.y; return; }
    const detail = far < NEAR[0] ? 0 : far < NEAR[1] ? 1 : 2; if (detail !== this.detail) { this.detail = detail; for (const { m, full } of this.parts) m.geometry = level(full, detail); }
    // Far away a new pose 30 or 20 times a second is plenty, but the place is right in every frame
    this.odd = !this.odd; A1.set(p.x, p.y, p.z).sub(this.at); this.at.set(p.x, p.y, p.z);
    if (far > NEAR[1] && (this.wait < 0.045 || (LOW && this.odd && this.wait < 0.12)) && A1.lengthSq() < 4) { for (const q of [this.root.position, this.gunRoot.position, this.blob.position, this.muzzle, this.shade.u.uP.value]) q.add(A1); return; }
    dt = this.wait; this.wait = 0; this.pose(p, dt); this.cast(p, dt);
  }

  private pose(p: Pose, dt: number) {
    const f = (r: number) => 1 - Math.exp(-r * dt), B = this.bone, Z = this.style, speed = p.alive ? Math.hypot(p.vx, p.vz) : 0; this.time += dt; this.since += dt;
    for (const [s, e] of [[this.kick, [26, 15, 14, 12][p.w]], [this.jump, [24, 14, 13, 11][p.w]], [this.twist, 18], [this.sink, 11], [this.hx, 11], [this.hz, 11], [this.ht, 11], [this.nx, 14], [this.nz, 14]] as const) s.step(dt, e);
    const sin = Math.sin(p.yaw), cos = Math.cos(p.yaw), fwd = -sin * p.vx - cos * p.vz, side = cos * p.vx - sin * p.vz;
    FWD.set(-sin, 0, -cos); SIDE.set(cos, 0, -sin);
    if (!p.alive) this.down += (1 - this.down) * f(5); const limp = rise(0.08, 0.5, this.down);
    this.cr += ((p.st === 1 && p.alive ? 1 : 0) - this.cr) * f(11); this.pr += ((p.st === 2 && p.alive ? 1 : 0) - this.pr) * f(9); this.up += ((p.climb ? 1 : 0) - this.up) * f(12);
    const stand = 1 - this.pr, dy = Math.abs(p.y - this.height) > 2 ? 0 : (p.y - this.height) / Math.max(dt, 1e-3); this.height = p.y; this.vy += ((p.ground || p.climb ? 0 : THREE.MathUtils.clamp(dy, -12, 12)) - this.vy) * f(14);
    // Knees give when landing
    if (!p.ground && !p.climb) { this.airT += dt; this.fallV = Math.min(this.fallV, dy); } else { if (this.airT > 0.15 && p.ground) this.sink.hit(Math.min(0.24, 0.05 - this.fallV * 0.018), 11); this.airT = this.fallV = 0; }
    this.air += ((this.airT > 0.06 ? 1 : 0) - this.air) * f(this.airT ? 9 : 16);
    const turned = Math.atan2(Math.sin(p.yaw - this.yaw), Math.cos(p.yaw - this.yaw)), nod = p.pitch - this.pitch; this.yaw = p.yaw; this.pitch = p.pitch;
    this.lag.x += (THREE.MathUtils.clamp(turned / Math.max(dt, 0.008) * 0.045, -0.2, 0.2) - this.lag.x) * f(10); this.lag.y += (THREE.MathUtils.clamp(nod / Math.max(dt, 0.008) * 0.035, -0.12, 0.12) - this.lag.y) * f(10);

    // Legs face the direction of travel; walking backwards plays the cycle in reverse
    const t3 = this.toss(p, dt), go = speed > 0.6 && p.st < 2 && !p.climb; let want = 0, dir = 1;
    let lat = 0;
    if (go) { want = Math.atan2(-side, fwd); if (Math.abs(want) > 1.75) { want -= Math.sign(want) * Math.PI; dir = -1; } lat = THREE.MathUtils.smoothstep(Math.abs(want), 0.45, 1.1); this.leg += (want * (1 - 0.66 * lat) - this.leg) * f(12); this.stride = 1; }
    // Sideways the hips keep facing the aim and the feet step out and close in, instead of the whole body turning
    this.gw += ((go ? Math.max(lat, this.cr) : 0) - this.gw) * f(10); const stepL = THREE.MathUtils.clamp(0.55 + 0.3 * speed, 0.7, 1.9) * (1 - 0.3 * lat) * (1 - 0.45 * this.cr); if (go) this.gp = (this.gp + dt * speed / stepL) % 1;
    else {
      // Standing: feet stay planted while the body turns, until the twist gets too large and the soldier steps around
      const rest = !p.alive ? 0 : -Z.blade * (1 - this.cr * 0.4) * stand * (1 - this.up); this.leg = THREE.MathUtils.clamp(this.leg - turned, rest - 1, rest + 1);
      if (this.stride >= 1 && Math.abs(this.leg - rest) > (this.stride > 1.8 ? 0.16 : 0.62)) this.stride = 0;
      if (!p.alive) { this.leg += (0 - this.leg) * f(12); this.stride = 1; } else if (this.stride < 1) { this.leg += (rest - this.leg) * f(9); this.stride = Math.min(1, this.stride + dt / 0.42); } else this.stride += dt;
    }
    const move = THREE.MathUtils.clamp((speed - 0.3) / 1.2, 0, 1) * (p.ground ? 1 : 0.35) * stand * (1 - this.up), gait: Clip = speed < 2 ? 'Walk' : speed < 4.9 ? 'Run' : 'Sprint';
    const t: Record<Clip, number> = { Idle: (1 - move) * (1 - this.cr), Walk: 0, Run: 0, Sprint: 0, Crouch: (1 - move) * this.cr }; t[gait] = move;
    let sum = 0; for (const k in t) { const c = k as Clip; this.wt[c] += (t[c] - this.wt[c]) * f(11); sum += this.wt[c]; }
    const length = this.act[gait].getClip().duration; this.phase = (this.phase + dir * dt / length * THREE.MathUtils.clamp(speed / CLIPS[gait], 0.5, 1.5) + 1) % 1;
    for (const k in t) { const c = k as Clip, a = this.act[c]; a.setEffectiveWeight(this.wt[c] < 0.004 ? 0 : this.wt[c] / sum); // at 0 the clip is not evaluated
      if (CLIPS[c]) { a.timeScale = 0; a.time = this.phase * a.getClip().duration; } }
    // The mixer only writes what changed, so undo last frame's posing first
    this.joints.forEach((b, i) => b.quaternion.copy(this.clean[i])); this.mixer.update(p.alive ? dt : 0); this.joints.forEach((b, i) => this.clean[i].copy(b.quaternion));

    const [turnT, bendT, stepT, pushT] = t3 ? along(WINDUP, t3, KV) : [0, 0, 0, 0];
    // Where the body is: upright, leaning into its own acceleration, or flat on the ground
    this.vs.x += (p.vx - this.vs.x) * f(5); this.vs.y += (p.vz - this.vs.y) * f(5);
    QR.setFromAxisAngle(Y, p.yaw + this.leg); QA.setFromAxisAngle(FWD, p.lean * 0.14 * stand); this.root.quaternion.copy(QA).multiply(QR);
    if (stand > 0.5 && p.ground) { const ax = p.vx - this.vs.x, az = p.vz - this.vs.y, l = Math.hypot(ax, az); if (l > 0.05) this.root.quaternion.premultiply(QA.setFromAxisAngle(A1.set(az / l, 0, -ax / l), Math.min(0.2, l * 0.034) * stand)); }
    this.root.position.set(p.x, p.y, p.z).addScaledVector(SIDE, p.lean * 0.04).addScaledVector(FWD, pushT * stand);
    if (this.pr > 0.002) {
      const bx = p.x - FWD.x * 1.5, bz = p.z - FWD.z * 1.5, g = groundHeight(bx, bz), by = Math.abs(g - p.y) < 0.7 ? Math.max(g, p.y - 0.7) : p.y;
      QB.setFromAxisAngle(Y, p.yaw); QA.setFromAxisAngle(A1.set(1, 0, 0), -Math.PI / 2 + Math.atan2(p.y - by, 1.5)); QB.multiply(QA);
      this.root.quaternion.slerp(QB, this.pr); const cw = Math.min(1, speed) * this.pr; if (cw > 0.01) this.root.quaternion.premultiply(QA.setFromAxisAngle(FWD, Math.sin(this.crawl) * 0.09 * cw)); this.root.position.lerp(T.set(p.x - FWD.x * 1.5, by + 0.15, p.z - FWD.z * 1.5), this.pr);
    }
    if (this.down > 0.001) { const k = Math.max(0, this.down * 1.3 - 0.3); QA.setFromAxisAngle(SIDE, k * 1.52); this.root.quaternion.premultiply(QA); this.root.position.y += k * 0.13; this.root.position.addScaledVector(FWD, k * 0.5); }
    this.spine.forEach(one);

    // Feet: planted in this soldier's own stance, pulled up in the air, or where the walk put them
    const plant = (1 - move) * stand * (1 - this.up) * (p.ground && p.alive ? 1 : 0); this.still += (plant - this.still) * f(14);
    const s = this.still, air = this.air * stand * (1 - this.up), knee = Z.kneel ? this.cr * s : 0, drop = this.cr * (1 - this.wt.Crouch / sum) * 0.22 + (Z.bend + 0.07 * Math.abs(turnT)) * s * (1 - this.cr) + Math.max(-0.02, this.sink.x) * stand * (1 - limp) + Math.sin(Math.min(1, this.down * 1.15) * Math.PI) * 0.4;
    const gws = this.gw * stand * (1 - this.up) * (p.ground ? 1 : 0.3) * (p.alive ? 1 : 0), dropped = drop + gws * (0.07 + 0.025 * Math.cos(this.gp * Math.PI * 4));
    if ((s > 0.01 || air > 0.01 || dropped > 0.01 || gws > 0.01) && this.up < 0.5 && this.pr < 0.6) {
      LB.copy(FWD).applyAxisAngle(Y, this.leg); RB.copy(SIDE).applyAxisAngle(Y, this.leg); const feet = [F1, F2];
      if (gws > 0.01) {
        // Each foot: planted and sliding back under the body for half the cycle, then lifted and carried ahead
        GV.set(p.vx, 0, p.vz).normalize(); const sz = Z.size, hgt = Math.min(0.2, 0.08 + 0.03 * speed) * (1 - 0.35 * this.cr), flat = Math.abs(p.y - groundHeight(p.x, p.z)) < 0.05;
        for (let i = 0; i < 2; i++) {
          const u = (this.gp + i * 0.5) % 1, sw = u >= 0.5, k = sw ? (u - 0.5) * 2 : u * 2, e = k * k * (3 - 2 * k);
          GF[i].set(p.x, 0, p.z).addScaledVector(RB, (i ? 1 : -1) * (0.13 + 0.05 * this.cr) * sz).addScaledVector(LB, 0.03).addScaledVector(GV, sw ? -stepL / 4 + e * stepL / 2 : stepL / 4 - k * stepL / 2);
          GF[i].y = sw ? Math.sin(k * Math.PI) * hgt : 0;
        }
        // The feet never cross: they come together, then the leading one steps out again
        const gap = (GF[1].x - GF[0].x) * RB.x + (GF[1].z - GF[0].z) * RB.z, need = 0.15 * sz;
        if (gap < need) { const d = (need - gap) / 2; GF[0].addScaledVector(RB, -d); GF[1].addScaledVector(RB, d); }
        GF.forEach((g, i) => { g.y += p.y + this.rest[i].y * sz + (flat ? THREE.MathUtils.clamp(groundHeight(g.x, g.z) - groundHeight(p.x, p.z), -0.25, 0.25) : 0); });
      }
      SIDES.forEach((k, i) => {
        const o = i ? 1 : -1, foot = feet[i]; pos(B[k + 'Foot'], foot); rot(B[k + 'Foot'], FQ[i]); const ankle = foot.y - p.y;
        if (s > 0.01) {
          const [a, b] = i ? Z.right : Z.left, up = Math.sin(THREE.MathUtils.clamp(this.stride * 2 - i, 0, 1) * Math.PI) * 0.08, ahead = THREE.MathUtils.lerp(a, i ? -0.36 : 0.3, knee) + (i ? -stepT * 0.4 : stepT * 1.1), out = THREE.MathUtils.lerp(b, 0.13, knee);
          T.set(p.x, 0, p.z).addScaledVector(LB, ahead).addScaledVector(RB, o * out); const g = groundHeight(T.x, T.z) - groundHeight(p.x, p.z); T.y = p.y + ankle + up + (Math.abs(p.y - groundHeight(p.x, p.z)) < 0.05 ? THREE.MathUtils.clamp(g, -0.25, 0.25) : 0) + (i ? knee * 0.05 + Math.max(0, turnT) * 0.05 : t3 > T1 && t3 < T2 ? 0.05 * Math.sin((t3 - T1) / (T2 - T1) * Math.PI) : 0);
          foot.lerp(T, s); FQ[i].premultiply(QA.setFromAxisAngle(Y, (i ? -0.42 - 0.2 * Z.blade : 0.12 + Z.blade * 0.4) * s * (1 - knee * 0.7))); if (i && (knee > 0.01 || turnT > 0)) FQ[i].premultiply(QA.setFromAxisAngle(RB, -(knee * 0.9 + Math.max(0, turnT) * 0.5) * s));
        }
        if (gws > 0.01) { foot.lerp(GF[i], gws); FQ[i].slerp(QG.copy(this.root.quaternion).multiply(this.rest[i].q), gws); }
        if (air > 0.01) { const tuck = air * THREE.MathUtils.clamp(0.75 + this.vy * 0.08, 0.35, 1); foot.addScaledVector(LB, (i ? -0.1 : 0.2) * tuck).y += (i ? 0.26 : 0.4) * tuck; }
      });
      let d = dropped; if (knee > 0.01) d = THREE.MathUtils.lerp(d, Math.max(d, pos(B.Hips, A1).y - p.y - 0.56), knee);
      this.root.position.y -= d; this.root.position.addScaledVector(RB, Math.sin(this.time * 0.7) * 0.012 * s); this.spine.forEach(one);
      SIDES.forEach((k, i) => { reach(B[k + 'UpLeg'], B[k + 'Leg'], B[k + 'Foot'], feet[i], POLE.copy(LB).addScaledVector(RB, (i ? 1 : -1) * (0.12 + 0.2 * s * (1 - knee))).setY(-0.5 * knee * i)); rot(B[k + 'Foot'].parent!, Q1).invert(); B[k + 'Foot'].quaternion.copy(Q1.multiply(FQ[i])); });
    }
    if (this.pr > 0.3) {
      // Crawl: knees come up one after the other
      this.crawl += speed * dt * 3.2; const c = Math.min(1, speed) * this.pr;
      SIDES.forEach((k, i) => {
        const o = i ? 1 : -1, b = Math.max(0, Math.sin(this.crawl + i * Math.PI)) * c; QA.setFromAxisAngle(Y, -o * (0.16 + b * 0.95) * this.pr); turn(B[k + 'UpLeg'], QA); QA.setFromAxisAngle(Y, o * b * 1.6); turn(B[k + 'Leg'], QA);
      });
    }

    this.gunRoot.visible = this.on && this.up < 0.5 && this.down < 0.15;
    const g = GUNS[p.w];
    if (this.up >= 0.5) {
      // On a ladder: hands and feet take turns
      SIDES.forEach((k, i) => {
        const o = i ? 1 : -1, c = Math.sin(p.y * 4.9 + i * Math.PI) * 0.17;
        reach(B[k + 'Arm'], B[k + 'ForeArm'], B[k + 'Hand'], AT.set(p.x, p.y + 1.62 + c, p.z).addScaledVector(FWD, 0.36).addScaledVector(SIDE, o * 0.22), POLE.set(0, -1, 0).addScaledVector(SIDE, o));
        reach(B[k + 'UpLeg'], B[k + 'Leg'], B[k + 'Foot'], AT.set(p.x, p.y + 0.36 - c, p.z).addScaledVector(FWD, 0.2).addScaledVector(SIDE, o * 0.13), POLE.copy(FWD));
      });
      this.muzzle.set(p.x, p.y + 1.4, p.z); return;
    }

    const sprinting = speed > 7.4 && p.ground && !p.ads && this.since > 0.5, off = there(0, 0.2, T2 + 0.16, T3, t3), busy = p.alive && (p.ads || this.since < 1.3);
    this.run += ((sprinting ? 1 : 0) - this.run) * f(8); this.rl += ((p.reload ? 1 : 0) - this.rl) * f(9); this.rt = p.reload ? this.rt + dt : 0; this.raise += ((busy && !p.reload ? 1 : 0) - this.raise) * f(busy ? 13 : 4.5);
    const aim = this.raise * (1 - this.run) * (1 - off), calm = (1 - this.raise) * s * (1 - off) * (1 - this.rl), wave = Math.sin(this.time * 1.9), glance = calm * stand * (Math.sin(this.time * 0.43) * 0.6 + Math.sin(this.time * 0.97) * 0.4) * 0.5;
    const swing = Math.sin(this.phase * Math.PI * 2), hop = Math.cos(this.phase * Math.PI * 4), pace = move * Math.min(1, speed / 6);

    // Chest and head. The legs hang on Spine, so the twist starts one bone higher
    const open = (-Z.blade * 0.5 * s * (1 - this.run) * (1 - off) - 0.12 * aim) * stand, tw = -this.leg + open + turnT * stand + this.ht.x + this.twist.x * 0.5 + swing * pace * 0.1 * (1 - aim * 0.7) * stand;
    const hunch = -(1 - limp) * (Z.hunch * (0.35 + 0.65 * aim) * (1 - this.cr * 0.4) + pace * 0.1 + this.cr * pace * 0.3 + this.run * 0.1 + this.rl * 0.05 + bendT) * stand, pitch = p.pitch * (0.35 + 0.65 * Math.max(aim, this.pr)) * stand * (1 - limp);
    const spine = (b: THREE.Object3D, k: number) => {
      QA.setFromAxisAngle(Y, tw * k); turn(b, QA); QA.setFromAxisAngle(FWD, p.lean * 0.52 * k * stand); turn(b, QA); QA.setFromAxisAngle(SIDE, (pitch * 0.55 + hunch + this.jump.x * 0.45 + wave * 0.008) * k + this.pr * 0.2); turn(b, QA);
      const l = Math.hypot(this.hx.x, this.hz.x); if (l > 0.003) { QA.setFromAxisAngle(A1.set(this.hz.x / l, 0, -this.hx.x / l), Math.min(0.7, l) * k); turn(b, QA); }
    };
    spine(B.Spine1, 0.45); one(B.Spine2); spine(B.Spine2, 0.55); one(B.Neck); one(B.Head);
    QA.setFromAxisAngle(Y, -open - turnT * 0.8 * stand + glance + this.lag.x * 0.5); turn(B.Head, QA);
    QA.setFromAxisAngle(SIDE, p.pitch * 0.3 * (1 - limp) + this.pr * 0.55 - hunch * 0.8 - 0.05 * stand - this.rl * 0.3 - this.jump.x * 0.25 - aim * 0.05); turn(B.Head, QA);
    QA.setFromAxisAngle(FWD, Z.tilt * aim * (p.w === 3 ? 0.5 : 1) - p.lean * 0.15); turn(B.Head, QA);
    { const l = Math.hypot(this.nx.x, this.nz.x); if (l > 0.003) { QA.setFromAxisAngle(A1.set(this.nz.x / l, 0, -this.nx.x / l), Math.min(0.8, l)); turn(B.Head, QA); } }
    this.arms.forEach(one); if (limp > 0.99) return;

    // The gun: from its place at rest up into the shoulder, across the body while running, in the left hand during a throw
    pos(B.RightArm, W); pos(B.LeftArm, E); GP.copy(W).lerp(E, 0.2); const rest = p.w === 3 ? TUBE : CARRY[Z.carry], G = KV, hold = this.raise + (1 - this.raise) * this.pr;
    const shoulder = [0, -0.035, -0.29, 0, 0, Z.cant]; for (let i = 0; i < 6; i++) {
      let x = THREE.MathUtils.lerp(rest[i], shoulder[i], hold); x = THREE.MathUtils.lerp(x, RUNNING[i], this.run); x = THREE.MathUtils.lerp(x, MENDING[i], this.rl * (p.w === 3 ? 0 : stand));
      if (off > 0.001) x = THREE.MathUtils.lerp(x, THREE.MathUtils.lerp(HELD[i], TUCKED[i], rise(T1, T2, t3)), off); G[i] = x;
    }
    EU.set(p.pitch * (0.4 + 0.6 * Math.max(hold, this.pr)) * (1 - off * 0.6) + G[3] + this.jump.x * 0.5 - this.lag.y * 0.6 + hop * pace * 0.03 + wave * 0.006, p.yaw + G[4] + this.twist.x - this.lag.x * 0.7 + open * 0.15 * (1 - aim) + this.ht.x * 0.6 + swing * (pace * 0.05 + this.run * 0.16), G[5] - p.lean * 0.25 * stand + swing * pace * 0.05); this.gunRoot.quaternion.setFromEuler(EU);
    this.gunRoot.position.copy(GP).add(T.set(G[0] + swing * this.run * 0.05, G[1] + hop * pace * 0.018 * (1 - aim * 0.6), G[2] + this.kick.x).applyQuaternion(QG.setFromEuler(EU.set(p.pitch * hold, p.yaw, 0)))); this.gunRoot.position.y += this.pr * 0.06; if (this.pr > 0.3) this.gunRoot.position.addScaledVector(FWD, Math.sin(this.crawl * 2) * 0.06 * Math.min(1, speed) * this.pr);
    if (aim > 0.02) {
      // Cheek on the stock: slide the gun over until the sights stand in front of the right eye
      T.copy(this.eye); B.Head.localToWorld(T).sub(this.gunRoot.position).applyQuaternion(QG.copy(this.gunRoot.quaternion).invert()); const k = aim * (p.ads || p.w === 3 ? 1 : 0.6);
      T.set(THREE.MathUtils.clamp(T.x - g.sight[0], -0.13, 0.13) * k, THREE.MathUtils.clamp(T.y - g.sight[1], -0.1, 0.16) * k, 0).applyQuaternion(this.gunRoot.quaternion); this.gunRoot.position.add(T);
    }
    one(this.gunRoot);

    // Right hand: on the grip, at the bolt, or throwing
    const [cycle, bolt] = action(p.w, this.since), rp = this.rt / (WEAPONS[p.w].reload || 1), magged = p.w === 0 || p.w === 2, charge = p.reload && magged ? there(0.78, 0.84, 0.9, 0.97, rp) : 0;
    this.gunRoot.localToWorld(AT.set(0.026, -0.016, 0.048));
    if (p.w === 2 && bolt) AT.lerp(this.gunRoot.localToWorld(T.set(0.07, 0.07 + bolt * 0.04, 0.17 + cycle)), Math.min(1, bolt * 1.6));
    if (charge) AT.lerp(this.gunRoot.localToWorld(T.set(0.05, 0.07, 0.12 + 0.08 * charge)), Math.min(1, charge * 1.5));
    if (off > 0.001) { const h = along(OVERHAND, t3, KV); pos(B.RightArm, T); T.addScaledVector(SIDE, h[0]).addScaledVector(FWD, h[2]); T.y += h[1]; AT.lerp(T, Math.min(1, off * 1.5)); }
    const cocked = there(0.27, T1, T2, T2 + 0.12, t3);
    this.grip(B.RightArm, B.RightForeArm, B.RightHand, AT, POLE.copy(SIDE).multiplyScalar(0.25 + Z.wing * 0.9 * aim + this.pr + cocked * 1.2).addScaledVector(FWD, -0.15 - 0.3 * cocked).setY(-1 + 0.75 * Z.wing * aim * 0.6 + cocked * 0.5), this.holds[0], off, cocked);
    if (this.bombs[p.kind]?.visible) { const m = this.bombs[p.kind]; B.RightHand.localToWorld(m.position.copy(PALM)); rot(B.RightHand, m.quaternion); m.updateMatrix(); m.updateMatrixWorld(true); }

    // Left hand: on the gun in this soldier's own way, or fetching ammunition from the belt
    const l = GRIP.left[p.w === 3 || this.pr > 0.5 || (p.w === 1 && Z.hand === 2) ? 0 : Z.hand], spot = Z.hand === 2 && l !== GRIP.left[0] ? g.mag[2] + 0.02 : g.left[2]; LB.set(g.left[0] + l.at[0], (l === GRIP.left[2] ? 0 : g.left[1]) + l.at[1] + (l === GRIP.left[0] ? 0.028 : 0), spot + l.at[2] + (p.w === 1 ? cycle : 0)); let magOff: THREE.Vector3 | undefined, gone = false;
    if (this.rl > 0.01 && p.w < 3) {
      // Belt pouch on the left hip
      pos(B.Hips, RB).addScaledVector(SIDE, -0.17).addScaledVector(FWD, 0.15).y += 0.06; this.gunRoot.worldToLocal(RB);
      HV.set(g.mag[0] - 0.035, g.mag[1] - (magged ? 0.1 : 0.06), g.mag[2] + 0.04); const trip = magged ? there(0.2, 0.42, 0.48, 0.68, rp) : 0.5 - 0.5 * Math.cos(Math.min(1, rp / 0.9) * Math.PI * 8);
      T.copy(HV).lerp(RB, trip); LB.lerp(T, this.rl * (magged ? there(0, 0.13, 0.74, 0.86, rp) : there(0, 0.1, 0.88, 1, rp)));
      if (magged && p.reload) { magOff = F2.copy(RB).sub(HV).multiplyScalar(trip); gone = rp > 0.38 && rp < 0.5; }
    }
    this.guns.forEach((k, i) => { k.visible = i === p.w; }); work(this.guns[p.w], p.w, this.since, this.has, magOff); if (this.guns[p.w].mag && p.w !== 3) this.guns[p.w].mag!.visible = !gone; if (charge && this.guns[p.w].slide) this.guns[p.w].slide!.position.z += 0.06 * charge;
    this.grip(B.LeftArm, B.LeftForeArm, B.LeftHand, this.gunRoot.localToWorld(LB), POLE.copy(SIDE).multiplyScalar(-0.35 - this.pr - (l === GRIP.left[1] ? 0.5 : 0)).setY(-1), this.holds[1 + GRIP.left.indexOf(l)], 0, 0);
    this.gunRoot.localToWorld(this.muzzle.set(0, g.bore, g.muzzle));
    if (limp > 0) this.joints.forEach((b, i) => { if (ARMS.test(b.name)) b.quaternion.slerp(this.clean[i], limp); }); // arms go slack
  }
  /** off: the hand has left the gun. cocked: bent back behind the head for a throw. */
  private grip(up: THREE.Object3D, fore: THREE.Object3D, hand: THREE.Object3D, at: THREE.Vector3, pole: THREE.Vector3, turned: THREE.Quaternion, off: number, cocked: number) {
    QG.copy(hand.quaternion); reach(up, fore, hand, at, pole); QB.copy(this.gunRoot.quaternion).multiply(turned); rot(hand.parent!, Q1).invert(); hand.quaternion.copy(Q1.multiply(QB));
    if (off > 0.01) { QB.copy(QG); if (cocked > 0.01) QB.multiply(QA.setFromAxisAngle(Z1, 0.5 * cocked)); hand.quaternion.slerp(QB, Math.min(1, off * 1.4)); one(hand); } // loose wrist
  }

  /** 0 alive, 1 flat on the back. */ private down = 0; private lived = false;
  private rise() { this.down = this.raise = this.rl = this.tt = 0; this.since = 9; this.leg = -this.style.blade; for (const s of [this.kick, this.jump, this.twist, this.sink, this.hx, this.hz, this.ht, this.nx, this.nz]) s.rest(); }

  /** Sun shadow on the ground below, plus a soft dark patch at the feet. The big shadow map only holds things that stand still. */
  private cast(p: Pose, dt: number) {
    let gy = p.y; const air = !p.ground || p.climb; if (air) gy = p.y + 0.3 - rayWorld(p.x, p.y + 0.3, p.z, 0, -1, 0, 12);
    const e = 0.35, n = this.shade.u.uN.value, onSoil = Math.abs(groundHeight(p.x, p.z) - gy) < 0.06;
    if (onSoil) n.set(groundHeight(p.x - e, p.z) - groundHeight(p.x + e, p.z), 2 * e, groundHeight(p.x, p.z - e) - groundHeight(p.x, p.z + e)).normalize(); else n.set(0, 1, 0);
    this.shade.u.uP.value.set(p.x, gy, p.z); this.shade.u.uL.value.copy(FIELD.sun);
    if ((this.litT += dt) > 0.12) { this.litT = 0; this.cloth.copy(FIELD.cloth).multiply(this.tint); FIELD.lamp?.(p.x, p.y + 1, p.z, this.glow.value); if (!FIELD.lamp) this.glow.value.setRGB(0, 0, 0); if (!MIN) { const s = FIELD.sun; this.lit = rayWorld(p.x, p.y + 1, p.z, s.x, s.y, s.z, 40) >= 39.9 ? 1 : 0; } }
    this.shade.gun.opacity = this.shade.m.opacity += (this.lit * FIELD.dark - this.shade.m.opacity) * (1 - Math.exp(-dt * 9));
    const cast = this.shade.m.opacity > 0.03; for (const k of this.flat) k.visible = cast; this.flatGuns.forEach((k, i) => { k.visible = cast && this.guns[i].visible; });
    const lift = Math.max(0, p.y - gy), size = Math.max(0.001, (0.95 - lift * 0.12) * (1 + this.down * 0.5 + this.pr * 0.3)); this.blob.position.set(p.x, gy + 0.03, p.z).addScaledVector(FWD, -this.pr * 0.6); this.blob.quaternion.setFromUnitVectors(Y, n); this.blob.scale.set(size, 1, size);
  }

  dispose() { this.scene.remove(this.root, this.gunRoot, this.blob, ...this.bombs); for (const m of this.mats) m.dispose(); this.mixer.stopAllAction(); }
}
const MB = new THREE.Matrix4(), Z1 = new THREE.Vector3(0, 0, 1), PALM = new THREE.Vector3();

/** Curl the fingers, then work out the hand turn that points fingers and thumb side the way GRIP asks. */
function grasp(B: Record<string, THREE.Object3D>, side: 'Left' | 'Right', curl: number, want: { fingers: readonly number[]; thumb: readonly number[] }): THREE.Quaternion {
  const hand = B[side + 'Hand'], at = (n: string) => B[side + 'Hand' + n].getWorldPosition(new THREE.Vector3()), from = hand.getWorldPosition(new THREE.Vector3());
  const basis = (f: THREE.Vector3, t: THREE.Vector3) => { f.normalize(); t.addScaledVector(f, -t.dot(f)).normalize(); const p = side === 'Right' ? t.clone().cross(f) : f.clone().cross(t); return { m: new THREE.Matrix4().makeBasis(f, t, f.clone().cross(t)), f, p }; };
  const now = basis(at('Middle1').sub(from), at('Index1').sub(at('Pinky1')));
  const bend = new THREE.Quaternion().setFromAxisAngle(now.f.clone().cross(now.p).normalize(), curl);
  for (const finger of ['Index', 'Middle', 'Ring', 'Pinky']) for (const j of [1, 2, 3]) { const b = B[`${side}Hand${finger}${j}`]; if (b) turn(b, bend); } hand.updateMatrixWorld(true);
  const inv = hand.getWorldQuaternion(new THREE.Quaternion()).invert(), have = inv.multiply(new THREE.Quaternion().setFromRotationMatrix(now.m));
  const goal = basis(new THREE.Vector3(...want.fingers), new THREE.Vector3(...want.thumb)); return new THREE.Quaternion().setFromRotationMatrix(goal.m).multiply(have.invert());
}

/** Geometry of the arms only, cut out of the full body by bone weights. */
const arms = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
function armsOnly(mesh: THREE.SkinnedMesh): THREE.BufferGeometry {
  const full = mesh.geometry, made = arms.get(full); if (made) return made;
  const g = new THREE.BufferGeometry(); for (const n in full.attributes) g.setAttribute(n, full.attributes[n]);
  const si = g.attributes.skinIndex, sw = g.attributes.skinWeight, arm = mesh.skeleton.bones.map((b) => /Arm|Hand/.test(b.name)), idx = full.index!, keep: number[] = [];
  const w = (v: number) => { let t = 0; for (let k = 0; k < 4; k++) if (arm[si.getComponent(v, k)]) t += sw.getComponent(v, k); return t; };
  for (let i = 0; i < idx.count; i += 3) { const a = idx.getX(i), b = idx.getX(i + 1), c = idx.getX(i + 2); if (w(a) > 0.55 && w(b) > 0.55 && w(c) > 0.55) keep.push(a, b, c); }
  g.setIndex(keep); arms.set(full, g); return g;
}

const VA = v(), VB = v(), VQ = q(), EV = new THREE.Euler();
export interface ViewState { ads: number; speed: number; ground: boolean; sprint: boolean; w: number; reload: number; loaded: boolean; dx: number; dy: number; vy: number; th: number; kind: number }
/** A spring: pushed by a shot, it swings past its rest and settles. */
export class Spring {
  x = 0; private v = 0;
  hit(peak: number, ease: number) { this.v += peak * ease * 1.9; }
  rest() { this.x = this.v = 0; }
  step(dt: number, ease: number) { for (let left = dt; left > 0; left -= 0.008) { const d = Math.min(0.008, left); this.v += (-ease * ease * this.x - 1.15 * ease * this.v) * d; this.x += this.v * d; } }
}
/** The hands during a throw seen from the eyes: seconds, then right, up, forward. Fetch it from the belt, bring the hands together, pull the pin, arm back, over the top, across. */
const ARM = [[0.06, 0.2, -0.55, -0.3], [0.2, 0.055, -0.15, -0.4], [0.28, 0.065, -0.14, -0.4], [T1, 0.25, 0.0, -0.27], [T1 + 0.06, 0.29, 0.07, -0.2], [T2, 0.1, 0.07, -0.56], [T2 + 0.07, -0.03, -0.1, -0.6], [T2 + 0.18, -0.12, -0.42, -0.4], [T3 - 0.12, 0.08, -0.5, -0.3]];
const PULL = [[0.04, -0.2, -0.5, -0.3], [0.2, -0.05, -0.145, -0.39], [0.27, -0.06, -0.145, -0.385], [0.34, -0.21, -0.17, -0.33], [T1, -0.22, -0.2, -0.42], [T2, -0.25, -0.36, -0.34], [T2 + 0.14, -0.2, -0.5, -0.3]];
/** Where the fingers and the thumb side point meanwhile. */
const ARM_TURN: [number, number[], number[]][] = [[0.2, [-0.72, 0.42, -0.55], [0.15, 0.95, 0.1]], [0.3, [-0.7, 0.45, -0.55], [0.15, 0.95, 0.1]], [T1, [-0.3, 0.9, -0.1], [-0.75, 0.1, 0.5]], [T1 + 0.06, [-0.1, 0.85, 0.5], [-0.95, 0, 0.1]], [T2, [-0.1, 0.5, -0.85], [-1, 0, 0]], [T2 + 0.1, [-0.35, -0.35, -0.85], [-0.8, 0.5, 0]]];
const PULL_TURN: [number, number[], number[]][] = [[0.2, [0.75, 0.35, -0.55], [-0.1, 0.95, 0.15]], [0.34, [0.45, 0.4, -0.8], [-0.5, 0.8, 0.1]], [T2, [0.2, 0.3, -0.9], [-0.8, 0.5, 0.1]]];
const PATH: number[] = [0, 0, 0], K1 = v(), QT = q();
function turnAt(keys: [number, THREE.Quaternion][], t: number, to: THREE.Quaternion) { let i = 1; while (i < keys.length - 1 && keys[i][0] < t) i++; return to.copy(keys[i - 1][1]).slerp(keys[i][1], rise(keys[i - 1][0], keys[i][0], t)); }
/** What you see of yourself in first person: both arms and the gun, drawn in front of the world. */
export class ViewModel {
  readonly muzzle = new THREE.Vector3(); readonly eject = new THREE.Vector3(); readonly aim = new THREE.Vector3();
  private rig = new THREE.Group(); private gun = new THREE.Group(); private guns = GUNS.map((_, i) => makeGun(i, true)); private bombs = [0, 1, 2].map((k) => makeNade(k, true));
  private bone: Record<string, THREE.Object3D> = {}; private mat: THREE.Material; private glow = { value: new THREE.Color(0, 0, 0) };
  private back = new Spring(); private up = new Spring(); private roll = new Spring(); private turn = new Spring(); private since = 9; private shots = 0;
  private bob = 0; private run = 0; private swing = new THREE.Vector2(); private show = 0; private last = -1; private air = 0; private rl = 0; private holds: THREE.Quaternion[]; private links: THREE.Object3D[];
  private tossR: [number, THREE.Quaternion][]; private tossL: [number, THREE.Quaternion][]; private fingers: { o: THREE.Object3D; gun: THREE.Quaternion; ball: THREE.Quaternion }[] = []; private fist = 0; private palms = [v(), v()]; private upright = q(); private heat = 0;

  constructor(private scene: THREE.Scene, gltf: GLTF) {
    const model = clone(gltf.scene); let mat!: THREE.Material;
    model.traverse((o) => {
      const m = o as THREE.SkinnedMesh; this.bone[o.name] = o;
      if (!m.isMesh) return;
      const k = dress((m.material as THREE.MeshStandardMaterial).clone(), 0.9, this.glow, true);
      m.geometry = armsOnly(m); m.material = mat = k; m.frustumCulled = false; m.receiveShadow = true;
    });
    this.mat = mat;
    const mixer = new THREE.AnimationMixer(model); mixer.clipAction(gltf.animations.find((x) => x.name === 'Idle')!).play(); mixer.update(0.01);
    model.position.set(0.02, -1.64, 0.02);
    this.gun.add(...this.guns); for (const g of this.guns) g.traverse((o) => { o.frustumCulled = false; o.receiveShadow = true; });
    for (const b of this.bombs) { b.frustumCulled = false; b.visible = false; }
    this.rig.add(model, this.gun, ...this.bombs); scene.add(this.rig); this.rig.traverse((o) => { o.renderOrder = -5; });
    this.rig.updateMatrixWorld(true);
    this.holds = [grasp(this.bone, 'Right', 0.12, GRIP.right), grasp(this.bone, 'Left', 0.85, GRIP.left[0])];
    const B = this.bone; this.tossR = ARM_TURN.map(([t, fingers, thumb]) => [t, grasp(B, 'Right', 0, { fingers, thumb })]); this.tossL = PULL_TURN.map(([t, fingers, thumb]) => [t, grasp(B, 'Left', 0, { fingers, thumb })]);
    // The right hand closes around a grenade
    this.fingers = Object.values(B).filter((o) => /^RightHand(Index|Middle|Ring|Pinky)/.test(o.name)).map((o) => ({ o, gun: o.quaternion.clone(), ball: q() })); grasp(B, 'Right', 0.62, GRIP.right); this.rig.updateMatrixWorld(true);
    SIDES.forEach((k, i) => B[k + 'Hand'].worldToLocal(pos(B[k + 'HandMiddle2'], this.palms[i]).add(pos(B[k + 'HandThumb3'], T)).multiplyScalar(0.5)));
    { const f = pos(B.RightHandMiddle1, v()).sub(pos(B.RightHand, T)).normalize(), t = pos(B.RightHandIndex1, v()).sub(pos(B.RightHandPinky1, T)); t.addScaledVector(f, -t.dot(f)).normalize(); this.upright.copy(rot(B.RightHand, Q1).invert()).multiply(Q2.setFromRotationMatrix(MB.makeBasis(f, t, f.clone().cross(t)))); }
    for (const k of this.fingers) { k.ball.copy(k.o.quaternion); k.o.quaternion.copy(k.gun); } this.rig.updateMatrixWorld(true);
    for (const o of Object.values(this.bone)) if (!/Arm|Hand$/.test(o.name)) { o.updateMatrix(); o.matrixAutoUpdate = false; } // only the arms move
    this.links = chain(this.rig, [this.bone.LeftHand, this.bone.RightHand, this.gun]);
  }
  set visible(on: boolean) { this.rig.visible = on; }
  fired(w: number) {
    this.heat = 1; const k = RECOIL[w], r = () => Math.random() - 0.5; this.since = 0; this.shots++;
    // Automatic fire wanders from side to side instead of jumping at random
    const side = w ? r() * 2 : Math.sin(this.shots * 0.9) * 0.7 + r() * 0.6;
    this.back.hit(k.back, k.ease); this.up.hit(k.rise * (0.85 + Math.random() * 0.3), k.ease); this.turn.hit(k.side * side, k.ease); this.roll.hit(k.side * side * 1.6, k.ease);
  }

  update(cam: THREE.PerspectiveCamera, s: ViewState, dt: number) {
    const f = (r: number) => 1 - Math.exp(-r * dt), g = GUNS[s.w], e = s.ads * s.ads * (3 - 2 * s.ads), hip = 1 - e, ease = RECOIL[s.w].ease;
    if (this.last !== s.w) { this.last = s.w; this.show = 1; this.since = 9; this.shots = 0; }
    this.since += dt; if (this.since > 0.35) this.shots = 0; this.show = Math.max(0, this.show - dt * 4.2); for (const k of [this.back, this.up, this.turn, this.roll]) k.step(dt, ease);
    this.run += ((s.sprint && !s.th ? 1 : 0) - this.run) * f(9); this.rl += ((s.reload > 0 ? 1 : 0) - this.rl) * f(10); this.air += ((s.ground ? 0 : THREE.MathUtils.clamp(-s.vy * 0.004, -0.03, 0.03)) - this.air) * f(8);
    this.bob += s.ground ? s.speed * dt * 1.55 : 0;
    this.swing.x += (THREE.MathUtils.clamp(s.dx * 1.1, -0.09, 0.09) - this.swing.x) * f(11); this.swing.y += (THREE.MathUtils.clamp(s.dy * 1.1, -0.07, 0.07) - this.swing.y) * f(11);
    const step = Math.min(1, s.speed / 6) * (s.ground ? 1 : 0.2) * (0.12 + 0.88 * hip), bx = Math.sin(this.bob) * step, by = Math.abs(Math.cos(this.bob)) * step, breath = Math.sin(performance.now() * 0.0016) * 0.0022 * (0.15 + hip);
    const [cycle, bolt] = action(s.w, this.since), rack = s.w === 1 ? there(0.16, 0.3, 0.42, 0.62, this.since) : s.w === 2 ? there(0.26, 0.4, 0.86, 1.06, this.since) : 0;
    const t = s.reload, away = t > 0.18 && t < 0.62 ? Math.sin((t - 0.18) / 0.44 * Math.PI) : 0, shells = s.w === 1 && t > 0.08 && t < 0.86 ? 0.5 - 0.5 * Math.cos((t - 0.08) / 0.78 * Math.PI * 8) : 0;
    const gone = there(0, 0.2, 0.68, THROW.done, s.th);

    this.rig.position.copy(cam.position); this.rig.quaternion.copy(cam.quaternion);
    const swap = this.show * this.show, p = this.gun.position, big = s.w === 3 ? 1 : 0, kick = 0.4 + 0.6 * hip;
    p.set(0.13 + big * 0.03 + (s.w === 2 ? 0.025 : 0), -0.158 - big * 0.03 - (s.w === 2 ? 0.03 : 0), -0.27 + big * 0.02);
    p.lerp(VA.set(-g.sight[0], -g.sight[1], g.sight[2]), e);
    p.x += bx * 0.013 * (1 + this.run * 1.8) + this.swing.x * 0.22 * hip - this.run * 0.05 + gone * 0.05 + this.turn.x * 0.3; p.y += -by * 0.013 * (1 + this.run) + breath + this.air - this.swing.y * 0.16 * hip - swap * 0.32 - this.run * 0.035 - this.rl * 0.02 - gone * 0.36 - rack * 0.018 * hip; p.z += this.back.x * kick + this.run * 0.05 + gone * 0.06;
    EV.set(-0.045 * hip + this.up.x * (0.12 + 0.88 * hip) - this.swing.y * 0.5 * hip - swap * 0.9 - this.run * 0.32 + this.rl * 0.2 - gone * 0.8 + rack * 0.05 * hip, this.turn.x * kick + 0.035 * hip + this.swing.x * 0.6 * hip + this.run * 0.62 + this.rl * 0.16 + rack * 0.05 * hip, this.roll.x * kick + bx * 0.02 + this.swing.x * 0.5 * hip - this.rl * 0.38 + this.run * 0.1 + rack * (s.w === 2 ? 0.2 : -0.12) * hip);
    this.gun.quaternion.setFromEuler(EV);
    this.guns.forEach((k, i) => { k.visible = i === s.w; });
    work(this.guns[s.w], s.w, this.since, s.loaded, s.w === 0 || s.w === 2 ? T.set(-0.1 * away, -0.3 * away, 0.12 * away) : undefined);
    this.links.forEach(one);

    this.heat *= Math.exp(-dt * 30); this.glow.value.setRGB(1.5, 0.85, 0.35).multiplyScalar(this.heat).add(this.lamps); // the flash lights up hands and sleeves
    const B = this.bone, side = (x: number, y: number, z: number) => VB.set(x, y, z).applyQuaternion(this.rig.quaternion);
    // Right hand: on the grip, at the bolt, or throwing
    const right = this.gun.localToWorld(AT.set(GRIP.right.at[0], GRIP.right.at[1], GRIP.right.at[2]));
    if (s.w === 2 && rack) right.lerp(this.gun.localToWorld(T.set(0.075, 0.055 + bolt * 0.045, 0.185 + cycle)), Math.min(1, rack * 1.3));
    const free = there(0, 0.14, T3 - 0.2, T3, s.th), path = (keys: readonly (readonly number[])[], to: THREE.Vector3) => { const [x, y, z] = along(keys, s.th, PATH); to.lerp(this.rig.localToWorld(K1.set(x, y, z)), Math.min(1, free * 1.3)); };
    if (s.th) path(ARM, right);
    this.grip(B.RightArm, B.RightForeArm, B.RightHand, right, side(0.75, -1, 0.15), this.holds[0], free, this.tossR, s.th);
    const held = s.th > 0.05 && s.th < THROW.release, fist = s.th ? (held ? 1 : 1 - rise(T2 - 0.02, T2 + 0.03, s.th) * 1.25) * (s.th > T2 + 0.2 ? 0 : 1) : 0;
    if (Math.abs(fist - this.fist) > 0.01) { this.fist += (fist - this.fist) * (Math.abs(fist - this.fist) < 0.05 ? 1 : f(30)); for (const k of this.fingers) { k.o.quaternion.slerpQuaternions(k.gun, k.ball, this.fist); k.o.updateMatrix(); } }
    this.bombs.forEach((b, k) => { b.visible = k === 2 ? s.th > 0.14 && s.th < 0.62 : held && k === s.kind; });
    if (held) { const b = this.bombs[s.kind]; B.RightHand.localToWorld(b.position.copy(this.palms[1])); this.rig.worldToLocal(b.position); b.quaternion.copy(this.rig.quaternion).invert().multiply(rot(B.RightHand, Q1)).multiply(this.upright); }
    // Left hand: under the barrel, working the pump, changing the magazine, feeding shells, or pulling the pin
    const go = t > 0 ? (s.w === 1 ? shells : Math.min(1, Math.sin(Math.min(1, t * 1.15) * Math.PI) * 1.6)) : 0;
    VA.set(g.left[0] + GRIP.left[0].at[0], g.left[1] + GRIP.left[0].at[1], g.left[2] + GRIP.left[0].at[2] + (s.w === 1 ? cycle : 0)).lerp(T.set(g.mag[0] - 0.03, g.mag[1] - 0.06, g.mag[2] + 0.05), go).add(T.set(-0.1 * away, -0.3 * away, 0.12 * away).multiplyScalar(s.w === 1 ? 0 : 1));
    if (s.w === 3) { const load = there(0.3, 0.44, 0.74, 0.86, this.since); if (load && s.loaded) VA.lerp(T.set(-0.05, 0.0, -0.46 - 0.3 * (1 - rise(0.42, 0.82, this.since))), load); }
    const left = this.gun.localToWorld(VA); if (s.th) path(PULL, left);
    this.grip(B.LeftArm, B.LeftForeArm, B.LeftHand, left, side(-0.7, -1, 0.1), this.holds[1], free, this.tossL, s.th);
    if (this.bombs[2].visible) { const b = this.bombs[2]; // On the grenade until the left hand takes it
      pos(B.LeftHandIndex3, b.position).lerp(pos(B.LeftHandThumb3, T), 0.5); this.rig.worldToLocal(b.position).add(T.set(0.018, 0.022, 0.02)); b.scale.setScalar(1.4); if (s.th < 0.3 && held) { T.copy(this.bombs[s.kind].position).add(K1.set(-0.02, 0.05, 0)); b.position.lerp(T, 1 - rise(0.24, 0.3, s.th)); } b.quaternion.setFromEuler(EV.set(0.4, 0.8, s.th * 5)); }
    this.gun.localToWorld(this.muzzle.set(0, g.bore, g.muzzle)); this.gun.localToWorld(this.eject.set(0.03, 0.085, -0.06)); this.gun.getWorldQuaternion(VQ); this.aim.set(0, 0, -1).applyQuaternion(VQ);
  }
  /** off: 1 when the hand is not on the gun; it then turns as free says. */
  private grip(up: THREE.Object3D, fore: THREE.Object3D, hand: THREE.Object3D, at: THREE.Vector3, pole: THREE.Vector3, turned: THREE.Quaternion, off: number, free: [number, THREE.Quaternion][], t: number) {
    reach(up, fore, hand, at, pole);
    // The palm keeps its hold on the gun whatever the forearm does
    rot(this.gun, VQ).multiply(turned); if (off > 0.01) VQ.slerp(Q2.copy(this.rig.quaternion).multiply(turnAt(free, t, QT)), Math.min(1, off * 1.3));
    rot(hand.parent!, Q1).invert(); hand.quaternion.copy(Q1.multiply(VQ));
  }
  private lamps = new THREE.Color(0, 0, 0);
  light() { FIELD.lamp?.(this.rig.position.x, this.rig.position.y, this.rig.position.z, this.lamps); if (!FIELD.lamp) this.lamps.setRGB(0, 0, 0); }
  dispose() { this.scene.remove(this.rig); this.mat.dispose(); }
}

/** Where the wrists sit on the gun, and which way the fingers and the thumb side point. */
const GRIP = {
  right: { at: [0.03, -0.04, 0.075], fingers: [-0.28, -0.3, -1], thumb: [0, 1, -0.3] },
  /** Left hand: palm under the barrel, thumb over the top and far out, or around the front of the magazine. */
  left: [
    { at: [-0.055, -0.065, 0.06], fingers: [0.62, 0.34, -0.7], thumb: [-0.75, 0.1, -0.65] },
    { at: [-0.075, 0.0, -0.02], fingers: [0.55, -0.12, -0.83], thumb: [-0.1, 1, -0.2] },
    { at: [-0.06, -0.09, 0.05], fingers: [0.5, 0.1, -0.85], thumb: [-0.35, 0.9, -0.1] },
  ],
};
