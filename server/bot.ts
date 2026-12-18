import { rayWorld, spawns } from '../shared/map.ts';
import { nav } from './nav.ts';
import { B, ROCKET, camera, eye, smoked, type BotLevel, type Input, type V3 } from '../shared/sim.ts';
import type { Player, Room } from './room.ts';

export const BOT_NAMES = ['Tiger', 'Viper', 'Rocky', 'Bijli', 'Ghost', 'Toofan', 'Shera', 'Blaze'];

/** react: ticks before shooting. wob: lasting and opening aim error. duty: share of time on the trigger. gang: bots allowed on one person at once. */
export const SKILL: Record<BotLevel, { react: number; wob: [number, number]; turn: number; duty: number; damage: number; gang: number; hunt: number; rockets: boolean }> = {
  easy: { react: 62, wob: [0.05, 0.13], turn: 0.07, duty: 0.28, damage: 0.45, gang: 1, hunt: 0.25, rockets: false },
  medium: { react: 38, wob: [0.03, 0.1], turn: 0.11, duty: 0.45, damage: 0.7, gang: 2, hunt: 0.6, rockets: false },
  hard: { react: 24, wob: [0.018, 0.07], turn: 0.16, duty: 0.62, damage: 1, gang: 9, hunt: 1, rockets: true },
};

export interface Brain {
  seen: number; target: number; roam: number;     // ticks the target has been visible, target id, spawn point it strolls to
  gx: number; gy: number; gz: number;             // where it is heading
  stuck: number; detour: number; side: number; seq: number;
  path: V3[]; at: number; plan: number; high: number; // way there, next point on it, tick to think again, aim height on the target
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));

/** Bots press the same buttons as people and obey the same physics. They only aim through what they can see. */
export function think(p: Player & { brain: Brain }, room: Room, t: number): Input {
  const b = p.brain, skill = SKILL[room.level], s = p.sim, k = ++b.seq, phase = t / 1000 + p.id * 7;
  const dist = (x: number, z: number) => Math.hypot(x - s.x, z - s.z);
  const enemies = [...room.players.values()].filter((q) => q !== p && q.alive);

  if ((k + p.id) % 9 === 0) {
    const from = eye(s), sees = (q: Player, p: V3) => { const d: V3 = [p[0] - from[0], p[1] - from[1], p[2] - from[2]], l = Math.hypot(...d) || 1; return l < 75 && !smoked(room.clouds, from, p) && rayWorld(...from, d[0] / l, d[1] / l, d[2] / l, l) >= l - 0.3; };
    const visible = enemies.filter((q) => {
      // On easier levels the bots do not all pile onto the same person
      if (q.ws && q.id !== b.target && [...room.players.values()].filter((o) => o.brain?.target === q.id).length >= skill.gang) return false;
      return sees(q, [q.sim.x, q.sim.y + q.sim.h * 0.65, q.sim.z]) || sees(q, eye(q.sim));
    }).sort((x, y) => dist(x.sim.x, x.sim.z) - dist(y.sim.x, y.sim.z));
    const keep = visible.find((q) => q.id === b.target) ?? visible[0];
    if (!keep) { b.target = 0; b.seen = 0; } else if (keep.id !== b.target) { b.target = keep.id; b.seen = 0; }
    // Only a head in view: aim there
    if (keep) b.high = sees(keep, [keep.sim.x, keep.sim.y + keep.sim.h * 0.65, keep.sim.z]) ? 0.65 : 1;

    const prey = keep ?? ((p.id * 0.37 + Math.floor(t / 15000) * 0.61) % 1 < skill.hunt ? [...enemies].sort((x, y) => dist(x.sim.x, x.sim.z) - dist(y.sim.x, y.sim.z))[0] : undefined);
    let g: V3;
    if (prey) g = [prey.sim.x, prey.sim.y, prey.sim.z];
    else { let r = spawns[b.roam % spawns.length]; if (dist(r.x, r.z) < 5 || Math.random() < 0.004) { b.roam = Math.floor(Math.random() * spawns.length); r = spawns[b.roam]; } g = [r.x, r.y, r.z]; }
    [b.gx, b.gy, b.gz] = g;
  }
  // Plan a way there now and then, one bot per tick
  if (k >= b.plan && room.planned !== room.tick) { room.planned = room.tick; b.plan = k + 70 + (p.id % 5) * 8; b.path = nav(room.map).path([s.x, s.y, s.z], [b.gx, b.gy, b.gz]); b.at = 1; }

  const foe = enemies.find((q) => q.id === b.target);
  let dx = b.gx - s.x, dz = b.gz - s.z, bits = 0, yaw = p.yaw, pitch = p.pitch, w = 0;
  const direct = foe && dist(foe.sim.x, foe.sim.z) < 22 && Math.abs(foe.sim.y - s.y) < 1.5;
  if (!direct) {
    while (b.at < b.path.length && dist(b.path[b.at][0], b.path[b.at][2]) < 0.55) b.at++;
    const n = b.path[Math.min(b.at + 1, b.path.length - 1)]; if (n && b.at < b.path.length) { dx = n[0] - s.x; dz = n[2] - s.z; } else if (b.path.length) dx = dz = 0;
  }
  const gl = Math.hypot(dx, dz) || 1; dx /= gl; dz /= gl;

  if (foe) {
    b.seen++;
    const d = Math.hypot(dist(foe.sim.x, foe.sim.z), foe.sim.y - s.y);
    // Aim starts loose and settles the longer the target stays in view
    const wob = skill.wob[0] + skill.wob[1] * Math.exp(-b.seen / 70);
    const c = camera(s), h = b.high === 1 ? eye(foe.sim) : [foe.sim.x, foe.sim.y + foe.sim.h * b.high, foe.sim.z], ex = h[0] - c.p[0], ey = h[1] - c.p[1], ez = h[2] - c.p[2];
    const wantYaw = Math.atan2(-ex, -ez) + Math.sin(phase * 2.3) * wob, wantPitch = Math.atan2(ey, Math.hypot(ex, ez)) + Math.cos(phase * 1.9) * wob * 0.7;
    const off = wrap(wantYaw - yaw);
    yaw += clamp(off * skill.turn, 0.1); pitch += clamp((wantPitch - pitch) * skill.turn, 0.08);
    w = skill.rockets && s.ammo[ROCKET.w] > 0 && d > 12 && b.seen > 90 ? ROCKET.w : d < 9 ? 1 : 0;
    if (d > 20) bits |= B.ADS;
    if (b.seen > skill.react && Math.abs(off) < 0.1 && (k + p.id * 13) % 80 < 80 * skill.duty && (w === 0 || k % 2)) bits |= B.FIRE;
    if (b.seen > 60 && s.nades > 0 && d > 10 && d < 24 && Math.random() < 0.004 * skill.damage) { bits |= B.NADE; pitch += 0.12; }
    // Hurt and in the open: hide behind smoke
    if (p.hp < 40 && s.smokes > 0 && d > 9 && Math.random() < 0.012 * skill.damage) { bits |= B.SMOKE; pitch -= 0.1; }
    if (Math.random() < 0.006) b.side = -b.side;
    // Steady long shots are taken from a crouch
    if (d > 18 && b.seen > 30 && Math.sin(phase * 0.7) > 0.2) bits |= B.CROUCH;
    if (direct && p.hp >= 45) { // circle the target at a comfortable range
      const push = d > 20 ? 1 : d < 8 ? -0.7 : 0.15, fx = dx, fz = dz;
      dx = fx * push - fz * b.side; dz = fz * push + fx * b.side;
    }
  } else {
    yaw += clamp(wrap(Math.atan2(-dx, -dz) - yaw) * 0.14, 0.1); pitch *= 0.9;
    bits |= B.SPRINT;
    if (s.ammo[0] < 15) bits |= B.RELOAD;
  }

  // Blocked by something: hop, and sidestep if that fails too
  b.stuck = Math.hypot(dx, dz) > 0.1 && Math.hypot(s.vx, s.vz) < 1.4 ? b.stuck + 1 : Math.max(0, b.stuck - 2);
  if (b.stuck > 14 && b.stuck % 12 === 0) { bits |= B.JUMP; bits &= ~B.CROUCH; if (b.stuck > 40) { b.detour = 30; b.side = Math.random() < 0.5 ? 1 : -1; b.stuck = 0; b.plan = 0; } }
  if (b.detour > 0) { b.detour--; const fx = dx; dx = -dz * b.side; dz = fx * b.side; }

  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  return { seq: k, b: bits, mx: dx * cos - dz * sin, mz: -dx * sin - dz * cos, yaw, pitch, w, vt: t };
}
