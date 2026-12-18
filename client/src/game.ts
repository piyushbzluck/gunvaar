import * as THREE from 'three';
import { EXPLOSIVE, HALF, MAPS, PROP_SIZE, groundHeight, nearby, props, rayWorld, setBroken, trees, water, type Mat, type PropKind } from '../../shared/map.ts';
import {
  B, BARREL_KILL, DT, EYES, NADE_KILL, RESPAWN_SECONDS, ROCKET, SMOKE, THROW, WEAPONS, camera as rig, cloudSize, newSim, rank, rayBody, shot, smoked, step, stepNade, throwNade, unpackSim,
  type Cloud, type GameEvent, type Input, type Nade, type PlayerSnap, type RoomPlayer, type Row, type ServerMsg, type Sim, type V3,
} from '../../shared/sim.ts';
import * as sfx from './audio.ts';
import { paintOf } from './carmodel.ts';import { Fx, type Surface } from './fx.ts';
import { Controls, TOUCH, load, save } from './input.ts';
import { LOW, MIN, SOFTWARE, struggle } from './materials.ts';
import { SPENT, Soldier, Spring, ViewModel, gunIcons, makeNade, optic, type Pose } from './soldier.ts';
import { LOOKS, mapImage, type World } from './world.ts';
import { Post } from './post.ts';

type Snap = Extract<ServerMsg, { t: 'snap' }>;
const DELAY = 110, DELAY_MAX = 220; // ms that other players are shown in the past, so movement stays smooth; grows while the connection is uneven
const STREAK = ['', '', 'Double kill', 'Triple kill', 'Quad kill', 'Rampage'];
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const el = (tag: string, text = '', cls = '') => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
// Writing to the DOM forces layout, so only touch what changed
const seen = new Map<string, string>();
const SURFACE: Partial<Record<Mat, Surface>> = { concrete: 'rock', brick: 'rock', plaster: 'rock', worn: 'rock', stone: 'rock', tiles: 'rock', asphalt: 'rock', metal: 'metal', container: 'metal', sheet: 'metal', wood: 'wood', floor: 'wood', thatch: 'wood', facade: 'glass', cloth: 'cloth' };
const PROP_SURFACE: Partial<Record<PropKind, Surface>> = { car: 'metal', barrel_01: 'metal', propane_tank: 'metal', utility_box_02: 'metal', old_military_crate: 'wood', wooden_military_crate: 'wood', crate: 'wood', old_tyre: 'rubber', bag: 'cloth', dead_tree_trunk_02: 'wood', quiver_tree_02: 'wood', concrete_road_barrier_02: 'rock' };
const BOX_FLOOR: Partial<Record<Mat, sfx.Floor>> = { wood: 'wood', floor: 'wood', thatch: 'wood', cloth: 'grass', metal: 'metal', container: 'metal', sheet: 'metal' }; // everything else is hard
const put = (sel: string, kind: 'text' | string, v: string) => {
  const k = sel + kind; if (seen.get(k) === v) return; seen.set(k, v);
  const e = $(sel); if (kind === 'text') e.textContent = v; else if (kind[0] === '.') e.classList.toggle(kind.slice(1), v === '1'); else if (kind === 'hidden') e.hidden = v === '1'; else if (kind === 'data') e.dataset.v = v; else e.style.setProperty(kind, v);
};
/** What the resolution settled at last time, so the next match does not have to find out again. */
const RES = `jf-res-${MIN ? 0 : LOW ? 1 : 2}`;
const PM = new THREE.Matrix4(), BALL = new THREE.Sphere(), TAG = new THREE.Vector3(), RAY = new THREE.Vector3();
const V = (a: V3) => new THREE.Vector3(a[0], a[1], a[2]);
const lerpAngle = (a: number, b: number, f: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * f;

interface Other { soldier: Soldier; label: HTMLElement; pose: Pose; seen: boolean; dist: number }

export class Game {
  playing = false; me = 0; ping = 0;
  players = new Map<number, RoomPlayer>();
  sim: Sim = newSim();
  send: (m: unknown) => void = () => {};
  readonly cam = new THREE.PerspectiveCamera(70, 1, 0.08, 500);
  private prev: Sim = newSim(); private pending: Input[] = []; private outbox: Input[] = []; private seq = 0; private acc = 0;
  private err = new THREE.Vector3(); private lift = 0; private alive = false; private offset: number | null = null;
  private snaps: Snap[] = []; private news: Snap | null = null; private delay = DELAY; private want = DELAY; private others = new Map<number, Other>(); private mine: Soldier | null = null; private hands: ViewModel | null = null;
  private lobby = new Map<number, Soldier>();
  private nades = new Map<number, THREE.Object3D>(); private spare: THREE.Object3D[][] = [[], [], []]; private own: { n: Nade; m: THREE.Object3D; kind: number; acc: number; old: THREE.Vector3 }[] = []; private clouds: Cloud[] = []; private spent: { t: number; w: number }[] = []; private climbed = 0; private lastPitch = 0; private punch = 0; private calm = 9; private inMatch = 0; private fx: Fx; private map: HTMLCanvasElement | null = null; private px = 0; private py = 0; private heard = new Map<number, number>();
  private shake = 0; private frame = 0; private hitT = 0; private hurtT = 0; private hurtFrom: V3 = [0, 0, 0]; private killT = 0; private steps = 0; private deadBy = ''; private deadHow = ''; private deadIcon = ''; private deadColor = '#ff5a45'; private hpSeen = 100; private breathT = 0; private swayX = 0; private swayY = 0; private pings: HTMLElement[] = []; private fps = 60; private slow = 0; private ratio: number; private tried: { fps: number; ratio: number } | null = null; private settled = false; private full = 0; private respawn = 0;
  private life = 0; private multi = 0; private lastKill = 0;
  private sight = new THREE.Frustum(); private hudT = 0; private huds = 0; private marks: HTMLElement[] = [];
  private time = 0; private fov = 70; private boardKey = ''; private icons: string[]; onBoard: (rows: Row[]) => void = () => {};

  private post?: Post;
  constructor(private renderer: THREE.WebGLRenderer, private world: World, public controls: Controls) {
    this.fx = new Fx(world.scene);
    // Very low graphics: never more than about 1280 x 720 pixels
    this.ratio = Math.min(devicePixelRatio, TOUCH ? 1.5 : LOW ? 1 : 2, MIN ? Math.sqrt(0.92e6 / (innerWidth * innerHeight)) : 9); this.sharp = this.ratio;
    const was = Number(load(RES, '0')); if (was >= 0.35 && was < this.ratio) this.ratio = was;
    document.body.classList.toggle('lite', MIN); if (MIN) { const m = $<HTMLCanvasElement>('#minimap'); m.width = m.height = 200; }
    const size = () => { renderer.setPixelRatio(this.ratio); renderer.setSize(innerWidth, innerHeight, false); this.post?.resize(this.ratio); this.cam.aspect = innerWidth / innerHeight; this.cam.updateProjectionMatrix(); };
    if (!LOW && !SOFTWARE) { try { this.post = new Post(renderer, world.scene, this.cam); } catch (e) { console.warn('post effects off', e); } }
    addEventListener('resize', size); size();
    if (import.meta.env.DEV) Object.assign(window, { __Soldier: Soldier });
    this.icons = gunIcons(renderer); renderer.debug.checkShaderErrors = import.meta.env.DEV; // asking for errors makes the browser wait for the graphics driver
    $('#slots').append(...WEAPONS.map((w, i) => { const e = el('span'), k = el('kbd', String(i + 1)), m = el('img') as HTMLImageElement; m.src = this.icons[i]; m.alt = ''; e.append(k, m, el('em', w.name.split(' ')[0])); return e; }));
  }

  setPlayers(list: RoomPlayer[]) {
    this.players = new Map(list.map((p) => [p.id, p]));
    for (const [id, o] of this.others) if (!this.players.has(id)) { o.soldier.dispose(); o.label.remove(); this.others.delete(id); }
    this.layLobby();
  }
  /** Outside a match the squad stands in the selected arena. */
  private layLobby() {
    const squad = new Set(this.squad().map((p) => p.id));
    for (const [id, s] of this.lobby) if (this.playing || !squad.has(id)) { s.dispose(); this.lobby.delete(id); }
    if (!this.playing) for (const p of this.squad()) if (!this.lobby.has(p.id)) this.lobby.set(p.id, this.recruit(p.id));
  }

  private recruit(id: number) { const n = Math.abs(id); return new Soldier(this.world.scene, this.world.soldiers[n % 2], n, n % 2); }
  private squad(): { id: number; color: number }[] { return this.players.size ? [...this.players.values()] : [{ id: -1, color: 0xffc52e }]; }

  start() {
    this.warned = 99; $('#warn').className = ''; this.goAt = 0; this.cdShown = -1; this.cdDone = false; this.stop(); this.fx.clear(); this.gone.clear(); setBroken(this.gone); this.world.breakProps(this.gone); this.later = []; this.fps = 60; this.slow = 0; const look = LOOKS[this.world.map!]; this.map = mapImage(MIN ? 480 : 720, look); this.fx.smoke.tint.value.setHex(look.smoke ?? 0xc9cbcb).multiplyScalar(0.9); document.documentElement.style.setProperty('--smoke', hex(look.smoke ?? 0xc9cbcb)); this.inMatch = 0; this.climbed = this.punch = 0; this.spent = []; this.playing = true; this.boardKey = ''; this.life = this.multi = 0; this.lastKill = 0; $('#streak').className = ''; this.layLobby();
    this.mine = this.recruit(this.me);
    this.hands = new ViewModel(this.world.scene, this.world.soldiers[Math.abs(this.me) % 2]);
    $('#hud').hidden = false; $('#feed').replaceChildren(); $('#killnote').className = '';
    for (const p of this.players.values()) if (p.id !== this.me) this.meet(p.id, p.name);
    this.warm(); sfx.ambient(true);
    document.body.classList.add('playing');
  }
  private meet(id: number, name: string): Other {
    const label = el('div', name); label.style.display = 'none'; $('#labels').append(label);
    const o: Other = { soldier: this.recruit(id), label, seen: false, dist: 0, pose: { x: 0, y: -50, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, ground: true, st: 0, lean: 0, climb: false, ads: false, reload: false, alive: false, w: 0, toss: 0, kind: 0 } }; this.others.set(id, o); return o;
  }
  /** Draw everything the match can show once, into two pixels. The browser then prepares all shaders and textures now instead of in the middle of a fight. */
  private warm() {
    const r = this.renderer, scene = this.world.scene, was: [THREE.Object3D, boolean, boolean][] = [], samples = [0, 1, 2].map((k) => this.ball(k));
    this.fx.warm(true); scene.traverse((o) => { if ((o as THREE.Light).isLight) return; was.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; });
    r.setScissorTest(true); r.setScissor(0, 0, 2, 2); r.compile(scene, this.cam); r.render(scene, this.cam); r.setScissorTest(false);
    for (const [o, v, f] of was) { o.visible = v; o.frustumCulled = f; } this.fx.warm(false); samples.forEach((m, k) => this.drop(m, k));
  }
  stop() {
    sfx.ambient(false); this.playing = false; this.alive = false; this.pending = []; this.outbox = []; this.snaps = []; this.news = null; this.delay = this.want = DELAY; this.offset = null; this.acc = 0; this.hurtT = this.hitT = this.killT = 0;
    this.mine?.dispose(); this.mine = null; this.hands?.dispose(); this.hands = null;
    for (const o of this.others.values()) { o.soldier.dispose(); o.label.remove(); } this.others.clear();
    for (const m of this.nades.values()) this.world.scene.remove(m); this.nades.clear(); for (const o of this.own) this.world.scene.remove(o.m); this.own = []; this.clouds = []; this.fx.smoke.update(0, [], this.cam.position); this.fx.arc(null); this.spare = [[], [], []]; this.controls.scoped = false; put('#haze', 'opacity', '0');
    $('#hud').hidden = true; document.body.classList.remove('playing'); this.layLobby();
  }

  // --- Network ---
  onSnap(s: Snap) {
    if (!this.playing) return;
    const off = s.now - performance.now();
    this.offset = this.offset === null || off > this.offset ? off : this.offset + (off - this.offset) * 0.02;
    this.snaps.push(s); if (this.snaps.length > 30) this.snaps.shift();
    this.respawn = s.respawn; this.news = s; this.goAt = performance.now() + s.wait * 1000;
    for (const e of s.ev) this.event(e, s); this.wounds.clear();
    this.board(s);
  }
  /** Line my soldier up with the server. Once per frame at most: on a slow computer several messages wait for every frame. */
  private reconcile(s: Snap) {
    this.news = null;
    if (s.me) {
      const was = this.alive, ox = this.sim.x, oy = this.sim.y, oz = this.sim.z;
      this.pending = this.pending.filter((i) => i.seq > s.ack);
      const t = unpackSim(s.me);
      const rockets = t.ammo[ROCKET.w] > 0;
      if (!rockets && this.controls.weapon === 3) this.controls.weapon = 0;
      this.controls.rocket = rockets;
      for (const i of this.pending) step(t, i); // replay what the server has not seen yet
      this.sim = t;
      if (!was) { this.alive = true; this.prev = { ...t }; this.err.set(0, 0, 0); this.controls.yaw = t.yaw; this.controls.pitch = 0; this.controls.weapon = t.w; this.controls.stance = 0; this.lift = 0; }
      else {
        const dx = ox - t.x, dy = oy - t.y, dz = oz - t.z, d = Math.hypot(dx, dy, dz);
        this.prev.x -= dx; this.prev.y -= dy; this.prev.z -= dz;
        if (d < 3) this.err.add(new THREE.Vector3(dx, dy, dz)); else this.err.set(0, 0, 0);
      }
    } else { this.alive = false; this.pending = []; this.outbox = []; }
  }

  private ears(p: THREE.Vector3): [number, number] {
    const d = p.clone().sub(this.cam.position), l = d.length() || 1;
    return [l, Math.max(-0.8, Math.min(0.8, (d.x * Math.cos(this.controls.yaw) - d.z * Math.sin(this.controls.yaw)) / l))];
  }
  private name(id: number) { return this.players.get(id)?.name ?? 'Someone'; }

  private event(e: GameEvent, s: Snap) {
    if (e.e === 'shot' && e.id !== this.me) {
      const o = this.others.get(e.id), from = o ? o.soldier.muzzle.clone() : V(e.o);
      const aim = V(e.to[0] ?? e.o).sub(from); if (aim.lengthSq() < 0.01) aim.set(0, 0, -1); aim.normalize();
      o?.soldier.fired(e.w); this.fx.muzzle(from, aim, e.w); if (o && !MIN && e.w < 3 && o.dist < 18) this.fx.eject(from.clone().addScaledVector(aim, -0.6), o.pose.yaw, e.w, o.pose.y); sfx.gun(e.w, ...this.ears(from)); this.heard.set(e.id, performance.now());
      { const me = this.cam.position, rel = RAY.copy(me).sub(from), t = rel.dot(aim); if (this.alive && t > 4 && t < 160) { const side = rel.addScaledVector(aim, -t); if (side.length() < 2.2) sfx.whiz(Math.max(-1, Math.min(1, side.x * Math.cos(this.controls.yaw) - side.z * Math.sin(this.controls.yaw)))); } }
      e.to.forEach((p, i) => { const t = V(p); this.fx.tracer(from, t, e.w); if (e.hit[i] > 0) this.wound(e.hit[i], t, aim); else if (!e.hit[i] || e.hit[i] === -2) this.hitAt(t, from); });
    } else if (e.e === 'shot') {
      const o = V(e.o); e.to.forEach((p, i) => { if (e.hit[i] > 0) { const t = V(p); this.wound(e.hit[i], t, RAY.copy(t).sub(o).normalize()); } });
    } else if (e.e === 'hurt') {
      if (e.by === this.me && e.id !== this.me) { this.hitT = 0.25; $('#hitmark').className = e.head ? 'head' : ''; sfx.hitTick(e.head); }
      // The push comes from where the bullet or the blast came from
      const s = e.id === this.me ? this.mine : this.others.get(e.id)?.soldier, P = e.id === this.me ? this.sim : this.others.get(e.id)?.pose, w = this.wounds.get(e.id); this.wounds.delete(e.id);
      if (s && P) { const d = w ? w.d : new THREE.Vector3(P.x - e.from[0], 0, P.z - e.from[2]).normalize(); s.struck(d, w ? w.y : P.y + 1, e.dmg, e.head); }
      if (e.id === this.me) { const d = Math.atan2(e.from[0] - this.sim.x, e.from[2] - this.sim.z) - this.controls.yaw, k = Math.min(1.5, 0.4 + e.dmg / 50); this.jerk.hit(-Math.cos(d) * 0.05 * k, 13); this.roll.hit(Math.sin(d) * 0.07 * k, 13); this.hurtT = 1; this.hurtFrom = e.from; this.shake = Math.max(this.shake, 0.25); sfx.hurtSound(); }
    } else if (e.e === 'boom') {
      const p = V(e.p), [d, pan] = this.ears(p), ground = Math.abs(p.y - groundHeight(p.x, p.z)) < 0.5;
      if (e.prop !== undefined) {
        this.gone.add(e.prop); setBroken(this.gone); this.world.breakProps(this.gone); const o = props[e.prop];
        if (o?.kind === 'car') { this.fx.car(p, o, paintOf(o.v), ground, e.prop, o.y); sfx.boom(d, pan); sfx.smash('glass', d, pan); } else { this.fx.barrel(p, ground, e.prop); sfx.boom(d * 1.3, pan); }
      } else { this.forgetOwn(p, 0); this.fx.boom(p, ground); sfx.boom(d, pan); }
      this.shake = Math.max(this.shake, Math.min(1, 9 / (d + 4)));
    } else if (e.e === 'prop') {
      const o = props[e.i];
      if (o?.kind === 'car') { const p = V([o.x + Math.sin(o.r) * 1.4, o.y + 0.2, o.z + Math.cos(o.r) * 1.4]), [d, pan] = this.ears(p); this.fx.leak(e.i, p, e.hp < 0.25 ? 2 : e.hp < 0.65 ? 1 : 0); sfx.clang(d, pan); }
      else if (o && !EXPLOSIVE[o.kind]) { const p = V([o.x, o.y + 0.4 * o.s, o.z]), [d, pan] = this.ears(p); this.fx.chip(o.kind, p, o.y, e.hp); sfx.smash(o.kind === 'utility_box_02' ? 'metal' : 'wood', d + 20, pan); }
      else if (o) { const p = V([o.x, o.y + 0.4, o.z]), [d, pan] = this.ears(p); this.fx.leak(e.i, p.setY(o.y), e.hp < 0.34 ? 2 : e.hp < 0.8 ? 1 : 0); sfx.clang(d, pan); }
    } else if (e.e === 'smash') {
      const o = props[e.i]; this.gone.add(e.i); setBroken(this.gone); this.world.breakProps(this.gone);
      if (o) { const p = V([o.x, o.y + 0.4 * o.s, o.z]), [d, pan] = this.ears(p); this.fx.smash(o.kind, o, o.y); sfx.smash(o.kind === 'utility_box_02' ? 'metal' : 'wood', d, pan); this.shake = Math.max(this.shake, Math.min(0.4, 3 / (d + 3))); }
    } else if (e.e === 'smoke') {
      const p = V(e.p); this.forgetOwn(p, 1); sfx.hiss(...this.ears(p)); for (let i = 0; i < 6; i++) this.fx.hiss(p);
    } else if (e.e === 'kill') {
      if (e.id === this.me) { this.life = this.multi = 0; }
      const self = e.by === e.id || !e.by, gun = e.w === BARREL_KILL ? 'Exploding barrel' : e.w === NADE_KILL || !WEAPONS[e.w] ? 'Grenade' : WEAPONS[e.w].name;
      const by = this.others.get(e.by)?.pose ?? (e.by === this.me ? this.sim : null), at = e.id === this.me ? this.sim : this.others.get(e.id)?.pose, far = by && at ? Math.round(Math.hypot(by.x - at.x, by.z - at.z)) : 0;
      const row = el('div', '', e.by === this.me ? 'me' : e.id === this.me ? 'mine' : ''), tool = e.w === NADE_KILL || !this.icons[e.w] ? el('em', e.w === BARREL_KILL ? 'barrel' : self ? 'own grenade' : 'grenade') : el('img') as HTMLImageElement;
      if (tool instanceof HTMLImageElement) { tool.src = this.icons[e.w]; tool.alt = gun; }
      row.append(self ? '' : el('b', this.name(e.by)), tool, e.head ? el('i', 'head') : '', el('b', this.name(e.id)));
      $('#feed').append(row); setTimeout(() => row.remove(), 7000); while ($('#feed').children.length > 5) $('#feed').firstChild!.remove();
      if (e.by === this.me && !self) {
        const k = s.ps.find((p) => p[0] === this.me)?.[9] ?? 0;
        $('#killwho').replaceChildren('You killed ', el('b', this.name(e.id)));
        $('#killhow').replaceChildren(el('span', `${gun}${far ? `, ${far} m` : ''}${e.head ? ', headshot' : ''}`), el('strong', `${k} ${k === 1 ? 'kill' : 'kills'}`));
        $('#killnote').className = ''; void $('#killnote').offsetWidth; $('#killnote').className = 'on'; this.killT = 3.2; sfx.killSound(); this.hitT = 0.45; $('#hitmark').className = 'kill';
        const t = performance.now(); this.multi = t - this.lastKill < 5000 ? this.multi + 1 : 1; this.lastKill = t; this.life++;
        const say = this.multi > 1 ? STREAK[Math.min(5, this.multi)] : this.life >= 3 ? `${this.life} kills without dying` : '';
        if (say) { const e = $('#streak'); e.textContent = say; e.className = ''; void e.offsetWidth; e.className = 'on'; sfx.streakSound(this.multi); }
      }
      if (e.id === this.me) { sfx.deathSound(); this.deadHow = self ? (e.w === BARREL_KILL ? 'Keep away from burning barrels' : 'Stay further from your own grenade') : [gun, far ? `${far} m` : '', e.head ? 'Headshot' : ''].filter(Boolean).join('  ·  '); this.deadBy = self ? (e.w === BARREL_KILL ? 'An exploding barrel' : 'Your own grenade') : e.w === BARREL_KILL ? 'An exploding barrel' : this.name(e.by); this.deadIcon = !self && e.w !== NADE_KILL ? this.icons[e.w] ?? '' : ''; this.deadColor = hex(this.players.get(e.by)?.color ?? 0xff5a45); }
    }
  }

  private heat = 0; private gone = new Set<number>(); private later: { t: number; fn: () => void }[] = [];
  private wounds = new Map<number, { d: THREE.Vector3; y: number }>(); private jerk = new Spring(); private roll = new Spring();
  /** A bullet hits somebody: blood and dust fly, the message that follows makes the body jerk. */
  private wound(id: number, p: THREE.Vector3, dir: THREE.Vector3) {
    const d = dir.clone().normalize(); if (!this.wounds.has(id)) sfx.thud(...this.ears(p)); this.wounds.set(id, { d, y: p.y }); if (id !== this.me || this.sim.tpp) this.fx.blood(p, d);
  }
  /** Dust, sparks and a bullet hole that lies flat on whatever was hit. Arrives when the bullet would, not when the trigger is pulled. */
  private hitAt(p: THREE.Vector3, from?: THREE.Vector3) {
    const delay = from ? Math.min(0.5, from.distanceTo(p) / 500) : 0;
    if (delay > 0.03) this.later.push({ t: delay, fn: () => this.hitNow(p) }); else this.hitNow(p);
  }
  private hitNow(p: THREE.Vector3) {
    const n = new THREE.Vector3(0, 1, 0); let soft = true, mat: Mat = 'none';
    for (const b of nearby(p.x, p.z, 0.2)) {
      const d = [b.x1 - p.x, p.x - b.x0, b.y1 - p.y, p.y - b.y0, b.z1 - p.z, p.z - b.z0]; if (d.some((v) => v < -0.03)) continue;
      const k = d.indexOf(Math.min(...d)); if (d[k] > 0.05) continue;
      n.set(0, 0, 0).setComponent(k >> 1, k % 2 ? -1 : 1); soft = b.mat === 'none'; mat = b.mat; break;
    }
    if (soft && n.y === 1) { const e = 0.4; n.set(groundHeight(p.x - e, p.z) - groundHeight(p.x + e, p.z), 2 * e, groundHeight(p.x, p.z - e) - groundHeight(p.x, p.z + e)).normalize(); }
    let surf: Surface = SURFACE[mat] ?? 'rock', kind: PropKind | null = null, boom = false;
    if (mat === 'none') { // a prop: its box has no material, so ask the model what it is
      let best = 1.8;
      let hit: (typeof props)[number] | null = null;
      for (const o of props) { const [w, l] = PROP_SIZE[o.kind], d = Math.hypot(o.x - p.x, o.z - p.z) - 0.5 * Math.max(w, l) * o.s; if (d < best && p.y > o.y - 0.4 && p.y < o.y + 5) { best = d; kind = o.kind; hit = o; } }
      if (kind) { surf = PROP_SURFACE[kind] ?? 'rock'; boom = !!EXPLOSIVE[kind] && kind !== 'car'; if (kind === 'car' && hit && p.y - hit.y > 0.95) surf = 'glass'; }
      else {
        const tree = trees.find((t) => Math.hypot(t.x - p.x, t.z - p.z) < 0.55 * t.s + 0.2 && p.y > t.y - 0.3 && p.y < t.y + 6.2 * t.s);
        if (tree) { surf = 'wood'; if (tree.kind !== 'palm') this.fx.leaves(p, tree.kind === 'fir', this.world.map === 'snow'); }
        else { const m = this.world.map; surf = m === 'snow' ? 'snow' : m === 'desert' || m === 'island' ? 'sand' : 'dirt'; }
      }
    }
    const [d, pan] = this.ears(p);
    if (boom) this.fx.struck(p, n); else this.fx.impact(p, n, !soft || surf !== 'dirt' && surf !== 'snow' && surf !== 'sand', surf);
    sfx.impact(surf, d, pan);
  }

  /** Touch only: slow the view near a target and nudge towards it while firing. */
  private assist(dt: number) {
    this.controls.slow = 1;
    if (!TOUCH || !this.alive) return;
    const c = this.cam.position; let best = 0.1, pick: [number, number] | null = null;
    for (const o of this.others.values()) if (o.seen && o.pose.alive) {
      const x = o.pose.x - c.x, y = o.pose.y + EYES[o.pose.st] * 0.66 - c.y, z = o.pose.z - c.z;
      const a = lerpAngle(0, Math.atan2(-x, -z) - this.controls.yaw, 1), b = Math.atan2(y, Math.hypot(x, z)) - this.controls.pitch, d = Math.hypot(a, b);
      if (d < best) { best = d; pick = [a, b]; }
    }
    if (!pick) return;
    this.controls.slow = 0.55;
    if (this.sim.trig) { const k = 1 - Math.exp(-dt * 5); this.controls.yaw += pick[0] * k; this.controls.pitch += pick[1] * k; }
  }

  /** The pre-match screen: a big number that counts down, then a flash when play begins. */
  private countdown() {
    const left = Math.max(0, (this.goAt - performance.now()) / 1000), n = Math.ceil(left);
    if (left > 0) {
      if (n !== this.cdShown) { this.cdShown = n; this.cdDone = false; put('#cdnum', 'text', String(n)); put('#cdcap', 'text', 'Match starts in'); put('#cdmap', 'text', `${MAPS.find((m) => m.id === this.world.map)?.name ?? ''}. Most kills wins.`); const e = document.getElementById('cdnum')!; e.style.animation = 'none'; void e.offsetWidth; e.style.animation = ''; if (this.alive) sfx.beep(false); }
      put('#countdown', '.on', '1'); put('#countdown', '.go', '0'); return;
    }
    if (this.cdShown > 0 && !this.cdDone) { this.cdDone = true; put('#cdnum', 'text', 'Go'); put('#cdcap', 'text', ''); put('#cdmap', 'text', ''); put('#countdown', '.on', '1'); put('#countdown', '.go', '1'); sfx.beep(true); setTimeout(() => { put('#countdown', '.on', '0'); put('#countdown', '.go', '0'); }, 900); }
    if (!this.cdDone) put('#countdown', '.on', '0');
  }

  /** The last 30 seconds: a banner once, then a number for each of the last ten seconds. */
  private warnAt(t: number) {
    if (t > 30 || t <= 0 || t === this.warned) return;
    this.warned = t; const e = $('#warn'), num = $('#warnnum'), cap = $('#warncap');
    if (t > 10 && t < 30) return;
    if (t === 30) { cap.textContent = '30 seconds left'; num.textContent = ''; } else { cap.textContent = t === 10 ? 'Final seconds' : ''; num.textContent = String(t); }
    e.className = ''; void e.offsetWidth; e.className = t === 30 ? 'on first' : 'on'; sfx.warn(t === 30 ? 30 : t);
  }

  private board(s: Snap) {
    const t = Math.ceil(s.left - s.wait); this.warnAt(t); put('#timer', 'text', `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`); put('#timer', '.low', t <= 30 ? '1' : '0');
    const key = s.ps.map((p) => [p[0], p[9], p[10]]).join('|') + this.players.size; if (key === this.boardKey) return; this.boardKey = key;
    const rows = rank(s.ps.map((p) => ({ id: p[0], name: this.name(p[0]), kills: p[9], deaths: p[10] }))), at = rows.findIndex((x) => x.id === this.me);
    const nth = ['1st', '2nd', '3rd'][at] ?? `${at + 1}th`; put('#place', 'text', nth); put('#kills', 'text', String(rows[at]?.kills ?? 0)); put('#of', 'text', `Rank of ${rows.length}`);
    // Leader and me; everybody is on the Tab scoreboard
    const lead = rows[0]?.id === this.me ? rows[1] : rows[0];
    $('#board').replaceChildren(...(lead ? [lead] : []).map((x) => { const li = el('li'), i = el('i'); i.style.background = hex(this.players.get(x.id)?.color ?? 0xffffff); li.append(el('small', rows[0]?.id === this.me ? 'Next' : 'Leader'), i, el('span', x.name), el('b', String(x.kills))); return li; }));
    this.onBoard(rows);
  }

  // --- Frame ---
  private tick() {
    const c = this.controls, t = c.sample(this.sim), { mx, mz } = t, b = t.b | (c.tpp ? B.TPP : 0);
    const vt = performance.now() + (this.offset ?? 0) - this.delay;
    const r = (v: number, k: number) => Math.round(v * k) / k;
    const i: Input = { seq: ++this.seq, b, mx: r(mx, 100), mz: r(mz, 100), yaw: r(c.yaw, 1e4), pitch: r(c.pitch, 1e4), w: c.weapon, vt: Math.round(vt) };
    this.prev = { ...this.sim };
    const y = this.sim.y, was = this.sim.ground, vy0 = this.sim.vy, act = step(this.sim, i), rise = this.sim.y - y;
    if (this.alive && !this.sim.climb) { if (!was && this.sim.ground && vy0 < -2.5) sfx.land(this.floor(this.sim.x, this.sim.y, this.sim.z), Math.min(1, -vy0 / 13), 1, 0); else if (was && !this.sim.ground && this.sim.vy > 3) sfx.jump(this.floor(this.sim.x, this.sim.y, this.sim.z), 1, 0); }
    if (Math.abs(rise) > 0.1 && Math.abs(rise) < 0.6 && this.sim.ground) { this.lift -= rise; this.prev.y += rise; } // glide over stair treads
    this.pending.push(i); if (this.pending.length > 120) this.pending.shift();
    this.outbox.push(i);
    if (this.outbox.length >= 2) { this.send({ t: 'in', i: this.outbox.map((o) => [o.seq, o.b, o.mx, o.mz, o.yaw, o.pitch, o.w, o.vt]) }); this.outbox = []; }
    if (act === 'fire') this.shoot(i.seq);
    if (act === 'reload' || act === 'dry') sfx.reloadSound();
    if (act === 'fire') { this.calm = 0; this.heat = Math.min(12, this.heat + [1, 4, 5, 8][this.sim.w]); }
    if (act === 'pin') sfx.pin();
    if (act === 'nade') { sfx.toss(); this.lob(); this.jerk.hit(-0.022, 11); this.roll.hit(0.018, 11); }
    if (this.sim.ground) { this.steps += Math.hypot(this.sim.vx, this.sim.vz) * DT; if (this.steps > 2.3) { this.steps = 0; sfx.step(this.floor(this.sim.x, this.sim.y, this.sim.z), 1, 0, Math.hypot(this.sim.vx, this.sim.vz) > 7.4); } }
  }

  /** My own grenade flies at once; the server sends the same flight a moment later. */
  private lob() {
    const s = this.sim, n = throwNade(s), m = this.ball(s.kind ? 2 : 0);
    m.position.set(n.x, n.y, n.z); this.own.push({ n, m, kind: s.kind, acc: 0, old: m.position.clone() });
  }
  private forgetOwn(p: THREE.Vector3, kind: number) { const i = this.own.findIndex((o) => o.kind === kind && o.m.position.distanceTo(p) < 5); if (i >= 0) this.drop(this.own.splice(i, 1)[0].m, kind ? 2 : 0); }
  /** Grenades and rockets are kept and used again. */
  private ball(kind: number): THREE.Object3D {
    let m = this.spare[kind].pop();
    if (!m) { m = kind === 1 ? new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.42, 4, 8).rotateX(Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x4d5636 })) : makeNade(kind === 2 ? 1 : 0); if (kind !== 1) m.scale.setScalar(1.25); }
    m.userData.kind = kind; this.world.scene.add(m); return m;
  }
  private drop(m: THREE.Object3D, kind: number) { this.world.scene.remove(m); this.spare[kind].push(m); }
  private fly(dt: number) {
    for (const o of this.own) {
      for (o.acc = Math.min(0.2, o.acc + dt); o.acc >= DT; o.acc -= DT) { const vy = o.n.vy; o.old.set(o.n.x, o.n.y, o.n.z); if (o.n.fuse > 0) stepNade(o.n); if (vy < -2.5 && o.n.vy > 0) sfx.bounce(...this.ears(o.old)); }
      const f = o.acc / DT, p = o.m.position; p.set(o.old.x + (o.n.x - o.old.x) * f, o.old.y + (o.n.y - o.old.y) * f, o.old.z + (o.n.z - o.old.z) * f); const v = Math.hypot(o.n.vx, o.n.vz); o.m.rotation.x -= dt * v * 1.1; o.m.rotation.z += dt * v * 0.5;
      if (o.kind && o.n.fuse < 0.25 && this.frame % 2) this.fx.hiss(p);
    }
    // The server's word got lost, or it came earlier than my own flight ended
    for (const o of this.own.filter((o) => (o.n.fuse -= o.n.fuse <= 0 ? dt : 0) < -1.2)) { this.drop(o.m, o.kind ? 2 : 0); this.own.splice(this.own.indexOf(o), 1); }
  }

  private shoot(seq: number) {
    const w = WEAPONS[this.sim.w], from = (this.sim.tpp ? this.mine! : this.hands!).muzzle.clone();
    // Same maths as the server, so the tracers land where the bullets do
    const trace = (o: V3, d: V3, max: number) => {
      let best = rayWorld(...o, ...d, max);
      for (const { pose: p } of this.others.values()) if (p.alive) {
        best = Math.min(best, rayBody(o, d, p).t);
      }
      return best;
    };
    const s = shot(this.sim, seq, trace);
    if (this.sim.w !== 3) for (const d of s.dirs) {
      const t = trace(s.o, d, w.range), p = V(s.o).addScaledVector(V(d), t);
      this.fx.tracer(from, p, this.sim.w, s.dirs.length > 1 || this.sim.ammo[this.sim.w] % 3 === 0); if (t < w.range && Math.abs(t - rayWorld(...s.o, ...d, w.range)) < 0.01) this.hitAt(p, from);
    }
    const sights = optic(this.sim.w) && this.sim.ads > 0.95; if (!sights || this.sim.tpp) this.fx.muzzle(from, this.sim.tpp ? V(s.dirs[0]) : this.hands!.aim, this.sim.w, !this.sim.tpp);
    this.mine!.fired(this.sim.w); this.hands!.fired(this.sim.w); sfx.gun(this.sim.w, 0, 0); sfx.rack(this.sim.w); if (SPENT[this.sim.w]) this.spent.push({ t: SPENT[this.sim.w], w: this.sim.w });
    const up = w.recoil * (1 - this.sim.ads * 0.25) * [1, 0.8, 0.6][this.sim.st]; this.controls.pitch = Math.min(1.4, this.controls.pitch + up); this.lastPitch += up; this.climbed += up; this.punch = Math.max(this.punch, [0.22, 0.9, 1, 1][this.sim.w]); this.controls.yaw += (Math.random() - 0.5) * w.recoil * 0.7;
    this.shake = Math.max(this.shake, w.recoil * 2.2);
  }

  update(dt: number) {
    if (!this.world.map) return;
    for (const l of this.later) l.t -= dt; for (const l of this.later.filter((l) => l.t <= 0)) l.fn(); this.later = this.later.filter((l) => l.t > 0);
    this.time += dt; this.frame++; this.world.time.value = this.time;
    if (this.playing) { this.inMatch += dt; if (this.inMatch > 2) this.adapt(dt); }
    if (this.playing) this.play(dt); else this.idle(dt);
    this.fx.update(dt, this.renderer.domElement.height); this.world.refresh();
    if (this.post) this.post.render(dt, this.sim.ads); else this.renderer.render(this.world.scene, this.cam);
  }
  /** Lower the resolution when the device cannot keep up. */
  private adapt(dt: number) {
    this.fps += (1 / Math.max(dt, 0.001) - this.fps) * (1 - Math.exp(-dt * 1.8));
    if (dt < 0.0182) this.full++;
    this.slow = this.fps < 52 ? this.slow + dt : 0;
    if (this.slow < 2) return;
    // Every change makes the browser set up all its picture buffers again, which is a short hang of its own. So: few and large steps,
    // early in the match or while waiting to come back, and the result is remembered. In a fight only when it is hardly playable.
    if (this.inMatch > 12 && this.alive && this.fps > 25) return;
    const low = this.sharp * (SOFTWARE ? 0.4 : 0.6);
    if (this.settled) return this.slim();
    // Some screens are capped below 60 (never 60 quick frames seen): there, when fewer pixels did not help, go back to the sharp picture
    if (this.tried && this.full < 60 && this.fps > 27 && this.fps < this.tried.fps * 1.04) { this.ratio = this.tried.ratio; this.settled = true; }
    else if (this.ratio <= (MIN ? low * 1.02 : this.fps < 40 ? 0.7 : 0.8)) { this.settled = true; return; }
    else { this.tried = { fps: this.fps, ratio: this.ratio }; this.ratio = Math.max(MIN ? low : 0.7, this.ratio * (this.fps < 25 ? 0.62 : 0.77)); }
    save(RES, this.ratio.toFixed(3)); this.slow = 0; this.fps = 60; dispatchEvent(new Event('resize'));
  }

  private sharp = 1; private lean = 0; private before = 0; private hard = 0;
  /** Fewer pixels were not enough: thin out the grass step by step, and start lighter next time if a match stays this slow. */
  private slim() {
    this.slow = 0; if (!this.playing || this.fps > 42) return;
    if (this.lean < 3) { if (!this.lean) this.before = this.fps; this.world.thin(++this.lean); this.fps = 60; }
    else if (this.lean === 3) { this.lean = 4; if (this.fps < this.before * 1.04) this.world.thin(1); } // the grass was not the problem
    else if (this.fps < 30 && ++this.hard === 8) struggle();
  }

  /** What is under a foot at this spot: a floor or roof if there is one, water if it is that low, otherwise the ground of the map. */
  private floor(x: number, y: number, z: number): sfx.Floor {
    for (const b of nearby(x, z, 0.1)) if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && Math.abs(y - b.y1) < 0.3) return BOX_FLOOR[b.mat] ?? 'hard';
    if (water !== null && y < water + 0.25) return 'water';
    const m = this.world.map;
    return m === 'valley' || m === 'temple' ? 'grass' : m === 'desert' ? 'sand' : m === 'snow' ? 'snow' : m === 'island' ? (y < 2.05 ? 'sand' : 'grass') : 'hard';
  }
  private menuShift = 0; private warned = 99; private stepAcc = new Map<number, number>(); private airT = new Map<number, number>(); private hbT = 0;
  /** when the pre-match countdown ends, in performance.now() time */
  private goAt = 0; private cdShown = -1; private cdDone = false;
  private get waiting() { return performance.now() < this.goAt; }
  private idle(dt: number) {
    // Menus: the squad stands in the chosen arena, the panels cover the left side
    const { at: [cx, cz], yaw } = LOOKS[this.world.map!].stage, cy = groundHeight(cx, cz), sin = Math.sin(yaw), cos = Math.cos(yaw), n = this.lobby.size; let k = 0;
    const solo = n === 1, at = (right: number, up: number, out: number) => new THREE.Vector3(cx + cos * right - sin * out, cy + up, cz - sin * right - cos * out);
    for (const s of this.lobby.values()) {
      const o = k - (n - 1) / 2, p = at(o * 0.82, 0, -Math.abs(o) * 0.45); k++;
      s.update({ x: p.x, y: groundHeight(p.x, p.z), z: p.z, yaw: yaw + (solo ? 0.35 : -o * 0.05), pitch: -0.04, vx: 0, vz: 0, ground: true, st: 0, lean: 0, climb: false, ads: false, reload: false, alive: true, w: (k - 1) % 3, toss: 0, kind: 0 }, dt);
    }
    const a = this.time * 0.22, wide = innerWidth > innerHeight, far = solo ? 2.9 : 3.5 + n * 0.32, home = ['home', 'loading', ''].includes(document.body.dataset.screen ?? ''), want = wide && !home ? -(solo ? 0.55 : 0.6 + n * 0.08) : 0, shift = (this.menuShift += (want - this.menuShift) * (1 - Math.exp(-dt * 4)));
    this.cam.position.copy(at(shift + Math.sin(a) * 0.06, 1.35 + Math.sin(a * 1.3) * 0.02, wide ? far : far * 1.7)); this.cam.lookAt(at(shift + (solo ? -0.12 : 0), solo ? 1.2 : 1.12, 0));
    // at() counts right from the soldier's side, so a positive shift leaves them on the right of the picture
    this.cam.fov = 42; this.cam.updateProjectionMatrix(); this.world.follow(this.cam.position);
  }

  private play(dt: number) {
    const c = this.controls;
    if (this.news) this.reconcile(this.news);
    if (this.alive && !this.waiting) { this.acc = Math.min(0.2, this.acc + dt); while (this.acc >= DT) { this.acc -= DT; this.tick(); } } else this.acc = 0;
    this.countdown();
    // The view climbs while firing and comes back down afterwards, as far as the player has not pulled it down already
    this.calm += dt; const pulled = this.lastPitch - c.pitch; if (pulled > 0) this.climbed = Math.max(0, this.climbed - pulled);
    if (this.calm > 0.13 && this.climbed > 1e-4) { const k = this.climbed * (1 - Math.exp(-dt * 8)); c.pitch -= k * 0.75; this.climbed -= k; } this.lastPitch = c.pitch;
    this.punch *= Math.exp(-dt * 11);
    const f = this.acc / DT, s = this.sim, p = this.prev;
    this.err.multiplyScalar(Math.exp(-dt * 14)); this.lift *= Math.exp(-dt * 13);
    const x = p.x + (s.x - p.x) * f + this.err.x, y = p.y + (s.y - p.y) * f + this.err.y + this.lift, z = p.z + (s.z - p.z) * f + this.err.z;
    const view = rig({ x, y, z, yaw: c.yaw, pitch: c.pitch, ads: this.alive ? s.ads : 0, tpp: s.tpp || (this.alive ? 0 : 1), h: this.alive ? p.h + (s.h - p.h) * f : EYES[0], lean: p.lean + (s.lean - p.lean) * f });
    this.shake *= Math.exp(-dt * 9); const j = () => (Math.random() - 0.5) * this.shake * 0.09;
    this.cam.position.set(view.p[0] + j(), view.p[1] + j() + (this.alive ? 0 : 0.6), view.p[2] + j());
    this.cam.rotation.set(c.pitch + j() * 0.3 + this.jerk.x, c.yaw + j() * 0.3, this.roll.x + (s.tpp ? -0.05 : -0.17) * s.lean * (this.alive ? 1 : 0) + this.punch * 0.006 * (this.sim.ammo[this.sim.w] % 2 ? 1 : -1), 'YXZ');
    const w = WEAPONS[s.w], scoped = this.alive && optic(s.w) && s.ads > 0.95; c.scoped = scoped && s.w === 2; if (!s.ads) c.power = 4;
    const tpp = !!s.tpp, hip = tpp ? 66 : 62, fast = this.alive && !s.ads ? Math.max(0, Math.hypot(s.vx, s.vz) - 7) * 2 : 0; // speed widens the view
    const want = this.alive ? hip + fast + ((s.w === 2 ? (scoped ? (c.power > 4 ? 8.6 : 17) : 48) : s.w === 3 ? (scoped ? 34 : 50) : tpp ? w.zoom : w.zoom - 6) - hip) * s.ads + this.punch * (scoped ? 0.3 : 1.4) : 66;
    this.fov += (want - this.fov) * (1 - Math.exp(-dt * (s.ads ? 22 : 16))); this.cam.fov = this.fov; this.cam.updateProjectionMatrix(); this.cam.updateMatrixWorld(); this.sight.setFromProjectionMatrix(PM.multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse));
    c.zoom = Math.tan(this.fov * 0.00873) / Math.tan(66 * 0.00873);
    this.world.follow(this.cam.position);

    const m = this.mine!;
    const me = !this.alive || (tpp && !scoped && view.back > 0.6); m.visible = me;
    m.update({ x, y, z, yaw: c.yaw, pitch: c.pitch, vx: s.vx, vz: s.vz, ground: !!s.ground, st: s.st, lean: s.lean, climb: s.climb > 0, ads: s.ads > 0.3 || s.trig > 0, reload: s.rl > 0, alive: this.alive, w: s.w, toss: !s.th ? 0 : s.th <= THROW.ready ? 1 : 2, kind: s.kind }, dt, 0, me);
    const h = this.hands!; h.visible = this.alive && !tpp && !scoped;
    h.update(this.cam, { ads: s.ads, speed: Math.hypot(s.vx, s.vz), ground: !!s.ground, sprint: Math.hypot(s.vx, s.vz) > 7.4 && !!s.ground && !s.trig, w: s.w, reload: s.rl > 0 && w.reload ? 1 - s.rl / w.reload : 0, loaded: s.ammo[s.w] > 0, th: s.th ? Math.min(THROW.done, s.th + (s.th === THROW.ready || s.th === p.th ? 0 : this.acc)) : 0, kind: s.kind, dx: c.yaw - this.px, dy: c.pitch - this.py, vy: s.vy }, dt); this.px = c.yaw; this.py = c.pitch;
    if (this.frame % 6 === 0) h.light();
    for (const e of this.spent) if ((e.t -= dt) <= 0 && this.alive && !(scoped && !tpp)) { const from = tpp ? m.muzzle.clone().add(RAY.set(Math.sin(c.yaw), 0, Math.cos(c.yaw)).multiplyScalar(0.6)) : h.eject; this.fx.eject(from, c.yaw, e.w, y, s.vx, s.vz); sfx.brass(); }
    // A hot barrel smokes for a moment after the last shot
    this.heat = Math.max(0, this.heat - dt * 7); if (this.heat > 2 && this.calm > 0.12 && !scoped && this.alive && this.frame % (MIN ? 5 : 2) === 0) this.fx.wisp(tpp ? m.muzzle : h.muzzle, !tpp, this.heat / 12);
    if (this.spent.length) this.spent = this.spent.filter((e) => e.t > 0);
    const aiming = this.alive && s.th >= THROW.ready - 0.05 && s.th <= THROW.ready + 0.001; this.fx.arc(aiming ? { ...s, yaw: c.yaw, pitch: c.pitch } : null, aiming ? RAY.set(x + Math.cos(c.yaw) * 0.25 - Math.sin(c.yaw) * 0.5, y + s.h - 0.12, z - Math.sin(c.yaw) * 0.25 - Math.cos(c.yaw) * 0.5) : undefined);
    this.fly(dt); this.remote(dt); this.jerk.step(dt, 13); this.roll.step(dt, 13); this.fog(dt); this.assist(dt);
    this.sway(dt, scoped, s);
    this.hud(dt, scoped, s);
  }

  /** Smoke clouds: drawn in the arena, and as a veil over the picture when I stand in one. */
  private fog(dt: number) {
    const last = this.snaps.at(-1); if (!last) return;
    const late = Math.max(0, Math.min(0.5, (performance.now() + (this.offset ?? 0) - last.now) / 1000)); this.clouds = last.sm.map((c) => ({ ...c, age: c.age + late }));
    this.fx.smoke.update(dt, this.clouds, this.cam.position); let veil = 0; const e = this.cam.position;
    for (const c of this.clouds) { const r = cloudSize(c.age), d = Math.hypot(e.x - c.x, (e.y - c.y - 1) * 1.2, e.z - c.z), fade = Math.min(1, Math.max(0, (SMOKE.life - c.age) / SMOKE.fade)); veil = Math.max(veil, Math.min(1, Math.max(0, (r * 1.02 - d) / (r * 0.3))) * fade); }
    put('#haze', 'opacity', (veil * 0.9).toFixed(2));
  }

  private remote(dt: number) {
    const list = this.snaps; if (!list.length) return;
    const clock = performance.now() + (this.offset ?? 0), room = list.at(-1)!.now - (clock - this.delay);
    // Ran out of news: look a little further back. Plenty left: slowly return.
    this.want = room < 0 ? Math.min(DELAY_MAX, this.want - room * 0.5) : Math.max(DELAY, this.want - dt * 4); this.delay += (this.want - this.delay) * Math.min(1, dt * 3);
    const t = clock - this.delay;
    let k = list.length - 1; while (k > 0 && list[k].now > t) k--;
    const a = list[k], b = list[Math.min(k + 1, list.length - 1)];
    const span = b.now - a.now, f = span > 0 ? Math.max(0, Math.min(1, (t - a.now) / span)) : 1;
    for (const q of b.ps) {
      if (q[0] === this.me) continue;
      const info = this.players.get(q[0]); if (!info) continue;
      let o = this.others.get(q[0]);
      if (!o) { o = this.meet(q[0], info.name); }
      const p: PlayerSnap = a.ps.find((r) => r[0] === q[0]) ?? q, jump = Math.hypot(q[1] - p[1], q[2] - p[2], q[3] - p[3]) > 4, g = jump ? 1 : f, P = o.pose;
      P.x = p[1] + (q[1] - p[1]) * g; P.y = p[2] + (q[2] - p[2]) * g; P.z = p[3] + (q[3] - p[3]) * g;
      P.yaw = lerpAngle(p[4], q[4], g); P.pitch = p[5] + (q[5] - p[5]) * g;
      if (span > 0) { const s = jump ? 0 : 1000 / span, e = 1 - Math.exp(-dt * 15); P.vx += ((q[1] - p[1]) * s - P.vx) * e; P.vz += ((q[3] - p[3]) * s - P.vz) * e; }
      const fl = q[6]; P.alive = !!(fl & 1); P.climb = !!(fl & 2); P.st = (fl >> 6) & 3; P.lean += ((fl & 256 ? -1 : fl & 512 ? 1 : 0) - P.lean) * (1 - Math.exp(-dt * 12)); P.ground = !!(fl & 4); P.ads = !!(fl & 8); P.reload = !!(fl & 16); P.w = q[7]; P.toss = fl & 1024 ? 1 : fl & 2048 ? 2 : 0; P.kind = fl & 4096 ? 1 : 0;
      const h = TAG.set(P.x, P.y + EYES[P.st] + 0.4, P.z), d = RAY.copy(h).sub(this.cam.position); o.dist = d.length();
      BALL.center.set(P.x, P.y + 1, P.z); BALL.radius = 4.5; // room for the shadow
      { const air = this.airT.get(q[0]) ?? 0; if (!P.ground) this.airT.set(q[0], air + dt); else { if (air > 0.25 && P.alive && !P.climb && o.dist < 35) { const [d, pan] = this.ears(BALL.center); sfx.land(this.floor(P.x, P.y, P.z), Math.min(1, air / 0.8), Math.max(0, 1 - d / 35) ** 1.5 * 1.3, pan); } this.airT.set(q[0], 0); } }
      if (P.alive && P.ground && P.st < 2 && o.dist < 30) { const v = Math.hypot(P.vx, P.vz), k = (this.stepAcc.get(q[0]) ?? 0) + v * dt; if (v > 1.5 && k > (P.st ? 3 : 2.3)) { this.stepAcc.set(q[0], 0); const [d, pan] = this.ears(BALL.center); sfx.stepAt(this.floor(P.x, P.y, P.z), d, pan, v > 6 && !P.st); } else this.stepAcc.set(q[0], v > 1.5 ? k : 0); }
      o.soldier.update(P, dt, o.dist * this.controls.zoom, this.sight.intersectsSphere(BALL));
      // Name tag only when the player is close and in plain sight
      if ((this.frame + q[0]) % 8 === 0) { const n = d.normalize(); o.seen = P.alive && o.dist < 45 && rayWorld(...this.cam.position.toArray(), n.x, n.y, n.z, o.dist) >= o.dist - 0.1 && !(this.clouds.length && smoked(this.clouds, this.cam.position.toArray(), [P.x, P.y + EYES[P.st], P.z])); }
      h.project(this.cam);
      const show = o.seen && h.z < 1 && Math.abs(h.x) < 1 && Math.abs(h.y) < 1;
      o.label.style.display = show ? '' : 'none';
      if (show) o.label.style.transform = `translate(${(h.x + 1) / 2 * innerWidth}px,${(1 - h.y) / 2 * innerHeight}px) translate(-50%,-100%)`;
    }
    const ids = new Set<number>();
    for (const n of b.ns) {
      if (n[5] === this.me && n[4] !== 1) continue; // already flying, see lob()
      ids.add(n[0]); let m = this.nades.get(n[0]); const fresh = !m;
      if (!m) this.nades.set(n[0], m = this.ball(n[4]));
      const p = a.ns.find((r) => r[0] === n[0]) ?? n; m.position.set(p[1] + (n[1] - p[1]) * f, p[2] + (n[2] - p[2]) * f, p[3] + (n[3] - p[3]) * f);
      if (n[4] === 1) { if (p !== n) m.lookAt(m.position.x * 2 - p[1], m.position.y * 2 - p[2], m.position.z * 2 - p[3]); this.fx.trail(m.position); }
      else if (!fresh) { const v = span > 0 ? Math.hypot(n[1] - p[1], n[3] - p[3]) * 1000 / span : 0; m.rotation.x -= dt * v * 1.1; m.rotation.z += dt * v * 0.5; }
    }
    for (const [id, m] of this.nades) if (!ids.has(id)) { this.drop(m, m.userData.kind); this.nades.delete(id); }
  }

  /** A scope drifts with your breathing; Shift holds the breath for a few seconds. */
  private sway(dt: number, scoped: boolean, s: Sim) {
    const c = this.controls; this.breathT = c.breath && scoped ? this.breathT + dt : Math.max(0, this.breathT - dt * 2);
    const held = c.breath && scoped && this.breathT < 5, gasp = this.breathT >= 5 ? 1.8 : 1, k = scoped ? (held ? 0.12 : gasp) * [1, 0.65, 0.35][s.st] * 0.0045 : 0;
    const t = performance.now() / 1000, x = Math.sin(t * 0.9) * k, y = Math.sin(t * 1.8) * k * 0.6;
    c.yaw += x - this.swayX; c.pitch += y - this.swayY; this.swayX = x; this.swayY = y;
    put('#scope', '.calm', held ? '1' : '0');
  }
  private scopeX = 0; private scopeY = 0;
  private hud(dt: number, scoped: boolean, s: Sim) {
    const my = this.snaps.at(-1)?.ps.find((p) => p[0] === this.me), hp = my?.[8] ?? 100, w = WEAPONS[s.w];
    const on = (v: boolean) => (v ? '1' : '0'), n2 = (v: number) => v.toFixed(2);
    if (this.alive && hp <= 30) { if ((this.hbT -= dt) <= 0) { sfx.heartbeat(); this.hbT = 0.6 + hp / 40; } } else this.hbT = 0;
    this.hpSeen = hp >= this.hpSeen ? hp : this.hurtT > 0.6 ? this.hpSeen : Math.max(hp, this.hpSeen - dt * 60); // the lost part lingers, then drains
    put('#hpbar', 'transform', `scaleX(${hp / 100})`); put('#hplost', 'transform', `scaleX(${n2(this.hpSeen / 100)})`); put('#hpnum', 'text', String(hp)); put('.hp', '.low', on(hp <= 30)); put('.hp', '.mid', on(hp > 30 && hp <= 60));
    put('#stance', 'data', String(s.st));
    put('#ammo b', 'text', String(s.ammo[s.w])); put('#ammo small', 'text', s.rl > 0 ? 'Reloading' : String(w.mag || ROCKET.count)); put('#gunname', 'text', w.name); put('#mode', 'text', w.auto ? (this.controls.semi ? 'Single' : 'Auto') : ['', 'Pump', 'Bolt', 'Single'][s.w]); put('#mode', '.alt', on(w.auto && this.controls.semi)); put('#ammo', '.low', on(s.rl <= 0 && s.ammo[s.w] <= w.mag * 0.2));
    put('#frags b', 'text', String(s.nades)); put('#frags', '.empty', on(!s.nades)); put('#smokes b', 'text', String(s.smokes)); put('#smokes', '.empty', on(!s.smokes)); put('#frags', '.on', on(s.th > 0 && !s.kind)); put('#smokes', '.on', on(s.th > 0 && !!s.kind));
    WEAPONS.forEach((_, i) => put(`#slots span:nth-child(${i + 1})`, '.on', on(i === s.w))); put('#slots span:nth-child(4)', '.empty', on(s.ammo[ROCKET.w] <= 0));
    put('#scope', 'hidden', on(!scoped)); put('#cross', 'hidden', on(scoped || !this.alive || (optic(s.w) && s.ads > 0.1) || (!s.tpp && s.ads > 0.5)));
    put('#reticle', 'hidden', on(!this.alive || s.tpp > 0 || s.ads < 0.8 || s.w > 1)); put('#reticle', 'data', String(s.w)); put('#reticle', '--s', (1 + this.punch * 0.25).toFixed(2));
    if (scoped) {
      put('#scope', 'data', String(s.w)); const sway = (v: number) => Math.max(-1, Math.min(1, v)).toFixed(2); put('#scope', '--sx', sway((this.controls.yaw - this.scopeX) * 9)); put('#scope', '--sy', sway((this.controls.pitch - this.scopeY) * 9 + this.punch * 0.6)); const k = 1 - Math.exp(-dt * 9); this.scopeX += (this.controls.yaw - this.scopeX) * k; this.scopeY += (this.controls.pitch - this.scopeY) * k;
      if (this.frame % 5 === 0) { const d = this.cam.getWorldDirection(RAY), e = this.cam.position, far = rayWorld(e.x, e.y, e.z, d.x, d.y, d.z, 250); put('#range', 'text', far >= 249 ? '--- m' : `${Math.round(far)} m`); put('#power', 'text', s.w === 2 ? `${this.controls.power}x` : '2x'); }
    } else { this.scopeX = this.controls.yaw; this.scopeY = this.controls.pitch; }
    const spread = (w.spread + (w.adsSpread - w.spread) * s.ads + (s.ground ? 0 : 0.012) + (Math.hypot(s.vx, s.vz) > 2 ? 0.006 : 0)) * [1, 0.8, 0.6][s.st];
    put('#cross', '--g', `${Math.round(Math.min(90, 3 + spread / Math.tan(this.fov * 0.00873) * innerHeight / 2))}px`);
    this.hitT = Math.max(0, this.hitT - dt); put('#hitmark', 'opacity', n2(Math.min(1, this.hitT * 8)));
    this.hurtT = Math.max(0, this.hurtT - dt * 0.9); put('#vignette', 'opacity', n2(Math.max(this.hurtT * 0.6, this.alive && hp < 30 ? 0.4 : 0)));
    put('#hurtdir', 'opacity', n2(this.hurtT)); if (this.hurtT) put('#hurtdir', 'transform', `rotate(${n2(Math.atan2(this.hurtFrom[0] - s.x, s.z - this.hurtFrom[2]) + this.controls.yaw)}rad)`);
    if (this.killT > 0 && (this.killT -= dt) <= 0) $('#killnote').className = '';
    put('#dead', 'hidden', on(this.alive || !this.snaps.length)); put('#deadfx', 'hidden', on(this.alive || !this.snaps.length)); if (!this.alive) { put('#deadby', 'text', this.deadBy); put('#deadhow', 'text', this.deadHow); put('#dead', '--who', this.deadColor); put('#deadicon', 'hidden', on(!this.deadIcon)); if (this.deadIcon) $<HTMLImageElement>('#deadicon').src = this.deadIcon; put('#deadin', 'text', `Back in the fight in ${Math.ceil(this.respawn)}`); put('#deadbar span', 'width', `${Math.max(0, Math.min(1, 1 - this.respawn / RESPAWN_SECONDS)) * 100}%`); }
    if ((this.hudT += dt) < (MIN ? 0.1 : LOW ? 0.066 : 0.033)) return; this.hudT = 0;
    if (++this.huds % 8 === 0) $('#netinfo').textContent = `${Math.round(this.ping)} ms, ${Math.round(this.fps)} fps`;
    // Compass
    const PX = 4, deg = ((-this.controls.yaw * 180 / Math.PI) % 360 + 360) % 360;
    if (!this.marks.length) {
      for (let d = -180; d <= 540; d += 5) { const t = el('span', d % 15 ? '' : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][((d + 360) % 360) / 45] ?? String((d + 360) % 360), d % 45 === 0 ? 'n' : d % 15 ? 'tick' : ''); t.style.left = `${(d + 180) * PX}px`; this.marks.push(t); }
      $('#ticks').replaceChildren(...this.marks); this.pings = [0, 1, 2, 3, 4, 5].map(() => el('i')); $('#pings').replaceChildren(...this.pings);
    }
    put('#ticks', 'transform', `translateX(${-(deg + 180) * PX}px)`); put('#bearing', 'text', String(Math.round(deg) % 360));
    // Where shots came from in the last two seconds
    let n = 0; const now = performance.now();
    for (const [id, t] of this.heard) {
      const o = this.others.get(id); if (!o || now - t > 2000 || n >= this.pings.length) continue;
      const b = ((Math.atan2(o.pose.x - s.x, -(o.pose.z - s.z)) * 180 / Math.PI) + 360) % 360, off = ((b - deg + 540) % 360) - 180;
      const e = this.pings[n++]; e.style.display = Math.abs(off) < 68 ? '' : 'none'; e.style.left = `calc(50% + ${off * PX}px)`; e.style.opacity = n2(1 - (now - t) / 2000);
    }
    for (; n < this.pings.length; n++) this.pings[n].style.display = 'none';
    // Minimap: north up, centred on me, every enemy as a dot (at the rim when further away)
    if (!this.map) return;
    const cv = $<HTMLCanvasElement>('#minimap'), g = cv.getContext('2d')!, R = 34, k = cv.width / (R * 2), mk = this.map.width / (HALF * 2);
    g.fillStyle = '#2a343c'; g.fillRect(0, 0, cv.width, cv.height);
    g.drawImage(this.map, (s.x - R + HALF) * mk, (s.z - R + HALF) * mk, R * 2 * mk, R * 2 * mk, 0, 0, cv.width, cv.height);
    for (const [id, o] of this.others) {
      if (!o.pose.alive) continue;
      if (this.clouds.some((c) => Math.hypot(c.x - o.pose.x, c.z - o.pose.z) < cloudSize(c.age)) && performance.now() - (this.heard.get(id) ?? -9999) > 1500) continue; // hidden in smoke
      const dx = o.pose.x - s.x, dz = o.pose.z - s.z, f = Math.min(1, (R - 2) / Math.max(Math.abs(dx), Math.abs(dz), 0.01)), loud = performance.now() - (this.heard.get(id) ?? -9999) < 1500;
      g.fillStyle = '#ff5a45'; g.globalAlpha = f < 1 ? 0.65 : 1; g.beginPath(); g.arc((dx * f + R) * k, (dz * f + R) * k, (loud ? 10 : 6) * cv.width / 360, 0, 7); g.fill(); g.globalAlpha = 1;
    }
    g.fillStyle = 'rgba(225,230,232,.75)'; for (const c of this.clouds) { g.beginPath(); g.arc((c.x - s.x + R) * k, (c.z - s.z + R) * k, cloudSize(c.age) * k, 0, 7); g.fill(); }
    // Grid every 10 m, fixed to the ground
    g.strokeStyle = 'rgba(234,240,242,.16)'; g.lineWidth = 1; g.beginPath();
    for (let v = Math.ceil((s.x - R) / 10) * 10; v < s.x + R; v += 10) { const px = Math.round((v - s.x + R) * k) + 0.5; g.moveTo(px, 0); g.lineTo(px, cv.height); }
    for (let v = Math.ceil((s.z - R) / 10) * 10; v < s.z + R; v += 10) { const pz = Math.round((v - s.z + R) * k) + 0.5; g.moveTo(0, pz); g.lineTo(cv.width, pz); }
    g.stroke();
    g.save(); g.translate(cv.width / 2, cv.height / 2); g.rotate(-this.controls.yaw); g.scale(cv.width / 360, cv.width / 360);
    const cone = g.createRadialGradient(0, 0, 0, 0, 0, 120); cone.addColorStop(0, 'rgba(255,255,255,.32)'); cone.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = cone; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 120, -Math.PI / 2 - 0.6, -Math.PI / 2 + 0.6); g.closePath(); g.fill();
    g.fillStyle = '#ffc52e'; g.strokeStyle = '#10181f'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, -14); g.lineTo(9, 10); g.lineTo(0, 5); g.lineTo(-9, 10); g.closePath(); g.fill(); g.stroke(); g.restore();
  }
}
