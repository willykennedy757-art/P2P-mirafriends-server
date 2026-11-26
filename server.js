'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT || 8080);
const PATH = process.env.WS_PATH || '/signal';
const ROOM_TTL_MS = 3 * 60 * 1000;
const MAX_PAYLOAD = 128 * 1024;
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const rooms = new Map();
const rate = new Map();

function send(ws, value) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(value));
}
function cleanRoom(code) {
  const room = rooms.get(code);
  if (!room) return;
  clearTimeout(room.expiry);
  for (const socket of [room.host, room.guest]) {
    if (socket) socket.roomCode = null;
  }
  rooms.delete(code);
}
function makeCode() {
  let code;
  do { code = `MF-LINK-${crypto.randomBytes(8).toString('hex').toUpperCase()}`; }
  while (rooms.has(code));
  return code;
}
function allowRate(ip) {
  const now = Date.now();
  const old = rate.get(ip) || [];
  const recent = old.filter(t => now - t < 60_000);
  if (recent.length >= 30) return false;
  recent.push(now);
  rate.set(ip, recent);
  if (rate.size > 5000) {
    for (const [key, values] of rate) if (!values.some(t => now - t < 60_000)) rate.delete(key);
  }
  return true;
}
function leave(ws) {
  const code = ws.roomCode;
  if (!code) return;
  const room = rooms.get(code);
  if (!room) { ws.roomCode = null; return; }
  const other = room.host === ws ? room.guest : room.host;
  send(other, { type: 'peer-left' });
  cleanRoom(code);
}
function handle(ws, message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return;
  if (message.type === 'create') {
    if (ws.roomCode) return send(ws, { type: 'error', message: 'Este canal já está associado a um convite.' });
    const code = makeCode();
    const room = { host: ws, guest: null, createdAt: Date.now(), expiry: null };
    room.expiry = setTimeout(() => {
      send(room.host, { type: 'error', message: 'O convite expirou. Gere um novo código.' });
      send(room.guest, { type: 'error', message: 'O convite expirou.' });
      cleanRoom(code);
    }, ROOM_TTL_MS);
    room.expiry.unref?.();
    rooms.set(code, room);
    ws.roomCode = code;
    ws.role = 'host';
    return send(ws, { type: 'created', code, expiresIn: ROOM_TTL_MS });
  }
  if (message.type === 'join') {
    const code = String(message.code || '').toUpperCase();
    const room = rooms.get(code);
    if (!/^MF-LINK-[A-F0-9]{16}$/.test(code) || !room || room.guest || room.host.readyState !== WebSocket.OPEN || Date.now() - room.createdAt > ROOM_TTL_MS) {
      return send(ws, { type: 'error', message: 'Convite inválido, expirado ou já utilizado.' });
    }
    if (ws.roomCode) return send(ws, { type: 'error', message: 'Este aparelho já está em outra negociação.' });
    room.guest = ws;
    ws.roomCode = code;
    ws.role = 'guest';
    send(ws, { type: 'joined' });
    send(room.host, { type: 'peer-joined' });
    return;
  }
  if (message.type === 'signal') {
    const code = ws.roomCode;
    const room = code && rooms.get(code);
    if (!room || !room.guest) return send(ws, { type: 'error', message: 'Não há outro aparelho neste convite.' });
    const signal = message.signal;
    if (!signal || typeof signal !== 'object' || Array.isArray(signal) || !['offer', 'answer', 'candidate'].includes(signal.kind)) return;
    if (signal.kind === 'offer') {
      if (ws !== room.host || signal.description?.type !== 'offer' || typeof signal.description?.sdp !== 'string' || signal.description.sdp.length > 64_000)
        return send(ws, { type: 'error', message: 'Oferta WebRTC inválida.' });
    } else if (signal.kind === 'answer') {
      if (ws !== room.guest || signal.description?.type !== 'answer' || typeof signal.description?.sdp !== 'string' || signal.description.sdp.length > 64_000)
        return send(ws, { type: 'error', message: 'Resposta WebRTC inválida.' });
    } else {
      const candidate = signal.candidate;
      if (!candidate || typeof candidate.candidate !== 'string' || candidate.candidate.length > 4096)
        return send(ws, { type: 'error', message: 'Candidato ICE inválido.' });
    }
    const encoded = JSON.stringify(signal);
    if (encoded.length > MAX_PAYLOAD - 1024) return send(ws, { type: 'error', message: 'Pacote de negociação muito grande.' });
    const other = room.host === ws ? room.guest : room.host;
    send(other, { type: 'signal', signal });
    return;
  }
  send(ws, { type: 'error', message: 'Comando desconhecido.' });
}

const server = http.createServer((req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, service: 'mirafriends-p2p-signaling', storage: 'none', activeInvites: rooms.size }));
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});
const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD, perMessageDeflate: false });
server.on('upgrade', (req, socket, head) => {
  let pathname;
  try { pathname = new URL(req.url, 'http://localhost').pathname; } catch { socket.destroy(); return; }
  if (pathname !== PATH) { socket.destroy(); return; }
  const forwarded = TRUST_PROXY ? req.headers['x-forwarded-for']?.split(',')[0]?.trim() : '';
  const ip = forwarded || req.socket.remoteAddress || 'unknown';
  if (!allowRate(ip)) { socket.write('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});
wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    try {
      const message = JSON.parse(raw.toString('utf8'));
      handle(ws, message);
    } catch {
      send(ws, { type: 'error', message: 'Mensagem de sinalização inválida.' });
    }
  });
  ws.on('close', () => leave(ws));
  ws.on('error', () => leave(ws));
});
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 25_000);
heartbeat.unref?.();
server.listen(PORT, '0.0.0.0', () => console.log(`Mirafriends P2P signaling listening on ${PORT}${PATH} (memory-only)`));
process.on('SIGTERM', () => { clearInterval(heartbeat); for (const code of rooms.keys()) cleanRoom(code); server.close(() => process.exit(0)); });
