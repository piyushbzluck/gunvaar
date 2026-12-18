import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Parked cars, built from shapes. Length along Z (nose at +Z), width along X, up is +Y, origin on the ground in the middle.
 * Four bodies: sedan, SUV, pickup and van. The paint is a separate piece so each car can have its own colour;
 * glass and everything else (tyres, rims, lights, bumpers) are kept apart so each gets its own material.
 */
export type Car = { paint: THREE.BufferGeometry; glass: THREE.BufferGeometry; trim: THREE.BufferGeometry };
export const BODIES = ['sedan', 'suv', 'pickup', 'van'] as const;
/** Paint colours: a plain white, silver, black, a dull red, blue, green, a sand tone. */
export const PAINT = [0xb9bdc0, 0x8a9096, 0x1b1d20, 0x7a241f, 0x2a4673, 0x2f4b39, 0xa39371, 0xaeb0a8].map((h) => new THREE.Color(h));

const RUBBER = 0x141517, PLASTIC = 0x26292c, CHROME = 0xb4b9bd, LAMP = 0xe3ecf2, BRAKE = 0x8a1612, AMBER = 0xb8741c, DARK = 0x0d0e10, LINE = 0x15171a;

function colour(g: THREE.BufferGeometry, hex: number, shade = 1): THREE.BufferGeometry {
  const n = g.index ? g.toNonIndexed() : g, c = new THREE.Color(hex).multiplyScalar(shade), a = new Float32Array(n.attributes.position.count * 3);
  for (let i = 0; i < a.length; i += 3) { a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; }
  const o = new THREE.BufferGeometry(); o.setAttribute('position', n.attributes.position); o.setAttribute('normal', n.attributes.normal); o.setAttribute('color', new THREE.BufferAttribute(a, 3)); return o;
}
const join = (list: THREE.BufferGeometry[]) => { const g = mergeVertices(mergeGeometries(list)!, 1e-4); g.computeBoundingSphere(); g.computeBoundingBox(); return g; };
const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: number, shade = 1) => colour(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex, shade);
/** A cylinder lying across the car (an axle direction), at height y, along z. */
const disc = (r: number, w: number, x: number, y: number, z: number, hex: number, seg = 20, r1 = r) => colour(new THREE.CylinderGeometry(r1, r, w, seg).rotateZ(Math.PI / 2).translate(x, y, z), hex);

/** A side view, given width and rounded edges. pts are [z, y]. */
function slab(pts: [number, number][], width: number, hex: number, bevel = 0.06, shade = 1) {
  const s = new THREE.Shape(); pts.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y))); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3, steps: 1, curveSegments: 6 });
  g.translate(0, 0, -(width - bevel * 2) / 2); g.rotateY(-Math.PI / 2); // shape x -> Z, thickness -> X
  return colour(g, hex, shade);
}
/** A thin pane laid along the line from a to b (both [z, y]), pushed out a little from it. */
function pane(a: [number, number], b: [number, number], width: number, hex: number, out = 0.012, thick = 0.02) {
  const dz = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dz, dy), ang = Math.atan2(dy, dz);
  const q = new THREE.BoxGeometry(width, thick, len);
  q.rotateX(-Math.atan2(dy, dz)); // z axis -> the direction (dz, dy)
  q.translate(0, (a[1] + b[1]) / 2 + Math.cos(ang) * out, (a[0] + b[0]) / 2 - Math.sin(ang) * out);
  return colour(q, hex);
}
/** A wheel arch: half an ellipse in the bottom edge of a profile. */
const arch = (zc: number, r = 0.44, top = 0.58, base = 0.22, n = 9): [number, number][] => Array.from({ length: n + 1 }, (_, i) => { const a = Math.PI - (i / n) * Math.PI; return [zc + r * Math.cos(a), base + top * Math.sin(a)] as [number, number]; });

interface Spec {
  L: number; W: number; wheelF: number; wheelR: number; wr: number;
  /** Heights of the rear deck, the belt line and the bonnet, then where the nose ends. */
  deck: number; belt: number; hood: number; noseLow: number;
  /** Greenhouse: base rear, base front, roof rear, roof front, roof height. */
  cb0: number; cb1: number; cr0: number; cr1: number; roof: number; cabW: number;
  kind: 'sedan' | 'suv' | 'pickup' | 'van';
}
const SPEC: Record<(typeof BODIES)[number], Spec> = {
  sedan: { L: 4.5, W: 1.82, wheelF: 1.36, wheelR: -1.4, wr: 0.33, deck: 0.98, belt: 0.95, hood: 0.88, noseLow: 0.34, cb0: -1.12, cb1: 0.62, cr0: -0.66, cr1: 0.12, roof: 1.46, cabW: 1.5, kind: 'sedan' },
  suv: { L: 4.55, W: 1.9, wheelF: 1.4, wheelR: -1.38, wr: 0.37, deck: 1.1, belt: 1.06, hood: 0.98, noseLow: 0.4, cb0: -2.08, cb1: 0.82, cr0: -2.0, cr1: 0.32, roof: 1.72, cabW: 1.6, kind: 'suv' },
  pickup: { L: 4.5, W: 1.9, wheelF: 1.36, wheelR: -1.28, wr: 0.38, deck: 1.02, belt: 1.04, hood: 0.98, noseLow: 0.42, cb0: -0.2, cb1: 0.9, cr0: 0.05, cr1: 0.4, roof: 1.7, cabW: 1.62, kind: 'pickup' },
  van: { L: 4.5, W: 1.84, wheelF: 1.38, wheelR: -1.36, wr: 0.34, deck: 1.36, belt: 1.0, hood: 0.94, noseLow: 0.34, cb0: -2.2, cb1: 1.02, cr0: -2.2, cr1: 0.78, roof: 1.78, cabW: 1.66, kind: 'van' },
};

/** The car, whole or (wreck) burnt out: no glass, flat tyres, everything dark. */
export function buildCar(body: (typeof BODIES)[number], wreck = false): Car {
  const k = SPEC[body], hl = k.L / 2, paint: THREE.BufferGeometry[] = [], glass: THREE.BufferGeometry[] = [], trim: THREE.BufferGeometry[] = [];
  const lowered = wreck ? 0.05 : 0, W = k.W, base = 0.22;
  // The lower body, rear to nose along the bottom, back along the top. Both wheel arches are cut out of it.
  const bottom: [number, number][] = [[-hl + 0.02, 0.3], [-hl + 0.12, base], ...arch(k.wheelR, k.wr + 0.1, 0.56, base), ...arch(k.wheelF, k.wr + 0.1, 0.56, base), [hl - 0.14, base], [hl - 0.02, 0.32]];
  const nose = k.kind === 'van' ? 0.84 : k.hood - 0.06;
  const top: [number, number][] = [];
  if (k.kind === 'van') top.push([hl, nose], [hl - 0.12, k.hood + 0.02]); else top.push([hl, 0.6], [hl - 0.05, 0.78], [hl - 0.5, k.hood + 0.03]);
  if (k.kind === 'van') top.push([k.cb1 + 0.08, k.hood + 0.04]); else top.push([k.cb1 + 0.34, k.hood + 0.04]);
  top.push([k.cb1, k.belt]);
  if (k.kind === 'pickup') { top.push([k.cb0 - 0.02, k.belt], [k.cb0 - 0.04, 0.9], [-hl + 0.02, 0.9]); } else if (k.kind === 'van') { top.push([k.cb0, k.belt], [-hl + 0.04, k.deck], [-hl, k.deck - 0.12]); } else { top.push([k.cb0, k.belt], [-hl + 0.55, k.deck], [-hl + 0.06, k.deck - 0.02], [-hl, k.deck - 0.16]); }
  const tub = slab([...bottom, ...top], W, 0xffffff, 0.1);
  paint.push(tub);
  // Under the car and inside the arches: black, so nothing shows through
  trim.push(box(W - 0.3, 0.1, k.L - 0.5, 0, 0.24, 0, DARK));
  for (const z of [k.wheelF, k.wheelR]) trim.push(disc(k.wr + 0.11, W - 0.3, 0, 0.34, z, DARK, 22));

  // The greenhouse: paint for the pillars and roof, glass seen through the side windows, slanted panes for wind and rear screens.
  const roofTop = k.roof;
  const cab: [number, number][] = k.kind === 'van'
    ? [[k.cb0, k.belt], [k.cb1, k.belt], [k.cr1, roofTop - 0.02], [k.cr0 + 0.05, roofTop], [k.cb0, roofTop - 0.04]]
    : k.kind === 'suv'
      ? [[k.cb0, k.belt], [k.cb1, k.belt], [k.cr1, roofTop - 0.02], [k.cr0 + 0.1, roofTop], [k.cb0 + 0.03, roofTop - 0.1]]
      : [[k.cb0, k.belt], [k.cb1, k.belt], [k.cr1, roofTop], [k.cr0, roofTop], [k.cb0 + (k.kind === 'sedan' ? 0 : 0.0), k.belt]];
  paint.push(slab(cab, k.cabW, 0xffffff, 0.09));
  // Side windows: the same outline pulled in by the pillars, a touch wider than the roof so it shows on the flanks
  const px = 0.09, sideGlass: [number, number][] = [];
  const cx = (cab[0][0] + cab[1][0]) / 2;
  sideGlass.push([cab[0][0] + (k.kind === 'sedan' ? 0.2 : 0.16), k.belt + 0.07], [cab[1][0] - 0.14, k.belt + 0.07], [cab[2][0] - 0.1, roofTop - 0.09], [cab[3][0] + (k.kind === 'sedan' ? 0.12 : 0.08), roofTop - 0.09]);
  void px; void cx;
  glass.push(slab(sideGlass, k.cabW + 0.025, 0x1c2a33, 0.012));
  // A B-pillar and the door seams over it, in paint
  const mid = (sideGlass[0][0] + sideGlass[1][0]) / 2 - 0.02;
  if (k.kind !== 'pickup') paint.push(slab([[mid - 0.05, k.belt + 0.06], [mid + 0.05, k.belt + 0.06], [mid + 0.05, roofTop - 0.08], [mid - 0.05, roofTop - 0.08]], k.cabW + 0.04, 0xffffff, 0.012));
  // Windscreen and rear screen, laid on the slopes
  glass.push(pane([k.cb1 - 0.03, k.belt + 0.03], [k.cr1 + 0.02, roofTop - 0.05], k.cabW - 0.2, 0x1a262e, 0.026));
  if (k.kind !== 'van') glass.push(pane([k.cb0 + 0.02, k.belt + 0.03], [cab[3][0] - 0.03, roofTop - 0.06], k.cabW - 0.2, 0x1a262e, 0.026));
  if (k.kind === 'van') glass.push(box(k.cabW - 0.24, 0.55, 0.02, 0, 1.3, k.cb0 - 0.01, 0x1a262e));
  if (k.kind === 'pickup') { // open bed behind the cab
    const bz0 = -hl + 0.02, bz1 = k.cb0 - 0.04, bh = 0.9, bw = W - 0.12;
    trim.push(box(bw - 0.1, 0.04, bz1 - bz0 - 0.1, 0, 0.88, (bz0 + bz1) / 2, PLASTIC)); // bed floor, dark
    for (const s of [-1, 1]) paint.push(box(0.09, 0.3, bz1 - bz0, s * (bw / 2 - 0.045), bh + 0.12, (bz0 + bz1) / 2, 0xffffff));
    paint.push(box(bw, 0.3, 0.09, 0, bh + 0.12, bz0 + 0.045, 0xffffff), box(bw, 0.34, 0.07, 0, bh + 0.14, bz1 - 0.01, 0xffffff));
    trim.push(box(bw - 0.12, 0.06, 0.05, 0, 1.0, bz0 + 0.02, 0xffffff, 0.9)); // tailgate handle, bright
  }
  if (k.kind === 'suv') for (const s of [-1, 1]) trim.push(box(0.04, 0.035, 1.9, s * (k.cabW / 2 - 0.1), roofTop + 0.015, (cab[3][0] + cab[2][0]) / 2, 0x2a2c2f)); // roof rails
  // Seams and handles
  const seam = (z: number, y0: number, y1: number) => { for (const s of [-1, 1]) trim.push(box(0.006, y1 - y0, 0.012, s * (W / 2 + 0.002), (y0 + y1) / 2, z, LINE)); };
  const doorF = k.cb1 - 0.06, doorR = k.kind === 'pickup' ? k.cb0 + 0.25 : mid + 0.0;
  seam(doorF, 0.36, k.belt + 0.04); seam(doorR, 0.36, k.belt + 0.04);
  if (k.kind !== 'pickup') seam(k.cb0 + 0.04, 0.4, k.belt + 0.04);
  for (const s of [-1, 1]) {
    trim.push(box(0.006, 0.012, k.cb1 - k.cb0 - 0.1, s * (W / 2 + 0.002), 0.34, (k.cb1 + k.cb0) / 2, LINE)); // sill line
    trim.push(box(0.014, 0.022, 0.12, s * (W / 2 + 0.01), k.belt - 0.05, doorF - 0.18, CHROME, 0.8), box(0.014, 0.022, 0.12, s * (W / 2 + 0.01), k.belt - 0.05, doorR - 0.18, CHROME, 0.8));
    // Mirrors
    trim.push(box(0.1, 0.075, 0.12, s * (k.cabW / 2 + 0.07), k.belt + 0.1, k.cb1 - 0.13, PLASTIC), box(0.05, 0.03, 0.05, s * (k.cabW / 2 + 0.01), k.belt + 0.06, k.cb1 - 0.12, PLASTIC));
  }
  // Nose: grille, headlights, bumper, plate. Tail: lights, bumper, plate.
  const nz = hl + 0.01;
  paint.push(box(W - 0.12, 0.2, 0.13, 0, 0.46, hl - 0.05, 0xffffff)); trim.push(box(W - 0.3, 0.07, 0.1, 0, 0.3, hl - 0.04, PLASTIC), box(0.9, 0.1, 0.02, 0, 0.62, nz - 0.04, DARK), box(0.7, 0.014, 0.02, 0, 0.6, nz - 0.03, CHROME, 0.8));
  trim.push(box(0.46, 0.11, 0.015, 0, 0.42, nz + 0.008, 0xe6e6e0)); // front plate
  for (const s of [-1, 1]) {
    trim.push(box(0.4, 0.13, 0.07, s * (W / 2 - 0.3), k.hood - 0.17, nz - 0.04, LAMP), box(0.4, 0.04, 0.071, s * (W / 2 - 0.3), k.hood - 0.26, nz - 0.04, AMBER));
    trim.push(box(0.22, 0.1, 0.06, s * (W / 2 - 0.5), 0.36, nz - 0.03, LAMP, 0.85)); // fog lamp
    trim.push(box(0.17, 0.24, 0.07, s * (W / 2 - 0.1), k.kind === 'pickup' ? 1.04 : k.deck - 0.1, -hl + 0.03, BRAKE), box(0.15, 0.05, 0.06, s * (W / 2 - 0.1), k.kind === 'pickup' ? 0.88 : k.deck - 0.27, -hl + 0.03, AMBER));
  }
  paint.push(box(W - 0.12, 0.2, 0.13, 0, 0.46, -hl + 0.05, 0xffffff)); trim.push(box(W - 0.3, 0.07, 0.1, 0, 0.3, -hl + 0.04, PLASTIC), box(0.46, 0.11, 0.015, 0, 0.55, -hl - 0.006, 0xe6e6e0));
  if (k.kind === 'sedan') trim.push(box(1.4, 0.02, 0.3, 0, k.deck + 0.025, -hl + 0.5, 0xffffff, 0.35)); // a bit of lip at the boot, dark
  // Wheels: tyre, rim, hub. A burnt-out car sits on flat tyres.
  const sag = wreck ? 0.07 : 0;
  for (const z of [k.wheelF, k.wheelR]) for (const s of [-1, 1]) {
    const x = s * (W / 2 - 0.13), y = k.wr - sag * 0.5;
    trim.push(disc(k.wr, 0.24, x, y, z, RUBBER, 24), disc(k.wr * 0.66, 0.245, x + s * 0.003, y, z, wreck ? 0x3a2f26 : CHROME, 18), disc(k.wr * 0.52, 0.25, x + s * 0.004, y, z, wreck ? 0x201a16 : 0x5a5f64, 14), disc(0.05, 0.27, x + s * 0.006, y, z, wreck ? 0x201a16 : 0x2c2f32, 8));
  }
  void lowered;
  const out: Car = { paint: join(paint), glass: wreck ? join([box(0.001, 0.001, 0.001, 0, -9, 0, DARK)]) : join(glass), trim: join(trim) };
  if (wreck) { out.paint.translate(0, -0.03, 0); }
  return out;
}

export const wheelGeometry = () => new THREE.CylinderGeometry(0.34, 0.34, 0.24, 18).rotateZ(Math.PI / 2);

/** The paint a car with this number gets. */
export const paintOf = (v = 0) => PAINT[(v * 3 + (v >> 2) * 5) % PAINT.length];
