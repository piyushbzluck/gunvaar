import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomInt } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { WebSocketServer, type WebSocket } from 'ws';
import { MAPS, isMap, useMap } from '../shared/map.ts';
import { nav } from './nav.ts';
import { Room } from './room.ts';

const PORT = Number(process.env.PORT ?? 3004);
const PROD = process.env.NODE_ENV === 'production';
const MAX_ROOMS = 200;
const rooms = new Map<string, Room>();

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alikes: I L O 0 1
function newCode(): string {
  for (;;) {
    const c = Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    if (!rooms.has(c)) return c;
  }
}

// --- Web pages ---
type Handler = (req: IncomingMessage, res: ServerResponse) => void;
let page: Handler;
const http = createServer((req, res) => {
  if (req.url === '/health') { res.end('ok'); return; }
  page(req, res);
});

if (PROD) {
  const root = join(import.meta.dirname, 'client');
  const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.glb': 'model/gltf-binary' };
  const cache = new Map<string, { body: Buffer; gz?: Buffer }>();
  page = async (req, res) => {
    let path = '/index.html';
    try { const p = decodeURIComponent((req.url ?? '/').split('?')[0]); if (extname(p)) path = p; } catch { /* malformed URL: serve the app */ }
    const file = normalize(join(root, path));
    if (!file.startsWith(root + sep)) { res.writeHead(404).end(); return; }
    let f = cache.get(file);
    if (!f) {
      try { const body = await readFile(file); f = { body, gz: /\.(html|js|css|glb|hdr)$/.test(file) ? gzipSync(body) : undefined }; cache.set(file, f); }
      catch { res.writeHead(404).end('Not found'); return; }
    }
    const gz = f.gz && /\bgzip\b/.test(String(req.headers['accept-encoding']));
    res.writeHead(200, {
      'Content-Type': types[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': path === '/index.html' ? 'no-cache' : /-[\w-]{8}\.\w+$/.test(path) ? 'public, max-age=31536000, immutable' : 'public, max-age=86400',
      ...(f.gz ? { Vary: 'Accept-Encoding' } : {}), ...(gz ? { 'Content-Encoding': 'gzip' } : {}),
    }).end(gz ? f.gz : f.body);
  };
} else {
  const { createServer: vite } = await import('vite');
  const v = await vite({ server: { middlewareMode: true, hmr: { server: http }, allowedHosts: true } });
  page = v.middlewares as unknown as Handler;
}

// --- Game sockets ---
const wss = new WebSocketServer({ noServer: true, maxPayload: 8192 });
http.on('upgrade', (req, socket, head) => {
  if (req.url === '/ws') wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
  else if (PROD) socket.destroy();
});

const alive = new WeakMap<WebSocket, boolean>();
wss.on('connection', (ws: WebSocket) => {
  let room: Room | null = null, id = 0;
  alive.set(ws, true);
  const error = (msg: string) => ws.send(JSON.stringify({ t: 'error', msg }));
  const leave = () => {
    if (!room) return;
    room.leave(id);
    if (!room.humans) rooms.delete(room.code);
    room = null;
  };
  const enter = (r: Room, name: unknown) => {
    leave();
    room = r;
    id = r.join(ws, String(name ?? '').replace(/[\p{C}]/gu, '').trim().slice(0, 14) || 'Player');
  };
  ws.on('pong', () => alive.set(ws, true));
  ws.on('error', () => ws.terminate());
  ws.on('close', leave);
  ws.on('message', (data) => {
    let m: Record<string, unknown>;
    try { m = JSON.parse(String(data)); } catch { return; }
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'create': {
        if (rooms.size >= MAX_ROOMS) return error('The server is full. Try again in a few minutes.');
        const solo = m.solo === true, r = new Room(newCode(), solo); rooms.set(r.code, r);
        if (isMap(m.map)) r.map = m.map; // known before the first room message goes out
        enter(r, m.name);
        r.configure(id, m); r.setBots(id, Number(m.bots ?? (solo ? 4 : 0)));
        if (solo) r.start(id);
        return;
      }
      case 'join': {
        const r = rooms.get(String(m.code ?? '').toUpperCase().trim());
        if (!r) return error('No room has that code. Check it with the room owner.');
        if (r === room) return;
        if (r.solo) return error('That is a single player match.');
        if (r.full) return error('That room is full (8 players).');
        return enter(r, m.name);
      }
      case 'start': { const e = room?.start(id); if (e) error(e); return; }
      case 'set': room?.configure(id, m); if (m.bots !== undefined) room?.setBots(id, m.bots); return;
      case 'leave': return leave();
      case 'in': return room?.input(id, m.i);
      case 'ping': return ws.send(JSON.stringify({ t: 'pong', c: Number(m.c) || 0 }));
    }
  });
});
setInterval(() => {
  for (const ws of wss.clients) { if (!alive.get(ws)) ws.terminate(); else { alive.set(ws, false); ws.ping(); } }
}, 10000);

// Fixed 60 Hz loop that catches up after a slow tick
let next = performance.now();
setInterval(() => {
  const t = performance.now();
  if (t - next > 250) next = t;
  for (; next <= t; next += 1000 / 60) for (const r of rooms.values()) {
    try { r.update(); } catch (e) { console.error(`Room ${r.code}:`, e); }
  }
}, 5);

http.listen(PORT, '0.0.0.0', () => {
  // Work out the bots' paths now: the first match on a map would stall every room for a moment
  for (const m of MAPS) setTimeout(() => { useMap(m.id); nav(m.id); }, 50);
  console.log(`Game ready: http://localhost:${PORT}`);
  if (!PROD) for (const n of Object.values(networkInterfaces()).flat()) if (n && n.family === 'IPv4' && !n.internal) console.log(`Same Wi-Fi:  http://${n.address}:${PORT}`);
});
