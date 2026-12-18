// Ambient light is baked into the vertices when an arena loads: corners, rooms and the foot of walls go darker.
// That gives depth for free at run time, also on weak graphics chips.
import * as THREE from 'three';
import { groundHeight, lamps, nearby, rayBox, rayWorld, type Box, type Lamp, type Mat } from '../../shared/map.ts';

const RAYS = Array.from({ length: 16 }, (_, i) => { const u = (i + 0.5) / 16, r = Math.sqrt(u), a = i * 2.39996; return [Math.cos(a) * r, Math.sin(a) * r, Math.sqrt(1 - u)]; });
const REACH = 7;

/** How much open sky and space a point sees, 0 to 1. */
export function openness(x: number, y: number, z: number, nx: number, ny: number, nz: number, near: Iterable<Box>, terrain = true): number {
  // Any two axes across the normal
  const tx = Math.abs(ny) > 0.9 ? 1 : nz, tz = Math.abs(ny) > 0.9 ? 0 : -nx, l = Math.hypot(tx, tz), ax = tx / l, az = tz / l;
  const bx = ny * az, by = nz * ax - nx * az, bz = -ny * ax;
  const ox = x + nx * 0.04, oy = y + ny * 0.04, oz = z + nz * 0.04;
  let sum = 0;
  for (const [u, v, w] of RAYS) {
    const dx = ax * u + bx * v + nx * w, dy = by * v + ny * w, dz = az * u + bz * v + nz * w;
    let t = REACH;
    for (const b of near) { const h = rayBox(ox, oy, oz, dx, dy, dz, b.x0, b.y0, b.z0, b.x1, b.y1, b.z1); if (h < t) t = h; }
    if (terrain && dy < -0.05) { const g = (oy - groundHeight(ox + dx * 2, oz + dz * 2)) / -dy; if (g < t) t = Math.max(0.4, g); }
    sum += Math.sqrt(t / REACH);
  }
  return sum / RAYS.length;
}

/** Something solid straight above, however high: no snow lies there and less sky light reaches it. */
export function covered(x: number, y: number, z: number, near: Iterable<Box>): boolean {
  for (const b of near) if (b.y0 > y + 0.3 && x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return true;
  return false;
}

const COL = new Map<number, THREE.Color>(), tone = (c: number) => COL.get(c) ?? COL.set(c, new THREE.Color(c)).get(c)!;
/** Light from the lamps at a point. Without a normal: for something that stands there, seen from all sides. */
export function lampAt(list: Lamp[], x: number, y: number, z: number, n: readonly number[] | null, to: THREE.Color): THREE.Color {
  to.setRGB(0, 0, 0);
  for (const l of list) {
    const dx = l.x - x, dy = l.y - y, dz = l.z - z, d2 = dx * dx + dy * dy + dz * dz; if (d2 > l.r * l.r) continue;
    const d = Math.sqrt(d2) || 0.01, f = 1 - d / l.r, face = n ? Math.max(0, 0.15 + 0.85 * (dx * n[0] + dy * n[1] + dz * n[2]) / d) : 0.6; if (!face) continue;
    const ox = x + (n ? n[0] : 0) * 0.06, oy = y + (n ? n[1] : 0) * 0.06, oz = z + (n ? n[2] : 0) * 0.06;
    const k = l.p * f * f * face * 5.5 * (rayWorld(ox, oy, oz, dx / d, dy / d, dz / d, d) >= d - 0.15 ? 1 : 0.12), c = tone(l.c); to.r += c.r * k; to.g += c.g * k; to.b += c.b * k;
  }
  return to;
}
export const lampsNear = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => lamps.filter((l) => l.x > x0 - l.r && l.x < x1 + l.r && l.y > y0 - l.r && l.y < y1 + l.r && l.z > z0 - l.r && l.z < z1 + l.r);

/** One mesh worth of boxes, cut into a grid so the baked light can vary across a wall. */
export function boxGeometry(list: Box[], scale: number, step: number, baked: boolean): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], ao: number[] = [], lit: number[] = [], idx: number[] = [], c = new THREE.Color(), q = new THREE.Color(), most = lamps.length ? 26 : 14;
  for (const b of list) {
    c.setHex(b.tint);
    const lo = [b.x0, b.y0, b.z0], hi = [b.x1, b.y1, b.z1];
    const around = [...nearby((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2, Math.max(b.x1 - b.x0, b.z1 - b.z0) / 2 + 4)].filter((o) => o.mat !== 'none');
    const bulbs = lampsNear(b.x0, b.y0, b.z0, b.x1, b.y1, b.z1);
    for (let axis = 0; axis < 3; axis++) for (const side of [1, -1]) {
      if (axis === 1 && side < 0 && b.y0 < groundHeight((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2) + 0.05) continue; // buried
      const u = axis === 0 ? 2 : 0, v = axis === 1 ? 2 : 1, n = [0, 0, 0]; n[axis] = side;
      const lu = hi[u] - lo[u], lv = hi[v] - lo[v], nu = baked ? Math.min(most, Math.max(1, Math.round(lu / step))) : 1, nv = baked ? Math.min(10, Math.max(1, Math.round(lv / step))) : 1;
      const first = pos.length / 3, flip = (axis === 0 ? -side : axis === 1 ? -side : side) > 0;
      for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
        const p = [0, 0, 0]; p[axis] = side > 0 ? hi[axis] : lo[axis]; p[u] = lo[u] + lu * i / nu; p[v] = lo[v] + lv * j / nv;
        pos.push(p[0], p[1], p[2]); nor.push(n[0], n[1], n[2]); col.push(c.r, c.g, c.b);
        uv.push((axis === 0 ? p[2] * -side : p[0] * (axis === 2 ? side : 1)) / scale, (axis === 1 ? -p[2] : p[1]) / scale);
        // Sample slightly inside the edge, otherwise the neighbouring wall swallows the point
        const e = [p[0], p[1], p[2]], m = Math.min(0.14, lu / 3), k = Math.min(0.14, lv / 3);
        e[u] = Math.max(lo[u] + m, Math.min(hi[u] - m, e[u])); e[v] = Math.max(lo[v] + k, Math.min(hi[v] - k, e[v]));
        const open = Math.max(axis === 1 && side < 0 ? 0.55 : 0.2, openness(e[0], e[1], e[2], n[0], n[1], n[2], around, b.y0 < 6));
        if (lamps.length) { lampAt(bulbs, e[0], e[1], e[2], n, q); lit.push(q.r, q.g, q.b); }
        ao.push(axis === 1 && side > 0 && covered(e[0], e[1], e[2], around) ? Math.min(0.6, open) : open);
      }
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
        const a = first + j * (nu + 1) + i, d = a + nu + 1;
        if (flip) idx.push(a, a + 1, d + 1, a, d + 1, d); else idx.push(a, d + 1, a + 1, a, d, d + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aAO', new THREE.Float32BufferAttribute(ao, 1)); g.setIndex(idx); if (lamps.length) g.setAttribute('aLamp', new THREE.Float32BufferAttribute(lit, 3));
  return g;
}

export const METRES: Record<Mat, number> = { concrete: 3, brick: 2.2, metal: 2.6, wood: 1.6, container: 2.6, floor: 3, plaster: 4, worn: 4, sheet: 2.4, tiles: 1.6, cloth: 2, asphalt: 3, stone: 2.6, facade: 14, thatch: 2, glow: 1, none: 1 };
