import { WebSocket } from 'ws';
import { BREAKABLE, EXPLOSIVE, groundHeight, isMap, overlap, props, rayProps, rayWorld, setBroken, spawns, useMap, type MapId } from '../shared/map.ts';
import {
  B, COUNTDOWN, DT, LEVELS, MATCH_SECONDS, MAX_PLAYERS, NADE, BARREL_KILL, NADE_KILL, ROCKET, RESPAWN_SECONDS, SMOKE, THROW, WEAPONS, newSim, packSim, rank, shot, step, stepNade, throwNade, rayBody, TALL, type Body,
  type BotLevel, type Cloud, type GameEvent, type NadeSnap, type Input, type Nade, type Phase, type PlayerSnap, type Row, type ServerMsg, type Sim, type V3,
} from '../shared/sim.ts';

import { BOT_NAMES, SKILL, think, type Brain } from './bot.ts';

const COLORS = [0xe5533d, 0x3d8be5, 0x59b34a, 0xe5b93d, 0xa35be0, 0x35bdb2, 0xe07bb0, 0xd9dde0];
const MATCH = Number(process.env.MATCH_SECONDS) || MATCH_SECONDS;
const HISTORY = 30;         // ticks kept for lag compensation (0.5 s)
const BURST = 15;           // inputs a player may catch up with in one tick
const MAX_REWIND = 350;     // ms
const SHIELD = 1.5;         // seconds of protection after a respawn

const KILL_HEAL = 30;       // a kill keeps you in the fight

export interface Player {
  brain: Brain | null;
  id: number; name: string; color: number; ws: WebSocket | null; sim: Sim;
  alive: boolean; hp: number; kills: number; deaths: number; respawn: number; shield: number; lastHurt: number;
  queue: Input[]; ack: number; budget: number; late: number; idle: number; yaw: number; pitch: number; b: number;
  past: (Body & { t: number; alive: boolean })[];
}

export const now = () => performance.now();

export class Room {
  /** Barrels and bottles: which are gone, how much each has taken, and the ones about to go off. */
  private gone = new Set<number>(); private damage = new Map<number, number>(); private fuses: { i: number; t: number; by: number }[] = [];
  players = new Map<number, Player>();
  owner = 0;
  phase: Phase = 'lobby'; /** when the countdown ends and play begins */ goAt = 0;
  private nextId = 1;
  private endsAt = 0;
  /** tick of the last bot path search */ planned = 0; tick = 0;
  private nades: { id: number; n: Nade; by: number; kind: number }[] = [];
  clouds: Cloud[] = [];
  private nadeId = 0;
  private events: GameEvent[] = [];

  map: MapId = 'desert';
  level: BotLevel = 'easy';

  constructor(public code: string, public solo = false) {}

  get humans() { return [...this.players.values()].filter((p) => p.ws).length; }
  get full() { return this.humans >= MAX_PLAYERS; }

  /** Between matches the owner picks the map and how good the bots are. */
  configure(by: number, m: { map?: unknown; level?: unknown }) {
    if (by !== this.owner || this.phase === 'play') return;
    if (isMap(m.map)) this.map = m.map;
    if (LEVELS.includes(m.level as BotLevel)) this.level = m.level as BotLevel;
    this.sendRoom();
  }

  /** The owner picks how many bots fill the room. */
  setBots(by: number, n: unknown) {
    if (by !== this.owner || this.phase === 'play' || typeof n !== 'number' || !Number.isInteger(n)) return;
    const want = Math.max(0, Math.min(MAX_PLAYERS - this.humans, n));
    const bots = [...this.players.values()].filter((p) => p.brain);
    for (const b of bots.slice(want)) this.players.delete(b.id);
    for (let k = bots.length; k < want; k++) this.add(null, BOT_NAMES.find((b) => ![...this.players.values()].some((p) => p.name === b)) ?? 'Bot');
    this.sendRoom();
  }

  join(ws: WebSocket, name: string): number {
    // Friends always get in: a bot gives up its place
    if (this.players.size >= MAX_PLAYERS) { const b = [...this.players.values()].findLast((p) => p.brain); if (b) this.players.delete(b.id); }
    const p = this.add(ws, name);
    this.owner ||= p.id;
    this.send(p, { t: 'joined', id: p.id, code: this.code });
    this.sendRoom();
    if (this.phase === 'play') { useMap(this.map); this.spawn(p); this.send(p, { t: 'start', now: now() }); }
    else if (this.phase === 'end') this.send(p, { t: 'end', rows: this.rows() });
    return p.id;
  }

  private add(ws: WebSocket | null, name: string): Player {
    const id = this.nextId++;
    const used = new Set([...this.players.values()].map((p) => p.color));
    const p: Player = {
      brain: ws ? null : { seen: 0, target: 0, gx: 0, gz: 0, gy: 0, stuck: 0, detour: 0, side: 1, seq: 0, roam: 0, path: [], at: 0, plan: 0, high: 0.65 },
      id, name, ws, color: COLORS.find((c) => !used.has(c)) ?? COLORS[0], sim: newSim(),
      alive: false, hp: 100, kills: 0, deaths: 0, respawn: 0, shield: 0, lastHurt: 0,
      queue: [], ack: 0, budget: 0, late: 0, idle: 0, yaw: 0, pitch: 0, b: 0, past: [],
    };
    this.players.set(id, p);
    return p;
  }

  leave(id: number) {
    this.players.delete(id);
    if (this.owner === id) this.owner = [...this.players.values()].find((p) => p.ws)?.id ?? 0;
    this.sendRoom();
  }

  start(by: number): string | null {
    if (by !== this.owner) return 'Only the room owner can start the match.';
    if (this.phase === 'play') return 'The match is already running.';
    if (this.players.size < 2) return 'Add a bot or wait for a friend to join.';
    useMap(this.map);
    this.phase = 'play';
    this.goAt = now() + Number(process.env.COUNTDOWN_SECONDS ?? COUNTDOWN) * 1000; this.endsAt = this.goAt + MATCH * 1000;
    this.nades = []; this.clouds = []; this.events = []; this.gone.clear(); this.damage.clear(); this.fuses = [];
    for (const p of this.players.values()) { p.kills = p.deaths = 0; p.alive = false; p.queue = []; p.ack = 0; p.past = []; if (p.brain) p.brain.seq = p.brain.plan = 0; }
    for (const p of this.players.values()) this.spawn(p);
    this.sendRoom();
    this.broadcast({ t: 'start', now: now() });
    return null;
  }

  input(id: number, list: unknown) {
    const p = this.players.get(id);
    if (!p || this.phase !== 'play' || !Array.isArray(list)) return;
    for (const a of list.slice(0, 20)) {
      if (!Array.isArray(a) || a.length !== 8 || !a.every((v) => typeof v === 'number' && Number.isFinite(v))) continue;
      const [seq, b, mx, mz, yaw, pitch, w, vt] = a as number[];
      const last = p.queue.at(-1)?.seq ?? p.ack;
      if (!Number.isInteger(seq) || seq <= last || !WEAPONS[w]) continue;
      p.queue.push({ seq, b: b | 0, mx, mz, yaw, pitch, w, vt });
    }
    if (p.queue.length > 45) p.queue.splice(0, p.queue.length - 45);
  }

  /** One 60 Hz simulation tick. */
  update() {
    if (this.phase !== 'play') return;
    useMap(this.map); // rooms take turns, and each may be on a different arena
    setBroken(this.gone); // and each has its own barrels
    const t = now();
    this.tick++;
    for (const p of this.players.values()) {
      if (!p.alive) {
        if ((p.respawn -= DT) <= 0) this.spawn(p);
        else { if (p.queue.length) { p.ack = p.queue.at(-1)!.seq; p.queue = []; } continue; }
      }
      if (t < this.goAt) { if (p.queue.length) { p.ack = p.queue.at(-1)!.seq; p.queue = []; } continue; } // standing still until the countdown ends
      p.shield = Math.max(0, p.shield - DT);
      if (p.brain) p.queue.push(think(p as Player & { brain: Brain }, this, t));
      if (p.hp < 100 && t - p.lastHurt > 4000) p.hp = Math.min(100, p.hp + 20 * DT);
      // One input per tick. Ticks without input are saved up, so a slow computer that sends late and in bursts catches up at once.
      p.budget = Math.min(BURST, p.budget + 1);
      if (p.queue.length) {
        p.idle = 0;
        while (p.queue.length && p.budget >= 1 && p.alive) { p.budget--; this.apply(p, p.queue.shift()!, t); }
        // Still behind: skip a held input now and then, or this player would stay behind for the rest of the match
        p.late = p.queue.length > 2 ? p.late + 1 : 0;
        if (p.late > 16 && p.queue[0].b === p.queue[1].b) { p.late = 12; p.ack = p.queue.shift()!.seq; }
      } else if (++p.idle > 15) { // silent client: keep gravity working on it
        p.budget--;
        this.apply(p, { seq: p.ack, b: p.b & (B.CROUCH | B.PRONE), mx: 0, mz: 0, yaw: p.yaw, pitch: p.pitch, w: p.sim.w, vt: t }, t);
      }
    }
    for (const g of this.nades) if (g.kind === 1) this.flyRocket(g); else stepNade(g.n);
    for (const g of this.nades.filter((g) => g.n.fuse <= 0)) { if (g.kind === 2) this.open(g.id, g.n); else this.explode(g.n, g.by, g.kind === 1); }
    this.nades = this.nades.filter((g) => g.n.fuse > 0);
    for (const f of this.fuses) f.t -= DT;
    for (const f of this.fuses.filter((f) => f.t <= 0)) this.burst(f.i, f.by);
    this.fuses = this.fuses.filter((f) => f.t > 0);
    for (const c of this.clouds) c.age += DT;
    if (this.clouds[0]?.age > SMOKE.life) this.clouds.shift();
    for (const p of this.players.values()) {
      p.past.push({ t, x: p.sim.x, y: p.sim.y, z: p.sim.z, yaw: p.sim.yaw, st: p.sim.st, lean: p.sim.lean, alive: p.alive });
      if (p.past.length > HISTORY) p.past.shift();
    }
    if (t >= this.endsAt) return this.finish();
    if (this.tick % 3 === 0) this.snapshot(t);
  }

  private apply(p: Player, i: Input, t: number) {
    const act = step(p.sim, i);
    p.ack = i.seq; p.yaw = p.sim.yaw; p.pitch = p.sim.pitch; p.b = i.b;
    if (act === 'nade') { p.shield = 0; this.nades.push({ id: ++this.nadeId, n: throwNade(p.sim), by: p.id, kind: p.sim.kind ? 2 : 0 }); }
    if (act === 'fire') { p.shield = 0; this.fire(p, i, t); }
  }

  /** Where a player was at the moment the shooter saw them. */
  private at(p: Player, t: number): Body | null {
    const h = p.past;
    for (let k = h.length - 1; k > 0; k--) if (h[k - 1].t <= t) {
      const a = h[k - 1], b = h[k];
      if (!a.alive || !b.alive) return null;
      const f = Math.min(1, (t - a.t) / Math.max(1, b.t - a.t));
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f, yaw: b.yaw, st: b.st, lean: b.lean };
    }
    return p.sim;
  }

  private fire(p: Player, i: Input, t: number) {
    const w = WEAPONS[p.sim.w];
    const vt = Math.max(t - MAX_REWIND, Math.min(t, i.vt));
    const targets: { q: Player; s: Body }[] = [];
    for (const q of this.players.values()) if (q !== p && q.alive) { const s = this.at(q, vt); if (s) targets.push({ q, s }); }
    const trace = (o: V3, d: V3, max: number) => {
      let best = rayWorld(...o, ...d, max), who: Player | null = null, head = false;
      for (const { q, s } of targets) {
        const m = rayBody(o, d, s);
        if (m.t < best) { best = m.t; who = q; head = m.head; }
      }
      const pr = who ? null : rayProps(...o, ...d, best + 0.002);
      return { t: best, who, head, prop: pr && pr.i >= 0 ? pr.i : -1 };
    };
    const s = shot(p.sim, i.seq, (o, d, max) => trace(o, d, max).t);
    if (p.sim.w === ROCKET.w) {
      const d = s.dirs[0], v = ROCKET.speed, o = s.o;
      this.nades.push({ id: ++this.nadeId, by: p.id, kind: 1, n: { x: o[0] + d[0] * 0.6, y: o[1] + d[1] * 0.6, z: o[2] + d[2] * 0.6, vx: d[0] * v, vy: d[1] * v, vz: d[2] * v, fuse: 4 } });
      this.events.push({ e: 'shot', id: p.id, w: ROCKET.w, o, to: [], hit: [] });
      return;
    }
    const to: V3[] = [], hit: number[] = [], bang = new Map<number, number>(), sum = new Map<Player, { dmg: number; head: boolean }>();
    for (const d of s.dirs) {
      const r = trace(s.o, d, w.range);
      to.push([0, 1, 2].map((k) => Math.round((s.o[k] + d[k] * r.t) * 100) / 100) as V3);
      hit.push(r.who ? r.who.id : r.prop >= 0 ? -2 : r.t < w.range ? 0 : -1);
      const fall = r.t <= w.falloff ? 1 : Math.max(0.3, 1 - (r.t - w.falloff) / (w.range - w.falloff));
      if (r.prop >= 0) bang.set(r.prop, (bang.get(r.prop) ?? 0) + w.dmg * fall);
      if (!r.who) continue;
      const e = sum.get(r.who) ?? { dmg: 0, head: false };
      e.dmg += w.dmg * (r.head ? w.head : 1) * fall; e.head ||= r.head;
      sum.set(r.who, e);
    }
    this.events.push({ e: 'shot', id: p.id, w: p.sim.w, o: s.o.map((v) => Math.round(v * 100) / 100) as V3, to, hit });
    for (const [i, d] of bang) this.strike(i, d, p.id);
    for (const [q, e] of sum) this.hurt(q, p, e.dmg, e.head, p.sim.w, [p.sim.x, p.sim.y, p.sim.z]);
  }

  private flyRocket(g: { n: Nade; by: number }) {
    const n = g.n;
    // Small steps, so a fast rocket cannot pass through a wall or a player
    for (let k = 0; k < 4 && n.fuse > 0; k++) {
      n.x += n.vx * DT / 4; n.y += n.vy * DT / 4; n.z += n.vz * DT / 4;
      const near = [...this.players.values()].some((q) => q.alive && q.id !== g.by && Math.abs(q.sim.x - n.x) < 0.6 && Math.abs(q.sim.z - n.z) < 0.6 && n.y > q.sim.y - 0.2 && n.y < q.sim.y + TALL[q.sim.st] + 0.2);
      if (near || n.y < groundHeight(n.x, n.z) + 0.05 || overlap(n.x - 0.06, n.y - 0.06, n.z - 0.06, n.x + 0.06, n.y + 0.06, n.z + 0.06)) {
        n.x -= n.vx * DT / 4; n.y -= n.vy * DT / 4; n.z -= n.vz * DT / 4; n.fuse = 0;
      }
    }
    n.fuse -= DT;
  }

  /** A smoke grenade opens where it lies. */
  private open(id: number, n: Nade) {
    this.clouds.push({ id, x: n.x, y: n.y, z: n.z, age: 0 }); if (this.clouds.length > 12) this.clouds.shift();
    this.events.push({ e: 'smoke', p: [n.x, n.y, n.z] });
  }

  private explode(n: Nade, by: number, rocket: boolean) {
    const { radius, dmg } = rocket ? ROCKET : NADE;
    this.blast([n.x, n.y + 0.15, n.z], radius, dmg, by, rocket ? ROCKET.w : NADE_KILL, rocket, rocket);
  }

  /** A blast: hurts and throws people, and sets off any barrel it reaches. */
  private blast(p: V3, radius: number, dmg: number, by: number, w: number, big: boolean, rocket: boolean, prop?: number) {
    this.events.push({ e: 'boom', p, big, prop });
    const owner = this.players.get(by);
    for (const q of this.players.values()) {
      if (!q.alive) continue;
      const d: V3 = [q.sim.x - p[0], q.sim.y + q.sim.h * 0.6 - p[1], q.sim.z - p[2]], l = Math.hypot(...d) || 0.01;
      if (l > radius || rayWorld(...p, d[0] / l, d[1] / l, d[2] / l, l) < l - 0.4) continue;
      // Explosions throw people around; your own rocket hurts less, so rocket jumps work
      const push = (1 - l / radius) * 15;
      q.sim.vx += d[0] / l * push; q.sim.vz += d[2] / l * push; q.sim.vy += Math.max(0.4, d[1] / l) * push; q.sim.ground = 0;
      const mine = rocket && q === owner ? 0.35 : 1;
      this.hurt(q, owner, dmg * (1 - l / radius * 0.8) * mine, false, w, p);
    }
    // Barrels nearby catch it too, a moment later, one after the other
    props.forEach((o, i) => {
      if (!o.box || this.gone.has(i) || i === prop) return;
      const l = Math.hypot(o.x - p[0], o.y + 0.4 - p[1], o.z - p[2]), k = EXPLOSIVE[o.kind]; if (l > radius) return;
      this.strike(i, k && o.kind !== 'car' ? k.hp * (1.2 - l / radius * 0.6) : dmg * (1.35 - l / radius * 0.9), by);
    });
  }

  /** A prop takes damage. Past its limit a barrel or car goes off after a short moment, and a crate falls apart at once. */
  private strike(i: number, dmg: number, by: number) {
    const o = props[i], hp = o && (EXPLOSIVE[o.kind]?.hp ?? BREAKABLE[o.kind]?.hp); if (!o || !hp || this.gone.has(i)) return;
    const left = (this.damage.get(i) ?? hp) - dmg; this.damage.set(i, left);
    this.events.push({ e: 'prop', i, hp: Math.max(0, Math.round(left / hp * 100) / 100) });
    if (left <= 0 && !this.fuses.some((f) => f.i === i)) this.fuses.push({ i, t: o.kind === 'car' ? 0.7 + Math.random() * 1.3 : EXPLOSIVE[o.kind] ? 0.12 + Math.random() * 0.3 : 0, by });
  }

  private burst(i: number, by: number) {
    const o = props[i]; if (!o || this.gone.has(i)) return;
    this.gone.add(i); setBroken(this.gone);
    const k = EXPLOSIVE[o.kind];
    if (!k) { this.events.push({ e: 'smash', i }); return; }
    this.blast([o.x, o.y + 0.5 * o.s, o.z], k.radius, k.dmg, by, BARREL_KILL, false, false, i);
  }

  private hurt(q: Player, by: Player | undefined, dmg: number, head: boolean, w: number, from: V3) {
    if (!q.alive || q.shield > 0) return;
    if (by?.brain && q.ws) dmg *= SKILL[this.level].damage;
    q.hp -= dmg; q.lastHurt = now();
    this.events.push({ e: 'hurt', id: q.id, by: by?.id ?? 0, dmg: Math.round(dmg), hp: Math.max(0, Math.round(q.hp)), head, from });
    if (q.hp > 0) return;
    q.alive = false; q.hp = 0; q.deaths++; q.respawn = RESPAWN_SECONDS; q.queue = [];
    if (by && by !== q) { by.kills++; if (by.alive) by.hp = Math.min(100, by.hp + KILL_HEAL); }
    this.events.push({ e: 'kill', id: q.id, by: by?.id ?? 0, w, head });
  }

  private spawn(p: Player) {
    // Close enough to be in a fight within seconds, far enough not to be shot on arrival
    const enemies = [...this.players.values()].filter((q) => q !== p && q.alive);
    const score = (s: (typeof spawns)[0]) => {
      if (!enemies.length) return Math.random() * 20 - Math.hypot(s.x, s.z);
      const d = Math.min(...enemies.map((q) => Math.hypot(q.sim.x - s.x, q.sim.z - s.z)));
      return -Math.abs(d - 30) - (d < 18 ? 40 : 0) + Math.random() * 12;
    };
    const s = spawns.map((s) => ({ s, v: score(s) })).sort((a, b) => b.v - a.v)[0].s;
    p.sim = newSim(s.x, s.y, s.z);
    p.alive = true; p.hp = 100; p.shield = SHIELD; p.respawn = 0; p.past = []; p.idle = 0; p.b = 0;
    p.yaw = p.sim.yaw; p.pitch = 0;
  }

  private snapshot(t: number) {
    const r = (v: number, k = 100) => Math.round(v * k) / k;
    const ps: PlayerSnap[] = [...this.players.values()].map((p) => [
      p.id, r(p.sim.x), r(p.sim.y), r(p.sim.z), r(p.yaw, 1000), r(p.pitch, 1000),
      (p.alive ? 1 : 0) | (p.sim.climb > 0 ? 2 : 0) | (p.sim.ground ? 4 : 0) | (p.b & B.ADS ? 8 : 0) | (p.sim.rl > 0 ? 16 : 0) | (p.shield > 0 ? 32 : 0) | p.sim.st << 6 | (p.sim.lean < -0.3 ? 256 : p.sim.lean > 0.3 ? 512 : 0) | (p.sim.th > 0 ? (p.sim.th <= THROW.ready + DT ? 1024 : 2048) | (p.sim.kind ? 4096 : 0) : 0),
      p.sim.w, Math.ceil(p.hp), p.kills, p.deaths]);
    const ns = this.nades.map((g) => [g.id, r(g.n.x), r(g.n.y), r(g.n.z), g.kind, g.by] as NadeSnap);
    const sm = this.clouds.map((c) => ({ id: c.id, x: r(c.x), y: r(c.y), z: r(c.z), age: r(c.age) }));
    for (const p of this.players.values())
      this.send(p, { t: 'snap', now: r(t, 10), left: Math.max(0, r((this.endsAt - t) / 1000, 10)), wait: Math.max(0, r((this.goAt - t) / 1000, 10)), ack: p.ack, me: p.alive ? packSim(p.sim) : null, respawn: r(Math.max(0, p.respawn), 10), ps, ns, sm, ev: this.events });
    this.events = [];
  }

  private finish() {
    this.snapshot(now());
    this.phase = 'end';
    this.broadcast({ t: 'end', rows: this.rows() });
    this.sendRoom();
  }

  /** Test hook: end the match on the next tick. */
  endNow() { this.endsAt = 0; }

  rows(): Row[] { return rank([...this.players.values()].map(({ id, name, kills, deaths }) => ({ id, name, kills, deaths }))); }

  private sendRoom() {
    this.broadcast({ t: 'room', code: this.code, owner: this.owner, phase: this.phase, map: this.map, level: this.level, solo: this.solo, players: [...this.players.values()].map(({ id, name, color, brain }) => ({ id, name, color, bot: !!brain })) });
  }
  private broadcast(m: ServerMsg) { const s = JSON.stringify(m); for (const p of this.players.values()) if (p.ws?.readyState === WebSocket.OPEN) p.ws.send(s); }
  private send(p: Player, m: ServerMsg) { if (p.ws?.readyState === WebSocket.OPEN) p.ws.send(JSON.stringify(m)); }
}
