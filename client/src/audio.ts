// All sounds are synthesised, so there is nothing to download or license.
import { MIN } from './materials.ts';
const MAX = MIN ? 10 : 32; let playing = 0; // sounds at once: each one costs processor time
let ctx: AudioContext | null = null, out: GainNode, noise: AudioBuffer, rev: ConvolverNode | null = null, mus: GainNode;
export let muted = false;
export function setMuted(m: boolean) { muted = m; if (ctx) out.gain.value = m ? 0 : 0.6; }

export function unlock() {
  if (ctx) { void ctx.resume(); return; }
  ctx = new AudioContext();
  const limit = ctx.createDynamicsCompressor(); out = ctx.createGain(); out.gain.value = muted ? 0 : 0.6; out.connect(limit).connect(ctx.destination);
  noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  mus = ctx.createGain(); mus.gain.value = 0; mus.connect(out);
  if (!MIN) { // a room for shots to echo in: noise that dies away, softened so it is not hissy
    rev = ctx.createConvolver(); const n = Math.floor(ctx.sampleRate * 1.7), imp = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const x = imp.getChannelData(c); let last = 0; for (let i = 0; i < n; i++) { last += (Math.random() * 2 - 1 - last) * 0.35; x[i] = last * (1 - i / n) ** 3.2; } }
    rev.buffer = imp; const wet = ctx.createGain(); wet.gain.value = 0.9; rev.connect(wet).connect(out);
  }
  if (wantMusic) music(true);
}
/** Send a sound into the reverb: wet is how much of it. */
function send(node: AudioNode, wet: number) { if (!rev || !ctx || wet <= 0.01) return; const g = ctx.createGain(); g.gain.value = wet; node.connect(g).connect(rev); }
function burst(len: number, vol: number, freq: number, pan: number, type: BiquadFilterType = 'lowpass', end = freq * 0.25, wet = 0, delay = 0) {
  if (!ctx || playing > MAX) return; const t = ctx.currentTime + delay;
  const s = ctx.createBufferSource(); s.buffer = noise; const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(Math.max(40, end), t + len);
  const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + len); const p = ctx.createStereoPanner(); p.pan.value = pan;
  s.connect(f).connect(g).connect(p).connect(out); send(p, wet); s.start(t, Math.random()); s.stop(t + len); playing++; s.onended = () => { playing--; p.disconnect(); };
}
function tone(f0: number, f1: number, len: number, vol: number, pan = 0, type: OscillatorType = 'sine', delay = 0, wet = 0) {
  if (!ctx) return; const t = ctx.currentTime + delay; const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + len);
  const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + len); const p = ctx.createStereoPanner(); p.pan.value = pan; o.connect(g).connect(p).connect(out); send(p, wet); o.start(t); o.stop(t + len);
}
/** dist in metres, pan -1 to 1. Far shots arrive late, dull and with more echo, as in the real thing. */
export function gun(w: number, dist: number, pan: number) {
  const v = 1 / (1 + dist * 0.045), far = Math.max(600, 6500 - dist * 70), wet = Math.min(0.7, 0.12 + dist * 0.007), at = Math.min(0.9, dist / 340);
  burst([0.13, 0.28, 0.3, 0.45][w], [0.5, 0.8, 0.85, 0.7][w] * v, w === 3 ? far * 0.4 : far, pan, 'lowpass', undefined, wet, at); tone([170, 120, 140, 90][w], 45, [0.09, 0.16, 0.2, 0.3][w], 0.7 * v, pan, 'sine', at, wet);
  burst([0.5, 0.8, 1.3, 0.9][w], 0.13 * v, 1100, pan, 'lowpass', undefined, wet, at);
  if (dist < 70 && w < 3) burst(0.035, 0.3 * v, 4800, pan, 'bandpass', 2600, wet * 0.5, at); // the sharp crack of a close shot
}
export const boom = (dist: number, pan: number) => { const v = 1 / (1 + dist * 0.03), at = Math.min(0.9, dist / 340), wet = Math.min(0.8, 0.3 + dist * 0.008); burst(1.5, 1.1 * v, 1400, pan, 'lowpass', 60, wet, at); tone(90, 28, 0.7, 1 * v, pan, 'sine', at, wet); };
/** A round striking something: each material has its own voice, and it carries less far than a shot. */
export function impact(surf: string, dist: number, pan: number) {
  if (dist > 60) return; const v = 1 / (1 + dist * 0.12), at = Math.min(0.2, dist / 340);
  if (surf === 'metal') { burst(0.05, 0.5 * v, 5200, pan, 'bandpass', 2600, 0.1, at); tone(1900 + Math.random() * 600, 1300, 0.12, 0.2 * v, pan, 'triangle', at); if (Math.random() < 0.5) tone(3000, 800, 0.35, 0.07 * v, pan, 'sawtooth', at + 0.02); }
  else if (surf === 'wood') { burst(0.07, 0.55 * v, 1500, pan, 'lowpass', 300, 0.05, at); tone(190, 90, 0.07, 0.3 * v, pan, 'sine', at); }
  else if (surf === 'glass') { burst(0.12, 0.45 * v, 7000, pan, 'highpass', 4000, 0.1, at); tone(3600, 2400, 0.1, 0.15 * v, pan, 'triangle', at); }
  else if (surf === 'rock') { burst(0.06, 0.55 * v, 3200, pan, 'bandpass', 1400, 0.1, at); tone(260, 120, 0.05, 0.2 * v, pan, 'sine', at); }
  else if (surf === 'rubber') { burst(0.08, 0.35 * v, 900, pan, 'lowpass', 200, 0.03, at); }
  else burst(0.1, 0.35 * v, 700, pan, 'lowpass', 160, 0.05, at); // earth, sand, snow: a dull thump
}
/** A damaged barrel: a hollow clang. */
export const clang = (dist: number, pan: number) => { const v = 1 / (1 + dist * 0.08); tone(420, 380, 0.5, 0.25 * v, pan, 'triangle'); tone(1130, 1000, 0.3, 0.1 * v, pan, 'sine'); burst(0.04, 0.4 * v, 4000, pan, 'bandpass', 2200); };
/** A bullet passing close to your head. */
export const whiz = (pan: number) => { burst(0.14, 0.4, 5200, pan, 'bandpass', 1400); tone(3200, 700, 0.12, 0.08, pan, 'sawtooth'); };
export const hitTick = (head: boolean) => tone(head ? 1900 : 1250, head ? 1500 : 900, 0.06, 0.25, 0, 'triangle');
export const killSound = () => { tone(620, 620, 0.09, 0.22, 0, 'triangle'); tone(930, 930, 0.2, 0.22, 0, 'triangle', 0.09); };
export const pickSound = () => { tone(520, 780, 0.1, 0.22, 0, 'triangle'); tone(780, 1170, 0.16, 0.22, 0, 'triangle', 0.08); };
export const streakSound = (n: number) => { for (let i = 0; i < Math.min(5, n + 1); i++) tone(440 * 1.26 ** i, 440 * 1.26 ** i, 0.16, 0.2, 0, 'sawtooth', 0.1 + i * 0.08); };
export const hurtSound = () => burst(0.16, 0.45, 520, 0);
/** Dying: a heavy thump and a high ringing that fades. */
export const deathSound = () => { tone(80, 30, 0.5, 0.8, 0); burst(0.3, 0.5, 400, 0); tone(3300, 3000, 1.8, 0.05, 0, 'sine', 0.1); };
/** Low health: a double heartbeat. */
export const heartbeat = () => { tone(62, 38, 0.16, 0.55, 0); tone(54, 34, 0.18, 0.4, 0, 'sine', 0.2); };
export const gasp = () => burst(0.5, 0.14, 1500, 0, 'bandpass', 600);
/** Menu buttons. */
export const uiHover = () => tone(1500, 1500, 0.025, 0.05, 0, 'triangle');
export const uiClick = () => { tone(900, 700, 0.06, 0.12, 0, 'triangle'); burst(0.03, 0.08, 3500, 0, 'bandpass'); };
export const uiBack = () => tone(600, 380, 0.09, 0.12, 0, 'triangle');
export const click = () => burst(0.04, 0.22, 3200, 0, 'bandpass');
export const reloadSound = () => { click(); setTimeout(click, 420); setTimeout(click, 1150); };
export const pin = () => { burst(0.05, 0.2, 5200, 0.1, 'bandpass'); tone(2600, 1900, 0.07, 0.07, 0.1, 'triangle', 0.16); };
export const toss = () => burst(0.22, 0.16, 900, 0.2, 'bandpass', 2400);
/** Pump or bolt worked between two shots. */
export const rack = (w: number) => { const at = w === 1 ? [230, 400] : [370, 560, 720, 880]; at.forEach((ms, i) => setTimeout(() => burst(0.055, 0.2, i % 2 ? 2100 : 3000, 0.1, 'bandpass'), ms)); };
export const bounce = (dist: number, pan: number) => burst(0.05, 0.22 / (1 + dist * 0.12), 2600, pan, 'bandpass');
export const hiss = (dist: number, pan: number) => { const v = 1 / (1 + dist * 0.06); burst(0.12, 0.5 * v, 1200, pan); burst(1.9, 0.3 * v, 5200, pan, 'bandpass', 2600); };
export const brass = () => { tone(4300, 3900, 0.05, 0.02, 0.35, 'triangle', 0.42); tone(5100, 4700, 0.05, 0.015, 0.35, 'triangle', 0.55); };
/** What the ground is made of, as far as the sound of a footstep goes. */
export type Floor = 'grass' | 'sand' | 'snow' | 'mud' | 'hard' | 'wood' | 'metal' | 'water';
/** One footstep. vol 1 is your own foot; somebody else's is quieter the further away, and gone after about 30 m. */
export function step(floor: Floor, vol: number, pan: number, run: boolean) {
  const v = vol * (run ? 1 : 0.6), r = run ? 1.25 : 1;
  switch (floor) {
    case 'grass': burst(0.1, 0.3 * v, 2300, pan, 'lowpass', 600); burst(0.06, 0.1 * v, 4200, pan, 'bandpass', 3000); break;
    case 'sand': burst(0.16, 0.14 * v, 1400, pan, 'bandpass', 500); burst(0.07, 0.05 * v, 2600, pan, 'bandpass', 1500, 0, 0.04); break;
    case 'snow': burst(0.05, 0.12 * v, 3200, pan, 'bandpass', 1800); burst(0.07, 0.1 * v, 2600, pan, 'bandpass', 1200, 0, 0.05); tone(110, 60, 0.07, 0.06 * v, pan); break;
    case 'mud': burst(0.14, 0.2 * v, 650, pan, 'lowpass', 150); tone(95, 55, 0.1, 0.1 * v, pan); break;
    case 'hard': burst(0.04, 0.22 * v, 2100 * r, pan, 'bandpass', 900); tone(140, 80, 0.05, 0.12 * v, pan); break;
    case 'wood': tone(190, 115, 0.09, 0.22 * v, pan, 'triangle'); burst(0.05, 0.12 * v, 1000, pan, 'bandpass', 500); break;
    case 'metal': tone(820, 760, 0.16, 0.07 * v, pan, 'square'); tone(1250, 1200, 0.12, 0.04 * v, pan, 'sine'); burst(0.04, 0.2 * v, 2600, pan, 'bandpass', 1400); tone(120, 70, 0.06, 0.1 * v, pan); break;
    case 'water': burst(0.22, 0.22 * v, 900, pan, 'bandpass', 2600); burst(0.12, 0.1 * v, 3500, pan, 'bandpass', 1800, 0, 0.05); break;
  }
}
/** Hitting the ground after a jump or fall. power 0 to 1 is how hard; vol is how near. */
export function land(floor: Floor, power: number, vol: number, pan: number) {
  const v = vol * (0.7 + power * 1.3);
  step(floor, v, pan, true); setTimeout(() => step(floor, v * 0.55, pan, true), 70); // both feet
  tone(105, 42, 0.12 + power * 0.14, (0.18 + power * 0.4) * vol, pan);
  if (power > 0.65) burst(0.25, 0.16 * vol, 600, pan, 'lowpass', 150); // gear rattling on a hard landing
}
/** Pushing off the ground. */
export const jump = (floor: Floor, vol: number, pan: number) => step(floor, vol * 0.7, pan, false);
/** Somebody else's step: quieter with distance. */
export const stepAt = (floor: Floor, dist: number, pan: number, run: boolean) => { const v = Math.max(0, 1 - dist / 30) ** 1.5; if (v > 0.02) step(floor, v * 1.4, pan, run); };
/** A bullet hitting somebody. */
export const thud = (dist: number, pan: number) => { const v = 1 / (1 + dist * 0.07); burst(0.07, 0.4 * v, 1500, pan); tone(190, 70, 0.08, 0.35 * v, pan); };

/** Countdown: a short beep for each second, a longer higher one when play begins. */
export const beep = (go: boolean) => go ? (tone(880, 880, 0.5, 0.3, 0, 'triangle'), tone(1320, 1320, 0.5, 0.15, 0, 'sine')) : tone(560, 560, 0.14, 0.25, 0, 'triangle');

// --- Menu music: a slow, wide cinematic loop made from a few oscillators. Chords A minor, F, C, G; one chord every four beats.
let wantMusic = false, mTimer = 0, mNext = 0, mBeat = 0;
const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]], BPM = 72, hz = (n: number) => 440 * 2 ** ((n - 69) / 12);
function pad(notes: number[], t: number, len: number) {
  const lp = ctx!.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(350, t); lp.frequency.linearRampToValueAtTime(1300, t + len * 0.6); lp.frequency.linearRampToValueAtTime(500, t + len);
  const g = ctx!.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.15, t + len * 0.4); g.gain.linearRampToValueAtTime(0.0001, t + len + 0.6); lp.connect(g); g.connect(mus); send(g, 0.5);
  for (const n of notes) for (const d of MIN ? [0] : [-7, 7]) { const o = ctx!.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz(n); o.detune.value = d; o.connect(lp); o.start(t); o.stop(t + len + 0.7); }
}
function note(f: number, t: number, len: number, vol: number, type: OscillatorType = 'triangle', wet = 0) { const o = ctx!.createOscillator(); o.type = type; o.frequency.value = f; const g = ctx!.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0003, t + len); o.connect(g).connect(mus); send(g, wet); o.start(t); o.stop(t + len + 0.05); }
function drum(t: number, big: boolean) { const o = ctx!.createOscillator(); o.frequency.setValueAtTime(big ? 110 : 150, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.28); const g = ctx!.createGain(); g.gain.setValueAtTime(big ? 0.5 : 0.28, t); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.4); o.connect(g).connect(mus); send(g, 0.35); o.start(t); o.stop(t + 0.45); }
function swell(t: number, len: number) { const s = ctx!.createBufferSource(); s.buffer = noise; const f = ctx!.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(600, t); f.frequency.exponentialRampToValueAtTime(5000, t + len); const g = ctx!.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.06, t + len * 0.95); g.gain.linearRampToValueAtTime(0.0001, t + len + 0.2); s.connect(f).connect(g).connect(mus); s.start(t, 0); s.stop(t + len + 0.3); }
function bar() {
  const spb = 60 / BPM, t = mNext, c = CHORDS[Math.floor(mBeat / 4) % 4], first = mBeat % 16 === 0;
  pad(c, t, spb * 4); note(hz(c[0] - 12), t, spb * 3.8, 0.22, 'sine'); // slow bass
  drum(t, true); drum(t + spb * 2, false); if (first && t - spb * 2 > ctx!.currentTime) swell(t - spb * 2, spb * 2);
  if (mBeat % 16 >= 8) for (let i = 0; i < 8; i++) if (i % 2 === 0 || Math.random() < 0.3) note(hz(c[i % 3] + 12), t + i * spb * 0.5, spb * 1.2, 0.06, 'triangle', 0.6); // a plucked line in the second half
  mBeat += 4; mNext += spb * 4;
}
function schedule() { if (!ctx) return; if (mNext < ctx.currentTime) mNext = ctx.currentTime + 0.1; while (mNext < ctx.currentTime + 2.5) bar(); }
/** Menu music on or off, fading over a couple of seconds. Starts as soon as the browser allows sound. */
export function music(on: boolean) {
  wantMusic = on; if (!ctx) return; void ctx.resume();
  const t = ctx.currentTime; mus.gain.cancelScheduledValues(t); mus.gain.setValueAtTime(mus.gain.value, t); mus.gain.linearRampToValueAtTime(on ? 0.5 : 0, t + (on ? 2.5 : 1.2));
  if (on && !mTimer) { mNext = 0; mBeat = 0; schedule(); mTimer = window.setInterval(schedule, 500); }
  if (!on && mTimer) setTimeout(() => { if (!wantMusic && mTimer) { clearInterval(mTimer); mTimer = 0; } }, 1500);
}
/** A short rising chord when a match ends: bright for a win, low for a loss. */
export const stinger = (win: boolean) => { const base = win ? [60, 64, 67, 72] : [57, 60, 64, 52]; base.forEach((n, i) => { note(hz(n), ctx ? ctx.currentTime + i * 0.12 : 0, win ? 1.8 : 2.2, 0.16, win ? 'triangle' : 'sawtooth', 0.5); }); if (ctx) drum(ctx.currentTime, true); };

// --- In a match: wind that comes and goes, and now and then a fight far away.
let wind: { src: AudioBufferSourceNode; g: GainNode } | null = null, farTimer = 0, windTimer = 0;
export function ambient(on: boolean) {
  if (!ctx) return;
  if (on && !wind) {
    const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true; const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 420; f.Q.value = 0.6; const g = ctx.createGain(); g.gain.value = 0.02; src.connect(f).connect(g).connect(out); src.start();
    wind = { src, g }; windTimer = window.setInterval(() => { if (ctx && wind) wind.g.gain.linearRampToValueAtTime(0.012 + Math.random() * 0.035, ctx.currentTime + 4); }, 4000);
    if (!MIN) { const far = () => { farTimer = window.setTimeout(() => { if (!wind) return; const n = 1 + Math.floor(Math.random() * 5), pan = Math.random() * 1.6 - 0.8, w = Math.random() < 0.7 ? 0 : 2; for (let i = 0; i < n; i++) setTimeout(() => gun(w, 110 + Math.random() * 90, pan), i * (w ? 1500 : 110 + Math.random() * 80)); far(); }, 7000 + Math.random() * 14000); }; far(); }
  } else if (!on && wind) { clearInterval(windTimer); clearTimeout(farTimer); const w = wind; wind = null; w.g.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.8); setTimeout(() => { w.src.stop(); w.src.disconnect(); }, 1000); }
}

/** The last seconds of a match. The first call is a rising alarm, the rest are ticks that get higher. */
export const warn = (n: number) => n > 10 ? (tone(520, 520, 0.18, 0.22, 0, 'square'), tone(780, 780, 0.3, 0.22, 0, 'square', 0.22)) : tone(700 + (10 - n) * 60, 700 + (10 - n) * 60, 0.1, 0.22, 0, 'square');

/** Something breaks apart: planks split, a metal box buckles, glass goes. */
export function smash(kind: 'wood' | 'metal' | 'glass', dist: number, pan: number) {
  if (dist > 90) return; const v = 1 / (1 + dist * 0.07), at = Math.min(0.3, dist / 340);
  if (kind === 'wood') { burst(0.28, 0.8 * v, 2200, pan, 'lowpass', 400, 0.12, at); tone(140, 55, 0.22, 0.6 * v, pan, 'sine', at); for (let i = 0; i < 4; i++) { burst(0.03, 0.5 * v, 2600, pan, 'bandpass', 1700 + i * 300, 0.05, at + 0.04 + i * 0.05 + Math.random() * 0.03); tone(260 - i * 30, 110, 0.05, 0.22 * v, pan, 'triangle', at + 0.05 + i * 0.06); } }
  else if (kind === 'metal') { burst(0.3, 0.7 * v, 3400, pan, 'bandpass', 1800, 0.2, at); tone(300, 140, 0.4, 0.4 * v, pan, 'triangle', at); tone(870, 600, 0.3, 0.16 * v, pan, 'square', at + 0.03); for (let i = 0; i < 3; i++) tone(1500 + i * 400, 900, 0.2, 0.08 * v, pan, 'triangle', at + 0.08 + i * 0.07); }
  else { burst(0.4, 0.6 * v, 8000, pan, 'highpass', 3500, 0.15, at); for (let i = 0; i < 7; i++) tone(2600 + Math.random() * 2800, 1800, 0.08, 0.1 * v, pan, 'triangle', at + 0.04 + i * 0.045); }
}
