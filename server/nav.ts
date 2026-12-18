// Path finding for bots. Every half metre of every floor, staircase and roof that a person could stand on is a node.
import { HALF, groundHeight, nearby, overlap, spawns, type MapId } from '../shared/map.ts';
import type { V3 } from '../shared/sim.ts';

const C = 0.5, UP = 0.66, DOWN = 1.1;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

class Nav {
  private n: number; private half = HALF; private first: Int32Array;
  private x: Float32Array; private y: Float32Array; private z: Float32Array; private links: Int32Array; // eight per node, -1 for none
  private cost: Float32Array; private from: Int32Array; private mark: Uint32Array; private done: Uint32Array; private run = 0;
  private hk: Int32Array; private hf: Float32Array;

  constructor() {
    const n = this.n = Math.floor((HALF * 2) / C), xs: number[] = [], ys: number[] = [], zs: number[] = [], cell: number[] = [], R = 0.34; this.first = new Int32Array(n * n + 1);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = (i + 0.5) * C - HALF, z = (j + 0.5) * C - HALF, g = groundHeight(x, z), tops = [g];
      for (const b of nearby(x, z, R)) if (b.x0 < x + R && b.x1 > x - R && b.z0 < z + R && b.z1 > z - R && b.y1 > g && b.y1 < g + 14 && !tops.some((t) => Math.abs(t - b.y1) < 0.02)) tops.push(b.y1);
      this.first[i * n + j] = ys.length;
      // Solid footing only: the middle of the body has to be over the floor too, not just an edge
      for (const y of tops) if ((y === g || overlap(x - 0.12, y - 0.4, z - 0.12, x + 0.12, y, z + 0.12)) && !overlap(x - R, y + 0.2, z - R, x + R, y + 1.8, z + R)) { xs.push(x); ys.push(y); zs.push(z); cell.push(i * n + j); }
    }
    const k = this.first[n * n] = ys.length;
    this.x = Float32Array.from(xs); this.y = Float32Array.from(ys); this.z = Float32Array.from(zs);
    this.cost = new Float32Array(k); this.from = new Int32Array(k); this.mark = new Uint32Array(k); this.done = new Uint32Array(k); this.hk = new Int32Array(k * 8 + 8); this.hf = new Float32Array(k * 8 + 8);
    const to = (a: number, i: number, j: number) => {
      if (i >= 0 && j >= 0 && i < n && j < n) for (let q = this.first[i * n + j]; q < this.first[i * n + j + 1]; q++) { const d = ys[q] - ys[a]; if (d < UP && d > -DOWN) return q; }
      return -1;
    };
    this.links = new Int32Array(k * 8);
    for (let a = 0; a < k; a++) {
      const i = Math.floor(cell[a] / n), j = cell[a] % n;
      DIRS.forEach(([di, dj], d) => { this.links[a * 8 + d] = di && dj && (to(a, i + di, j) < 0 || to(a, i, j + dj) < 0) ? -1 : to(a, i + di, j + dj); }); // no cutting corners
    }
    this.main = new Uint8Array(k).fill(1); this.flood();
  }
  /** Marks every point that can be reached from a spawn point and led back from: a search for anything else would visit the whole arena. */
  private main: Uint8Array;
  private flood() {
    const k = this.x.length, back: number[][] = Array.from({ length: k }, () => []); for (let a = 0; a < k; a++) for (let d = 0; d < 8; d++) { const q = this.links[a * 8 + d]; if (q >= 0) back[q].push(a); }
    const run = (next: (a: number) => Iterable<number>) => { const on = new Uint8Array(k), todo = [this.near([spawns[0].x, spawns[0].y, spawns[0].z])]; on[todo[0]] = 1; while (todo.length) for (const q of next(todo.pop()!)) if (q >= 0 && !on[q]) { on[q] = 1; todo.push(q); } return on; };
    const there = run((a) => this.links.subarray(a * 8, a * 8 + 8)), home = run((a) => back[a]); this.main = there.map((v, i) => v & home[i]);
  }
  private near(p: V3): number {
    const i0 = Math.floor((p[0] + this.half) / C), j0 = Math.floor((p[2] + this.half) / C); let best = -1, bd = 99;
    for (let i = Math.max(0, i0 - 3); i <= Math.min(this.n - 1, i0 + 3); i++) for (let j = Math.max(0, j0 - 3); j <= Math.min(this.n - 1, j0 + 3); j++)
      for (let k = this.first[i * this.n + j]; k < this.first[i * this.n + j + 1]; k++) { if (!this.main[k]) continue; const d = Math.hypot(this.x[k] - p[0], this.z[k] - p[2]) + Math.abs(this.y[k] - p[1]) * 2; if (d < bd) { bd = d; best = k; } }
    return best;
  }

  /** Points to walk through, ending at the goal or as close to it as one can get. */
  path(a: V3, b: V3): V3[] {
    const s = this.near(a), e = this.near(b); if (s < 0) return [];
    const { x, y, z, cost, from, mark, done, hk, hf, links } = this, run = ++this.run, gx = e < 0 ? b[0] : x[e], gy = e < 0 ? b[1] : y[e], gz = e < 0 ? b[2] : z[e]; let len = 0;
    const push = (f: number, k: number) => { let i = len++; while (i) { const p = (i - 1) >> 1; if (hf[p] <= f) break; hf[i] = hf[p]; hk[i] = hk[p]; i = p; } hf[i] = f; hk[i] = k; };
    const pop = () => { const top = hk[0], f = hf[--len], k = hk[len]; let i = 0; for (;;) { let c = i * 2 + 1; if (c >= len) break; if (c + 1 < len && hf[c + 1] < hf[c]) c++; if (hf[c] >= f) break; hf[i] = hf[c]; hk[i] = hk[c]; i = c; } hf[i] = f; hk[i] = k; return top; };
    const left = (k: number) => Math.sqrt((x[k] - gx) ** 2 + (z[k] - gz) ** 2) + Math.abs(y[k] - gy) * 1.5;
    cost[s] = 0; from[s] = -1; mark[s] = run; push(left(s) * 1.4, s);
    let best = s, bl = left(s), budget = 32000;
    while (len && budget-- > 0) {
      const k = pop(); if (k === e) { best = k; break; } if (done[k] === run) continue; done[k] = run;
      const l = left(k); if (l < bl) { bl = l; best = k; }
      for (let d = 0; d < 8; d++) {
        const q = links[k * 8 + d]; if (q < 0 || done[q] === run) continue;
        const c = Math.fround(cost[k] + (d > 3 ? 0.707 : 0.5) + Math.abs(y[q] - y[k]) * 0.5);
        if (mark[q] === run && cost[q] <= c) continue;
        mark[q] = run; cost[q] = c; from[q] = k; if (len < hk.length) push(c + left(q) * 1.4, q);
      }
    }
    const out: V3[] = []; for (let k = best; k >= 0; k = from[k]) out.push([x[k], y[k], z[k]]);
    return out.reverse();
  }
}

const built = new Map<MapId, Nav>();
/** Call after useMap(id). The first call on a map takes a moment. */
export function nav(id: MapId): Nav { let n = built.get(id); if (!n) built.set(id, n = new Nav()); return n; }
