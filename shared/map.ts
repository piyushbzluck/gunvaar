// The arenas. Server and client both build them from this file, so collisions always match the visuals.
export type Mat = 'concrete' | 'brick' | 'metal' | 'wood' | 'container' | 'floor' | 'plaster' | 'worn' | 'sheet' | 'tiles' | 'cloth' | 'asphalt' | 'stone' | 'facade' | 'thatch' | 'glow' | 'none';
export interface Box {
  x0: number; y0: number; z0: number; x1: number; y1: number; z1: number;
  mat: Mat; tint: number;
}
export type TreeKind = 'leaf' | 'fir' | 'palm';
export interface Tree { x: number; y: number; z: number; s: number; r: number; kind: TreeKind }
/** Width, depth and height of every model in props.glb, plus the bags and crates built in code. */
export const PROP_SIZE = {
  car: [1.9, 4.5, 1.5], concrete_road_barrier_02: [1.56, 0.44, 1.11], barrel_01: [0.56, 0.56, 0.88], old_military_crate: [0.8, 0.45, 0.3],
  old_tyre: [0.6, 0.17, 0.61], rock_07: [0.17, 0.32, 0.14], namaqualand_boulder_04: [2.52, 2.48, 1.88], propane_tank: [0.34, 0.34, 0.55],
  wooden_military_crate: [1.24, 0.52, 0.46], utility_box_02: [0.92, 0.43, 1.12], quiver_tree_02: [0.87, 0.87, 1.47], dead_tree_trunk_02: [4.04, 1.04, 1.05],
  bag: [0.86, 0.5, 0.25], crate: [1, 1, 1],
} as const;
export type PropKind = keyof typeof PROP_SIZE;
export interface Prop { kind: PropKind; x: number; y: number; z: number; r: number; s: number; box?: Box; /** Which body and paint a car has. */ v?: number }
/** Props that burst when shot or caught in a blast: hit points, blast radius and the damage at the centre. */
export const EXPLOSIVE: Partial<Record<PropKind, { hp: number; radius: number; dmg: number }>> = { barrel_01: { hp: 70, radius: 6.5, dmg: 105 }, propane_tank: { hp: 40, radius: 5, dmg: 80 }, car: { hp: 420, radius: 7.5, dmg: 125 } };
/** Props that fall apart when shot enough. rest: how much of the height is left in the way afterwards (a burnt car stays, a crate is gone). */
export const BREAKABLE: Partial<Record<PropKind, { hp: number; rest: number }>> = {
  crate: { hp: 120, rest: 0 }, wooden_military_crate: { hp: 140, rest: 0 }, old_military_crate: { hp: 120, rest: 0 }, utility_box_02: { hp: 190, rest: 0 }, car: { hp: 420, rest: 0.72 },
};
/** A ladder at x, z. dx, dz points into the wall it hangs on; y0 and y1 are its foot and its top step. */
export interface Ladder { x: number; z: number; dx: number; dz: number; y0: number; y1: number }
/** A light that is baked into the ground and walls around it. */
export interface Lamp { x: number; y: number; z: number; c: number; p: number; r: number }
/** A pitched roof, ridge along the longer side. */
export interface Roof { x: number; y: number; z: number; w: number; d: number; h: number; mat: Mat; tint: number }
export interface Spot { x: number; y: number; z: number }
export type MapId = 'valley' | 'desert' | 'snow' | 'port' | 'temple' | 'city' | 'island';
export const MAPS: { id: MapId; name: string; about: string }[] = [
  { id: 'desert', name: 'Dust Town', about: 'Tight streets and rooftops. Fast, close fights.' },
  { id: 'valley', name: 'Green Valley', about: 'Village, warehouse and forest. Good for every weapon.' },
  { id: 'snow', name: 'Frost Base', about: 'Hangars and snow forest. Long sight lines for snipers.' },
  { id: 'port', name: 'Iron Port', about: 'Cranes and container stacks by the sea. Climb for the best angles.' },
  { id: 'temple', name: 'Lost Temple', about: 'A stepped pyramid in the jungle, with tunnels running through it.' },
  { id: 'city', name: 'Night City', about: 'Lit streets, dark alleys and rooftops. Close range.' },
  { id: 'island', name: 'Palm Island', about: 'Beach huts, a lighthouse and open sand. Keep moving.' },
];
export const isMap = (v: unknown): v is MapId => MAPS.some((m) => m.id === v);

interface Pad { x: number; z: number; hx: number; hz: number; h: number }
/** What lies beyond the arena: hills, open water all round, water to the south only, or flat land. */
type Edge = 'hills' | 'sea' | 'quay' | 'flat';
interface Level {
  half: number; pads: Pad[]; amp: number; rim: number; base: number; edge: Edge; water: number | null; lamps: Lamp[]; roofs: Roof[];
  boxes: Box[]; decor: Box[]; trees: Tree[]; props: Prop[]; ladders: Ladder[]; spawns: Spot[]; grid: Box[][]; n: number;
}
export const CEILING = 34;

// The active arena. Everything below reads these, so call useMap() before touching the world.
export let HALF = 70;
export let boxes: Box[] = [];
/** Trim that is drawn but never collided with. */
export let decor: Box[] = [];
export let trees: Tree[] = [];
export let props: Prop[] = [];
export let ladders: Ladder[] = [];
export let spawns: Spot[] = [];
export let lamps: Lamp[] = [];
export let roofs: Roof[] = [];
/** Height of the sea, or null on dry maps. */
export let water: number | null = null;
let L: Level, grid: Box[][] = [], N = 0;

const smooth = (t: number) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };

export function groundHeight(x: number, z: number): number {
  let h = L.base + L.amp * (Math.sin(x * 0.055 + 1.3) * Math.cos(z * 0.047) * 2.2
    + Math.sin(x * 0.11 - z * 0.09) * 0.8
    + Math.cos(z * 0.13 + x * 0.03) * 0.5);
  for (const p of L.pads) {
    const dx = Math.max(Math.abs(x - p.x) - p.hx, 0), dz = Math.max(Math.abs(z - p.z) - p.hz, 0);
    if (dx > 12 || dz > 12) continue;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d < 12) h = p.h + (h - p.h) * smooth(d / 12);
  }
  if (L.edge === 'flat') return h;
  if (L.edge === 'quay') return z > HALF + 0.5 ? -7 : h;
  if (L.edge === 'sea') { const e = Math.hypot(x, z) * 0.5 + Math.max(Math.abs(x), Math.abs(z)) * 0.5 - (HALF - 12); return e > 0 ? h - smooth(e / 30) * 7 : h; }
  // Hills close the arena off instead of an invisible wall in an open field
  const edge = Math.max(Math.abs(x), Math.abs(z)) - (HALF - 4);
  if (edge > 0) h += smooth(edge / 20) * 9 * Math.min(1, L.rim) + smooth((edge - 20) / 90) * (14 + 9 * Math.sin(x * 0.031) * Math.cos(z * 0.027)) * L.rim;
  return h;
}

// --- Building blocks -----------------------------------------------------
const push = (list: Box[], cx: number, y0: number, cz: number, w: number, h: number, d: number, mat: Mat, tint: number) =>
  list.push({ x0: cx - w / 2, x1: cx + w / 2, y0, y1: y0 + h, z0: cz - d / 2, z1: cz + d / 2, mat, tint });
const box = (cx: number, y0: number, cz: number, w: number, h: number, d: number, mat: Mat, tint = 0xffffff) => { push(boxes, cx, y0, cz, w, h, d, mat, tint); return boxes[boxes.length - 1]; };
const trim = (cx: number, y0: number, cz: number, w: number, h: number, d: number, mat: Mat, tint = 0xffffff) => { push(decor, cx, y0, cz, w, h, d, mat, tint); return decor[decor.length - 1]; };

type Hole = { at: number; w: number; y0: number; y1: number }; // opening, measured from the wall centre
/** A wall along x or z with framed door and window openings. */
function wall(axis: 'x' | 'z', cx: number, y: number, cz: number, len: number, h: number, holes: Hole[], mat: Mat, tint: number, t = 0.3, frame = 0x8a7a63) {
  const add = (fn: typeof box, a0: number, a1: number, y0: number, y1: number, th: number, m: Mat, c: number) => {
    if (a1 - a0 < 0.01 || y1 - y0 < 0.01) return;
    const k = (a0 + a1) / 2;
    if (axis === 'x') fn(cx + k, y + y0, cz, a1 - a0, y1 - y0, th, m, c); else fn(cx, y + y0, cz + k, th, y1 - y0, a1 - a0, m, c);
  };
  let a = -len / 2;
  for (const o of [...holes].sort((p, q) => p.at - q.at)) {
    const l = o.at - o.w / 2, r = o.at + o.w / 2, f = 0.09, th = t + 0.1;
    add(box, a, l, 0, h, t, mat, tint); add(box, l, r, 0, o.y0, t, mat, tint); add(box, l, r, o.y1, h, t, mat, tint);
    add(trim, l - f, l + 0.02, o.y0, o.y1 + f, th, 'plaster', frame); add(trim, r - 0.02, r + f, o.y0, o.y1 + f, th, 'plaster', frame); add(trim, l - f, r + f, o.y1 - 0.02, o.y1 + f, th, 'plaster', frame);
    if (o.y0 > 0) add(trim, l - 0.18, r + 0.18, o.y0 - 0.1, o.y0 + 0.02, t + 0.26, 'concrete', 0xd8d4c8);
    a = r;
  }
  add(box, a, len / 2, 0, h, t, mat, tint);
}
const door = (at: number, w = 1.6): Hole => ({ at, w, y0: 0, y1: 2.5 });
const win = (at: number, w = 1.8): Hole => ({ at, w, y0: 1, y1: 2.4 });

/** One storey of stairs along the west wall, climbing north, and the slab above it with the stairwell left open. */
function storey(x: number, y: number, z: number, w: number, d: number, H: number, rail: number) {
  const W = 1.35, L = 3.45, x0 = x - w / 2, z0 = z - d / 2, cx = x0 + W / 2;
  for (let k = 1; k <= 9; k++) { const deep = k === 9 ? 0.95 : 0.36, at = k === 9 ? z0 + deep / 2 : z0 + 0.95 + (8 - k + 0.5) * 0.36; box(cx, y + k * 0.32 - 0.34, at, W - 0.06, 0.34, deep, 'concrete', 0xbdb8ac); }
  box(x + W / 2, y + H - 0.25, z, w - W, 0.25, d, 'floor'); box(cx, y + H - 0.25, z + L / 2, W, 0.25, d - L, 'floor');
  box(x0 + W + 0.04, y + H, z0 + 1.35 + (L - 1.35) / 2, 0.06, 0.9, L - 1.35, 'metal', rail);
}
/** Rails and rungs. With solid, also a thin backing, so nobody walks in under a platform. */
function ladder(x: number, z: number, dx: number, dz: number, y0: number, y1: number, solid = false) {
  L.ladders.push({ x, z, dx, dz, y0, y1 });
  const sx = Math.abs(dz), sz = Math.abs(dx), ox = x - dx * 0.06, oz = z - dz * 0.06;
  for (const s of [-1, 1]) trim(ox + sx * s * 0.25, y0, oz + sz * s * 0.25, 0.06, y1 - y0 + (solid ? 0.95 : 0.1), 0.06, 'metal', 0x8d8f90);
  for (let y = y0 + 0.3; y < y1; y += 0.32) trim(ox, y, oz, sx ? 0.5 : 0.035, 0.035, sx ? 0.035 : 0.5, 'metal', 0xa5a7a8);
  if (solid) box(x + dx * 0.03, y0 - 0.5, z + dz * 0.03, sx ? 0.7 : 0.05, y1 - y0 + 0.5, sx ? 0.05 : 0.7, 'none');
}
/** The ladder within reach of someone whose feet are at this point. */
export function ladderAt(x: number, y: number, z: number): Ladder | null {
  for (const l of ladders) {
    const a = (x - l.x) * l.dx + (z - l.z) * l.dz, c = (x - l.x) * l.dz - (z - l.z) * l.dx;
    if (a > -0.85 && a < 0.2 && Math.abs(c) < 0.5 && y > l.y0 - 0.6 && y < l.y1 + 0.15) return l;
  }
  return null;
}

type Style = 'town' | 'village' | 'bunker' | 'city';
function house(x: number, z: number, w: number, d: number, floors: number, mat: Mat, tint: number, base: number, style: Style = 'village') {
  const H = 3.2, frame = style === 'town' ? 0x2f8088 : style === 'bunker' ? 0x2b3238 : style === 'city' ? 0x3a4046 : 0x6b4f3a;
  box(x, base - 1, z, w + 0.6, 1.12, d + 0.6, 'floor');
  for (const s of [-1, 1]) { trim(x, base, z + s * (d / 2 + 0.02), w + 0.42, 0.55, 0.36, 'concrete', 0x8f8b80); trim(x + s * (w / 2 + 0.02), base, z, 0.36, 0.55, d + 0.42, 'concrete', 0x8f8b80); }
  for (let f = 0; f < floors; f++) {
    const y = base + 0.12 + f * H, q = w / 4, r = d / 4;
    wall('x', x, y, z - d / 2, w, H, f ? [win(-q), win(q)] : [door(0, 1.8), win(-q - 0.5, 1.4), win(q + 0.5, 1.4)], mat, tint, 0.3, frame);
    wall('x', x, y, z + d / 2, w, H, f ? [win(-q), win(q)] : [win(-q), door(q)], mat, tint, 0.3, frame);
    wall('z', x - w / 2, y, z, d - 0.3, H, [win(0, 2.2)], mat, tint, 0.3, frame);
    wall('z', x + w / 2, y, z, d - 0.3, H, d > 8 ? [win(-r), win(r)] : [win(0, 2)], mat, tint, 0.3, frame);
    storey(x, y, z, w - 0.3, d - 0.3, H, frame);
    const band = style === 'town' ? 0xb79f7c : 0xc9c4b6;
    for (const s of [-1, 1]) { trim(x, y + H - 0.22, z + s * (d / 2), w + 0.44, 0.2, 0.42, 'concrete', band); trim(x + s * (w / 2), y + H - 0.22, z, 0.42, 0.2, d + 0.44, 'concrete', band); }
    if (style === 'town') for (let k = -w / 2 + 0.8; k < w / 2; k += 1.3) trim(x + k, y + H - 0.6, z, 0.17, 0.17, d + 1.3, 'wood', 0x8d7355); // roof beams poke through
  }
  const top = base + 0.12 + floors * H;
  for (const s of [-1, 1]) {
    box(x, top, z + s * (d / 2), w + 0.3, 0.8, 0.3, mat, tint);
    box(x + s * (w / 2), top, z, 0.3, 0.8, d - 0.3, mat, tint);
    trim(x, top + 0.8, z + s * (d / 2), w + 0.44, 0.1, 0.46, style === 'village' ? 'tiles' : 'concrete', 0xdcd6c8); trim(x + s * (w / 2), top + 0.8, z, 0.46, 0.1, d + 0.44, style === 'village' ? 'tiles' : 'concrete', 0xdcd6c8);
  }
  // Awning over the front door
  if (style !== 'bunker' && style !== 'city') { trim(x, base + 2.78, z - d / 2 - 0.65, 2.9, 0.09, 1.3, style === 'village' ? 'tiles' : 'cloth', style === 'village' ? 0xffffff : tint === 0xe2c49a ? 0x5c6a68 : 0x7d4a3a); for (const s of [-1, 1]) trim(x + s * 1.35, base, z - d / 2 - 1.22, 0.1, 2.8, 0.1, 'wood'); }
}
function hangar(x: number, z: number, b: number, w: number, d: number, tint: number, roof: number) {
  const H = 8;
  box(x, b - 1, z, w + 0.6, 1.12, d + 0.6, 'floor');
  const big = (at: number): Hole => ({ at, w: 5, y0: 0, y1: 4.5 });
  const high = (at: number): Hole => ({ at, w: 3, y0: 5, y1: 6.8 });
  const fr = 0x6b7074, e = w / 2 - 6;
  wall('x', x, b, z - d / 2, w, H, [high(-e), high(0), high(e)], 'plaster', tint, 0.3, fr);
  wall('x', x, b, z + d / 2, w, H, [big(-w / 4 + 1), high(0), big(w / 4 - 1)], 'plaster', tint, 0.3, fr);
  wall('z', x - w / 2, b, z, d - 0.3, H, [big(0)], 'plaster', tint, 0.3, fr);
  wall('z', x + w / 2, b, z, d - 0.3, H, [door(-5), door(5)], 'plaster', tint, 0.3, fr);
  box(x - w * 0.34, b + H, z, w * 0.32, 0.25, d + 0.3, 'sheet', roof); // skylight gap between roof halves
  box(x + w * 0.18, b + H, z, w * 0.64, 0.25, d + 0.3, 'sheet', roof);
  box(x, b + 4, z - d / 2 + 1.6, w - 0.6, 0.2, 2.8, 'metal', 0x8b8f90); // catwalk
  box(x, b + 4.2, z - d / 2 + 2.95, w - 5, 0.9, 0.1, 'metal', 0xb8912f);
  ladder(x - w / 2 + 1.5, z - d / 2 + 3.05, 0, -1, b + 0.12, b + 4.2, true);
  for (const s of [-1, 1]) { trim(x, b, z + s * (d / 2), w + 0.4, 1, 0.42, 'concrete', 0x9b988d); for (let k = -w / 2; k <= w / 2 + 0.1; k += w / 4) trim(x + k, b + 1, z + s * (d / 2 + 0.06), 0.35, H - 1, 0.42, 'metal', 0x7c8386); }
  for (let k = -w / 2 + 3.5; k < w / 2; k += 7) trim(x + k, b + H - 0.45, z, 0.25, 0.45, d - 0.4, 'metal', 0x6d7477);
  prop('barrel_01', x - w / 2 + 1.6, z + d / 2 - 1.6, 0.4, 1, b + 0.12); prop('barrel_01', x - w / 2 + 2.3, z + d / 2 - 1.5, 2, 1, b + 0.12); prop('utility_box_02', x + w / 2 - 1.2, z - d / 2 + 4, Math.PI / 2, 1, b + 0.12);
}

const RUST = 0xc65a38, BLUE = 0x3b78b0, OLIVE = 0x2f8f80, SANDY = 0xe0ae42, WHITE = 0xeaeef0;
function container(x: number, y: number, z: number, alongX: boolean, tint: number, open = false) {
  const len = 6.2, W = 2.5, H = 2.6, w = alongX ? len : W, d = alongX ? W : len, dk = 0x8a8a8a;
  if (open) {
    box(x, y, z, w, 0.12, d, 'wood');
    box(x, y + H - 0.12, z, w, 0.12, d, 'container', tint);
    for (const s of [-1, 1]) alongX ? box(x, y + 0.12, z + s * (W / 2 - 0.05), len, H - 0.24, 0.1, 'container', tint)
                                    : box(x + s * (W / 2 - 0.05), y + 0.12, z, 0.1, H - 0.24, len, 'container', tint);
  } else box(x, y, z, w, H, d, 'container', tint);
  // Corner posts and rails
  for (const a of [-1, 1]) for (const b of [-1, 1]) trim(x + a * (w / 2 - 0.06), y, z + b * (d / 2 - 0.06), 0.18, H + 0.03, 0.18, 'metal', dk);
  for (const a of [-1, 1]) for (const yy of [0, H - 0.13]) { if (yy || !open) { trim(x, y + yy, z + a * (d / 2 - 0.02), w, 0.15, 0.1, 'metal', dk); trim(x + a * (w / 2 - 0.02), y + yy, z, 0.1, 0.15, d, 'metal', dk); } }
}
/** A model with a solid box around it. r is the turn in radians. */
function prop(kind: PropKind, x: number, z: number, r = 0, s = 1, y = groundHeight(x, z) - 0.03, solid = true, v?: number) {
  const [w, d, h] = PROP_SIZE[kind], c = Math.abs(Math.cos(r)), n = Math.abs(Math.sin(r));
  const p: Prop = { kind, x, y, z, r, s }; if (v !== undefined) p.v = v; props.push(p);
  if (solid) { const b = box(x, y - 0.3, z, (w * c + d * n) * s * 0.92, h * s * 0.96 + 0.3, (w * n + d * c) * s * 0.92, 'none'); if (EXPLOSIVE[kind] || BREAKABLE[kind]) p.box = b; }
}
/** A parked car. Which of the four bodies and paints it gets follows the order the arena is built in. */
const car = (x: number, z: number, r = 0) => prop('car', x, z, r, 1, groundHeight(x, z) - 0.03, true, props.length);
const crate = (x: number, z: number, s = 1.2, y = groundHeight(x, z) - 0.05) => prop('crate', x, z, 0, s, y);
/** Was a pile of sandbags. Now a low stone planter with a hedge: the same cover, a calmer look. */
function sandbags(x: number, z: number, len: number, alongX: boolean) {
  const y = groundHeight(x, z) - 0.1, w = alongX ? len : 1.1, d = alongX ? 1.1 : len;
  box(x, y - 0.3, z, w, 1.15, d, 'stone', 0xe9e2d2);
  trim(x, y + 0.84, z, w + 0.16, 0.12, d + 0.16, 'stone', 0xf4efe4);
  trim(x, y + 0.94, z, w - 0.3, 0.14, d - 0.3, 'cloth', 0x6f8a4a);
  for (let k = 0; k < len; k += 1.3) trim(x + (alongX ? k - len / 2 + 0.7 : 0), y + 1.06, z + (alongX ? 0 : k - len / 2 + 0.7), 0.3, 0.16, 0.3, 'cloth', [0xf06f8f, 0xffd24a, 0xffffff][Math.floor(k) % 3]);
}
function tower(x: number, z: number, h: number) {
  const g = groundHeight(x, z);
  for (const a of [-1, 1]) for (const b of [-1, 1]) box(x + a * 1.4, g - 0.5, z + b * 1.4, 0.25, h + 3, 0.25, 'wood', 0xf0e6d0);
  box(x, g + h, z, 3.8, 0.2, 3.8, 'wood', 0xf0e6d0);
  for (const s of [-1, 1]) {
    if (s > 0) box(x, g + h + 0.2, z + 1.85, 3.8, 0.9, 0.1, 'wood'); else for (const e of [-1, 1]) box(x + e * 1.2, g + h + 0.2, z - 1.85, 1.4, 0.9, 0.1, 'wood');
    box(x + s * 1.85, g + h + 0.2, z, 0.1, 0.9, 3.6, 'wood');
    for (const yy of [1.4, 3.4]) if (yy < h) { trim(x, g + yy, z + s * 1.4, 3, 0.16, 0.1, 'wood'); trim(x + s * 1.4, g + yy, z, 0.1, 0.16, 3, 'wood'); }
  }
  box(x, g + h + 2.5, z, 4.2, 0.12, 4.2, 'sheet', 0xd8643e);
  ladder(x, z - 1.95, 0, 1, groundHeight(x, z - 2.2), g + h + 0.2, true);
}
function stall(x: number, z: number, tint: number, y = groundHeight(x, z)) {
  for (const a of [-1, 1]) for (const b of [-1, 1]) box(x + a * 1.6, y - 0.2, z + b, 0.1, 2.5, 0.1, 'wood');
  trim(x, y + 2.28, z, 3.7, 0.06, 2.6, 'cloth', tint); for (const s of [-1, 1]) trim(x, y + 2.02, z + s * 1.3, 3.7, 0.28, 0.03, 'cloth', tint);
  box(x, y - 0.2, z + 0.4, 3, 1.1, 0.8, 'wood', 0xd0c0a8);
}
const barriers = (x: number, z: number, n: number, alongX: boolean) => { for (let i = 0; i < n; i++) { const a = (i - (n - 1) / 2) * 1.62; prop('concrete_road_barrier_02', x + (alongX ? a : 0), z + (alongX ? 0 : a), alongX ? 0 : Math.PI / 2); } };
function tyres(x: number, z: number, n = 4) { const y = groundHeight(x, z); for (let i = 0; i < n; i++) props.push({ kind: 'old_tyre', x: x + Math.sin(i * 3) * 0.04, y: y + i * 0.17 + 0.08, z, r: i * 1.3, s: 1.15 }); box(x, y - 0.3, z, 0.66, 0.3 + n * 0.18, 0.66, 'none'); }

/** Pitched roof. What you bump into is a small staircase of boxes under it. */
function gable(x: number, y: number, z: number, w: number, d: number, h: number, mat: Mat, tint = 0xffffff) {
  L.roofs.push({ x, y, z, w, d, h, mat, tint });
  for (let k = 0; k < 4; k++) { const f = 1 - (k + 0.5) / 4; box(x, y + h * k / 4, z, w > d ? w : w * f, h / 4, w > d ? d * f : d, 'none'); }
}
const light = (x: number, y: number, z: number, c = 0xffc98a, p = 1, r = 12) => { L.lamps.push({ x, y, z, c, p, r }); };
/** Street lamp. dx, dz: the way its arm points. */
function lamp(x: number, z: number, dx: number, dz: number, c = 0xffc98a) {
  const y = groundHeight(x, z), ax = Math.abs(dx), az = Math.abs(dz);
  box(x, y - 0.2, z, 0.16, 5.4, 0.16, 'metal', 0x4a5054); trim(x, y, z, 0.34, 0.5, 0.34, 'metal', 0x3c4144);
  trim(x + dx * 0.7, y + 5.1, z + dz * 0.7, 0.1 + ax * 1.5, 0.1, 0.1 + az * 1.5, 'metal', 0x4a5054); trim(x + dx * 1.3, y + 4.98, z + dz * 1.3, 0.26 + ax * 0.4, 0.12, 0.26 + az * 0.4, 'glow', c);
  light(x + dx * 1.3, y + 4.7, z + dz * 1.3, c, 1.5, 13);
}
/** Ship-to-shore crane. Its legs are cover, a ladder leads to a deck half way up. */
function crane(x: number, z: number, tint: number) {
  const W = 9, D = 8, H = 17, b = groundHeight(x, z), deck = b + 5.6;
  for (const a of [-1, 1]) for (const c of [-1, 1]) { box(x + a * W / 2, b - 0.3, z + c * D / 2, 0.8, H, 0.8, 'metal', tint); box(x + a * W / 2, b - 0.3, z + c * D / 2, 1.5, 1, 1.5, 'concrete', 0x8d8d86); }
  for (const c of [-1, 1]) { box(x, deck - 0.3, z + c * D / 2, W, 0.3, 1.7, 'metal', 0x8b8f90); if (c > 0) box(x, deck, z + D / 2 + 0.8, W, 0.95, 0.08, 'metal', 0xc9a33a); else { const l = x + W / 2 - 1.4; box((x - W / 2 + l - 0.6) / 2, deck, z - D / 2 - 0.8, l - 0.6 - x + W / 2, 0.95, 0.08, 'metal', 0xc9a33a); box((l + 0.6 + x + W / 2) / 2, deck, z - D / 2 - 0.8, x + W / 2 - l - 0.6, 0.95, 0.08, 'metal', 0xc9a33a); } trim(x, b + H - 1, z + c * D / 2, W, 0.7, 0.7, 'metal', tint); }
  for (const a of [-1, 1]) { box(x + a * W / 2, deck - 0.3, z, 1.2, 0.3, D - 1.7, 'metal', 0x8b8f90); trim(x + a * W / 2, b + H - 0.3, z + 8, 0.7, 1, 34, 'metal', tint); trim(x + a * W / 2, b + H - 5, z, 0.45, 0.45, D, 'metal', tint); }
  box(x, b + H - 1.6, z - 1, 3.4, 2.4, 3.6, 'metal', 0xd8dcdc); trim(x, b + H - 0.1, z + 20, W, 0.4, 0.6, 'metal', tint); trim(x, b + H - 0.1, z - 8, W, 0.4, 0.6, 'metal', tint);
  ladder(x + W / 2 - 1.4, z - D / 2 - 0.9, 0, 1, b, deck, true);
}
/** Square stone column. Broken ones are low enough to crouch behind. */
function column(x: number, z: number, h: number, y = groundHeight(x, z)) {
  box(x, y - 0.3, z, 1.3, 0.75, 1.3, 'stone', 0xb9b5a4); box(x, y + 0.45, z, 0.9, h, 0.9, 'stone', 0xd2cdb9); if (h > 2.5) trim(x, y + h + 0.45, z, 1.35, 0.4, 1.35, 'stone', 0xb9b5a4);
}
/** Bowl of fire on a pedestal. */
function brazier(x: number, z: number, y = groundHeight(x, z)) {
  box(x, y - 0.2, z, 0.7, 1.15, 0.7, 'stone', 0xa5a08e); trim(x, y + 0.95, z, 0.95, 0.16, 0.95, 'metal', 0x3a3430); trim(x, y + 1.1, z, 0.6, 0.12, 0.6, 'glow', 0xff8a30); light(x, y + 1.7, z, 0xff9440, 1.1, 8);
}
/** Stepped pyramid. Two tunnels cross inside its lowest level and stairs lead up all four sides. */
function pyramid(x: number, z: number, b: number) {
  const A = 0xcfcab4, B = 0xb9b49f, R = 13, t = 1.7, H = 3.3, q = (R - t) / 2 + t, w = R - t;
  for (const a of [-1, 1]) for (const c of [-1, 1]) box(x + a * q, b - 1, z + c * q, w, H + 1, w, 'stone', A);
  box(x, b + H, z, R * 2 + 0.5, 0.5, R * 2 + 0.5, 'stone', B); box(x, b - 0.9, z, R * 2 + 2, 1, R * 2 + 2, 'stone', 0x9c9886);
  const tiers = [[9.6, 2.9], [6.4, 2.6]]; let y = b + H + 0.5;
  for (const [r, h] of tiers) { box(x, y, z, r * 2, h - 0.35, r * 2, 'stone', A); box(x, y + h - 0.35, z, r * 2 + 0.4, 0.35, r * 2 + 0.4, 'stone', B); y += h; }
  // Stairs up the middle of the east and west sides, and beside the tunnel doors north and south
  const flight = (cx: number, cz: number, dx: number, dz: number, y0: number, y1: number, wide: number) => {
    const n = Math.ceil((y1 - y0) / 0.3), up = (y1 - y0) / n, run = 0.36;
    for (let k = 0; k < n; k++) { const s = (k + 0.5) * run; box(cx + dx * s, y0 - 0.5, cz + dz * s, dx ? run : wide, (n - k) * up + 0.5, dz ? run : wide, 'stone', k % 2 ? 0xd8d3bf : 0xc9c4af); }
    for (const s of [-1, 1]) { const l = n * run; box(cx + dx * l * 0.28 + (dz ? s * (wide / 2 + 0.25) : 0), y0 - 0.5, cz + dz * l * 0.28 + (dx ? s * (wide / 2 + 0.25) : 0), dx ? l * 0.56 : 0.5, (y1 - y0) + 0.9, dz ? l * 0.56 : 0.5, 'stone', 0xa9a591); }
  };
  flight(x + 6.5, z - R - 0.25, 0, -1, b + 0.1, b + H + 0.5, 3); flight(x - 6.5, z + R + 0.25, 0, 1, b + 0.1, b + H + 0.5, 3); flight(x - R - 0.25, z - 6.5, -1, 0, b + 0.1, b + H + 0.5, 3); flight(x + R + 0.25, z + 6.5, 1, 0, b + 0.1, b + H + 0.5, 3);
  flight(x + 9.8, z, 1, 0, b + H + 0.5, b + H + 3.4, 2.4); flight(x - 9.8, z, -1, 0, b + H + 0.5, b + H + 3.4, 2.4);
  flight(x, z + 6.6, 0, 1, b + H + 3.4, y, 2.4); flight(x, z - 6.6, 0, -1, b + H + 3.4, y, 2.4);
  // Shrine on top
  for (const a of [-1, 1]) for (const c of [-1, 1]) box(x + a * 3, y, z + c * 3, 0.9, 2.9, 0.9, 'stone', A);
  box(x, y + 2.9, z, 7.6, 0.5, 7.6, 'stone', B); box(x, y + 3.4, z, 5.4, 0.8, 5.4, 'stone', A); box(x, y, z, 1.6, 1.1, 1.6, 'stone', B); trim(x, y + 1.1, z, 0.7, 0.5, 0.7, 'glow', 0xffc24a); light(x, y + 2, z, 0xffb347, 1.3, 9);
  for (const a of [-1, 1]) { light(x + a * 7, b + 2.4, z, 0xff9440, 1, 8); trim(x + a * 7, b + 2.5, z + 1.6, 0.2, 0.5, 0.2, 'glow', 0xff8a30); light(x, b + 2.4, z + a * 7, 0xff9440, 1, 8); trim(x + 1.6, b + 2.5, z + a * 7, 0.2, 0.5, 0.2, 'glow', 0xff8a30); }
}
/** Beach hut on short stilts, open doors front and back, with a porch. */
function hut(x: number, z: number, w: number, d: number, tint: number) {
  const b = groundHeight(x, z) + 0.45, H = 2.7;
  box(x, b - 0.2, z, w + 0.4, 0.2, d + 0.4, 'wood', 0xd9cdb8); box(x, b - 0.2, z - d / 2 - 1.1, w + 0.4, 0.2, 2, 'wood', 0xd9cdb8);
  for (const a of [-1, 0, 1]) for (const c of [-1, 1]) box(x + a * w / 2, b - 1.6, z + c * d / 2, 0.22, 1.5, 0.22, 'wood');
  for (const s of [-1, 1]) { box(x, b - 1.2, z + s * (d / 2 + (s < 0 ? 2.3 : 0.45)), 2, 1.22, 0.5, 'wood', 0xc9bda8); box(x + s * (w / 2 + 0.1), b, z - d / 2 - 2, 0.14, H, 0.14, 'wood'); }
  wall('x', x, b, z - d / 2, w, H, [door(0, 1.7), win(-w * 0.34, 1.1), win(w * 0.34, 1.1)], 'wood', tint, 0.16, 0xe9e2d2); wall('x', x, b, z + d / 2, w, H, [door(w * 0.2, 1.5), win(-w * 0.25, 1.4)], 'wood', tint, 0.16, 0xe9e2d2);
  for (const s of [-1, 1]) wall('z', x + s * w / 2, b, z, d - 0.16, H, [win(0, 1.8)], 'wood', tint, 0.16, 0xe9e2d2);
  box(x, b + H, z, w + 0.3, 0.14, d + 0.3, 'wood', 0xbba98c); gable(x, b + H + 0.1, z, w + 1.5, d + 2, 1.9, 'thatch', 0xffffff); trim(x, b + H - 0.02, z - d / 2 - 1.2, w + 1, 0.12, 2, 'thatch', 0xd8cba8);
}
/** Beyond reach: plain blocks with lit windows that close off the view. */
const block = (x: number, z: number, w: number, d: number, h: number, tint: number) => { trim(x, -0.3, z, w, h, d, 'facade', tint); trim(x, h - 0.3, z, w + 0.5, 0.6, d + 0.5, 'concrete', 0x565c62); };
/** A city bus, all box. Too high to climb, good cover. */
function bus(x: number, z: number, alongX: boolean, tint: number) {
  const b = groundHeight(x, z), p = (a: number, y: number, c: number, l: number, h: number, w: number, m: Mat, t: number, f = trim) => (alongX ? f(x + a, b + y, z + c, l, h, w, m, t) : f(x + c, b + y, z + a, w, h, l, m, t));
  p(0, 0.35, 0, 9, 2.55, 2.4, 'plaster', tint, box); p(0, 1.45, 0, 8.4, 0.85, 2.44, 'glow', 0x39444c); p(0, 1.45, 0, 9.04, 0.95, 2.1, 'glow', 0x39444c); p(0, 2.9, 0, 8.6, 0.12, 2.1, 'metal', 0xd8d8d4); p(0, 0.95, 0, 9.05, 0.12, 2.45, 'metal', 0xe8e4da);
  for (const a of [-2.9, 2.7]) for (const c of [-1, 1]) p(a, 0, c * 1.08, 0.95, 0.85, 0.3, 'asphalt', 0x33363a, box);
  for (const c of [-0.85, 0.85]) { p(4.52, 0.62, c, 0.06, 0.2, 0.3, 'glow', 0xfff0cc); p(-4.52, 0.62, c, 0.06, 0.2, 0.3, 'glow', 0xff3a22); }
}

let seed = 1337;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const clear = (x: number, z: number, r: number) =>
  L.pads.every((p) => Math.abs(x - p.x) > p.hx + r || Math.abs(z - p.z) > p.hz + r) && free(x, z, r);
const free = (x: number, z: number, r: number) => boxes.every((b) => x < b.x0 - r || x > b.x1 + r || z < b.z0 - r || z > b.z1 + r);
function scatter(rocks: number, forest: number, kind: () => TreeKind, gap = 2.2, inPads = false) {
  const ok = (x: number, z: number, r: number) => (inPads ? free(x, z, r) : clear(x, z, r)), span = HALF - 4;
  for (let i = 0, k = 0; i < 600 && k < rocks; i++) {
    const x = (rnd() * 2 - 1) * span, z = (rnd() * 2 - 1) * span;
    if (!ok(x, z, 2.6)) continue;
    k++;
    if (rnd() < 0.65) prop('namaqualand_boulder_04', x, z, rnd() * 6.28, 0.7 + rnd() * 0.6, groundHeight(x, z) - 0.2);
    else prop('rock_07', x, z, rnd() * 6.28, 7 + rnd() * 6, groundHeight(x, z) - 0.2);
  }
  for (let i = 0, k = 0; i < 1600 && k < forest; i++) {
    const x = (rnd() * 2 - 1) * (HALF - 2), z = (rnd() * 2 - 1) * (HALF - 2);
    if (!ok(x, z, gap)) continue;
    k++;
    const y = groundHeight(x, z), s = 0.8 + rnd() * 0.5;
    trees.push({ x, y, z, s, r: rnd() * 6.28, kind: kind() });
    box(x, y - 0.5, z, 0.5 * s, 6 * s, 0.5 * s, 'none');
  }
}
/** Nudge each point until it is free of props. */
function spawnAt(list: [number, number][]) {
  for (const [x, z] of list) {
    let sx = x, sz = z;
    const low = (b: Box) => b.y1 < groundHeight(sx, sz) + 0.35, over = (b: Box, r: number) => sx > b.x0 - r && sx < b.x1 + r && sz > b.z0 - r && sz < b.z1 + r; // pavements are fine to stand on
    for (let k = 0; k < 80 && boxes.some((b) => over(b, 1) && !low(b)); k++) { sx = x + (rnd() - 0.5) * (6 + k * 0.1); sz = z + (rnd() - 0.5) * (6 + k * 0.1); }
    spawns.push({ x: sx, y: Math.max(groundHeight(sx, sz), ...boxes.filter((b) => over(b, 0.4)).map((b) => b.y1)) + 0.05, z: sz });
  }
}

// --- Arenas --------------------------------------------------------------
const BUILD: Record<MapId, { half: number; base: number; amp: number; rim: number; edge?: Edge; water?: number; pads: Pad[]; make: () => void }> = {
  valley: {
    half: 70, base: 1.5, amp: 1, rim: 1,
    pads: [
      { x: 0, z: 0, hx: 15, hz: 13, h: 2 },       // command post
      { x: 42, z: -40, hx: 17, hz: 13, h: 1 },    // warehouse
      { x: -42, z: 40, hx: 19, hz: 15, h: 1.5 },  // village
      { x: 42, z: 38, hx: 18, hz: 16, h: 0.5 },   // container yard
      { x: -44, z: -40, hx: 14, hz: 14, h: 4 },   // hill camp
    ],
    make() {
      house(0, 0, 15, 11, 3, 'plaster', 0xe6dcc6, 2);
      sandbags(-5, -10, 5, true); sandbags(6, -10, 4, true); sandbags(11.5, 2, 5, false); sandbags(-12, 4, 5, false);
      crate(3, 1, 1.2, 2.1); crate(-4, -2, 1, 2.1); crate(9.5, 9); crate(10.8, 9.4, 0.9);
      car(-13, -9, 0.5); prop('barrel_01', 8.6, 7.4); prop('barrel_01', 9.2, 7.9, 1); prop('utility_box_02', -8.2, 3, Math.PI / 2); tyres(-11, 9);
      hangar(42, -40, 1, 28, 18, 0xf1efe8, 0xc4573a);
      container(36, 1.12, -39, true, RUST); container(48, 1.12, -42, false, BLUE);
      for (const [i, k] of [[0, 3], [1.4, 3.2], [0.6, 4.6], [10, 5], [-11, -4]]) crate(42 + i, -40 + k, 1.3, 1.12);
      crate(42.7, -36.9, 1.1, 2.4); car(33, -27, 1.3); barriers(46, -27, 3, true);
      house(-50, 36, 8, 7, 1, 'brick', 0xd6cabf, 1.5); house(-36, 34, 9, 8, 2, 'brick', 0xc7b6a4, 1.5); house(-44, 48, 10, 7, 2, 'plaster', 0xe6d3b0, 1.5);
      wall('x', -30, 1.2, 46, 8, 1.5, [], 'brick', 0xbdb2aa); wall('z', -55, 1.2, 44, 7, 1.5, [], 'brick', 0xbdb2aa);
      crate(-42, 40); crate(-41, 41.2, 0.9); crate(-31, 41); car(-43, 28, 1.7); prop('propane_tank', -45.2, 36); prop('barrel_01', -30.6, 36); prop('wooden_military_crate', -49, 43, 0.3, 1.5);
      container(34, 0.45, 30, true, RUST); container(34, 3.05, 30, true, BLUE); container(42, 0.45, 30, true, OLIVE, true);
      container(52, 0.45, 32, false, SANDY); container(52, 3.05, 32, false, RUST); container(52, 0.45, 41, false, BLUE);
      container(34, 0.45, 40, false, OLIVE); container(39, 0.45, 47, true, RUST, true); container(39, 3.05, 47, true, SANDY);
      container(47, 0.45, 49, true, BLUE); container(43, 0.45, 39, true, SANDY); container(43, 3.05, 39, false, OLIVE); container(43, 5.65, 39, false, RUST);
      ladder(36, 31.25, 0, -1, 0.5, 5.65); ladder(50.75, 33, 1, 0, 0.5, 5.65); crate(38, 35); crate(47, 36); crate(48.2, 36.3, 1); barriers(30, 48, 3, false); tyres(48, 44);
      tower(-44, -40, 6); tower(-54, -48, 4);
      sandbags(-38, -34, 6, true); sandbags(-34, -42, 6, false); sandbags(-46, -50, 6, true); sandbags(-52, -36, 5, false);
      container(-40, 3.95, -47, true, OLIVE, true); crate(-48, -42); crate(-47, -43, 0.9); prop('old_military_crate', -42, -37, 0.5, 1.5); prop('wooden_military_crate', -41, -36, 1, 1.5);
      tower(22, 8, 5); tower(-22, -10, 5); tower(4, 48, 6); tower(0, -50, 6);
      sandbags(20, -14, 5, true); sandbags(-20, 18, 5, false); sandbags(3, 28, 6, true); sandbags(-6, -30, 6, true);
      sandbags(62, 2, 5, false); sandbags(-62, 4, 5, false); sandbags(18, 52, 5, false); sandbags(-16, -54, 5, false);
      container(-58, groundHeight(-58, -8) - 0.4, -8, false, RUST); container(26, groundHeight(26, 20) - 0.4, 20, false, BLUE);
      container(8, groundHeight(8, -38) - 0.4, -38, true, SANDY, true); container(-12, groundHeight(-12, 56) - 0.4, 56, true, OLIVE);
      for (const [x, z, r] of [[-30, 8, 0.4], [26, -4, 2], [-10, 38, 1.2], [14, -26, 2.8], [-32, -22, 1], [58, -12, 0.2]]) prop('dead_tree_trunk_02', x, z, r, 1.15);
      scatter(22, 95, () => (rnd() < 0.6 ? 'leaf' : 'fir'));
      spawnAt([[-60, -20], [-60, 20], [60, -18], [60, 20], [-20, -60], [20, -58], [-24, 60], [24, 60], [-25, 2], [28, -8], [0, 22], [0, -22], [-44, -32], [42, -24], [44, 56], [-28, 26]]);
    },
  },

  desert: {
    half: 48, base: 0, amp: 0.22, rim: 0.75,
    pads: [{ x: 0, z: 0, hx: 46, hz: 46, h: 0 }],
    make() {
      const A = 0xf6ecd8, B = 0xf0d2a6, C = 0xf4e0bc, D = 0xfaf4e6, t = 'town' as const;
      house(-21, -20, 11, 9, 2, 'plaster', A, 0, t); house(0, -25, 12, 8, 3, 'plaster', C, 0, t); house(21, -21, 10, 9, 1, 'plaster', D, 0, t);
      house(-26, 2, 9, 12, 1, 'plaster', B, 0, t); house(26, 2, 9, 12, 2, 'plaster', C, 0, t);
      house(-21, 23, 11, 8, 3, 'plaster', D, 0, t); house(1, 26, 10, 8, 1, 'plaster', A, 0, t); house(22, 24, 10, 9, 2, 'plaster', B, 0, t);
      house(-41, -20, 7, 7, 1, 'plaster', C, 0, t); house(41, -19, 7, 8, 2, 'worn', A, 0, t); house(-41, 23, 7, 8, 2, 'worn', D, 0, t); house(41, 22, 7, 7, 1, 'plaster', A, 0, t);
      // Plaza with a well and market stalls
      for (const s of [-1, 1]) { box(s * 1.3, -0.2, 0, 0.35, 1.15, 2.95, 'concrete', 0xd9c6a3); box(0, -0.2, s * 1.3, 2.3, 1.15, 0.35, 'concrete', 0xd9c6a3); box(s * 1.3, 0.95, 0, 0.16, 1.6, 0.16, 'wood'); }
      box(0, -0.2, 0, 2.3, 0.5, 2.3, 'asphalt', 0x50606a); trim(0, 2.5, 0, 3.3, 0.1, 2.2, 'wood');
      stall(-9, -8, 0x84503f, 0); stall(9, -9, 0x5c6a68, 0); stall(-10, 9, 0xa08a5c, 0); stall(9.5, 10, 0x84503f, 0);
      // Courtyard walls and arches split the streets
      const y = -0.2, g = (at: number): Hole => ({ at, w: 3, y0: 0, y1: 3 });
      wall('x', -33, y, -10, 8, 2.4, [], 'plaster', B, 0.4); wall('x', 33.5, y, 12, 8, 2.4, [], 'plaster', B, 0.4); wall('z', 11.5, y, -22, 9, 2.4, [], 'worn', A, 0.4); wall('z', -10.5, y, 23, 9, 2.4, [], 'worn', A, 0.4);
      wall('x', -13, y, -14.5, 6, 4, [g(0)], 'plaster', C, 0.7); wall('x', 13, y, 16, 6, 4, [g(0)], 'plaster', C, 0.7); wall('z', 35, y, -5, 7, 4, [g(0)], 'plaster', D, 0.7); wall('z', -34.5, y, 14, 7, 4, [g(0)], 'plaster', D, 0.7);
      wall('x', 0, y, 38, 12, 1.5, [], 'worn', B, 0.4); wall('x', 0, y, -38, 12, 1.5, [], 'worn', B, 0.4); wall('z', -39, y, 2, 10, 1.5, [], 'worn', B, 0.4); wall('z', 42, y, 3, 10, 1.5, [], 'worn', B, 0.4);
      car(-12, 0.5, 0.15); car(14, -2, 1.75); car(-33, -27, 1.2); car(32, 32, 0.2); car(11, 35, 1.6);
      for (const [x, z] of [[-14, -11], [-13.4, -10.6], [15, -14.2], [18, 17.4], [18.6, 17.8], [-31, 9.4], [32, -11.4], [-4, 20.6], [5.5, -19.8], [36, 17]]) prop('barrel_01', x, z, x);
      crate(5, -7); crate(6.2, -7.3, 1); crate(5.2, -7.1, 0.9, 1.1); crate(-5, 7.5, 1.3); crate(17.5, 7, 1.2); crate(-18, -9, 1.2); crate(-17, -8, 1); crate(30.5, -27, 1.3); crate(-30, 31, 1.3); crate(-5, -32, 1.2); crate(7, 32, 1.2);
      for (const [x, z, r] of [[-7, -17, 0], [15, 8, 1.5], [-16, 14, 0.4], [28, 13, 0], [-31, -2, 1.57]]) prop('wooden_military_crate', x, z, r, 1.5);
      prop('utility_box_02', -15.2, -17, Math.PI / 2); prop('utility_box_02', 20.9, 1, Math.PI / 2); prop('propane_tank', 4.2, 21.4); prop('propane_tank', 4.7, 21.5); tyres(13, -13); tyres(-15, 4.6); tyres(34, 6);
      barriers(-2, 15, 2, true); barriers(3, -14, 2, true); sandbags(-6, -2.5, 4, false); sandbags(6, 3.5, 4, false); sandbags(0, 33, 5, true); sandbags(-34, 34, 5, false); sandbags(34, -32, 5, true);
      for (const [x, z, s] of [[-4.5, -5, 3.6], [5, 6, 4], [-15.5, 17, 4.2], [16, -10, 3.8], [-35, 6, 4.2], [36, -27, 4], [-33, -33, 3.6], [14, 32, 4.1], [-8, 33, 3.7], [34, 27, 3.4], [-44, -6, 4], [45, 12, 3.8], [8, -42, 4], [-14, 43, 4]]) {
        props.push({ kind: 'quiver_tree_02', x, y: groundHeight(x, z) - 0.05, z, r: x * 3, s }); box(x, -0.4, z, 0.34, s * 1.1, 0.34, 'none');
      }
      scatter(9, 0, () => 'leaf', 2, true);
      spawnAt([[-42, -40], [42, -40], [-42, 40], [42, 40], [0, -34], [0, 34.5], [-33, 8], [33, -14], [-12, -34], [12, 43], [-30, -16], [31, 17], [-13, 13], [13, 4], [0, 10], [0, -10], [-45, 4], [45, -8]]);
    },
  },

  snow: {
    half: 56, base: 1, amp: 0.75, rim: 1.7,
    pads: [{ x: 0, z: 0, hx: 22, hz: 16, h: 1 }, { x: -36, z: -32, hx: 12, hz: 11, h: 2 }, { x: 36, z: 32, hx: 14, hz: 12, h: 0.6 }, { x: 36, z: -32, hx: 13, hz: 12, h: 1.4 }, { x: -36, z: 34, hx: 13, hz: 12, h: 0.8 }],
    make() {
      hangar(0, 0, 1, 26, 17, 0xeef3f6, 0xc4573a);
      container(-7, 1.12, 2, false, BLUE); container(6, 1.12, -1, true, RUST); container(6, 3.72, -1, true, WHITE); crate(0, 4, 1.4, 1.12); crate(1.6, 4.2, 1.2, 1.12); crate(0.6, 4.1, 1.1, 2.5); crate(-1, -4, 1.3, 1.12);
      barriers(-19, 0, 3, false); barriers(18, 4, 3, false); sandbags(-5, 13, 5, true); sandbags(7, -13, 5, true); car(17, -10, 0.4); car(-17, 11, 1.9); tyres(15.5, 11);
      house(-36, -32, 12, 9, 2, 'plaster', 0xcfe6ea, 2, 'bunker'); sandbags(-27, -27, 5, false); crate(-30, -24); prop('barrel_01', -29.2, -33); prop('barrel_01', -29.1, -34, 1);
      house(36, 32, 11, 9, 2, 'plaster', 0xf4e8d2, 0.6, 'bunker'); house(26, 40, 7, 7, 1, 'plaster', 0xf6d6c0, 0.6, 'bunker'); sandbags(27, 28, 5, false); prop('propane_tank', 29.6, 32); prop('propane_tank', 29.5, 32.6); prop('utility_box_02', 42, 29, Math.PI / 2);
      container(32, 1.35, -36, true, OLIVE); container(32, 3.95, -36, true, BLUE); container(40, 1.35, -36, false, RUST, true); container(34, 1.35, -27, false, WHITE); container(42, 1.35, -26, true, BLUE); container(42, 3.95, -26, true, OLIVE); ladder(34, -34.75, 0, -1, 1.4, 6.55); ladder(43, -27.25, 0, 1, 1.4, 6.55); crate(36, -32); crate(37, -31.4, 1); barriers(27, -30, 3, false);
      tower(-36, 34, 6); tower(-45, 26, 4); container(-30, 0.75, 40, true, OLIVE, true); sandbags(-30, 28, 6, true); sandbags(-41, 42, 5, true); crate(-40, 35); prop('old_military_crate', -33, 35, 0.4, 1.5); prop('wooden_military_crate', -38, 30, 0.2, 1.5); car(-43, 34, 0.1);
      tower(0, -42, 6); tower(0, 42, 6); tower(-48, 0, 5); tower(48, 2, 5);
      // Radio mast
      { const x = 18, z = 18, b = groundHeight(x, z); for (const a of [-1, 1]) for (const c of [-1, 1]) box(x + a, b - 0.5, z + c, 0.18, 22, 0.18, 'metal', 0xb0583f); for (let k = 2; k < 21; k += 3) { box(x, b + k, z, 2.2, 0.12, 2.2, 'metal', k % 2 ? 0xd9d9d9 : 0xb0583f); } box(x + 4, b - 0.4, z, 3, 2.8, 3, 'concrete', 0xb9c0c4); }
      for (const [x, z, r] of [[-20, -20, 0.6], [22, -20, 2.2], [-22, 22, 1.3], [10, 30, 0.3], [-10, -30, 2.7], [46, -10, 1], [-46, -14, 0.5]]) prop('dead_tree_trunk_02', x, z, r, 1.2);
      sandbags(14, -24, 5, true); sandbags(-14, 26, 5, true); sandbags(-28, 2, 5, false); sandbags(30, 2, 5, false); barriers(-8, -23, 3, true); barriers(8, 24, 3, true);
      container(-22, groundHeight(-22, -8) - 0.3, -8, true, RUST); container(26, groundHeight(26, 12) - 0.3, 12, false, WHITE, true);
      scatter(20, 115, () => 'fir', 2);
      spawnAt([[-50, -48], [50, -48], [-50, 48], [50, 48], [0, -30], [0, 31], [-30, 0], [32, -6], [-18, -44], [18, 46], [-50, 12], [50, -16], [-24, 14], [24, -14], [-22, -24], [22, 27]]);
    },
  },

  port: {
    half: 56, base: 0, amp: 0, rim: 0, edge: 'quay', water: -1.7,
    pads: [{ x: 0, z: 0, hx: 56, hz: 60, h: 0 }],
    make() {
      const C = [RUST, BLUE, OLIVE, SANDY, WHITE, 0x3f6f78, 0xb5762f], y = 0, c = (x: number, z: number, along: boolean, n: number, k: number, open = false) => { for (let i = 0; i < n; i++) container(x, y + i * 2.6, z, along, C[(k + i * 3) % C.length], open && !i); };
      // Quay edge, bollards and a freighter alongside
      box(0, -6, HALF + 0.6, HALF * 2 + 60, 6.12, 1.3, 'concrete', 0xb7b5ac); trim(0, 0.12, HALF + 0.2, HALF * 2, 0.16, 0.3, 'metal', 0xc9a33a);
      for (let k = -48; k <= 48; k += 16) { box(k, -0.1, HALF - 1.3, 0.6, 0.75, 0.6, 'metal', 0x3a3f43); trim(k, 0.6, HALF - 1.3, 0.85, 0.18, 0.85, 'metal', 0x3a3f43); }
      { const z = HALF + 15, S = 0x8c3a30; trim(-6, -2.2, z, 92, 1.2, 15, 'metal', S); trim(-6, -1, z, 94, 6, 16, 'metal', 0x2e3a44); trim(-6, 5, z - 8, 94, 1, 0.2, 'metal', 0xd8dcdc); trim(46, -0.5, z, 10, 6.6, 10, 'metal', 0x2e3a44);
        trim(-44, 5, z, 10, 13, 13, 'plaster', 0xe8eae6); for (const k of [7, 10, 13]) trim(-38.95, k, z, 0.12, 1.1, 11, 'glow', 0x2c3a44); trim(-44, 18, z, 5, 4, 5, 'metal', 0xb5762f);
        for (let i = 0; i < 9; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 2 + ((i * 7 + j * 5) % 4); k++) trim(-32 + i * 7, 5 + k * 2.6, z - 5.4 + j * 3.4, 6.2, 2.6, 2.6, 'container', C[(i * 3 + j * 5 + k) % C.length]); }
      crane(-22, 44, 0x3d6f96); crane(20, 44, 0xc77a2c);
      hangar(-32, -34, 0, 30, 18, 0xe9f0f2, 0x3b78b0); container(-38, 0.12, -33, true, RUST); container(-24, 0.12, -36, false, BLUE); crate(-32, -30, 1.4, 0.12); crate(-30.6, -29.8, 1.1, 0.12); prop('wooden_military_crate', -34, -28, 0.3, 1.5, 0.12);
      house(38, -40, 13, 9, 2, 'brick', 0xe3a98c, 0, 'bunker'); house(44, 6, 9, 10, 1, 'plaster', 0xe4f1e2, 0, 'bunker');
      // Stacks, with lanes between them
      c(-8, 0, true, 2, 0); c(-8, 3, true, 1, 4); c(-1, 0, true, 3, 2); c(8, 1.5, false, 2, 1); c(11, 1.5, false, 1, 5); c(-16, 6, false, 2, 3); c(-19, 6, false, 1, 6, true);
      c(-8, 12, true, 1, 5, true); c(0, 14, true, 2, 6); c(8, 14, true, 1, 2); c(20, 8, false, 2, 4); c(23, 8, false, 3, 0); c(20, 16, false, 1, 1, true);
      c(0, -14, false, 2, 3); c(3, -14, false, 1, 1); c(10, -18, true, 2, 5); c(10, -15.2, true, 1, 0, true); c(-9, -16, true, 1, 2); c(20, -22, false, 2, 6); c(-10, -38, true, 2, 1); c(-2, -44, true, 1, 3); c(12, -38, true, 2, 4); c(18, -46, false, 1, 0);
      c(-40, 2, false, 2, 5); c(-43, 2, false, 1, 2); c(-40, 12, true, 1, 0, true); c(-48, 20, false, 2, 3); c(-34, 24, true, 1, 6); c(34, 20, true, 2, 2); c(34, 23, true, 1, 5); c(46, 26, false, 2, 1); c(-50, -8, false, 1, 4); c(34, -20, false, 2, 3); c(42, -22, true, 1, 6, true); c(50, -24, false, 1, 1);
      ladder(-8, 4.25, 0, -1, 0, 2.6); ladder(-8, 1.25, 0, -1, 2.6, 5.2); ladder(6.75, 1.5, 1, 0, 0, 5.2); ladder(-17.25, 6, 1, 0, 2.6, 5.2); ladder(18.75, 8, 1, 0, 0, 5.2); ladder(0, 15.25, 0, -1, 0, 5.2); ladder(-1.25, -14, 1, 0, 0, 5.2); ladder(34, 18.75, 0, 1, 0, 5.2); ladder(-38.75, 2, -1, 0, 0, 5.2); ladder(12, -36.75, 0, -1, 0, 5.2); ladder(32.75, -20, 1, 0, 0, 5.2);
      for (const [x, z, n, a] of [[-12, 24, 4, 1], [6, 26, 3, 1], [30, 34, 3, 0], [-36, 36, 3, 0], [0, 40, 4, 1], [30, -6, 3, 0], [-24, -14, 3, 1], [26, -32, 3, 1]]) barriers(x, z, n, !!a);
      car(-2, 30, 1.6); car(32, -30, 0.3); car(-28, 8, 0.1); car(42, 14.5, 1.5); tyres(13, 22); tyres(-26, 34); tyres(28, 0); tyres(-46, -18); sandbags(0, 33, 5, true); sandbags(38, 34, 5, true); sandbags(-30, 16, 5, false); sandbags(28, -12, 5, true);
      for (const [x, z] of [[-13, 2], [-12.4, 2.5], [14, -13], [14.6, -13.4], [30, 12], [-30, 2], [5, -30], [5.6, -30.3], [47, -33], [-6, 20], [26, 26], [-46, 30], [-45.3, 30.4]]) prop('barrel_01', x, z, x);
      for (const [x, z, s] of [[4, 8, 1.3], [5.4, 8.2, 1.1], [-22, -4, 1.3], [16, -2, 1.3], [-4, -24, 1.3], [-2.7, -24.4, 1], [28, 16, 1.2], [-44, 12, 1.3], [12, 30, 1.3], [40, -12, 1.3], [-16, 32, 1.3], [-14.8, 32.4, 1]]) crate(x, z, s);
      prop('utility_box_02', 31, -41, Math.PI / 2); prop('utility_box_02', 39, 2, Math.PI / 2); prop('propane_tank', 31.4, -36); prop('propane_tank', 31.4, -35.5); tower(50, 44, 6); tower(-50, 44, 6); tower(8, -50, 5);
      // Walls on the land side and stacks behind them
      box(0, -0.3, -HALF - 0.3, HALF * 2, 3, 0.4, 'concrete', 0xa9aaa4); for (const s of [-1, 1]) box(s * (HALF + 0.3), -0.3, 0, 0.4, 3, HALF * 2, 'concrete', 0xa9aaa4);
      for (let i = 0; i < 46; i++) { const a = i % 3, u = -HALF + (Math.floor(i / 3) + 0.5) * (HALF * 2 / 15.4), h = 1 + (i * 7) % 4; for (let k = 0; k < h; k++) a === 0 ? trim(u, k * 2.6, -HALF - 5, 6.2, 2.6, 2.5, 'container', C[(i + k) % 7]) : trim((a === 1 ? -1 : 1) * (HALF + 5), k * 2.6, u, 2.5, 2.6, 6.2, 'container', C[(i * 2 + k) % 7]); }
      for (const [x, z, h] of [[-40, -76, 15], [4, -82, 20], [46, -74, 14], [-84, -30, 16], [-82, 20, 12], [84, -24, 18], [82, 24, 13]]) { trim(x, -0.3, z, 30, h, 18, 'sheet', 0xa3adb0); }
      spawnAt([[-50, -46], [50, -48], [-48, 38], [48, 38], [0, 47], [0, 20], [-12, -28], [26, -44], [-46, -14], [48, -10], [14, 4], [-24, 20], [28, 30], [-30, -8], [4, -8], [-18, -50], [10, 36], [-8, 46]]);
    },
  },

  temple: {
    half: 56, base: 1.2, amp: 0.7, rim: 1.5,
    pads: [{ x: 0, z: 0, hx: 22, hz: 22, h: 1 }, { x: -36, z: -34, hx: 11, hz: 10, h: 2 }, { x: 37, z: 34, hx: 11, hz: 10, h: 1.6 }, { x: 38, z: -32, hx: 10, hz: 11, h: 0.8 }, { x: -38, z: 32, hx: 10, hz: 11, h: 1.2 }],
    make() {
      const A = 0xcfcab4, B = 0xb3ae99, at = (x: number, z: number) => groundHeight(x, z);
      pyramid(0, 0, 1);
      for (const [x, z, h] of [[-19, -19, 4.5], [19, 19, 4.5], [19, -19, 1.1], [-19, 19, 3], [-19, -11, 0.8], [19, 12, 1.2], [-12, 20, 4.5], [12, -20, 4.5], [20, -4, 3], [-20, 4, 0.9]]) column(x, z, h);
      for (const [x, z] of [[-16.5, 2.8], [16.5, -2.8], [2.8, -16.5], [-2.8, 16.5]]) brazier(x, z);
      const g = (a: number): Hole => ({ at: a, w: 2.4, y0: 0, y1: 2.8 });
      /** Roofless hall with gaps in its walls. */
      const hall = (x: number, z: number, w: number, d: number, turn: number) => {
        const y = at(x, z); box(x, y - 1, z, w + 1.4, 1.14, d + 1.4, 'stone', 0x9c9886);
        wall('x', x, y, z - d / 2, w, 3.6, [g(turn), win(-w / 2 + 2, 1.2)], 'stone', A, 0.7, B); wall('x', x - w * 0.2, y, z + d / 2, w * 0.6, 2.2, [], 'stone', B, 0.7, B); wall('z', x - w / 2, y, z, d - 0.7, 3.2, [g(0)], 'stone', B, 0.7, B); wall('z', x + w / 2, y, z - d * 0.2, d * 0.55, 1.3, [], 'stone', A, 0.7, B);
        box(x + w / 2 - 1, y + 0.1, z + d / 2 - 1, 1, 4.2, 1, 'stone', A); box(x + 1, y + 0.1, z + 0.6, 2.6, 0.9, 1.2, 'stone', B); brazier(x - w / 2 + 1.5, z - d / 2 + 1.5, y + 0.14);
      };
      hall(-36, -34, 15, 12, 2); hall(37, 34, 15, 12, -2); hall(38, -32, 12, 14, 0); hall(-38, 32, 12, 14, 1);
      // Old boundary walls, half fallen
      for (const [x, z, l, h, a] of [[-30, -8, 9, 2.2, 0], [30, 8, 9, 2.2, 0], [-8, 31, 10, 2.2, 1], [10, -31, 10, 2.2, 1], [-30, 14, 6, 1.1, 0], [30, -12, 6, 1.1, 0], [14, 31, 5, 1.1, 1], [-14, -31, 5, 1.1, 1], [-48, -4, 8, 2.4, 0], [48, 4, 8, 2.4, 0], [0, 47, 9, 1.3, 1], [2, -47, 9, 1.3, 1], [-22, 44, 7, 2.2, 1], [22, -44, 7, 2.2, 1]]) { const y = at(x, z) - 0.6; box(x, y, z, a ? l : 0.8, h + 0.6, a ? 0.8 : l, 'stone', h > 2 ? A : B); if (h > 2) box(x + (a ? l / 2 - 0.6 : 0), y, z + (a ? 0 : l / 2 - 0.6), 1.3, h + 1.6, 1.3, 'stone', B); }
      for (const [x, z, h] of [[-27, -22, 4], [27, 22, 4], [25, -24, 1], [-26, 23, 0.9], [-44, -16, 2.8], [44, 16, 2.8], [-8, 41, 1], [12, -42, 3.4], [46, -14, 0.8], [-47, 14, 3.6]]) column(x, z, h);
      for (const [x, z, r] of [[-24, -34, 0.5], [26, 34, 2.1], [34, -8, 1.2], [-34, 2, 0.2], [4, 37, 2.7], [-4, -38, 0.9], [46, -46, 0.4], [-46, 46, 2.2]]) prop('dead_tree_trunk_02', x, z, r, 1.2);
      crate(-34, -32, 1.2, 2.1); crate(-32.8, -32.3, 1, 2.1); crate(36, 30, 1.2, 1.7); crate(40, -34, 1.2, 0.9); crate(-40, 34, 1.2, 1.3); prop('old_military_crate', -36, 28, 0.4, 1.6); prop('wooden_military_crate', 34, 36.5, 0.2, 1.5); prop('wooden_military_crate', 22, -8, 1.4, 1.5); prop('wooden_military_crate', -22, 9, 1.8, 1.5);
      tower(-50, -50, 6); tower(50, 50, 6);
      scatter(34, 105, () => (rnd() < 0.68 ? 'leaf' : 'palm'), 2.3);
      spawnAt([[-50, -30], [50, 30], [-50, 44], [50, -44], [0, -27], [0, 27], [-27, 0], [27, 0], [-30, -46], [30, 46], [-28, 34], [28, -34], [-46, 6], [46, -6], [-14, -44], [14, 44], [24, 14], [-24, -14]]);
    },
  },

  city: {
    half: 50, base: 0, amp: 0, rim: 0, edge: 'flat',
    pads: [{ x: 0, z: 0, hx: 60, hz: 60, h: 0 }],
    make() {
      const N1 = 0xff4fa0, N2 = 0x40c8ff, N3 = 0xffb13a, N4 = 0x6cff8a, curb = 0xc8ccd2;
      const shop = (x: number, z: number, w: number, d: number, f: number, m: Mat, t: number, neon: number) => {
        house(x, z, w, d, f, m, t, 0.1, 'city');
        trim(x, 2.85, z - d / 2 - 0.25, w * 0.62, 0.55, 0.14, 'glow', neon); trim(x, 2.78, z - d / 2 - 0.2, w * 0.7, 0.7, 0.1, 'metal', 0x23282c); light(x, 2.6, z - d / 2 - 1.4, neon, 1.1, 8);
        trim(x + w / 2 + 0.35, 3.4, z + d / 4, 0.5, 2.2, 0.16, 'glow', neon); light(x + w / 2 + 1.2, 4, z + d / 4, neon, 0.7, 7); light(x, 2.6, z, 0xffd9a0, 0.8, 7); if (f > 1) light(x, 5.8, z, 0xffd9a0, 0.6, 7); trim(x, 3.0, z, 1.2, 0.06, 0.3, 'glow', 0xffe2b0);
      };
      // Four blocks with raised pavements, two wide streets between them
      for (const a of [-1, 1]) for (const c of [-1, 1]) { box(a * 28.5, -0.5, c * 28.5, 43, 0.64, 43, 'floor', curb); }
      shop(-16, -17, 13, 11, 3, 'brick', 0xb89a8c, N1); shop(-35, -17, 12, 11, 2, 'concrete', 0xb4bcc4, N3); shop(-16, -38, 13, 11, 2, 'plaster', 0x9fb0b8, N2); shop(-38, -38, 11, 12, 3, 'brick', 0xa5786a, N4);
      shop(17, -17, 14, 11, 2, 'plaster', 0xc7b09a, N2); shop(37, -17, 12, 11, 3, 'brick', 0x9a8278, N1); shop(17, -38, 12, 12, 3, 'concrete', 0xa7adb4, N4); shop(37, -38, 13, 11, 2, 'plaster', 0xb0a48e, N3);
      shop(-17, 20, 14, 11, 2, 'concrete', 0xb9b4aa, N3); shop(-37, 20, 12, 12, 3, 'plaster', 0x97a6ae, N2); shop(-17, 40, 13, 11, 3, 'brick', 0xb0877a, N4); shop(-38, 41, 12, 11, 2, 'brick', 0x94776c, N1);
      // Small park in the south-east
      for (const s of [-1, 1]) { box(27 + s * 3, 0.1, 27, 0.5, 0.75, 6.5, 'stone', 0xc2c2bc); box(27, 0.1, 27 + s * 3, 5.5, 0.75, 0.5, 'stone', 0xc2c2bc); } box(27, 0.1, 27, 5.5, 0.4, 5.5, 'asphalt', 0x3f5f78); box(27, 0.1, 27, 1.2, 2.2, 1.2, 'stone', 0xd0d0c8); box(27, 2.3, 27, 2.2, 0.25, 2.2, 'stone', 0xd0d0c8); light(27, 2.8, 27, 0x8fd0ff, 1.2, 9); trim(27, 2.55, 27, 0.8, 0.2, 0.8, 'glow', 0x9fdcff);
      for (const [x, z, al] of [[18, 20, 1], [36, 20, 1], [18, 35, 1], [36, 35, 1], [42, 28, 0], [13, 28, 0]]) { box(x, 0.1, z, al ? 3.4 : 1, 0.7, al ? 1 : 3.4, 'concrete', 0x9da29f); box(x, 0.8, z, al ? 3.2 : 0.8, 0.35, al ? 0.8 : 3.2, 'cloth', 0x3f5f33); }
      for (const [x, z] of [[20, 25], [35, 24], [21, 32], [34, 33], [40, 40], [16, 42], [28, 43], [44, 18], [12, 16]]) { trees.push({ x, y: 0.14, z, s: 0.85, r: x, kind: 'leaf' }); box(x, 0, z, 0.45, 5, 0.45, 'none'); }
      stall(24, 40, 0x84503f, 0.14); stall(37, 42.5, 0x5c6a68, 0.14); light(24, 2.2, 40, 0xffc98a, 1, 8); light(37, 2.2, 42.5, 0xffc98a, 1, 8);
      for (const [x, z, dx, dz] of [[-7.6, -10, 1, 0], [7.6, 10, -1, 0], [-7.6, 12, 1, 0], [7.6, -12, -1, 0], [-7.6, -30, 1, 0], [7.6, 30, -1, 0], [-7.6, 34, 1, 0], [7.6, -34, -1, 0], [-28, -7.6, 0, 1], [28, 7.6, 0, -1], [-28, 7.6, 0, -1], [28, -7.6, 0, 1], [-45, -7.6, 0, 1], [45, 7.6, 0, -1]]) lamp(x, z, dx, dz, 0xffcf94);
      bus(-2.6, -21, false, 0x9c3f35); bus(20, 2.8, true, 0x3f6a86); bus(-33, -2.6, true, 0x5c7f4e); bus(3, 36, false, 0xb58a35);
      for (const [x, z, r] of [[3.4, -8, 0.05], [-3.4, 10, 3.2], [-14, 3.2, 1.6], [10, -3.2, 1.5], [36, -3.4, 1.6], [-44, 3, 1.5], [3.2, -42, 0], [-3.4, 44, 0.1], [3.3, 18, 0.04], [-26, 30, 1.5], [26.5, -28, 0.1]]) car(x, z, r);
      barriers(0, 0, 3, true); barriers(-9, 0, 2, false); barriers(0, -32, 3, true); barriers(0, 27, 3, true); barriers(40, 0, 2, false); barriers(-24, 0, 2, false); sandbags(0, -14, 4, true); sandbags(13, 0, 4, false); sandbags(-5, 22, 4, true); sandbags(-40, -5, 4, false);
      for (const [x, z] of [[-26, -24], [-25.4, -24.3], [27, -24], [-27, 28], [-8.6, -26], [8.8, -28], [-45, -28], [44, -28], [-9, 30], [46, 12], [-26.4, -42]]) prop('barrel_01', x, z, x, 1, 0.12);
      for (const [x, z, s] of [[-26, -14, 1.3], [-26, -12.6, 1.1], [27, -12, 1.3], [-27, -33, 1.3], [28, -44, 1.3], [-27, 14, 1.3], [-27.4, 42, 1.3], [8.8, 22, 1.2], [46, 34, 1.3], [-46, 31, 1.3], [26.5, -36, 1.2]]) crate(x, z, s, 0.14);
      for (const [x, z] of [[-24, -20], [26.5, -18], [-26, 22], [-9.5, -44], [9.2, -24]]) prop('utility_box_02', x, z, Math.PI / 2, 1, 0.12); tyres(5.6, 5.6); tyres(-6, -4); tyres(22, -6.3);
      // Lane marks, and the city around
      for (let k = -46; k <= 46; k += 4) { if (Math.abs(k) < 8) continue; trim(0, -0.02, k, 0.16, 0.035, 1.8, 'plaster', 0xe8e2c8); trim(k, -0.02, 0, 1.8, 0.035, 0.16, 'plaster', 0xe8e2c8); } for (const a of [-1, 1]) for (let k = -5; k <= 5; k += 1.25) { trim(a * 8.6, -0.02, k, 2, 0.035, 0.6, 'plaster', 0xdedccf); trim(k, -0.02, a * 8.6, 0.6, 0.035, 2, 'plaster', 0xdedccf); }
      for (let i = 0; i < 7; i++) for (let s = 0; s < 4; s++) { const u = -51 + i * 17, h = 13 + ((i * 37 + s * 53) % 29), o = HALF + 9.5, t = [0xa8b0bc, 0xb89a8c, 0x9aa6a0, 0xc0b4a0][(i + s) % 4]; s < 2 ? block(u, (s ? 1 : -1) * o, 15.5, 14, h, t) : block((s === 2 ? 1 : -1) * o, u, 14, 15.5, h, t); if (i % 2) s < 2 ? block(u + 8, (s ? 1 : -1) * (o + 24), 18, 14, h + 22, 0x8d98a6) : block((s === 2 ? 1 : -1) * (o + 24), u + 8, 14, 18, h + 22, 0x8d98a6); }
      for (const s of [-1, 1]) { box(s * (HALF + 0.4), -0.3, 0, 0.4, 2.6, HALF * 2 + 1, 'brick', 0x8c7a72); box(0, -0.3, s * (HALF + 0.4), HALF * 2 + 1, 2.6, 0.4, 'brick', 0x8c7a72); }
      spawnAt([[-46, 0], [46, 0], [0, -46], [0, 47], [-26, -28], [27, -27], [-26.5, 33], [43, 43], [-46.5, -27], [46, -27], [-46, 30.5], [13, 46], [0, -27], [0, 14], [-18, 4.5], [30, -4.5], [14, 23], [-8.5, -46]]);
    },
  },

  island: {
    half: 54, base: 1.5, amp: 0.45, rim: 0, edge: 'sea', water: -0.75,
    pads: [{ x: 0, z: 0, hx: 13, hz: 11, h: 1.7 }, { x: -30, z: -24, hx: 8, hz: 8, h: 1.5 }, { x: 28, z: 26, hx: 10, hz: 8, h: 1.4 }, { x: 34, z: -30, hx: 6, hz: 6, h: 3 }, { x: -28, z: 28, hx: 8, hz: 7, h: 1.3 }],
    make() {
      const A = 0xd9ecec, B = 0xf0dcb4, C = 0xd7a59a, D = 0xb7cfae, at = groundHeight;
      // Beach club in the middle: a two-storey house with a roof terrace, stalls around it
      house(0, 0, 13, 10, 2, 'plaster', 0xf2ede0, 1.7, 'village'); stall(-12, -8, 0x4f8f92); stall(12, 8, 0xc4694e); stall(12, -9, 0xd2a850);
      hut(-31, -22, 7, 6, A); hut(-19, -32, 6.4, 5.6, C); hut(26, 24, 7, 6, B); hut(35, 12, 6.4, 5.6, A); hut(-28, 28, 7, 6, D); hut(-14, 34, 6.4, 5.6, B); hut(14, -30, 6.6, 5.6, D); hut(-38, 4, 6.4, 5.6, B); hut(12, 36, 6.4, 5.6, C);
      // Lighthouse
      { const x = 35, z = -31, b = at(x, z); box(x, b - 1.5, z, 6, 1.9, 6, 'stone', 0xd6d2c4); for (let k = 0; k < 5; k++) box(x, b + 0.4 + k * 2.2, z, 3.6 - k * 0.12, 2.2, 3.6 - k * 0.12, 'plaster', k % 2 ? 0xc8503f : 0xf4f2ec); const t = b + 11.4;
        box(x, t, z, 5.6, 0.25, 5.6, 'concrete', 0xd8d8d2); for (const s of [-1, 1]) { box(x + s * 2.75, t + 0.25, z, 0.1, 0.9, 5.6, 'metal', 0xe6e6e2); if (s < 0) box(x, t + 0.25, z - 2.75, 5.6, 0.9, 0.1, 'metal', 0xe6e6e2); else for (const e of [-1, 1]) box(x + e * 1.75, t + 0.25, z + 2.75, 2.1, 0.9, 0.1, 'metal', 0xe6e6e2); for (const e of [-1, 1]) box(x + s * 0.95, t + 0.25, z + e * 0.95, 0.16, 2, 0.16, 'metal', 0xc8503f); }
        box(x, t + 0.25, z, 0.9, 1.5, 0.9, 'glow', 0xfff2c0); box(x, t + 2.25, z, 2.8, 0.3, 2.8, 'metal', 0xc8503f); trim(x, t + 2.55, z, 1.4, 0.6, 1.4, 'metal', 0xc8503f);
        ladder(x, z + 2.9, 0, -1, b + 0.4, t + 0.25, true); for (let k = 0; k < 1; k++) box(x, b - 1, z + 3.4, 2.4, 1.2, 1, 'stone', 0xc9c5b6); }
      // Jetty
      { const z = 4, y = 0.1; for (let k = 0; k < 8; k++) { box(45 + k * 1.6, y, z, 1.5, 0.16, 2.8, 'wood', 0xd2c5ae); if (k % 2) for (const s of [-1, 1]) box(45 + k * 1.6, y - 3.5, z + s * 1.3, 0.24, 4.5, 0.24, 'wood'); } }
      // Fishing boats pulled up on the sand, built from planks
      const boat = (x: number, z: number, t: number, al: boolean) => { const y = at(x, z) - 0.15, p = (a: number, dy: number, c: number, l: number, h: number, w: number, m: Mat, c2: number, f = box) => (al ? f(x + a, y + dy, z + c, l, h, w, m, c2) : f(x + c, y + dy, z + a, w, h, l, m, c2)); p(0, 0, 0, 4.4, 0.35, 1.3, 'wood', t); for (const s of [-1, 1]) { p(0, 0.2, s * 0.78, 4.6, 0.75, 0.14, 'wood', t); p(0, 0.92, s * 0.8, 4.8, 0.1, 0.24, 'wood', 0xf0ece0, trim); p(s * 2.35, 0.2, 0, 0.16, 0.85, 1.5, 'wood', t); } p(2.65, 0.45, 0, 0.5, 0.65, 0.8, 'wood', t); for (const s of [-0.9, 0.6]) p(s, 0.6, 0, 0.35, 0.08, 1.5, 'wood', 0xd8ccb4, trim); };
      boat(-43, -12, 0x5f97a8, false); boat(4, 45, 0xc4694e, true); boat(43, -14, 0xd2a850, false); boat(-6, -44, 0x5f97a8, true); boat(-40, 34, 0xc4694e, false);
      sandbags(-10, 14, 5, true); sandbags(10, -15, 5, true); sandbags(-18, 2, 5, false); sandbags(20, -2, 5, false); sandbags(0, -24, 5, true); sandbags(2, 25, 5, true); sandbags(-28, -8, 5, true); sandbags(30, 2, 4, true); sandbags(26, -18, 5, false); sandbags(-24, 16, 5, true);
      for (const [x, z, s] of [[-8, -8.6, 1.2], [8.5, 8.4, 1.2], [9.6, 8.8, 1], [-24, -20, 1.2], [20, 20, 1.3], [-21, 26, 1.2], [30, -8, 1.3], [-33, -32, 1.2], [18, -22, 1.2], [-34, 14, 1.2], [4, 32, 1.2], [38, 22, 1.2]]) crate(x, z, s);
      for (const [x, z] of [[-9, 8], [-9.6, 8.5], [17, 10], [-13, -20], [24, 34], [-36, -12], [24, -32], [-20, 36]]) prop('barrel_01', x, z, x); for (const [x, z, r] of [[16, 3, 0.3], [-16, -13, 1.2], [22, -12, 2], [-12, 24, 0.6]]) prop('wooden_military_crate', x, z, r, 1.5);
      for (const [x, z, r] of [[-36, 20, 0.4], [20, 42, 2], [42, -4, 1.4], [-18, -42, 0.2]]) prop('dead_tree_trunk_02', x, z, r, 0.9); tyres(-5, 18); tyres(16, -14); tower(-44, -32, 5); tower(-2, -36, 5);
      scatter(22, 78, () => 'palm', 2, true);
      spawnAt([[-42, -20], [42, 18], [-40, 18], [40, -20], [0, -18], [0, 18], [-24, -36], [24, 40], [-36, 38], [44, 4], [-20, -8], [22, 8], [-8, 40], [8, -40], [-46, 0], [24, -24], [-20, 20], [30, 34]]);
    },
  },
};

const CELL = 8, OFF = 90;
const cell = (v: number) => Math.max(0, Math.min(N - 1, Math.floor((v + OFF) / CELL)));
const built = new Map<MapId, Level>();

// --- Modern street furniture ---------------------------------------------
/** True if a footprint of radius r is flat, dry and empty. */
function clearAt(x: number, z: number, r: number): boolean {
  if (Math.abs(x) > HALF - 10 || Math.abs(z) > HALF - 10) return false;
  const g = groundHeight(x, z);
  if (water !== null && g < water + 0.7) return false;
  for (const [a, b] of [[r, r], [-r, r], [r, -r], [-r, -r]]) if (Math.abs(groundHeight(x + a, z + b) - g) > 0.35) return false;
  for (const p of spawns) if (Math.hypot(p.x - x, p.z - z) < r + 3.5) return false;
  for (const t of trees) if (Math.hypot(t.x - x, t.z - z) < r + 1.4) return false;
  for (const p of props) if (Math.hypot(p.x - x, p.z - z) < r + 1.2) return false;
  for (const l of ladders) if (Math.hypot(l.x - x, l.z - z) < r + 3) return false;
  for (const b of boxes) if (x + r > b.x0 - 0.6 && x - r < b.x1 + 0.6 && z + r > b.z0 - 0.6 && z - r < b.z1 + 0.6 && b.y1 > g - 0.3 && b.y0 < g + 4) return false;
  return true;
}
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const AWN = [0xe5543c, 0x2f9fb0, 0xf2b632, 0x3d7fd0, 0xf0f0ea, 0x6cbf6a];
function parasol(x: number, z: number, tint: number) {
  const g = groundHeight(x, z);
  trim(x, g, z, 0.07, 2.5, 0.07, 'metal', 0xdfe3e4); trim(x, g + 2.42, z, 3.2, 0.09, 3.2, 'cloth', tint); trim(x, g + 2.5, z, 1.6, 0.09, 1.6, 'cloth', tint);
  trim(x, g + 2.46, z, 3.22, 0.05, 0.4, 'cloth', 0xffffff);
  box(x, g, z, 0.9, 0.78, 0.9, 'wood', 0xf3ead8); trim(x, g + 0.78, z, 1.05, 0.05, 1.05, 'stone', 0xffffff);
  for (const [a, c] of [[1.1, 0], [-1.1, 0], [0, 1.1], [0, -1.1]]) trim(x + a, g, z + c, 0.42, 0.45, 0.42, 'wood', 0xe0d8c8);
}
function bench(x: number, z: number, alongX: boolean) {
  const g = groundHeight(x, z), w = alongX ? 1.9 : 0.55, d = alongX ? 0.55 : 1.9;
  trim(x, g + 0.42, z, w, 0.07, d, 'wood', 0xcaa070);
  trim(x + (alongX ? 0 : 0.26), g + 0.7, z + (alongX ? 0.26 : 0), alongX ? w : 0.06, 0.4, alongX ? 0.06 : d, 'wood', 0xcaa070);
  for (const e of [-0.8, 0.8]) trim(x + (alongX ? e : 0), g, z + (alongX ? 0 : e), alongX ? 0.08 : 0.5, 0.42, alongX ? 0.5 : 0.08, 'metal', 0x2d3338);
}
function busStop(x: number, z: number, alongX: boolean) {
  const g = groundHeight(x, z), w = alongX ? 3.6 : 1.6, d = alongX ? 1.6 : 3.6, bx = alongX ? 0 : -0.7, bz = alongX ? -0.7 : 0;
  trim(x, g + 2.45, z, w, 0.12, d, 'metal', 0xe7eaec);
  for (const a of [-1, 1]) box(x + (alongX ? a * 1.7 : bx), g, z + (alongX ? bz : a * 1.7), 0.1, 2.5, 0.1, 'metal', 0x2d3338);
  box(x + bx, g + 0.2, z + bz, alongX ? 3.4 : 0.06, 2.1, alongX ? 0.06 : 3.4, 'glow', 0x5c7a8c);
  bench(x + (alongX ? 0 : -0.3), z + (alongX ? -0.3 : 0), alongX);
  trim(x + (alongX ? 2.1 : 0), g, z + (alongX ? 0 : 2.1), 0.08, 3, 0.08, 'metal', 0x2d3338); trim(x + (alongX ? 2.1 : 0), g + 2.6, z + (alongX ? 0 : 2.1), alongX ? 0.06 : 0.6, 0.6, alongX ? 0.6 : 0.06, 'plaster', 0x2f78c0);
}
function kiosk(x: number, z: number, tint: number) {
  const g = groundHeight(x, z);
  box(x, g - 0.1, z, 3.2, 2.7, 2.6, 'plaster', 0xf2ede2);
  trim(x, g + 2.6, z, 3.6, 0.22, 3.0, 'concrete', 0x3a4046);
  trim(x, g + 1.0, z + 1.31, 2.3, 1.1, 0.05, 'glow', 0x6f93a8); trim(x, g + 2.2, z + 1.4, 3.4, 0.1, 1.3, 'cloth', tint); trim(x, g + 2.0, z + 2.0, 3.4, 0.28, 0.04, 'cloth', tint);
  trim(x, g + 0.98, z + 1.55, 2.5, 0.07, 0.5, 'wood', 0xcaa070); trim(x, g + 2.35, z + 1.31, 2.4, 0.3, 0.04, 'plaster', tint);
  trim(x - 1.35, g - 0.1, z + 1.31, 0.14, 2.7, 0.06, 'plaster', tint); trim(x + 1.35, g - 0.1, z + 1.31, 0.14, 2.7, 0.06, 'plaster', tint);
}
function truck(x: number, z: number, tint: number) {
  const g = groundHeight(x, z) + 0.3;
  box(x, g, z, 2.3, 2.1, 4.4, 'metal', tint); box(x, g, z + 2.9, 2.2, 1.35, 1.7, 'metal', 0x2d3338);
  trim(x, g + 1.45, z + 3.2, 2.24, 0.5, 0.5, 'glow', 0x6f93a8);
  trim(x + 1.17, g + 0.9, z - 0.3, 0.06, 0.9, 2.2, 'glow', 0x6f93a8); trim(x + 1.3, g + 1.85, z - 0.3, 0.7, 0.07, 2.5, 'cloth', 0xffffff);
  trim(x + 1.45, g + 0.78, z - 0.3, 0.36, 0.06, 2.2, 'metal', 0xdfe3e4);
  for (const c of [-1.6, 3.0]) for (const a of [-1, 1]) trim(x + a * 1.1, g - 0.3, z + c, 0.3, 0.6, 0.6, 'asphalt', 0x1d2024);
}
function billboard(x: number, z: number, tint: number) {
  const g = groundHeight(x, z);
  for (const a of [-1, 1]) box(x + a * 2, g - 0.3, z, 0.22, 4.2, 0.22, 'metal', 0x2d3338);
  box(x, g + 3.4, z, 6.2, 3.2, 0.22, 'metal', 0xf4f4f0); trim(x, g + 3.55, z + 0.13, 5.6, 2.8, 0.04, 'plaster', tint); trim(x - 1, g + 4.5, z + 0.16, 2.2, 0.55, 0.04, 'plaster', 0xffffff); trim(x + 0.6, g + 3.75, z + 0.16, 3.6, 0.22, 0.04, 'plaster', 0xffffff);
}
function glassTower(x: number, z: number, w: number, d: number, h: number, tint: number) {
  const g = groundHeight(x, z) - 0.4;
  box(x, g, z, w, h, d, 'facade', tint); trim(x, g + h - 0.1, z, w + 0.5, 0.5, d + 0.5, 'concrete', 0xf2f2ee);
  trim(x - w * 0.2, g + h + 0.4, z, w * 0.3, 0.9, d * 0.35, 'metal', 0xdfe3e4); trim(x, g, z, w + 0.8, 0.6, d + 0.8, 'stone', 0xe9e5da);
}
type Modern = { parasol?: number; bench?: number; bus?: number; kiosk?: number; truck?: number; board?: number; tower?: number };
const MODERN: Partial<Record<MapId, Modern>> = {
  desert: { parasol: 4, kiosk: 2, truck: 1, bench: 3, bus: 1 },
  valley: { bus: 1, bench: 3, parasol: 2, truck: 1, board: 1, tower: 1, kiosk: 1 },
  snow: { kiosk: 2, bench: 2, bus: 1, truck: 1 },
  port: { kiosk: 2, truck: 2, bench: 2, board: 1, tower: 1 },
  city: { bus: 3, parasol: 3, kiosk: 2, board: 2, bench: 3, truck: 1 },
  island: { parasol: 6, kiosk: 2, bench: 2, truck: 1 },
  temple: { bench: 2 },
};
function modernise(id: MapId) {
  const m = MODERN[id]; if (!m) return;
  seed = 4242;
  const put = (n: number | undefined, r: number, f: (x: number, z: number) => void) => {
    for (let i = 0; i < (n ?? 0); i++) for (let t = 0; t < 120; t++) {
      const x = (rnd() * 2 - 1) * (HALF - 12), z = (rnd() * 2 - 1) * (HALF - 12);
      if (clearAt(x, z, r)) { f(x, z); break; }
    }
  };
  put(m.tower, 9, (x, z) => glassTower(x, z, 12, 10, 9 + rnd() * 5, pick([0xb9d4e4, 0x9fc0d4, 0xc9dde8])));
  put(m.truck, 3.4, (x, z) => truck(x, z, pick(AWN)));
  put(m.board, 3.6, (x, z) => billboard(x, z, pick(AWN)));
  put(m.kiosk, 2.6, (x, z) => kiosk(x, z, pick(AWN)));
  put(m.bus, 2.4, (x, z) => busStop(x, z, rnd() < 0.5));
  put(m.parasol, 2.2, (x, z) => parasol(x, z, pick(AWN)));
  put(m.bench, 1.5, (x, z) => bench(x, z, rnd() < 0.5));
}

/** Switch the arena that every function in this file works on. Cheap after the first call. */
export function useMap(id: MapId) {
  let l = built.get(id);
  if (l && l === L) return;
  const fresh = !l, b = BUILD[id];
  if (!l) built.set(id, l = { half: b.half, pads: b.pads, amp: b.amp, rim: b.rim, base: b.base, edge: b.edge ?? 'hills', water: b.water ?? null, lamps: [], roofs: [], boxes: [], decor: [], trees: [], props: [], ladders: [], spawns: [], grid: [], n: Math.ceil((OFF * 2) / CELL) });
  L = l; HALF = l.half; boxes = l.boxes; decor = l.decor; trees = l.trees; props = l.props; ladders = l.ladders; spawns = l.spawns; lamps = l.lamps; roofs = l.roofs; water = l.water; grid = l.grid; N = l.n;
  if (!fresh) return;
  seed = 1337; b.make(); modernise(id);
  for (let i = 0; i < N * N; i++) grid.push([]);
  for (const k of boxes) for (let i = cell(k.x0); i <= cell(k.x1); i++) for (let j = cell(k.z0); j <= cell(k.z1); j++) grid[i * N + j].push(k);
}

// --- Things that break: barrels, bottles, crates, boxes and cars ----------------
const WHOLE = new WeakMap<Box, [number, number]>(), DEAD = new WeakSet<Box>();
/** Indexes (into props) of everything in this arena that can blow up. */
export function explosives(): number[] { const o: number[] = []; props.forEach((p, i) => { if (p.box && EXPLOSIVE[p.kind]) o.push(i); }); return o; }
/** Indexes of everything that can be shot to pieces. */
export function breakables(): number[] { const o: number[] = []; props.forEach((p, i) => { if (p.box) o.push(i); }); return o; }
/** Put the arena in the state of one match: the props listed are broken. They vanish from the way, or leave a low wreck behind. */
export function setBroken(gone: ReadonlySet<number>) {
  props.forEach((p, i) => {
    const b = p.box; if (!b) return; let w = WHOLE.get(b); if (!w) WHOLE.set(b, w = [b.y0, b.y1]);
    if (!gone.has(i)) { b.y0 = w[0]; b.y1 = w[1]; DEAD.delete(b); return; }
    const rest = BREAKABLE[p.kind]?.rest ?? 0; DEAD.add(b);
    if (rest > 0) { b.y0 = w[0]; b.y1 = w[0] + (w[1] - w[0]) * rest; } else { b.y0 = -900; b.y1 = -899; }
  });
}
/** The nearest standing prop that can break that a ray meets, no further than max. */
export function rayProps(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number): { t: number; i: number } {
  let t = max, at = -1;
  props.forEach((p, i) => { const b = p.box; if (!b || DEAD.has(b)) return; const k = rayBox(ox, oy, oz, dx, dy, dz, b.x0, b.y0, b.z0, b.x1, b.y1, b.z1); if (k < t) { t = k; at = i; } });
  return { t, i: at };
}

// --- Queries -------------------------------------------------------------
/** First box that overlaps the given volume. */
export function overlap(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Box | null {
  for (let i = cell(x0); i <= cell(x1); i++) for (let j = cell(z0); j <= cell(z1); j++)
    for (const b of grid[i * N + j])
      if (x0 < b.x1 && x1 > b.x0 && y0 < b.y1 && y1 > b.y0 && z0 < b.z1 && z1 > b.z0) return b;
  return null;
}
/** All boxes near a point, for the client's light baking. */
export function nearby(x: number, z: number, r: number): Set<Box> {
  const out = new Set<Box>();
  for (let i = cell(x - r); i <= cell(x + r); i++) for (let j = cell(z - r); j <= cell(z + r); j++) for (const b of grid[i * N + j]) out.add(b);
  return out;
}

/** Distance along a ray to an axis-aligned box, or Infinity. */
export function rayBox(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
  x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number {
  // Written out per axis: this runs thousands of times a second on both sides
  let lo = 0, hi = Infinity, t0: number, t1: number;
  if (dx < 1e-9 && dx > -1e-9) { if (ox < x0 || ox > x1) return Infinity; }
  else { t0 = (x0 - ox) / dx; t1 = (x1 - ox) / dx; if (dx < 0) { const s = t0; t0 = t1; t1 = s; } if (t0 > lo) lo = t0; if (t1 < hi) hi = t1; if (lo > hi) return Infinity; }
  if (dz < 1e-9 && dz > -1e-9) { if (oz < z0 || oz > z1) return Infinity; }
  else { t0 = (z0 - oz) / dz; t1 = (z1 - oz) / dz; if (dz < 0) { const s = t0; t0 = t1; t1 = s; } if (t0 > lo) lo = t0; if (t1 < hi) hi = t1; if (lo > hi) return Infinity; }
  if (dy < 1e-9 && dy > -1e-9) { if (oy < y0 || oy > y1) return Infinity; }
  else { t0 = (y0 - oy) / dy; t1 = (y1 - oy) / dy; if (dy < 0) { const s = t0; t0 = t1; t1 = s; } if (t0 > lo) lo = t0; if (t1 < hi) hi = t1; }
  return lo <= hi ? lo : Infinity;
}

/** Distance to the first piece of world geometry along a ray (at most max). */
export function rayWorld(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number): number {
  let best = max;
  // Walk the grid cell by cell and stop at the first one that is further away than the nearest hit
  let i = cell(ox), j = cell(oz);
  const si = dx > 0 ? 1 : -1, sj = dz > 0 ? 1 : -1, ax = Math.abs(dx) > 1e-9 ? CELL / Math.abs(dx) : Infinity, az = Math.abs(dz) > 1e-9 ? CELL / Math.abs(dz) : Infinity;
  let tx = ax === Infinity ? Infinity : ((i + (si > 0 ? 1 : 0)) * CELL - OFF - ox) / dx, tz = az === Infinity ? Infinity : ((j + (sj > 0 ? 1 : 0)) * CELL - OFF - oz) / dz;
  for (let from = 0; from < best && i >= 0 && j >= 0 && i < N && j < N;) {
    for (const b of grid[i * N + j]) { const t = rayBox(ox, oy, oz, dx, dy, dz, b.x0, b.y0, b.z0, b.x1, b.y1, b.z1); if (t < best) best = t; }
    if (tx < tz) { from = tx; tx += ax; i += si; } else { from = tz; tz += az; j += sj; }
  }
  // March over the terrain. High above it the steps can safely be longer.
  for (let t = Math.min(0.8, best), prev = 0; prev < best;) {
    const y = oy + dy * t;
    if (y > 45 && dy >= 0) break;
    const gap = y - groundHeight(ox + dx * t, oz + dz * t);
    if (gap < 0) {
      let a = prev, b = t;
      for (let k = 0; k < 8; k++) { const m = (a + b) / 2; if (oy + dy * m < groundHeight(ox + dx * m, oz + dz * m)) b = m; else a = m; }
      return Math.min(best, b);
    }
    prev = t; t = Math.min(t + Math.max(0.8, gap * 0.5), Math.max(best, t + 1e-6));
  }
  return best;
}

useMap('valley');
