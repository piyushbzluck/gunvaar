// Player simulation. The client runs it for instant response, the server runs it as the truth.
import { CEILING, HALF, groundHeight, ladderAt, overlap, rayBox, rayWorld, type MapId } from './map.ts';

export const DT = 1 / 60;
export const MATCH_SECONDS = 300;
/** Seconds everyone stands still before the match begins. */
export const COUNTDOWN = 5;
export const RESPAWN_SECONDS = 2;
export const MAX_PLAYERS = 8;
/** Metres per second. */
export const SPEED = { walk: 6.6, sprint: 9.8, aim: 4.2, crouch: 3.8, sneak: 2.8, prone: 1.7 };
/** Standing, crouched, lying: eye height and the room the body needs. */
export const EYES = [1.66, 1.1, 0.42], TALL = [1.8, 1.25, 0.62];
/** How far sideways the head goes when leaning out of cover. */
export const LEAN = 0.42;

export const B = { FIRE: 1, JUMP: 2, SPRINT: 4, ADS: 8, RELOAD: 16, NADE: 32, TPP: 64, CROUCH: 128, PRONE: 256, LEANL: 512, LEANR: 1024, SMOKE: 2048, SEMI: 4096 } as const;

export interface Weapon {
  name: string; mag: number; interval: number; reload: number; auto: boolean; pellets: number;
  dmg: number; head: number; spread: number; adsSpread: number; range: number; falloff: number; recoil: number; zoom: number;
}
export const WEAPONS: Weapon[] = [
  { name: 'AR-7 Rifle', mag: 30, interval: 0.1, reload: 1.6, auto: true, pellets: 1, dmg: 22, head: 2, spread: 0.022, adsSpread: 0.005, range: 180, falloff: 60, recoil: 0.0048, zoom: 50 },
  { name: 'Breaker Shotgun', mag: 6, interval: 0.8, reload: 2.0, auto: false, pellets: 9, dmg: 13, head: 1.5, spread: 0.06, adsSpread: 0.045, range: 60, falloff: 10, recoil: 0.024, zoom: 58 },
  { name: 'LR-50 Sniper', mag: 5, interval: 1.3, reload: 2.4, auto: false, pellets: 1, dmg: 85, head: 2.5, spread: 0.06, adsSpread: 0, range: 250, falloff: 200, recoil: 0.04, zoom: 15 },
  // No reload: everyone gets the same two rockets per life
  { name: 'Hammer Rocket', mag: 0, interval: 0.9, reload: 0, auto: false, pellets: 1, dmg: 0, head: 1, spread: 0.004, adsSpread: 0, range: 250, falloff: 250, recoil: 0.05, zoom: 55 },
];
export const ROCKET = { w: 3, count: 2, speed: 48, radius: 6, dmg: 130 };
export const NADE_KILL = 4; // weapon number used for grenades in kill events
export const BARREL_KILL = 5; // and for a barrel or gas bottle that blew up
export const NADE = { fuse: 2.4, radius: 7, dmg: 115, speed: 19, count: 3, gravity: 16 };
/** Smoke grenades: seconds until they open, size and lifetime of the cloud. */
export const SMOKE = { fuse: 1.7, radius: 4.6, count: 2, grow: 1.6, life: 15, fade: 3 };
/** A throw in seconds: pull the pin (held here while the button is down), let go of it, hands back on the gun. */
export const THROW = { ready: 0.42, release: 0.56, done: 1.02 };

export interface Input { seq: number; b: number; mx: number; mz: number; yaw: number; pitch: number; w: number; vt: number }

export interface Sim {
  x: number; y: number; z: number; vx: number; vy: number; vz: number; yaw: number; pitch: number;
  /** st: 0 standing, 1 crouched, 2 lying. h: eye height now. lean: -1 left to 1 right. climb: on a ladder. lock: jump must be let go first. */
  ground: number; lock: number; ads: number; st: number; h: number; lean: number; climb: number;
  w: number; ammo: number[]; cd: number; rl: number; trig: number; tpp: number;
  /** th: seconds into a throw, 0 when not throwing. kind: 0 grenade, 1 smoke. */
  nades: number; smokes: number; th: number; kind: number;
}
export const newSim = (x = 0, y = 0, z = 0): Sim => ({
  x, y, z, vx: 0, vy: 0, vz: 0, yaw: Math.atan2(x, z), pitch: 0,
  ground: 1, lock: 0, ads: 0, st: 0, h: EYES[0], lean: 0, climb: 0,
  w: 0, ammo: WEAPONS.map((w, i) => (i === ROCKET.w ? ROCKET.count : w.mag)), cd: 0, rl: 0, trig: 0, tpp: 0, nades: NADE.count, smokes: SMOKE.count, th: 0, kind: 0,
});

// Compact wire form: fixed field order, rounded
const KEYS = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'yaw', 'pitch', 'ground', 'lock', 'ads', 'st', 'h', 'lean', 'climb', 'w', 'cd', 'rl', 'trig', 'tpp', 'nades', 'smokes', 'th', 'kind'] as const;
export const packSim = (s: Sim): number[] => [...KEYS.map((k) => Math.round(s[k] * 1e5) / 1e5), ...s.ammo];
export function unpackSim(a: number[]): Sim {
  const s = newSim();
  KEYS.forEach((k, i) => { s[k] = a[i]; });
  s.ammo = a.slice(KEYS.length);
  return s;
}

const R = 0.35, STEP = 0.5;
const hits = (x: number, y: number, z: number, st: number) => overlap(x - R, y, z - R, x + R, y + TALL[st], z + R);

function slide(s: Sim, dx: number, dz: number) {
  const nx = Math.max(-HALF, Math.min(HALF, s.x + dx)), nz = Math.max(-HALF, Math.min(HALF, s.z + dz));
  const b = hits(nx, s.y, nz, s.st);
  if (!b) { s.x = nx; s.z = nz; return true; }
  if (hits(s.x, s.y, s.z, s.st)) { s.x = nx; s.z = nz; return true; } // already wedged: let the player walk out
  // Low ledge: step onto it
  if (s.ground && b.y1 - s.y <= STEP && !hits(nx, b.y1 + 0.001, nz, s.st)) { s.x = nx; s.z = nz; s.y = b.y1 + 0.001; return true; }
  return false;
}

export type Action = 'fire' | 'nade' | 'pin' | 'reload' | 'dry' | null;

/** Advance one player by one fixed tick. Returns what the weapon did this tick. */
export function step(s: Sim, i: Input): Action {
  s.tpp = i.b & B.TPP ? 1 : 0;
  s.yaw = i.yaw; s.pitch = Math.max(-1.45, Math.min(1.45, i.pitch));
  const sinY = Math.sin(s.yaw), cosY = Math.cos(s.yaw);
  let mx = i.mx, mz = i.mz;
  const m = Math.hypot(mx, mz);
  if (m > 1) { mx /= m; mz /= m; }

  // Stand, crouch or lie down. Getting up needs room overhead, lying down needs the ground.
  const want = i.b & B.PRONE ? 2 : i.b & B.CROUCH ? 1 : 0;
  if (want > s.st ? want === 1 || s.ground : want < s.st && !hits(s.x, s.y + 0.01, s.z, want)) s.st = want;
  else if (want === 0 && s.st === 2 && !hits(s.x, s.y + 0.01, s.z, 1)) s.st = 1;
  s.h += Math.max(-4 * DT, Math.min(4 * DT, EYES[s.st] - s.h));

  const ads = !!(i.b & B.ADS) && s.rl <= 0 && !s.th;
  s.ads = ads ? Math.min(1, s.ads + DT * 6) : Math.max(0, s.ads - DT * 14);
  const sprint = !!(i.b & B.SPRINT) && mz > 0.3 && !ads && !(i.b & B.FIRE) && !s.st;
  const lean = sprint || s.st === 2 ? 0 : (i.b & B.LEANR ? 1 : 0) - (i.b & B.LEANL ? 1 : 0);
  s.lean += Math.max(-6 * DT, Math.min(6 * DT, lean - s.lean));
  const speed = s.st === 2 ? SPEED.prone : s.st === 1 ? (ads ? SPEED.sneak : SPEED.crouch) : ads ? SPEED.aim : sprint ? SPEED.sprint : SPEED.walk;
  // mz is forward, mx is right
  let tx = (-sinY * mz + cosY * mx) * speed, tz = (-cosY * mz - sinY * mx) * speed;

  // Ladders: push towards one to climb, away from it to come down, jump to let go
  const jump = !!(i.b & B.JUMP), l = s.climb < 0 || s.st === 2 ? null : ladderAt(s.x, s.y, s.z);
  if (!jump) s.lock = 0;
  s.climb = s.climb < 0 ? Math.min(0, s.climb + DT) : 0;
  let vy = 0;
  if (l) {
    const into = tx * l.dx + tz * l.dz;
    if (into > 0.5 || !s.ground) {
      if (jump && !s.lock) { s.climb = -0.4; s.lock = 1; s.vx = -l.dx * 4; s.vz = -l.dz * 4; s.vy = 3; }
      else {
        s.climb = 1; vy = into > 0.5 ? (s.y < l.y1 + 0.08 ? 3.4 : 0) : into < -0.5 ? -3.4 : 0;
        const keep = into < 0 ? into : 0, side = tx * -l.dz + tz * l.dx; // no drifting away, and only a little sideways
        tx = l.dx * (into - keep) * 0.6 - l.dz * side * 0.3; tz = l.dz * (into - keep) * 0.6 + l.dx * side * 0.3;
      }
    }
  }
  const k = Math.min(1, (s.ground || s.climb > 0 ? 14 : 5) * DT);
  s.vx += (tx - s.vx) * k; s.vz += (tz - s.vz) * k;

  if (s.ground && jump && !s.lock && !s.climb) { s.lock = 1; if (!s.st) { s.vy = 7; s.ground = 0; } }
  s.vy = s.climb > 0 ? vy : Math.max(-28, s.vy - 18 * DT);

  if (!slide(s, s.vx * DT, 0)) s.vx = 0;
  if (!slide(s, 0, s.vz * DT)) s.vz = 0;

  const was = s.ground;
  let ny = s.y + s.vy * DT;
  s.ground = 0;
  const b = hits(s.x, ny, s.z, s.st);
  if (b) {
    if (s.vy <= 0) { s.ground = 1; ny = b.y1 <= s.y + 0.01 ? b.y1 + 0.0001 : s.y; }
    else ny = s.y;
    s.vy = 0;
  } else if (was && s.vy <= 0 && s.climb <= 0) {
    // Walking down stairs: stay on the treads instead of hopping from one to the next
    const d = hits(s.x, s.y - 0.4, s.z, s.st);
    if (d && d.y1 <= s.y + 0.01 && d.y1 > s.y - 0.4 && !hits(s.x, d.y1 + 0.001, s.z, s.st)) { ny = d.y1 + 0.0001; s.vy = 0; s.ground = 1; }
  }
  const g = groundHeight(s.x, s.z);
  if (ny <= g || (was && s.vy <= 0 && s.climb <= 0 && ny - g < 0.3 && !b)) { ny = g; s.vy = 0; s.ground = 1; }
  if (ny > CEILING) { ny = CEILING; s.vy = Math.min(0, s.vy); }
  s.y = ny;

  // Weapon
  s.cd = Math.max(0, s.cd - DT);
  const can = (n: number) => !!WEAPONS[n] && (WEAPONS[n].reload > 0 || s.ammo[n] > 0);
  if (i.w !== s.w && can(i.w)) { s.w = i.w; s.rl = 0; s.cd = 0.25; if (s.th <= THROW.ready) s.th = 0; }
  const toss = i.b & (B.NADE | B.SMOKE);
  if (s.th > 0) {
    // Pin out: the arm stays back for as long as the button is held
    const was = s.th, held = s.kind ? i.b & B.SMOKE : i.b & B.NADE;
    s.th = held && was <= THROW.ready ? Math.min(THROW.ready, was + DT) : was + DT;
    s.trig = i.b & B.FIRE ? 1 : 0;
    if (s.th >= THROW.done) { s.th = 0; s.cd = Math.max(s.cd, 0.05); }
    if (was < THROW.release && s.th >= THROW.release) { if (s.kind) s.smokes--; else s.nades--; return 'nade'; }
    return null;
  }
  if (toss && s.climb <= 0 && (i.b & B.NADE ? s.nades : s.smokes) > 0) { s.kind = i.b & B.NADE ? 0 : 1; s.th = DT; s.rl = 0; return 'pin'; }
  if (!can(s.w) && s.cd <= 1e-4) { s.w = 0; s.cd = 0.25; } // last rocket fired: back to the rifle
  const w = WEAPONS[s.w];
  if (s.rl > 0) { s.rl -= DT; if (s.rl <= 0) { s.rl = 0; s.ammo[s.w] = w.mag; } }
  const fire = !!(i.b & B.FIRE), fresh = fire && !s.trig;
  s.trig = fire ? 1 : 0;
  if ((i.b & B.RELOAD) && w.reload > 0 && s.rl <= 0 && s.ammo[s.w] < w.mag) { s.rl = w.reload; return 'reload'; }
  if (fire && ((w.auto && !(i.b & B.SEMI)) || fresh) && s.cd <= 1e-4 && s.rl <= 0) {
    if (s.ammo[s.w] > 0) { s.ammo[s.w]--; s.cd = w.interval; return 'fire'; }
    if (w.reload > 0) { s.rl = w.reload; return 'dry'; }
  }
  return null;
}

export type V3 = [number, number, number];
export const forward = (yaw: number, pitch: number): V3 => {
  const c = Math.cos(pitch);
  return [-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c];
};

/** Where the eyes are, leaning included. A wall at the shoulder stops the lean. */
export function eye(s: { x: number; y: number; z: number; yaw: number; h: number; lean: number }): V3 {
  const py = s.y + s.h, l = Math.abs(s.lean) * LEAN;
  if (l < 0.005) return [s.x, py, s.z];
  const k = Math.sign(s.lean), rx = Math.cos(s.yaw) * k, rz = -Math.sin(s.yaw) * k, out = Math.max(0, Math.min(l, rayWorld(s.x, py, s.z, rx, 0, rz, l + 0.2) - 0.2));
  return [s.x + rx * out, py - out * 0.14, s.z + rz * out];
}

export interface Body { x: number; y: number; z: number; yaw: number; st: number; lean: number }
/** right offset per unit of lean, half width, y0, y1, forward from, forward to. The head comes first. */
const PARTS = [
  [[LEAN, 0.15, 1.5, 1.86, -0.17, 0.17], [0.24, 0.3, 1, 1.5, -0.24, 0.24], [0, 0.28, 0, 1, -0.26, 0.26]],
  [[LEAN, 0.15, 0.96, 1.32, -0.13, 0.21], [0.24, 0.3, 0.5, 0.96, -0.28, 0.26], [0, 0.3, 0, 0.5, -0.4, 0.4]],
  [[0, 0.16, 0.16, 0.56, -0.2, 0.2], [0, 0.3, 0, 0.4, -0.9, -0.1], [0, 0.26, 0, 0.3, -1.7, -0.9]],
];
/** Distance along a ray to a player's body, or Infinity. */
export function rayBody(o: V3, d: V3, b: Body): { t: number; head: boolean } {
  const c = Math.cos(b.yaw), n = Math.sin(b.yaw), x = o[0] - b.x, z = o[2] - b.z, y = o[1] - b.y;
  const r = x * c - z * n, f = -x * n - z * c, dr = d[0] * c - d[2] * n, df = -d[0] * n - d[2] * c;
  let t = Infinity, head = false;
  PARTS[b.st].forEach(([k, w, y0, y1, f0, f1], i) => { const a = rayBox(r, y, f, dr, d[1], df, k * b.lean - w, y0, f0, k * b.lean + w, y1, f1); if (a < t) { t = a; head = i === 0; } });
  return { t, head };
}

/** Through the eyes, or over the shoulder when tpp is set. Shared, so the server aims from exactly what the player saw. */
export function camera(s: { x: number; y: number; z: number; yaw: number; pitch: number; ads: number; tpp: number; h: number; lean: number }): { p: V3; d: V3; back: number } {
  const d = forward(s.yaw, s.pitch), e0 = eye(s), py = e0[1] + (EYES[0] - s.h) * 0.3;
  if (!s.tpp) return { p: e0, d, back: 0 };
  const rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw), e = s.ads * s.ads * (3 - 2 * s.ads);
  // Leaning left looks over the left shoulder
  let side = (0.58 - 0.08 * e) * Math.max(-1, Math.min(1, 1 + 2 * s.lean)); const k = Math.sign(side) || 1;
  side = k * Math.max(0, Math.min(Math.abs(side), rayWorld(e0[0], py, e0[2], rx * k, 0, rz * k, Math.abs(side) + 0.25) - 0.25));
  const x = e0[0] + rx * side, z = e0[2] + rz * side, y = py + 0.08;
  const want = 2.7 - 1.5 * e;
  const back = Math.max(0.1, Math.min(want, rayWorld(x, y, z, -d[0], -d[1], -d[2], want + 0.25) - 0.25));
  return { p: [x - d[0] * back, y - d[1] * back, z - d[2] * back], d, back };
}

const hash = (n: number) => { n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d); n = Math.imul(n ^ (n >>> 12), 0x297a2d39); return ((n ^ (n >>> 15)) >>> 0) / 4294967296; };

/** Start point and pellet directions for a shot. aimDist finds how far the crosshair ray travels. */
export function shot(s: Sim, seq: number, aimDist: (o: V3, d: V3, max: number) => number): { o: V3; dirs: V3[] } {
  const w = WEAPONS[s.w], c = camera(s);
  const from: V3 = [c.p[0] + c.d[0] * c.back, c.p[1] + c.d[1] * c.back, c.p[2] + c.d[2] * c.back];
  const t = Math.max(1.5, aimDist(from, c.d, w.range));
  const o: V3 = s.tpp ? eye(s) : [...c.p];
  const ax = from[0] + c.d[0] * t - o[0], ay = from[1] + c.d[1] * t - o[1], az = from[2] + c.d[2] * t - o[2];
  const l = Math.hypot(ax, ay, az), dir: V3 = [ax / l, ay / l, az / l];
  let spread = w.spread + (w.adsSpread - w.spread) * s.ads;
  if (!s.ground) spread += 0.012;
  if (Math.hypot(s.vx, s.vz) > 2) spread += 0.006 * (1 - s.ads * 0.6);
  spread *= [1, 0.8, 0.6][s.st];
  if (s.w === 2 && s.ads > 0.95) spread = 0;
  const dirs: V3[] = [];
  for (let p = 0; p < w.pellets; p++) {
    const a = hash(seq * 31 + p * 7 + 1) * 6.2832, r = Math.sqrt(hash(seq * 17 + p * 13 + 5)) * spread;
    const rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
    const ux = -rz * dir[1], uy = rz * dir[0] - rx * dir[2], uz = rx * dir[1]; // up = right x forward
    const h = Math.cos(a) * r, v = Math.sin(a) * r;
    const x = dir[0] + rx * h + ux * v, y = dir[1] + uy * v, z = dir[2] + rz * h + uz * v, n = Math.hypot(x, y, z);
    dirs.push([x / n, y / n, z / n]);
  }
  return { o, dirs };
}

export interface Nade { x: number; y: number; z: number; vx: number; vy: number; vz: number; fuse: number }
export function throwNade(s: Sim): Nade {
  const d = forward(s.yaw, s.pitch);
  return { x: s.x, y: s.y + s.h, z: s.z, vx: d[0] * NADE.speed + s.vx * 0.5, vy: d[1] * NADE.speed + 4, vz: d[2] * NADE.speed + s.vz * 0.5, fuse: s.kind ? SMOKE.fuse : NADE.fuse };
}
export function stepNade(n: Nade) {
  n.fuse -= DT; n.vy -= NADE.gravity * DT;
  const r = 0.1, hit = (x: number, y: number, z: number) => overlap(x - r, y - r, z - r, x + r, y + r, z + r);
  if (hit(n.x + n.vx * DT, n.y, n.z)) n.vx *= -0.4; else n.x += n.vx * DT;
  if (hit(n.x, n.y, n.z + n.vz * DT)) n.vz *= -0.4; else n.z += n.vz * DT;
  const g = groundHeight(n.x, n.z) + r;
  if (hit(n.x, n.y + n.vy * DT, n.z) || n.y + n.vy * DT < g) {
    n.vy = Math.abs(n.vy) < 1.5 ? 0 : -n.vy * 0.4; n.vx *= 0.8; n.vz *= 0.8; if (n.y < g) n.y = g;
  } else n.y += n.vy * DT;
}

/** A cloud of smoke: where, and how long ago it opened. */
export interface Cloud { id: number; x: number; y: number; z: number; age: number }
export const cloudSize = (age: number) => SMOKE.radius * Math.min(1, 0.25 + age / SMOKE.grow) * Math.min(1, Math.max(0, (SMOKE.life - age) / SMOKE.fade + 0.35));
/** Nobody sees through a cloud: true when the line from a to b passes through enough of one. */
export function smoked(list: Cloud[], a: V3, b: V3): boolean {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l = Math.hypot(dx, dy, dz) || 1;
  for (const c of list) {
    const r = cloudSize(c.age) * 0.9, ox = c.x - a[0], oy = c.y + 1 - a[1], oz = c.z - a[2], t = (ox * dx + oy * dy + oz * dz) / l, d2 = ox * ox + oy * oy + oz * oz - t * t; if (d2 > r * r) continue;
    const h = Math.sqrt(r * r - d2); if (Math.min(l, t + h) - Math.max(0, t - h) > 1.6) return true;
  }
  return false;
}

// --- Messages ------------------------------------------------------------
export const LEVELS = ['easy', 'medium', 'hard'] as const;
export type BotLevel = (typeof LEVELS)[number];
export interface RoomInfo { code: string; owner: number; phase: Phase; players: RoomPlayer[]; map: MapId; level: BotLevel; solo: boolean }
export interface RoomPlayer { id: number; name: string; color: number; bot: boolean }
export type Row = { id: number; name: string; kills: number; deaths: number };
/** id, x, y, z, yaw, pitch, flags(1 alive, 2 climbing, 4 ground, 8 ads, 16 reloading, 32 just spawned, 64 crouched, 128 lying, 256 leaning left, 512 leaning right, 1024 pin out, 2048 throwing, 4096 it is smoke), weapon, hp, kills, deaths */
export type PlayerSnap = [number, number, number, number, number, number, number, number, number, number, number];
/** id, x, y, z, kind (0 grenade, 1 rocket, 2 smoke), who threw it */
export type NadeSnap = [number, number, number, number, number, number];
export type GameEvent =
  | { e: 'shot'; id: number; w: number; o: V3; to: V3[]; hit: number[] }
  | { e: 'hurt'; id: number; by: number; dmg: number; hp: number; head: boolean; from: V3 }
  | { e: 'kill'; id: number; by: number; w: number; head: boolean }
  | { e: 'boom'; p: V3; big: boolean; prop?: number }
  | { e: 'prop'; i: number; hp: number }
  | { e: 'smash'; i: number }
  | { e: 'smoke'; p: V3 };
export type ServerMsg =
  | { t: 'joined'; id: number; code: string }
  | ({ t: 'room' } & RoomInfo)
  | { t: 'error'; msg: string }
  | { t: 'start'; now: number }
  | { t: 'snap'; now: number; left: number; wait: number; ack: number; me: number[] | null; respawn: number; ps: PlayerSnap[]; ns: NadeSnap[]; sm: Cloud[]; ev: GameEvent[] }
  | { t: 'end'; rows: Row[] }
  | { t: 'pong'; c: number };
export type Phase = 'lobby' | 'play' | 'end';
export const rank = (rows: Row[]) => rows.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.id - b.id);
