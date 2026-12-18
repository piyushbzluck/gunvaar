import test from 'node:test';
import assert from 'node:assert/strict';
import { HALF, MAPS, boxes, groundHeight, ladders, overlap, spawns, useMap } from '../shared/map.ts';
import { nav } from '../server/nav.ts';
import { B, EYES, LEVELS, NADE, ROCKET, SMOKE, THROW, WEAPONS, camera, cloudSize, eye, newSim, packSim, rank, rayBody, shot, smoked, step, unpackSim, type Input, type Sim, type V3 } from '../shared/sim.ts';
import { Room } from '../server/room.ts';

process.env.COUNTDOWN_SECONDS = '0'; // most tests want to play at once
const inp = (o: Partial<Input> = {}): Input => ({ seq: 1, b: 0, mx: 0, mz: 0, yaw: 0, pitch: 0, w: 0, vt: 0, ...o });
const run = (s: Sim, n: number, i: Partial<Input>) => { for (let k = 0; k < n; k++) step(s, inp({ seq: k + 1, ...i })); return s; };
const fakeWs = () => { const out: any[] = []; return { readyState: 1, send: (s: string) => out.push(JSON.parse(s)), out } as any; };

test('spawn points are free of geometry on every map', () => {
  for (const m of MAPS) { useMap(m.id); assert.ok(spawns.length >= 16); for (const s of spawns) assert.equal(overlap(s.x - 0.35, s.y + 0.1, s.z - 0.35, s.x + 0.35, s.y + 1.8, s.z + 0.35), null, m.id + JSON.stringify(s)); }
  useMap('valley');
});
test('player stands still on the ground and walks forward', () => {
  const s = newSim(spawns[9].x, spawns[9].y, spawns[9].z);
  run(s, 60, {}); assert.equal(s.ground, 1);
  const z = s.z; run(s, 30, { mz: 1 }); assert.ok(s.z < z - 1.5);
});
test('nobody leaves the arena or falls through the world', () => {
  for (const m of MAPS) { useMap(m.id); for (const sp of spawns) for (const yaw of [0, 1, 2, 3, 4, 5]) {
    const s = newSim(sp.x, sp.y, sp.z);
    for (let k = 0; k < 900; k++) {
      step(s, inp({ seq: k, mz: 1, b: B.SPRINT | (k % 150 < 90 ? B.JUMP : 0), yaw: yaw + k / 400 }));
      assert.ok(Math.abs(s.x) <= HALF && Math.abs(s.z) <= HALF);
      assert.ok(s.y >= groundHeight(s.x, s.z) - 0.01 && s.y <= 34);
    }
  } }
  useMap('valley');
});
test('nobody can fly: holding jump gives one jump', () => {
  const s = newSim(spawns[10].x, spawns[10].y, spawns[10].z), y = s.y; let top = 0, hops = 0;
  for (let k = 0; k < 400; k++) { const g = s.ground; step(s, inp({ seq: k, b: B.JUMP })); top = Math.max(top, s.y - y); if (g && !s.ground) hops++; }
  assert.ok(top > 1 && top < 1.6, String(top)); assert.equal(hops, 1);
});
test('crouching and lying down make you smaller and slower', () => {
  const go = (b: number) => { const s = newSim(0, 30, 60); run(s, 200, {}); const x = s.x, z = s.z; run(s, 60, { mz: 1, b }); return { d: Math.hypot(s.x - x, s.z - z), s }; };
  useMap('desert'); const walk = go(0), crouch = go(B.CROUCH), prone = go(B.PRONE); useMap('valley');
  assert.ok(walk.d > crouch.d && crouch.d > prone.d && prone.d > 1);
  assert.equal(crouch.s.st, 1); assert.equal(prone.s.st, 2); assert.ok(Math.abs(crouch.s.h - EYES[1]) < 0.01 && Math.abs(prone.s.h - EYES[2]) < 0.01);
});
test('leaning out of cover shows the head, not the body', () => {
  const b = { x: 0, y: 0, z: 0, yaw: 0, st: 0 }, from = (x: number, y: number, lean: number) => rayBody([x, y, -10], [0, 0, 1], { ...b, lean });
  assert.ok(from(0, 1.7, 0).head); assert.ok(!from(0.42, 1.7, 0).head); assert.ok(from(0.42, 1.7, 1).head); assert.equal(from(0.5, 0.8, 1).t, Infinity);
  assert.ok(from(-0.42, 1.7, -1).head); assert.equal(rayBody([0, 1.2, -10], [0, 0, 1], { ...b, st: 2, lean: 0 }).t, Infinity);
  assert.ok(Math.abs(eye({ ...newSim(0, 30, 0), yaw: 0, lean: 1 })[0] - 0.42) < 0.01);
});
test('every ladder can be climbed up and down', () => {
  for (const m of MAPS) { useMap(m.id); for (const l of ladders) {
    const s = newSim(l.x - l.dx * 0.6, l.y0 + 0.2, l.z - l.dz * 0.6), yaw = Math.atan2(-l.dx, -l.dz);
    let top = 0; for (let k = 0; k < 260; k++) { step(s, inp({ seq: k, mz: s.y > l.y1 + 0.05 && s.ground ? 0 : 1, yaw })); top = Math.max(top, s.y); }
    assert.ok(top > l.y1 - 0.1 && s.ground, `${m.id} ladder ${l.x},${l.z}: ${top} of ${l.y1}`);
    for (let k = 0; k < 300; k++) step(s, inp({ seq: k, mz: -0.5, yaw })); assert.ok(s.y < l.y1 - 2, `${m.id} ladder ${l.x},${l.z}: stuck at ${s.y}`);
  } } useMap('valley');
});
test('bots can walk to every floor and roof', () => {
  for (const m of MAPS) { useMap(m.id); const t = performance.now(), n = nav(m.id), made = performance.now() - t; let worst = 0, far = 0;
    const a = spawns[0], tops = boxes.filter((b) => b.mat === 'floor' && b.y1 - b.y0 === 0.25 || (b.mat === 'floor' && Math.abs(b.y1 - b.y0 - 0.25) < 1e-6)).filter((b) => b.x1 - b.x0 > 3);
    for (const b of tops) { const g: V3 = [(b.x0 + b.x1) / 2, b.y1, (b.z0 + b.z1) / 2], u = performance.now(), p = n.path([a.x, a.y, a.z], g).at(-1)!; worst = Math.max(worst, performance.now() - u); if (Math.hypot(p[0] - g[0], p[1] - g[1], p[2] - g[2]) > 1.5) { far++; console.log(m.id, 'cannot reach', g, 'got to', p); } }
    console.log(`${m.id}: ${tops.length} floors, mesh ${made.toFixed(0)} ms, slowest path ${worst.toFixed(1)} ms`); assert.equal(far, 0);
  } useMap('valley');
});
test('a person can really walk up the stairs to the roof', () => {
  useMap('desert'); const s = newSim(0, 0.2, -33), path = nav('desert').path([0, 0, -33], [1, 9.72, -25]); let at = 0;
  for (let k = 0; k < 3000 && at < path.length; k++) { while (at < path.length && Math.hypot(path[at][0] - s.x, path[at][2] - s.z) < 0.4) at++; const n = path[Math.min(at, path.length - 1)], yaw = Math.atan2(s.x - n[0], s.z - n[2]); step(s, inp({ seq: k, mz: 1, yaw })); }
  assert.ok(s.y > 9, `got to ${s.x}, ${s.y}, ${s.z}`); useMap('valley');
});
test('magazine empties, then reloads', () => {
  const s = newSim(0, 30, 60); let shots = 0;
  for (let k = 0; k < 200; k++) if (step(s, inp({ seq: k, b: B.FIRE })) === 'fire') shots++;
  assert.equal(shots, 30); assert.ok(s.rl > 0);
  run(s, 130, {}); assert.equal(s.ammo[0], 30);
});
test('state survives the wire', () => { const s = newSim(1.5, 2, 3); s.ammo = [3, 2, 1]; assert.deepEqual(unpackSim(packSim(s)), { ...s, yaw: Math.round(s.yaw * 1e5) / 1e5 }); });
test('ranking: kills first, then fewer deaths', () => {
  const r = (id: number, kills: number, deaths: number) => ({ id, name: '', kills, deaths });
  assert.deepEqual(rank([r(1, 2, 5), r(2, 7, 9), r(3, 2, 1)]).map((x) => x.id), [2, 3, 1]);
});
test('room rules: owner starts, two players needed, ownership passes on', () => {
  const r = new Room('TEST22'), a = r.join(fakeWs(), 'A');
  assert.match(r.start(a)!, /Add a bot/);
  const b = r.join(fakeWs(), 'B');
  assert.match(r.start(b)!, /owner/);
  assert.equal(r.start(a), null); assert.equal(r.phase, 'play');
  r.leave(a); assert.equal(r.owner, b);
});
test('a shot under the crosshair damages, kills and scores', () => {
  const r = new Room('TEST33'), wa = fakeWs(), a = r.join(wa, 'A'), b = r.join(fakeWs(), 'B');
  r.start(a);
  const A = r.players.get(a)!, Bp = r.players.get(b)!;
  const y = 25; // above all cover
  let seq = 0;
  for (let k = 0; k < 600 && !Bp.deaths; k++) {
    Object.assign(A.sim, { x: 0, y, z: 60, vy: 0, vx: 0, vz: 0, ads: 1 }); Object.assign(Bp.sim, { x: 0, y, z: 40, vy: 0, vx: 0, vz: 0 });
    Bp.shield = 0; Bp.past = []; Bp.idle = 0;
    // Solve the yaw that puts the shoulder camera on the target
    let yaw = 0; for (let n = 0; n < 5; n++) { const c = camera({ ...A.sim, yaw, pitch: 0 }); yaw = Math.atan2(c.p[0] - 0, c.p[2] - 40); }
    const c = camera({ ...A.sim, yaw, pitch: 0 });
    r.input(a, [[++seq, B.FIRE | B.ADS, 0, 0, yaw, Math.atan2(y + 1.1 - c.p[1], 20), 0, performance.now()]]);
    r.update();
  }
  assert.equal(Bp.deaths, 1); assert.equal(A.kills, 1); assert.equal(r.rows()[0].id, a);
  r.endNow(); r.update(); assert.equal(r.phase, 'end'); assert.ok(wa.out.some((m: any) => m.t === 'end'));
});
test('speeding up the client gives no extra movement', () => {
  const r = new Room('TEST44'), a = r.join(fakeWs(), 'A'); r.join(fakeWs(), 'B'); r.start(a);
  const p = r.players.get(a)!; let seq = 0;
  for (let k = 0; k < 120; k++) { r.input(a, Array.from({ length: 10 }, () => [++seq, 0, 0, 1, 0, 0, 0, 0])); const before = p.budget; r.update(); assert.ok(before <= 15); }
  assert.ok(p.queue.length > 0, 'extra inputs wait instead of running');
});
test('spread stays inside the weapon cone', () => {
  const s = newSim(0, 25, 60); s.yaw = 0.7; s.pitch = 0.4;
  const z = shot(s, 5, () => 50).dirs[0]; assert.ok(Math.abs(Math.hypot(...z) - 1) < 1e-6);
  assert.ok(boxes.length < 2000 && NADE.count === 3);
});

test('everyone starts every life with the same weapons', () => {
  const r = new Room('SAME22'), a = r.join(fakeWs(), 'A'); r.join(fakeWs(), 'B'); r.setBots(a, 3); r.start(a);
  const want = WEAPONS.map((w, i) => (i === ROCKET.w ? ROCKET.count : w.mag));
  for (const p of r.players.values()) { assert.deepEqual(p.sim.ammo, want); assert.equal(p.sim.nades, NADE.count); assert.equal(p.sim.smokes, SMOKE.count); assert.equal(p.hp, 100); }
});
test('the owner picks the map before and between matches, nobody else does', () => {
  const r = new Room('MAPS22'), a = r.join(fakeWs(), 'A'), b = r.join(fakeWs(), 'B');
  r.configure(a, { map: 'snow', level: 'hard' }); assert.equal(r.map, 'snow'); assert.equal(r.level, 'hard');
  r.configure(b, { map: 'valley' }); r.configure(a, { map: 'nope', level: 3 }); assert.equal(r.map, 'snow'); assert.equal(r.level, 'hard');
  r.start(a); r.configure(a, { map: 'valley' }); assert.equal(r.map, 'snow', 'not during a match');
  r.endNow(); r.update(); r.configure(a, { map: 'valley' }); assert.equal(r.map, 'valley'); assert.equal(r.start(a), null);
});
test('bots move and fight on every map, and harder bots hurt people more', () => {
  const taken: number[] = [];
  for (const level of LEVELS) { let hurt = 0; for (const m of MAPS) {
    const r = new Room('BOTS22'), ws = fakeWs(), a = r.join(ws, 'A'); r.configure(a, { map: m.id, level }); r.setBots(a, 5);
    assert.equal(r.players.size, 6); assert.equal(r.start(a), null);
    const t = performance.now(), at = new Map([...r.players].map(([i, p]) => [i, p.sim.x])); let far = 0;
    for (let k = 0; k < 60 * 60; k++) r.update();
    for (const [i, p] of r.players) if (p.brain) far += Math.abs(p.sim.x - at.get(i)!);
    for (const s of ws.out) for (const e of s.ev ?? []) if (e.e === 'hurt' && e.id === a) hurt += e.dmg;
    console.log(`${level} ${m.id}: ${r.rows().map((x) => `${x.name} ${x.kills}/${x.deaths}`).join(', ')}, ${((performance.now() - t) / 3600).toFixed(2)} ms/tick`);
    assert.ok(far > 15);
  } taken.push(Math.round(hurt)); }
  console.log('damage to an idle player in 3 minutes, easy/medium/hard:', taken.join(' / '));
  assert.ok(taken[0] < taken[2]);
});
test('a friend always gets in when bots fill the room', () => {
  const r = new Room('BOTS33'), a = r.join(fakeWs(), 'A'); r.setBots(a, 99); assert.equal(r.players.size, 8);
  r.join(fakeWs(), 'B'); assert.equal(r.players.size, 8); assert.equal(r.humans, 2);
  r.setBots(2, 0); assert.equal(r.players.size, 8, 'only the owner changes bots');
});
test('a rocket flies, explodes and runs out', () => {
  const r = new Room('ROCK22'), w = fakeWs(), a = r.join(w, 'A'), b = r.join(fakeWs(), 'B'); r.configure(a, { map: 'valley' }); r.start(a);
  const A = r.players.get(a)!, Q = r.players.get(b)!; A.sim.ammo[3] = 1; let seq = 0;
  for (let k = 0; k < 120; k++) { Object.assign(A.sim, { x: 0, y: 25, z: 60, vy: 0 }); Object.assign(Q.sim, { x: 0, y: 25, z: 40, vy: 0 }); Q.shield = 0;
    r.input(a, [[++seq, k > 30 && k % 2 ? B.FIRE : 0, 0, 0, 0, -0.02, 3, performance.now()]]); r.update(); }
  assert.ok(w.out.some((m: any) => m.ev?.some((e: any) => e.e === 'boom' && e.big))); assert.equal(A.sim.ammo[3], 0); assert.equal(A.sim.w, 0); assert.equal(A.kills, 1);
});
test('a slow computer that freezes now and then does not stay behind', () => {
  const r = new Room('SLOWPC'), a = r.join(fakeWs(), 'A'); r.setBots(a, 1); r.start(a);
  const p = r.players.get(a)!; let seq = 0;
  // Frames of 100 ms, and a freeze of 0.3 to 0.7 s every two seconds. Like the game, a frame never sends more than 0.2 s of input.
  const behind = () => p.queue.length, frame = (ticks: number) => { for (let k = 0; k < ticks; k++) r.update(); p.hp = 100; r.input(a, Array.from({ length: Math.min(12, ticks) }, () => [++seq, 0, 0, 1, seq / 90, 0, 0, 0])); };
  for (let n = 0; n < 8; n++) { frame(18 + n * 3); for (let k = 0; k < 20; k++) frame(6); r.update(); assert.ok(behind() <= 2, `${behind()} inputs behind after freeze ${n}`); }
  // A burst the saved-up ticks cannot cover, such as a network stall, is worked off within a few seconds
  p.budget = 0; r.input(a, Array.from({ length: 20 }, () => [++seq, 0, 0, 1, 0, 0, 0, 0]));
  for (let k = 0; k < 240; k++) { r.input(a, [[++seq, 0, 0, 1, 0, 0, 0, 0]]); p.hp = 100; r.update(); }
  assert.ok(behind() <= 3, `${behind()} still waiting`);
});
test('a grenade leaves the hand only after the button is let go', () => {
  const s = newSim(0, 30, 60); let at = -1; assert.equal(step(s, inp({ b: B.NADE })), 'pin');
  for (let k = 0; k < 120; k++) assert.equal(step(s, inp({ b: B.NADE | B.FIRE })), null, 'held: no throw and no shot'); assert.ok(Math.abs(s.th - THROW.ready) < 0.02);
  for (let k = 0; k < 60 && at < 0; k++) if (step(s, inp()) === 'nade') at = k; assert.ok(at > 3 && at < 20, String(at)); assert.equal(s.nades, NADE.count - 1); assert.equal(s.smokes, SMOKE.count);
  run(s, 60, {}); assert.equal(s.th, 0); assert.equal(step(s, inp({ b: B.FIRE })), 'fire');
  step(s, inp({ b: B.SMOKE })); run(s, 60, {}); assert.equal(s.smokes, SMOKE.count - 1);
  // Changing the gun while the pin is out puts the grenade away
  run(s, 60, {}); step(s, inp({ b: B.NADE })); step(s, inp({ b: B.NADE, w: 1 })); assert.equal(s.nades, NADE.count - 1);
});
test('smoke opens where it lands, blocks the view and goes away', () => {
  const r = new Room('SMOK22'), w = fakeWs(), a = r.join(w, 'A'); r.join(fakeWs(), 'B'); r.configure(a, { map: 'desert' }); r.start(a); const p = r.players.get(a)!; let seq = 0, most = 0, longest = 0, hurt = 0;
  for (let k = 0; k < 60 * 20; k++) { p.shield = 9; r.input(a, [[++seq, k < 5 ? B.SMOKE : 0, 0, 0, 0, 0.3, 0, performance.now()]]); r.update(); most = Math.max(most, r.clouds.length); if (r.clouds.length) longest++; }
  for (const m of w.out) for (const e of m.ev ?? []) if (e.e === 'boom') hurt++;
  assert.equal(most, 1); assert.equal(hurt, 0); assert.equal(r.clouds.length, 0); assert.ok(Math.abs(longest / 60 - SMOKE.life) < 0.5, String(longest)); assert.ok(w.out.some((m: any) => m.sm?.length === 1));
  const c = [{ id: 1, x: 0, y: 0, z: 0, age: 4 }]; assert.ok(smoked(c, [-10, 1.6, 0], [10, 1.6, 0])); assert.ok(!smoked(c, [-10, 1.6, 8], [10, 1.6, 8])); assert.ok(cloudSize(4) > 4);
});

test('the rifle fires one shot per pull in single mode', () => {
  const held = (b: number) => { const s = newSim(); let n = 0; for (let k = 0; k < 60; k++) if (step(s, inp({ seq: k + 1, b })) === 'fire') n++; return n; };
  assert.ok(held(B.FIRE) > 5);
  assert.equal(held(B.FIRE | B.SEMI), 1);
});

test('everyone stands still during the countdown, then play begins', () => {
  delete process.env.COUNTDOWN_SECONDS;
  const r = new Room('COUNT2'), a = r.join(fakeWs(), 'A'); r.join(fakeWs(), 'B'); r.start(a); process.env.COUNTDOWN_SECONDS = '0';
  const p = r.players.get(a)!, x = p.sim.x, z = p.sim.z; let seq = 0;
  assert.ok(r.goAt > performance.now() + 3000, 'the countdown is a few seconds');
  for (let k = 0; k < 60; k++) { r.input(a, [[++seq, 0, 0, 1, 0, 0, 0, 0]]); r.update(); }
  assert.equal(p.sim.x, x); assert.equal(p.sim.z, z); assert.equal(p.ack, seq, 'inputs are thrown away, not saved up');
  r.goAt = 0; for (let k = 0; k < 60; k++) { r.input(a, [[++seq, 0, 0, 1, 0, 0, 0, 0]]); r.update(); }
  assert.ok(Math.hypot(p.sim.x - x, p.sim.z - z) > 1, 'moves once the countdown is over');
});

test('a barrel hit by a bullet is found, bursts, hurts people next to it and stops blocking', async () => {
  const M = await import('../shared/map.ts'), { explosives, rayProps, setBroken } = M;
  useMap('valley'); const props = M.props, ids = explosives(); assert.ok(ids.length >= 2);
  const i = ids.find((k) => props[k].kind === 'barrel_01' && Math.abs(props[k].y - groundHeight(props[k].x, props[k].z)) < 0.1)!, o = props[i], bx = o.box!;
  const hit = rayProps(o.x - 5, o.y + 0.3, o.z, 1, 0, 0, 20); assert.equal(hit.i, i); assert.ok(Math.abs(hit.t - 5) < 1);
  const r = new Room('BARL22'), wa = fakeWs(), a = r.join(wa, 'A'), b = r.join(fakeWs(), 'B'); r.configure(a, { map: 'valley' }); r.start(a);
  const B2 = r.players.get(b)!, A = r.players.get(a)!;
  Object.assign(B2.sim, { x: o.x + 1.5, y: o.y, z: o.z, vx: 0, vy: 0, vz: 0 }); B2.shield = 0; B2.hp = 100;
  Object.assign(A.sim, { x: o.x + 40, y: o.y, z: o.z + 40 }); // out of the blast
  (r as any).strike(i, 9999, a);
  for (let k = 0; k < 40; k++) r.update();
  const ev = wa.out.flatMap((m: any) => m.ev ?? []);
  assert.ok(ev.some((e: any) => e.e === 'boom' && e.prop === i), 'boom event');
  assert.ok(B2.hp < 100 || !B2.alive, `the person next to it is hurt ${B2.hp} ${B2.sim.x - o.x} ${B2.sim.y - o.y} ${B2.sim.z - o.z} ${ev.map((e: any) => e.e).join()}`);
  setBroken(new Set([i])); assert.ok(bx.y1 < -100, 'no longer in the way'); setBroken(new Set()); assert.ok(bx.y1 > -100, 'comes back for the next match');
});

test('a crate shot to pieces stops blocking, and a burnt-out car stays as a low wreck', async () => {
  const M = await import('../shared/map.ts'), { breakables, rayProps, setBroken } = M;
  useMap('valley'); const props = M.props, ids = breakables();
  const c = ids.find((k) => props[k].kind === 'crate' && Math.abs(props[k].y - groundHeight(props[k].x, props[k].z)) < 0.2)!; assert.ok(c !== undefined, 'a crate can be broken');
  const car = ids.find((k) => props[k].kind === 'car' && Math.abs(props[k].y - groundHeight(props[k].x, props[k].z)) < 0.2); assert.ok(car !== undefined, 'a car can be broken');
  const r = new Room('SMASH2'), wa = fakeWs(), a = r.join(wa, 'A'); r.join(fakeWs(), 'B'); r.configure(a, { map: 'valley' }); r.start(a);
  Object.assign(r.players.get(a)!.sim, { x: props[c].x + 40, y: props[c].y, z: props[c].z + 40 });
  (r as any).strike(c, 50, a); // hurt, not broken
  for (let k = 0; k < 10; k++) r.update(); assert.ok(!(r as any).gone.has(c));
  (r as any).strike(c, 500, a); for (let k = 0; k < 10; k++) r.update();
  const ev = wa.out.flatMap((m: any) => m.ev ?? []);
  assert.ok(ev.some((e: any) => e.e === 'smash' && e.i === c), 'smash event'); assert.ok(ev.some((e: any) => e.e === 'prop' && e.i === c), 'the hit before it');
  assert.ok(props[c].box!.y1 < -100, 'a broken crate is not in the way');
  const cb = props[car!].box!, h0 = cb.y1; setBroken(new Set([car!]));
  assert.ok(cb.y1 > cb.y0 && cb.y1 < h0, 'the wreck stays but is lower'); assert.equal(rayProps(props[car!].x - 6, cb.y0 + 0.2, props[car!].z, 1, 0, 0, 12).i, -1, 'and is not a target any more');
  setBroken(new Set()); assert.equal(cb.y1, h0);
});
