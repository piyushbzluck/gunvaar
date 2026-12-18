import '@fontsource/saira-semi-condensed/500.css';
import '@fontsource/saira-semi-condensed/600.css';
import '@fontsource/saira-semi-condensed/700.css';
import '@fontsource/saira-stencil-one/400.css';
import './style.css';
import * as THREE from 'three';
import { MAPS, isMap, type MapId } from '../../shared/map.ts';
import { LEVELS, WEAPONS, type BotLevel, type RoomInfo, type Row, type ServerMsg } from '../../shared/sim.ts';
import * as sfx from './audio.ts';
import { Game } from './game.ts';
import { Controls, TOUCH, load, save } from './input.ts';
import { LOW, SOFTWARE } from './materials.ts';
import { World } from './world.ts';

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const SCREENS = ['loading', 'home', 'online', 'setup', 'lobby', 'results', 'pause'];
let screen = 'loading';
const MUSIC = ['home', 'online', 'setup', 'lobby', 'results'];
const show = (id: string) => { screen = id; document.body.dataset.screen = id; sfx.music(MUSIC.includes(id)); for (const s of SCREENS) $('#' + s).hidden = s !== id; const slot = $(`#${id || 'setup'} .slot`); if (slot) { slot.append($('#match')); $('#match').hidden = false; } };
let toastT = 0;
const toast = (m: string) => { const t = $('#toast'); t.textContent = m; t.className = 'on'; clearTimeout(toastT); toastT = window.setTimeout(() => { t.className = ''; }, 3200); };
const table = (body: string, rows: Row[], me: number) => $(body).replaceChildren(...rows.map((r, i) => {
  const tr = document.createElement('tr'); if (r.id === me) tr.className = 'me';
  for (const v of [i + 1, r.name, r.kills, r.deaths]) { const td = document.createElement('td'); td.textContent = String(v); tr.append(td); } return tr;
}));
/** A row of buttons where one is on. */
function segment(sel: string, get: () => string, set: (v: string) => void) {
  const paint = () => { for (const b of document.querySelectorAll<HTMLElement>(`${sel} button`)) { b.classList.toggle('on', b.dataset.v === get()); b.setAttribute('aria-pressed', String(b.dataset.v === get())); } };
  for (const b of document.querySelectorAll<HTMLElement>(`${sel} button`)) b.onclick = () => { set(b.dataset.v!); paint(); };
  paint(); return paint;
}

async function boot() {
  let renderer: THREE.WebGLRenderer;
  try { renderer = new THREE.WebGLRenderer({ canvas: $<HTMLCanvasElement>('#view'), antialias: !LOW, stencil: true, powerPreference: 'high-performance' }); }
  catch { $('#loadnote').textContent = 'This browser cannot show 3D graphics. Open the link in Chrome, Edge or Safari.'; return; }
  renderer.toneMapping = THREE.CustomToneMapping;
  renderer.shadowMap.enabled = true;
  const world = new World(renderer), saved = load('jf-map', 'desert');
  const TIPS = ['Hold Shift in the scope to hold your breath and steady the aim.', 'Press B to switch the rifle between auto and single shots.', 'Smoke grenades (F) hide you while you reload or cross open ground.', 'Crouch (C) or lie down (Z) to shrink your hit area and steady your aim.', 'Lean with Q and E to peek around a corner without stepping out.', 'The compass at the top shows where shots were fired.', 'Headshots do double damage with the rifle and 2.5 times with the sniper.', 'The shotgun is strongest up close. Switch to it when someone rushes you.'];
  const art = (m: string) => { $('#loading').style.setProperty('--art', `url(/assets/maps/${m}.jpg)`); $('#tip').textContent = 'Tip: ' + TIPS[Math.floor(Math.random() * TIPS.length)]; $('#loadpct').textContent = '0%'; $('.load span').style.width = '0'; };
  world.onProgress = (f) => { $('.load span').style.width = `${f * 100}%`; $('#loadpct').textContent = `${Math.round(f * 100)}%`; };
  const pick = { map: (isMap(saved) ? saved : 'desert') as MapId, level: load('jf-level', 'easy') as BotLevel, bots: Number(load('jf-bots', '4')) };
  art(pick.map); if (!LEVELS.includes(pick.level)) pick.level = 'easy';
  if (!(pick.bots >= 1 && pick.bots <= 7)) pick.bots = 4;
  await Promise.all([world.assets(), world.load(pick.map)]);
  const controls = new Controls(renderer.domElement);
  const game = new Game(renderer, world, controls);
  if (import.meta.env.DEV) Object.assign(window, { __game: game });

  /** Show an arena, newest request wins. */
  let wanted: MapId = pick.map;
  let turn: Promise<void> = Promise.resolve();
  const arena = (m: MapId) => {
    wanted = m;
    // One load at a time: the shared map data must always match the arena on screen
    return turn = turn.then(async () => {
      if (world.map === wanted) return;
      $('#maps').setAttribute('aria-busy', 'true'); await new Promise((r) => setTimeout(r, 30));
      while (world.map !== wanted) await world.load(wanted);
    }).catch((e) => { console.error(e); toast('The arena could not be loaded. Check your connection and try again.'); }).finally(() => $('#maps').removeAttribute('aria-busy'));
  };

  // --- Connection ---
  let ws: WebSocket | null = null, room: RoomInfo | null = null, rows: Row[] = [];
  const send = (m: unknown) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
  game.send = send;
  const connect = (first: unknown) => {
    if (ws?.readyState === WebSocket.OPEN) return send(first);
    if (ws?.readyState === WebSocket.CONNECTING) return;
    const s = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    s.onopen = () => s.send(JSON.stringify(first));
    s.onmessage = (e) => { void receive(JSON.parse(e.data)); };
    s.onclose = () => { if (ws !== s) return; ws = null; if (room) { home(room.solo ? '' : room.code); toast(room?.solo ? 'Connection lost. Start a new match.' : 'Connection lost. Join again with the same code.'); } else toast('Could not reach the server. Try again.'); };
  };
  setInterval(() => { if (room) send({ t: 'ping', c: performance.now() }); }, 2000);

  const isOwner = () => !room || room.owner === game.me;
  async function receive(m: ServerMsg) {
    if (m.t === 'joined') game.me = m.id;
    else if (m.t === 'error') toast(m.msg);
    else if (m.t === 'pong') game.ping = performance.now() - m.c;
    else if (m.t === 'room') {
      room = m; pick.map = m.map; pick.level = m.level; game.setPlayers(m.players);
      if (!m.solo) history.replaceState(null, '', `/r/${m.code}`);
      if (m.phase === 'lobby' && !m.solo) { lobby(); show('lobby'); } else lobby();
      if (!game.playing) void arena(m.map);
    } else if (m.t === 'start') {
      if (world.map !== room!.map) { art(room!.map); show('loading'); $('#loadnote').textContent = 'Loading the arena'; }
      await arena(room!.map);
      if (room?.phase !== 'play') return;
      if (world.map !== room.map) return home(room.solo ? '' : room.code);
      game.start(); show(''); controls.capture();
    } else if (m.t === 'snap') game.onSnap(m);
    else if (m.t === 'end') {
      rows = m.rows; controls.release(); game.stop();
      const at = rows.findIndex((r) => r.id === game.me), mine = rows[at], won = !!rows[0]?.kills && rows[0].id === game.me, nth = (n: number) => n + (['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? 'th');
      $('#winner').textContent = !rows[0]?.kills ? 'Nobody scored' : won ? 'You won' : `${rows[0].name} won`;
      $('#verdict').textContent = won ? 'Top of the leaderboard' : at >= 0 ? `You finished ${nth(at + 1)} of ${rows.length}` : ''; $('#results').classList.toggle('win', won);
      $('#myrank').textContent = at >= 0 ? nth(at + 1) : '-'; $('#mykills').textContent = String(mine?.kills ?? 0); $('#mydeaths').textContent = String(mine?.deaths ?? 0);
      table('#rows', rows, game.me); show('results'); lobby(); sfx.stinger(won);
    }
  }

  // --- Screens ---
  function home(invite = '') {
    room = null; controls.release(); game.stop(); game.setPlayers([]);
    history.replaceState(null, '', invite ? `/r/${invite}` : '/');
    $('#invited').hidden = !invite; $('#modes').hidden = !!invite; $('#invitecode').textContent = invite;
    show('home');
  }
  /** Map cards, bots and start button. Before a room exists they edit the local choice. */
  function lobby() {
    const own = isOwner(), players = room?.players ?? [], bots = room ? players.filter((p) => p.bot).length : pick.bots, solo = room ? room.solo : true, few = room ? players.length < 2 : false;
    for (const b of document.querySelectorAll<HTMLButtonElement>('.map')) { b.setAttribute('aria-checked', String(b.dataset.map === pick.map)); b.disabled = !own; }
    $('#mapabout').textContent = MAPS.find((m) => m.id === pick.map)!.about;
    $('#botcount').textContent = String(bots); $<HTMLButtonElement>('#botless').disabled = bots <= (solo ? 1 : 0); $<HTMLButtonElement>('#botmore').disabled = room ? players.length >= 8 : bots >= 7;
    $('#rules').hidden = !own; $('#levelrow').hidden = !bots; paintLevel();
    $('#start').hidden = !own; $<HTMLButtonElement>('#start').disabled = few; $('#start').textContent = screen === 'results' ? 'Play again' : 'Start match';
    const owner = players.find((p) => p.id === room?.owner)?.name ?? 'the owner';
    $('#waiting').textContent = own ? (few ? 'Share the link with a friend, or add a bot.' : '') : `${owner} picks the map and starts the match`;
    if (!room) return;
    $('#roomcode').textContent = room.code; $('#count').textContent = `Players, ${players.length} of 8`;
    $('#players').replaceChildren(...players.map((p) => {
      const li = document.createElement('li'), i = document.createElement('i'), n = document.createElement('b'), tag = document.createElement('span');
      i.style.background = '#' + p.color.toString(16).padStart(6, '0'); n.textContent = p.name; tag.textContent = p.bot ? 'Bot' : p.id === game.me ? 'You' : p.id === room!.owner ? 'Owner' : '';
      li.append(i, n, tag); return li;
    }));
  }
  const change = (m: Partial<typeof pick>) => {
    Object.assign(pick, m); save('jf-map', pick.map); save('jf-level', pick.level);
    if (room) send({ t: 'set', ...m }); else { save('jf-bots', String(pick.bots)); lobby(); void arena(pick.map); }
  };
  const about = document.createElement('p'); about.id = 'mapabout';
  $('#maps').append(...MAPS.map((m) => {
    const b = document.createElement('button'), i = document.createElement('img'), n = document.createElement('strong');
    b.type = 'button'; b.className = 'map'; b.dataset.map = m.id; b.setAttribute('role', 'radio'); i.src = `/assets/maps/${m.id}.jpg`; i.alt = ''; n.textContent = m.name; b.append(i, n); b.onclick = () => change({ map: m.id }); return b;
  }), about);
  const paintLevel = segment('#levelseg', () => pick.level, (v) => change({ level: v as BotLevel }));
  for (const [id, d] of [['#botless', -1], ['#botmore', 1]] as const) $(id).onclick = () => change({ bots: (room ? room.players.filter((p) => p.bot).length : pick.bots) + d });

  $('#nogpu').hidden = !SOFTWARE;
  const name = $<HTMLInputElement>('#name'), code = $<HTMLInputElement>('#code');
  name.value = load('jf-name', '');
  // Menu sounds. The first touch also wakes the audio, because browsers keep sound off until then.
  addEventListener('pointerdown', () => sfx.unlock(), { once: true });
  let lastHover: Element | null = null;
  $('#screens').addEventListener('pointerover', (e) => { const b = (e.target as Element).closest('button:not(:disabled), .map'); if (b && b !== lastHover && !TOUCH) sfx.uiHover(); lastHover = b; });
  $('#screens').addEventListener('click', (e) => { const b = (e.target as Element).closest('button, .map'); if (b && !(b as HTMLButtonElement).disabled) b.matches('.back, .leave, #resume') || b.id === 'notinvited' ? sfx.uiBack() : sfx.uiClick(); });
  const enter = (m: object) => { sfx.unlock(); save('jf-name', name.value.trim()); connect({ ...m, name: name.value.trim() }); };
  const join = (c: string) => { if (!/^[A-Za-z0-9]{6}$/.test(c)) return toast('Enter the 6-character room code.'); enter({ t: 'join', code: c }); };
  $('#single').onclick = () => { show('setup'); lobby(); };
  $('#multi').onclick = () => { show('online'); };
  for (const b of document.querySelectorAll<HTMLElement>('.back')) b.onclick = () => home();
  $('#create').onclick = () => enter({ t: 'create', map: pick.map, level: pick.level });
  $('#joinform').onsubmit = (e) => { e.preventDefault(); join(code.value.trim()); };
  $('#joininvite').onclick = () => join($('#invitecode').textContent!);
  name.onkeydown = (e) => { if (e.key === 'Enter' && !$('#invited').hidden) $('#joininvite').click(); };
  $('#notinvited').onclick = () => home();
  $('#start').onclick = () => { sfx.unlock(); if (room) send({ t: 'start' }); else enter({ t: 'create', solo: true, ...pick }); };
  for (const b of document.querySelectorAll<HTMLElement>('.leave')) b.onclick = () => { send({ t: 'leave' }); home(); };

  // Clipboard access needs HTTPS or localhost; on plain http over Wi-Fi fall back to a selection copy
  const copy = async (text: string, done: string) => {
    try { await navigator.clipboard.writeText(text); }
    catch { const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select(); const ok = document.execCommand('copy'); t.remove(); if (!ok) return toast(text); }
    toast(done);
  };
  $('#copycode').onclick = () => copy(room!.code, 'Code copied');
  $('#sharelink').onclick = async () => {
    const url = `${location.origin}/r/${room!.code}`;
    if (TOUCH && navigator.share) { try { await navigator.share({ title: 'GUNVAAR', text: `Join my room. Code: ${room!.code}`, url }); } catch { /* closed the share sheet */ } }
    else copy(url, 'Link copied');
  };

  // --- Pause menu and settings ---
  controls.onPause = () => { if (game.playing) show('pause'); };
  $('#menubtn').onclick = () => { if (TOUCH) controls.active = false; controls.onPause(); };
  $('#resume').onclick = () => { show(''); sfx.unlock(); controls.capture(); };
  const sens = $<HTMLInputElement>('#sens'); sens.value = String(controls.sens); sens.oninput = () => { controls.sens = Number(sens.value); save('jf-sens', sens.value); };
  controls.onView = segment('#viewseg', () => (controls.tpp ? 'tpp' : 'fpp'), (v) => controls.setView(v === 'tpp'));
  segment('#gfxseg', () => load('jf-gfx', 'auto'), (v) => { save('jf-gfx', v); toast('Graphics change after you refresh the page.'); });
  segment('#autoadsseg', () => (controls.autoAds ? 'on' : 'off'), (v) => { controls.autoAds = v === 'on'; save('jf-autoads', v); });
  segment('#soundseg', () => (sfx.muted ? 'off' : 'on'), (v) => sfx.setMuted(v === 'off'));
  controls.onScores = (on) => { $('#scores').hidden = !on; };
  $('#mode').onclick = () => { if (WEAPONS[game.sim.w]?.auto) controls.semi = !controls.semi; }; // phones tap the fire mode
  game.onBoard = (r) => table('#scorerows', r, game.me);
  renderer.domElement.addEventListener('click', () => { if (game.playing && !TOUCH && !controls.locked) { show(''); controls.capture(); } });

  home(location.pathname.match(/^\/r\/([A-Za-z0-9]{6})\/?$/)?.[1].toUpperCase());
  let last = performance.now();
  renderer.setAnimationLoop((t) => {
    if (LOW && !game.playing && t - last < 30) return; // menus do not need 60 pictures a second
    const dt = Math.min(0.25, Math.max(0, (t - last) / 1000)); last = t; game.update(dt);
  });
}
boot().catch((e) => { console.error(e); $('#loadnote').textContent = 'The game could not load. Check your connection and refresh.'; });
