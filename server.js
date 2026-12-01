// Máy chủ game: phục vụ trang trong thư mục public/ và chuyển dữ liệu online qua WebSocket.
// Không cần cài thư viện nào. Chạy: node server.js   (mặc định cổng 3000, đổi bằng biến môi trường PORT)
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MAX_MSG = 64 * 1024;      // tin nhắn tối đa 64KB
const MAX_ROOM = 16;            // tối đa 16 người mỗi phòng
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.webp': 'image/webp' };

// ---------- phục vụ trang tĩnh ----------
const server = http.createServer((req, res) => {
  let url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  if (url.endsWith('/')) url += 'index.html';
  const file = path.normalize(path.join(PUBLIC, url));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Không tìm thấy trang'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

// ---------- WebSocket tối giản (RFC 6455) ----------
const rooms = new Map();   // tên phòng -> Map(peerId -> client)
let nextConn = 1;

server.on('upgrade', (req, socket) => {
  if ((req.url || '').split('?')[0] !== '/ws' || (req.headers.upgrade || '').toLowerCase() !== 'websocket') { socket.destroy(); return; }
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  socket.setNoDelay(true);
  const client = { id: nextConn++, socket, buf: Buffer.alloc(0), room: null, peer: null, presence: {}, alive: true, frag: null };
  socket.on('data', (chunk) => onData(client, chunk));
  socket.on('close', () => leave(client));
  socket.on('error', () => { leave(client); socket.destroy(); });
});

function sendFrame(socket, opcode, payload) {
  if (socket.destroyed) return;
  const len = payload.length;
  let head;
  if (len < 126) { head = Buffer.alloc(2); head[1] = len; }
  else if (len < 65536) { head = Buffer.alloc(4); head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  head[0] = 0x80 | opcode;
  socket.write(Buffer.concat([head, payload]));
}
const send = (client, obj) => sendFrame(client.socket, 1, Buffer.from(JSON.stringify(obj)));

function onData(client, chunk) {
  client.buf = Buffer.concat([client.buf, chunk]);
  while (client.buf.length >= 2) {
    const b = client.buf, fin = (b[0] & 0x80) !== 0, op = b[0] & 0x0f, masked = (b[1] & 0x80) !== 0;
    let len = b[1] & 0x7f, off = 2;
    if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
    else if (len === 127) { if (b.length < 10) return; const big = b.readBigUInt64BE(2); if (big > BigInt(MAX_MSG)) { client.socket.destroy(); return; } len = Number(big); off = 10; }
    if (len > MAX_MSG) { client.socket.destroy(); return; }
    const need = off + (masked ? 4 : 0) + len;
    if (b.length < need) return;
    let payload = b.subarray(off + (masked ? 4 : 0), need);
    if (masked) { const m = b.subarray(off, off + 4); payload = Buffer.from(payload); for (let i = 0; i < payload.length; i++) payload[i] ^= m[i & 3]; }
    client.buf = b.subarray(need);
    if (op === 8) { sendFrame(client.socket, 8, Buffer.alloc(0)); client.socket.end(); return; }
    if (op === 9) { sendFrame(client.socket, 10, payload); continue; }
    if (op === 10) { client.alive = true; continue; }
    if (op === 1 || op === 2) { if (fin) handle(client, payload.toString('utf8')); else client.frag = [payload]; continue; }
    if (op === 0 && client.frag) { client.frag.push(payload); if (fin) { const all = Buffer.concat(client.frag); client.frag = null; if (all.length <= MAX_MSG) handle(client, all.toString('utf8')); } }
  }
}

// ---------- phòng chơi ----------
// Khách gửi: {t:'join', room, peer}  {t:'p', pr}  {t:'leave'}
// Máy chủ gửi: {t:'snap', you, peers:{id:pr}}  {t:'p', peer, pr}  {t:'l', peer}  {t:'err', code}
function handle(client, text) {
  let m; try { m = JSON.parse(text); } catch (e) { return; }
  if (!m || typeof m !== 'object') return;
  if (m.t === 'join') {
    const name = String(m.room || '').toLowerCase().slice(0, 48);
    if (!/^[a-z0-9][a-z0-9_.-]{0,47}$/.test(name)) { send(client, { t: 'err', code: 'invalid_argument' }); return; }
    leave(client);
    let room = rooms.get(name); if (!room) { room = new Map(); rooms.set(name, room); }
    let peer = /^[a-z0-9]{6,24}$/.test(m.peer || '') ? m.peer : crypto.randomBytes(8).toString('hex');
    const old = room.get(peer);
    if (old && old !== client) { old.room = null; old.socket.destroy(); room.delete(peer); }   // kết nối lại cùng tab
    if (room.size >= MAX_ROOM) { send(client, { t: 'err', code: 'limit_reached' }); return; }
    client.room = name; client.peer = peer; client.presence = {};
    room.set(peer, client);
    const peers = {}; for (const [id, c] of room) peers[id] = c.presence;
    send(client, { t: 'snap', you: peer, peers });
    for (const [id, c] of room) if (c !== client) send(c, { t: 'p', peer, pr: {} });
    return;
  }
  if (m.t === 'p' && client.room) {
    if (!m.pr || typeof m.pr !== 'object') return;
    client.presence = m.pr;
    const room = rooms.get(client.room); if (!room) return;
    const out = Buffer.from(JSON.stringify({ t: 'p', peer: client.peer, pr: m.pr }));
    for (const c of room.values()) if (c !== client) sendFrame(c.socket, 1, out);
    return;
  }
  if (m.t === 'leave') leave(client);
}
function leave(client) {
  if (!client.room) return;
  const room = rooms.get(client.room);
  if (room && room.get(client.peer) === client) {
    room.delete(client.peer);
    for (const c of room.values()) send(c, { t: 'l', peer: client.peer });
    if (!room.size) rooms.delete(client.room);
  }
  client.room = null;
}
// giữ kết nối sống (nhiều nhà mạng/proxy cắt kết nối im lặng)
const clients = () => { const s = new Set(); for (const r of rooms.values()) for (const c of r.values()) s.add(c); return s; };
setInterval(() => { for (const c of clients()) { if (!c.alive) { c.socket.destroy(); leave(c); continue; } c.alive = false; sendFrame(c.socket, 9, Buffer.alloc(0)); } }, 25000);

server.listen(PORT, () => console.log('Máy chủ game đang chạy: http://localhost:' + PORT));
