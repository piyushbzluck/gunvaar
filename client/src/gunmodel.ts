import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * The guns and grenades, built from shapes instead of loaded from a file.
 * Barrel along -Z, up is +Y, origin at the pistol grip. Side views are drawn as outlines (forward, up) and given thickness,
 * which is how a real receiver, stock or magazine is shaped: flat sides, a clear silhouette, small details on top.
 */
export type Made = { geo: THREE.BufferGeometry; part: '' | 'slide' | 'mag'; lens?: boolean; at?: [number, number, number] };

const STEEL = 0x34373c, BLUED = 0x24262a, POLY = 0x2d2f33, EDGE = 0x555960, RAIL = 0x3d4045, BRASS = 0xb08d3c, GLASS = 0x16324a, RUBBER = 0x141414, TAN = 0x6b6350;

function tint(g: THREE.BufferGeometry, hex: number, shade = 1): THREE.BufferGeometry {
  const n = g.index ? g.toNonIndexed() : g, c = new THREE.Color(hex).multiplyScalar(shade), a = new Float32Array(n.attributes.position.count * 3);
  for (let i = 0; i < a.length; i += 3) { a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; }
  const o = new THREE.BufferGeometry(); o.setAttribute('position', n.attributes.position); o.setAttribute('normal', n.attributes.normal); o.setAttribute('color', new THREE.BufferAttribute(a, 3)); return o;
}
const join = (list: THREE.BufferGeometry[]) => { const g = mergeVertices(mergeGeometries(list)!, 1e-4); g.computeBoundingSphere(); g.computeBoundingBox(); return g; };

/** A box: size, then centre. */
const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex = STEEL, s = 1) => tint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex, s);
/** A cylinder along the barrel from z0 to z1 (z1 is the more forward, so smaller). */
const tube = (r: number, z0: number, z1: number, x: number, y: number, hex = BLUED, seg = 16, open = false, r1 = r) => tint(new THREE.CylinderGeometry(r1, r, Math.abs(z1 - z0), seg, 1, open).rotateX(Math.PI / 2).translate(x, y, (z0 + z1) / 2), hex);
/** A flat side view given thickness. pts are [forward, up] in metres; forward is -Z. */
function side(pts: [number, number][], width: number, hex = STEEL, x = 0, bevel = 0.0015, shade = 1) {
  const s = new THREE.Shape(); pts.forEach(([f, u], i) => (i ? s.lineTo(f, u) : s.moveTo(f, u))); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, steps: 1 });
  g.translate(0, 0, -(width - bevel * 2) / 2); g.rotateY(Math.PI / 2); // forward -> -Z, thickness -> X
  g.translate(x, 0, 0); return tint(g, hex, shade);
}
/** Teeth of a picatinny rail: little blocks along the top or the side. */
const teeth = (f0: number, f1: number, step: number, mk: (z: number) => THREE.BufferGeometry) => { const o: THREE.BufferGeometry[] = []; for (let f = f0; f <= f1; f += step) o.push(mk(-f)); return o; };

/** Red-dot sight on a rail: body, round hood open at both ends, and a hint of glass. */
function redDot(zc: number, y: number): { body: THREE.BufferGeometry; lens: THREE.BufferGeometry } {
  return {
    body: join([
      box(0.016, 0.012, 0.05, 0, 0.0905 + 0.006, zc + 0.02, BLUED), // low mount on the rail
      box(0.012, y - 0.1 - 0.02, 0.016, 0, (0.0965 + y - 0.0235) / 2, zc, BLUED), // one thin post up to the hood
      tube(0.0255, zc + 0.014, zc - 0.014, 0, y, BLUED, 28, true), // the round hood, open front and back
      tube(0.0268, zc - 0.008, zc - 0.014, 0, y, EDGE, 28, true), // front rim
      tube(0.0268, zc + 0.014, zc + 0.008, 0, y, EDGE, 28, true), // rear rim
    ]),
    lens: join([tint(new THREE.CylinderGeometry(0.0245, 0.0245, 0.0015, 28).rotateX(Math.PI / 2).translate(0, y, zc - 0.002), GLASS)]),
  };
}

// ---------------------------------------------------------------- rifle: AK pattern with rails, red dot and a curved magazine
function rifle(): Made[] {
  const body: THREE.BufferGeometry[] = [];
  // Receiver and dust cover
  body.push(side([[-0.17, -0.036], [0.2, -0.036], [0.2, 0.07], [0.04, 0.076], [-0.17, 0.066]], 0.034, STEEL));
  body.push(side([[-0.04, 0.062], [0.19, 0.062], [0.19, 0.076], [-0.04, 0.078]], 0.038, EDGE, 0, 0.001)); // ridge of the cover
  // Rail along the top of the receiver and handguard
  body.push(box(0.022, 0.009, 0.52, 0, 0.0805, -0.18, RAIL));
  body.push(...teeth(-0.08, 0.38, 0.016, (z) => box(0.027, 0.004, 0.007, 0, 0.0835, z, RAIL, 1.25)));
  // Pistol grip, trigger guard, trigger
  body.push(side([[0.03, -0.03], [-0.03, -0.03], [-0.062, -0.172], [-0.016, -0.18], [0.022, -0.128]], 0.03, POLY));
  body.push(box(0.031, 0.004, 0.02, 0, -0.176, 0.036, RUBBER));
  body.push(box(0.008, 0.005, 0.07, 0, -0.07, -0.062, STEEL), box(0.008, 0.04, 0.005, 0, -0.052, -0.097, STEEL), box(0.008, 0.026, 0.005, 0, -0.06, -0.03, STEEL)); // guard
  body.push(box(0.005, 0.026, 0.008, 0, -0.05, -0.062, EDGE)); // trigger
  // Stock: a skeleton of tube and a butt pad, folding style
  body.push(side([[-0.17, 0.052], [-0.2, 0.05], [-0.27, 0.04], [-0.27, -0.09], [-0.24, -0.09], [-0.2, -0.014], [-0.17, -0.012]], 0.03, POLY));
  body.push(box(0.034, 0.116, 0.014, 0, -0.025, 0.277, RUBBER));
  body.push(tube(0.0105, 0.17, 0.25, 0, 0.032, STEEL, 10));
  // Handguard: polymer with side rails and slots
  body.push(tube(0.029, -0.15, -0.44, 0, 0.03, 0x3a3c41, 14, false, 0.027));
  for (const k of [-1, 1]) { body.push(box(0.006, 0.02, 0.25, k * 0.03, 0.03, -0.3, RAIL)); body.push(...teeth(0.2, 0.42, 0.017, (z) => box(0.008, 0.022, 0.007, k * 0.033, 0.03, z, RAIL, 1.15))); }
  for (let i = 0; i < 5; i++) body.push(box(0.05, 0.008, 0.01, 0, 0.03, -0.17 - i * 0.012, BLUED, 0.5)); // heat slots
  // Barrel, gas tube, gas block, front sight, muzzle brake with slots
  body.push(tube(0.0105, -0.19, -0.6, 0, 0.032, BLUED, 12));
  body.push(tube(0.0085, -0.2, -0.45, 0, 0.066, STEEL, 10));
  body.push(box(0.022, 0.05, 0.034, 0, 0.044, -0.465, STEEL), box(0.006, 0.034, 0.006, 0, 0.088, -0.47, STEEL), box(0.016, 0.01, 0.014, 0, 0.073, -0.47, STEEL));
  body.push(tube(0.0165, -0.585, -0.64, 0, 0.032, STEEL, 14), tube(0.0175, -0.6, -0.606, 0, 0.032, EDGE, 14));
  for (let i = 0; i < 3; i++) body.push(box(0.04, 0.004, 0.006, 0, 0.032, -0.6 - i * 0.012, BLUED, 0.5), box(0.004, 0.04, 0.006, 0, 0.032, -0.6 - i * 0.012, BLUED, 0.5));
  // Ejection port and bolt cover detail, selector lever
  body.push(box(0.003, 0.03, 0.07, 0.0175, 0.045, -0.02, BLUED, 0.55), box(0.003, 0.006, 0.07, 0.0175, 0.028, 0.0, EDGE), box(0.003, 0.05, 0.007, 0.0185, 0.01, 0.07, EDGE));
  const dot = redDot(-0.17, 0.152); body.push(dot.body.toNonIndexed());
  const mag = side([[0.075, -0.03], [0.142, -0.03], [0.166, -0.095], [0.208, -0.16], [0.246, -0.222], [0.176, -0.226], [0.14, -0.168], [0.1, -0.108]], 0.03, BLUED);
  const rib: THREE.BufferGeometry[] = [mag]; for (let k = 0; k < 6; k++) rib.push(box(0.032, 0.004, 0.02, 0, -0.07 - k * 0.026, -0.12 - k * 0.022, EDGE, 0.8));
  rib.push(box(0.032, 0.012, 0.075, 0, -0.03, -0.108, POLY));
  const slide = join([box(0.02, 0.012, 0.075, 0, 0.056, -0.11, EDGE), box(0.02, 0.012, 0.015, 0.025, 0.052, -0.0, EDGE), box(0.016, 0.004, 0.02, 0.016, 0.053, -0.0, EDGE)]);
  return [{ geo: join(body), part: '' }, { geo: dot.lens, part: '', lens: true }, { geo: slide, part: 'slide' }, { geo: join(rib), part: 'mag' }];
}

// ---------------------------------------------------------------- shotgun: pump action, heat shield, tube magazine, pistol-grip stock
function shotgun(): Made[] {
  const b: THREE.BufferGeometry[] = [];
  b.push(side([[-0.1, -0.03], [0.17, -0.03], [0.2, 0.0], [0.2, 0.094], [-0.1, 0.1]], 0.036, STEEL)); // receiver
  b.push(box(0.016, 0.006, 0.26, 0, 0.115, -0.04, RAIL)); b.push(...teeth(-0.06, 0.18, 0.016, (z) => box(0.02, 0.004, 0.006, 0, 0.12, z, RAIL, 1.25)));
  b.push(tube(0.0135, -0.15, -0.74, 0, 0.083, BLUED, 14)); // barrel
  b.push(tube(0.0115, -0.15, -0.5, 0, 0.044, BLUED, 12)); b.push(tube(0.014, -0.5, -0.51, 0, 0.044, EDGE, 12)); // magazine tube and its cap
  b.push(tube(0.0215, -0.28, -0.6, 0, 0.083, POLY, 14, true)); b.push(box(0.03, 0.012, 0.32, 0, 0.1, -0.44, POLY)); // vented heat shield
  for (let i = 0; i < 9; i++) b.push(box(0.044, 0.007, 0.012, 0, 0.083, -0.3 - i * 0.032, BLUED, 0.35)); // vent slots
  b.push(box(0.008, 0.02, 0.008, 0, 0.118, -0.728, EDGE), box(0.016, 0.012, 0.014, 0, 0.104, -0.728, STEEL)); // front sight
  b.push(box(0.02, 0.026, 0.02, 0, 0.118, 0.1, STEEL)); // ghost ring
  b.push(side([[0.0, -0.01], [-0.06, -0.01], [-0.095, -0.16], [-0.045, -0.165], [0.0, -0.12]], 0.034, POLY)); // pistol grip
  b.push(box(0.008, 0.005, 0.075, 0, -0.052, -0.07, STEEL), box(0.008, 0.04, 0.005, 0, -0.034, -0.11, STEEL));
  b.push(side([[-0.095, 0.1], [-0.34, 0.08], [-0.345, -0.02], [-0.3, -0.06], [-0.095, -0.0]], 0.036, POLY)); // stock
  b.push(box(0.04, 0.124, 0.016, 0, 0.03, 0.352, RUBBER));
  b.push(box(0.003, 0.03, 0.06, 0.0215, 0.07, -0.03, BLUED, 0.5), box(0.004, 0.012, 0.012, 0.022, 0.07, 0.0, BRASS)); // ejection port, shell stop
  b.push(box(0.014, 0.006, 0.014, 0.0, -0.03, -0.14, EDGE)); // shell carrier
  const slide = join([tube(0.0165, -0.088, -0.38, 0, 0.044, POLY, 14), box(0.05, 0.046, 0.2, 0, 0.046, -0.24, POLY), ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => box(0.054, 0.052, 0.004, 0, 0.046, -0.16 - i * 0.024, BLUED, 0.7)), box(0.01, 0.01, 0.07, 0, 0.07, -0.1, STEEL), box(0.012, 0.03, 0.06, 0, 0.07, -0.09, STEEL)]);
  return [{ geo: join(b), part: '' }, { geo: slide, part: 'slide' }];
}

// ---------------------------------------------------------------- sniper: long rifle, free-float rail, suppressor, variable scope
function sniper(): Made[] {
  const b: THREE.BufferGeometry[] = [];
  b.push(side([[-0.13, 0.086], [0.11, 0.086], [0.11, 0.0], [0.065, -0.012], [0.04, -0.03], [-0.02, -0.03], [-0.04, -0.01], [-0.13, -0.01]], 0.034, STEEL)); // upper and lower receiver
  b.push(box(0.022, 0.01, 0.3, 0, 0.1, -0.0, RAIL)); b.push(...teeth(-0.12, 0.17, 0.014, (z) => box(0.027, 0.004, 0.006, 0, 0.1, z, RAIL, 1.25)));
  b.push(tube(0.031, -0.05, -0.5, 0, 0.05, 0x3a3c41, 16)); // free-float handguard
  for (const k of [-1, 1]) for (let i = 0; i < 7; i++) b.push(box(0.003, 0.014, 0.03, k * 0.0315, 0.05 + (i % 2) * 0.02 - 0.01, -0.1 - i * 0.052, BLUED, 0.4)); // slots
  b.push(box(0.02, 0.01, 0.4, 0, 0.0865, -0.325, RAIL)); b.push(...teeth(0.17, 0.5, 0.014, (z) => box(0.024, 0.004, 0.006, 0, 0.0865, z, RAIL, 1.25)));
  b.push(side([[0.18, -0.01], [0.26, -0.01], [0.275, -0.09], [0.18, -0.1]], 0.03, POLY, 0, 0.002), box(0.028, 0.008, 0.01, 0, -0.1, -0.23, RUBBER)); // vertical foregrip
  b.push(tube(0.0095, -0.3, -0.68, 0, 0.052, BLUED, 12));
  b.push(tube(0.026, -0.62, -0.945, 0, 0.052, BLUED, 20)); b.push(tube(0.028, -0.618, -0.636, 0, 0.052, EDGE, 20), tube(0.0275, -0.93, -0.947, 0, 0.052, EDGE, 20));
  for (let i = 0; i < 5; i++) b.push(tube(0.0262, -0.66 - i * 0.05, -0.664 - i * 0.05, 0, 0.052, STEEL, 20));
  b.push(side([[0.0, -0.03], [-0.06, -0.03], [-0.095, -0.165], [-0.04, -0.17], [0.0, -0.12]], 0.03, POLY)); // grip
  b.push(box(0.008, 0.005, 0.07, 0, -0.065, -0.065, STEEL), box(0.008, 0.04, 0.005, 0, -0.045, -0.1, STEEL));
  b.push(side([[-0.13, 0.08], [-0.2, 0.07], [-0.388, 0.04], [-0.388, -0.062], [-0.3, -0.05], [-0.2, -0.018], [-0.13, -0.014]], 0.032, POLY)); // fixed stock
  b.push(box(0.034, 0.12, 0.014, 0, -0.01, 0.388, RUBBER), box(0.026, 0.03, 0.1, 0, 0.065, 0.3, POLY)); // butt pad, cheek rest
  b.push(box(0.003, 0.03, 0.05, 0.0175, 0.065, -0.03, BLUED, 0.5), box(0.004, 0.012, 0.016, 0.018, 0.02, 0.02, EDGE)); // port cover, selector
  // Scope: tube, bells, turrets, rings, glass
  const zc = -0.13, y = 0.162;
  b.push(tube(0.0155, zc + 0.14, zc - 0.13, 0, y, BLUED, 24)); b.push(tube(0.027, zc - 0.1, zc - 0.205, 0, y, BLUED, 24, false, 0.0185)); b.push(tube(0.0285, zc - 0.195, zc - 0.215, 0, y, EDGE, 24));
  b.push(tube(0.0235, zc + 0.14, zc + 0.185, 0, y, BLUED, 24, false, 0.0155)); b.push(tube(0.0245, zc + 0.18, zc + 0.19, 0, y, EDGE, 24));
  b.push(tube(0.018, zc + 0.04, zc + 0.01, 0, y, EDGE, 24), tube(0.018, zc - 0.045, zc - 0.075, 0, y, EDGE, 24)); // magnification ring
  b.push(box(0.016, 0.014, 0.016, 0, y + 0.0275, zc - 0.01, EDGE), tube(0.0075, zc, zc, 0, y, EDGE, 12)); // elevation turret
  b.push(box(0.016, 0.014, 0.016, 0.0275, y, zc - 0.01, EDGE));
  for (const dz of [-0.075, 0.08]) { b.push(box(0.024, 0.026, 0.024, 0, y - 0.03, zc + dz, STEEL)); b.push(box(0.03, 0.01, 0.03, 0, 0.1, zc + dz, RAIL)); }
  const lens = [tint(new THREE.CylinderGeometry(0.025, 0.025, 0.002, 24).rotateX(Math.PI / 2).translate(0, y, zc - 0.217), GLASS), tint(new THREE.CylinderGeometry(0.0125, 0.0125, 0.002, 24).rotateX(Math.PI / 2).translate(0, y, zc + 0.187), GLASS)];
  const mag = join([side([[0.012, -0.03], [0.085, -0.03], [0.092, -0.15], [0.026, -0.158]], 0.03, BLUED), box(0.032, 0.01, 0.08, 0, -0.03, -0.05, POLY)]);
  const slide = join([box(0.014, 0.012, 0.05, 0, 0, 0.04, EDGE), box(0.034, 0.012, 0.016, 0.014, 0, 0.065, EDGE), box(0.01, 0.01, 0.01, 0.034, 0, 0.065, EDGE)]); // charging handle: the lever you turn
  return [{ geo: join(b), part: '' }, ...lens.map((geo) => ({ geo: join([geo]), part: '' as const, lens: true })), { geo: slide, part: 'slide', at: [0, 0.088, 0] }, { geo: mag, part: 'mag' }];
}

// ---------------------------------------------------------------- launcher: shoulder tube with optic, grip and a loaded round
function launcher(): Made[] {
  const b: THREE.BufferGeometry[] = [];
  b.push(tube(0.032, 0.42, -0.5, 0, 0.085, 0x39402f, 24)); // tube, olive drab
  b.push(tube(0.04, 0.4, 0.55, 0, 0.085, BLUED, 24, false, 0.052)); b.push(tube(0.054, 0.545, 0.554, 0, 0.085, EDGE, 24, true)); // flared rear
  b.push(tube(0.04, -0.46, -0.505, 0, 0.085, BLUED, 24, false, 0.034));
  for (const z of [0.2, -0.2, -0.4]) b.push(tube(0.0345, z, z - 0.016, 0, 0.085, STEEL, 24));
  b.push(side([[0.0, 0.05], [-0.1, 0.05], [-0.15, -0.0], [-0.14, -0.07], [-0.02, -0.07]], 0.05, STEEL)); // firing mechanism
  b.push(side([[0.0, -0.06], [-0.04, -0.06], [-0.07, -0.168], [-0.02, -0.175], [0.015, -0.12]], 0.03, POLY, 0, 0.002)); // grip
  b.push(box(0.008, 0.005, 0.07, 0, -0.085, -0.04, STEEL), box(0.008, 0.04, 0.005, 0, -0.065, -0.075, STEEL));
  b.push(side([[0.2, 0.0], [0.28, 0.0], [0.3, -0.12], [0.22, -0.125]], 0.03, POLY)); // front grip
  b.push(box(0.07, 0.06, 0.16, 0, 0.0, 0.3, POLY)); b.push(tube(0.042, 0.3, 0.34, 0, 0.085, RUBBER, 20, true)); // shoulder rest
  b.push(box(0.1, 0.16, 0.016, 0, 0.03, 0.548, RUBBER, 0.7));
  // Optic: a tube at the side, on its own bracket
  const x = -0.03, y = 0.172, zc = -0.14;
  b.push(tube(0.017, zc + 0.14, zc - 0.1, x, y, BLUED, 20), tube(0.025, zc - 0.07, zc - 0.13, x, y, BLUED, 20, false, 0.018), tube(0.0265, zc - 0.128, zc - 0.14, x, y, EDGE, 20), tube(0.022, zc + 0.14, zc + 0.19, x, y, BLUED, 20, false, 0.0175));
  b.push(box(0.012, 0.07, 0.04, x / 2, y - 0.04, zc - 0.02, STEEL), box(0.032, 0.012, 0.05, x / 2, 0.118, zc - 0.02, STEEL));
  const lens = [tint(new THREE.CylinderGeometry(0.0235, 0.0235, 0.002, 20).rotateX(Math.PI / 2).translate(x, y, zc - 0.138), GLASS), tint(new THREE.CylinderGeometry(0.014, 0.014, 0.002, 20).rotateX(Math.PI / 2).translate(x, y, zc + 0.19), GLASS)];
  // The round: ogive warhead, motor, tail fins. Slides out of the tube front. Local origin sits at the tube mouth.
  const nose = tint(new THREE.LatheGeometry([[0.0, 0.375], [0.012, 0.36], [0.026, 0.33], [0.038, 0.29], [0.045, 0.24], [0.047, 0.19], [0.036, 0.19], [0.036, 0.0]].map(([r, f]) => new THREE.Vector2(r, f)), 24).rotateX(-Math.PI / 2), 0x4b5236);
  const motor = tint(new THREE.CylinderGeometry(0.019, 0.019, 0.3, 14).rotateX(Math.PI / 2).translate(0, 0, 0.15), 0x2a2c2e), band = tint(new THREE.CylinderGeometry(0.0475, 0.0475, 0.012, 24).rotateX(Math.PI / 2).translate(0, 0, -0.088), 0xc9a227), tip = tint(new THREE.SphereGeometry(0.012, 10, 8).translate(0, 0, -0.372), 0x7a7d80);
  const fins = [0, 1, 2, 3].map((i) => tint(new THREE.BoxGeometry(0.004, 0.05, 0.06).translate(0, 0.036, 0.17).rotateZ(i * Math.PI / 2), 0x2a2c2e));
  const rocket = join([nose, motor, band, tip, ...fins]);
  return [{ geo: join(b), part: '' }, ...lens.map((geo) => ({ geo: join([geo]), part: '' as const, lens: true })), { geo: rocket, part: 'mag', at: [0, 0.085, -0.5] }];
}

export const gunModel = (node: string): Made[] => node === 'rifle' ? rifle() : node === 'shotgun' ? shotgun() : node === 'sniper' ? sniper() : launcher();

// ---------------------------------------------------------------- grenades
/** A fragmentation grenade: ribbed oval body, fuse, lever, pull ring. About 9 cm tall; origin at the middle of the body. */
export function fragGrenade(): THREE.BufferGeometry {
  const prof: THREE.Vector2[] = []; for (let i = 0; i <= 28; i++) { const t = i / 28, a = (t - 0.5) * Math.PI; prof.push(new THREE.Vector2(Math.max(0.0001, Math.cos(a * 0.96) * 0.031 * (1 + 0.04 * Math.cos(a * 2))), -0.014 + Math.sin(a) * 0.037)); }
  const lat = new THREE.LatheGeometry(prof, 36), p = lat.attributes.position as THREE.BufferAttribute, c = new Float32Array(p.count * 3), base = new THREE.Color(0x4d5636), dark = new THREE.Color(0x1c2012);
  for (let i = 0; i < p.count; i++) { // grooves: eight around, five down. Pressed inward and darker
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), ang = Math.atan2(z, x), up = (y + 0.051) / 0.074;
    const gv = Math.pow(Math.abs(Math.cos(ang * 6)), 14), gh = Math.pow(Math.abs(Math.cos(up * Math.PI * 3.5 + 0.2)), 10), g = Math.min(1, gv + gh) * (up > 0.04 && up < 0.97 ? 1 : 0), k = 1 - 0.13 * g;
    p.setXYZ(i, x * k, y, z * k); const col = base.clone().lerp(dark, g * 0.92).multiplyScalar(0.92 + 0.12 * Math.cos(ang - 0.6)); c.set([col.r, col.g, col.b], i * 3);
  }
  lat.setAttribute('color', new THREE.BufferAttribute(c, 3)); lat.deleteAttribute('uv'); lat.computeVertexNormals();
  const body = lat.toNonIndexed(); body.computeVertexNormals(); const out: THREE.BufferGeometry[] = [body];
  out.push(tint(new THREE.CylinderGeometry(0.0125, 0.0155, 0.03, 16).translate(0, 0.043, 0), 0x6f7478), tint(new THREE.CylinderGeometry(0.0165, 0.0165, 0.006, 16).translate(0, 0.0275, 0), 0x2b2e24)); // fuse and collar
  out.push(tint(new THREE.CylinderGeometry(0.0072, 0.0072, 0.01, 10).translate(0, 0.061, 0), 0x6f7478));
  // The lever: a flat strap from the top, curving over the body
  const lv = new THREE.Shape(); lv.moveTo(0, 0); lv.lineTo(0.004, 0.0); lv.lineTo(0.004, -0.075); lv.lineTo(0.0, -0.075); lv.closePath();
  const strap = new THREE.ExtrudeGeometry(lv, { depth: 0.011, bevelEnabled: false }); strap.translate(-0.002, 0, -0.0055);
  const l1 = tint(strap.clone().translate(0.034, 0.05, 0), 0x767c80); out.push(l1);
  out.push(tint(new THREE.BoxGeometry(0.036, 0.007, 0.015).translate(0.0185, 0.0535, 0), 0x767c80), tint(new THREE.BoxGeometry(0.012, 0.012, 0.016).translate(-0.01, 0.0545, 0), 0x767c80));
  return mergeGeometries(out.map((g) => { const n = g.index ? g.toNonIndexed() : g; const o = new THREE.BufferGeometry(); o.setAttribute('position', n.attributes.position); o.setAttribute('normal', n.attributes.normal); o.setAttribute('color', n.attributes.color); return o; }))!;
}
/** A smoke canister: ribbed cylinder, grey with a coloured band, a fuse and a lever. */
export function smokeGrenade(): THREE.BufferGeometry {
  const parts = [
    tint(new THREE.CylinderGeometry(0.0295, 0.0295, 0.108, 24).translate(0, -0.0, 0), 0x535a49), tint(new THREE.CylinderGeometry(0.0305, 0.0305, 0.014, 24).translate(0, 0.036, 0), 0xc9a227), tint(new THREE.CylinderGeometry(0.0305, 0.0305, 0.006, 24).translate(0, -0.052, 0), 0x3e4143),
    tint(new THREE.CylinderGeometry(0.026, 0.0295, 0.016, 24).translate(0, 0.062, 0), 0x56595b), tint(new THREE.CylinderGeometry(0.0095, 0.0115, 0.018, 12).translate(0, 0.078, 0), 0x6f7478),
    tint(new THREE.BoxGeometry(0.007, 0.092, 0.015).translate(0.034, 0.03, 0), 0x767c80), tint(new THREE.BoxGeometry(0.034, 0.007, 0.015).translate(0.0175, 0.082, 0), 0x767c80)
  ];
  for (let i = 0; i < 5; i++) parts.push(tint(new THREE.CylinderGeometry(0.0299, 0.0299, 0.0035, 24).translate(0, -0.03 + i * 0.012, 0), 0x3d4337));
  return mergeGeometries(parts.map((g) => { const n = g.index ? g.toNonIndexed() : g; const o = new THREE.BufferGeometry(); o.setAttribute('position', n.attributes.position); o.setAttribute('normal', n.attributes.normal); o.setAttribute('color', n.attributes.color); return o; }))!;
}
/** The pull ring on its own, so it can be thrown away. */
export const pullRing = () => tint(new THREE.TorusGeometry(0.012, 0.0014, 6, 20), 0xbfc3c6);
export { TAN };
