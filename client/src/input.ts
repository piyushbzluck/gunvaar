import { rayWorld } from '../../shared/map.ts';
import { B, LEAN, WEAPONS, forward, type Sim, type V3 } from '../../shared/sim.ts';

const $ = (s: string) => document.querySelector<HTMLElement>(s)!;
export const TOUCH = matchMedia('(pointer: coarse)').matches;
export const load = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
export const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

export class Controls {
  /** 0 standing, 1 crouched, 2 lying down. */
  stance = 0; private peek = 0;
  yaw = 0; pitch = 0; weapon = 0; rocket = true; active = false;
  /** Third-person view. First person is the default; the choice is remembered. */
  tpp = load('jf-view', 'fpp') === 'tpp';
  onView = () => {}; onScores = (_show: boolean) => {};
  setView(tpp: boolean) { this.tpp = tpp; save('jf-view', tpp ? 'tpp' : 'fpp'); this.onView(); }
  sens = Number(load('jf-sens', '1')) || 1;
  onPause = () => {};
  private keys = new Set<string>(); private mouse = 0; private pulse = 0; private hop = false;
  private stick = { id: -1, x: 0, y: 0 }; private look = new Map<number, { x: number; y: number }>(); private held = new Set<string>(); private adsOn = false; private adsUntil = 0;
  /** Firing raises the sights by itself, if the player wants that. */
  autoAds = load('jf-autoads', 'on') === 'on';

  constructor(private canvas: HTMLCanvasElement) {
    addEventListener('keydown', (e) => {
      if (!this.active || (e.target as HTMLElement).tagName === 'INPUT') return;
      if (['Space', 'Tab'].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      if (/^Digit[1234]$/.test(e.code)) this.pick(Number(e.code[5]) - 1);
      if (e.code === 'KeyV') this.setView(!this.tpp);
      if (e.code === 'Tab') this.onScores(true);
      if (e.code === 'KeyC') this.pose(1);
      if (e.code === 'KeyZ' || e.code === 'KeyX') this.pose(2);
      if (e.code.startsWith('Shift') && !this.scoped) this.stance = 0;
      if (e.code === 'KeyB') { this.semi = !this.semi; this.onMode(); }
      if (e.code === 'Space') this.hop = true;
      if (e.code === 'KeyR') this.pulse |= B.RELOAD;
      if (e.code === 'KeyG') this.pulse |= B.NADE;
      if (e.code === 'KeyF') this.pulse |= B.SMOKE;
    });
    addEventListener('keyup', (e) => { this.keys.delete(e.code); if (e.code === 'Tab') this.onScores(false); });
    addEventListener('blur', () => this.clear());
    document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement) { this.clear(); if (this.active && !TOUCH) this.onPause(); } });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('mousedown', (e) => { if (!this.locked) return; this.mouse |= e.button === 2 ? 2 : e.button === 0 ? 1 : 0; });
    addEventListener('mouseup', (e) => { this.mouse &= e.button === 2 ? ~2 : e.button === 0 ? ~1 : ~0; });
    addEventListener('mousemove', (e) => { if (this.locked) this.turn(e.movementX * 0.0022, e.movementY * 0.0022); });
    addEventListener('wheel', (e) => { if (!this.locked) return; if (this.scoped) this.power = e.deltaY < 0 ? 8 : 4; else this.swap(Math.sign(e.deltaY)); }, { passive: true });
    if (TOUCH) this.touch();
  }
  get locked() { return this.active && document.pointerLockElement === this.canvas; }
  /** Rifle fires one shot per click. */ semi = false; onMode = () => {}; /** Shift in the sniper scope: breath held. */ breath = false;
  zoom = 1; slow = 1; /** Looking through the sniper scope: the wheel changes its power, 4 or 8 times. */ scoped = false; power = 4;
  private turn(dx: number, dy: number) {
    const k = this.sens * this.zoom * this.slow;
    this.yaw -= dx * k; this.pitch = Math.max(-1.4, Math.min(1.4, this.pitch - dy * k));
  }
  /** Same key again stands up. */
  private pose(n: number) { this.stance = this.stance === n ? 0 : n; this.onStance(); }
  onStance = () => {};
  private pick(n: number) { if (n < 3 || this.rocket) this.weapon = n; }
  private swap(d: number) { const n = this.rocket ? WEAPONS.length : 3; this.weapon = (this.weapon + d + n) % n; }
  private clear() { this.keys.clear(); this.mouse = 0; this.held.clear(); this.onScores(false); }

  capture() {
    this.active = true;
    if (TOUCH) {
      document.documentElement.requestFullscreen?.().then(() => (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape')).catch(() => {});
      return;
    }
    const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
    p?.catch?.(() => this.onPause()); // the browser only allows this after a click
  }
  release() { this.active = false; this.clear(); this.adsOn = false; if (document.pointerLockElement) document.exitPointerLock(); }

  private touch() {
    document.body.classList.add('touch'); $('#touch').hidden = false;
    const knob = $('#stick i');
    const move = (x: number, y: number) => {
      const r = $('#stick').getBoundingClientRect(), k = r.width / 2;
      let dx = (x - r.left - k) / k, dy = (y - r.top - k) / k; const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; }
      this.stick.x = dx; this.stick.y = dy; knob.style.transform = `translate(${dx * 42}px,${dy * 42}px)`;
    };
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      if (e.clientX < innerWidth * 0.4 && this.stick.id < 0) { this.stick.id = e.pointerId; move(e.clientX, e.clientY); }
      else this.look.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    const drag = (e: PointerEvent) => {
      if (e.pointerId === this.stick.id) return move(e.clientX, e.clientY);
      const p = this.look.get(e.pointerId); if (!p) return;
      this.turn((e.clientX - p.x) * 0.0055, (e.clientY - p.y) * 0.0055); p.x = e.clientX; p.y = e.clientY;
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId === this.stick.id) { this.stick = { id: -1, x: 0, y: 0 }; knob.style.transform = ''; }
      this.look.delete(e.pointerId);
    };
    addEventListener('pointermove', drag); addEventListener('pointerup', up); addEventListener('pointercancel', up);
    for (const b of document.querySelectorAll<HTMLButtonElement>('#touch button')) {
      const k = b.dataset.k!;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault(); b.setPointerCapture(e.pointerId);
        if (k === 'fire' || k === 'jump' || k === 'nade' || k === 'smoke') { this.held.add(k); b.classList.add('on'); this.look.set(e.pointerId, { x: e.clientX, y: e.clientY }); } // drag on FIRE also aims
        if (k === 'ads') b.classList.toggle('on', this.adsOn = !this.adsOn);
        if (k === 'reload') this.pulse |= B.RELOAD;
        if (k === 'nade') this.pulse |= B.NADE;
        if (k === 'smoke') this.pulse |= B.SMOKE;
        if (k === 'ads' && this.adsOn) this.power = 4;
        if (k === 'swap') { if (this.scoped) this.power = this.power > 4 ? 4 : 8; else this.swap(1); }
        if (k === 'crouch') this.pose(1);
        if (k === 'prone') this.pose(2);
        if (k === 'view') this.setView(!this.tpp);
      });
      const off = () => { this.held.delete(k); if (k !== 'ads') b.classList.remove('on'); };
      b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off);
    }
  }

  /** Aiming with a wall right in front leans out on the side that is open. */
  private cover(s: Sim): number {
    const from: V3 = [s.x, s.y + s.h, s.z], d = forward(this.yaw, 0), near = rayWorld(...from, ...d, 2.2); if (near > 2) return 0;
    const open = (k: number) => {
      const rx = Math.cos(this.yaw) * k, rz = -Math.sin(this.yaw) * k; if (rayWorld(...from, rx, 0, rz, LEAN + 0.2) < LEAN + 0.19) return 0;
      return rayWorld(from[0] + rx * LEAN, from[1] - 0.06, from[2] + rz * LEAN, ...d, 12);
    };
    const l = open(-1), r = open(1), best = Math.max(l, r); if (best < near + 3) return 0;
    return this.peek && (this.peek < 0 ? l : r) >= near + 3 ? this.peek : l > r ? -1 : 1;
  }

  /** Buttons and movement for one tick. */
  sample(s: Sim): { b: number; mx: number; mz: number } {
    if (!this.active || (!TOUCH && !this.locked)) return { b: 0, mx: 0, mz: 0 };
    const k = (c: string) => (this.keys.has(c) ? 1 : 0);
    let mx = k('KeyD') - k('KeyA') + k('ArrowRight') - k('ArrowLeft'), mz = k('KeyW') - k('KeyS') + k('ArrowUp') - k('ArrowDown'), b = this.pulse;
    this.pulse = 0;
    if (TOUCH) { mx = this.stick.x; mz = -this.stick.y; if (mz > 0.85) b |= B.SPRINT; }
    const shift = !!(k('ShiftLeft') || k('ShiftRight')); this.breath = shift && this.scoped;
    if (shift && !this.scoped) b |= B.SPRINT;
    if (this.semi) b |= B.SEMI;
    if ((this.mouse & 1) || this.held.has('fire')) b |= B.FIRE;
    const now = performance.now(); if (b & B.FIRE) this.adsUntil = now + 90; // stays up a moment after the last shot, so the sights do not flicker
    if ((this.mouse & 2) || this.adsOn || (this.autoAds && now < this.adsUntil && !(b & B.SPRINT && !(b & B.FIRE)))) b |= B.ADS;
    if (k('KeyG') || this.held.has('nade')) b |= B.NADE; else if (k('KeyF') || this.held.has('smoke')) b |= B.SMOKE; // hold to aim the throw, let go to throw
    const hop = this.hop || k('Space') || this.held.has('jump'); this.hop = false; // a quick tap between two ticks still counts
    if (hop) { if (this.stance) { this.stance = 0; this.onStance(); this.keys.delete('Space'); this.held.delete('jump'); } else b |= B.JUMP; }
    if (b & B.SPRINT && this.stance) { this.stance = 0; this.onStance(); }
    b |= [0, B.CROUCH, B.PRONE][this.stance];
    const by = k('KeyE') - k('KeyQ'); this.peek = by || (b & B.ADS && s.st < 2 ? this.cover(s) : 0);
    if (this.peek) b |= this.peek < 0 ? B.LEANL : B.LEANR;
    return { b, mx, mz };
  }
}
