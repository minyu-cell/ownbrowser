#!/usr/bin/env node
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { WebSocketServer } = require('ws');
const PORT = Number(process.env.OB_RELAY_PORT || 9520);
const DATA = path.join(process.env.OB_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'data');
export const TOKEN_FILE = process.env.OB_HUB_TOKEN_FILE || path.join(DATA, 'hub.token');
const log = (...a) => process.stderr.write(`[ob-hub ${new Date().toLocaleString('sv').slice(5)}] ` + a.join(' ') + '\n');

function token() {
  try { const t = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); if (t.length >= 32) return t; } catch {}
  const t = crypto.randomBytes(24).toString('hex');
  fs.mkdirSync(path.dirname(TOKEN_FILE), { recursive: true });
  fs.writeFileSync(TOKEN_FILE, t + '\n', { mode: 0o600 });
  return t;
}
const TOKEN = token();

const exts = new Map();
const clients = new Set();
let extSeq = 0, gidSeq = 0;
const pub = (e) => ({ id: e.id, name: e.name, product: e.product, email: e.email, version: e.version });
const sendTo = (sock, o) => { if (sock.readyState === 1) sock.send(JSON.stringify(o)); };
const watch = (e, tabId, c) => { const k = Number(tabId); if (!Number.isFinite(k)) return; if (!e.tabs.has(k)) e.tabs.set(k, new Set()); e.tabs.get(k).add(c); };

function onExt(sock, h) {
  let name = String(h.name || 'ext').slice(0, 40), i = 2;
  const used = () => [...exts.values()].some((x) => x.name === name);
  while (used()) name = `${String(h.name || 'ext').slice(0, 40)}-${i++}`;
  const e = { id: ++extSeq, name, product: h.product, email: h.email || '', version: h.version, sock, pending: new Map(), tabs: new Map() };
  exts.set(e.id, e);
  sendTo(sock, { ev: 'welcome', name });
  log(`확장 연결: ${name} (${h.product || '?'}) · 클라이언트 ${clients.size}`);
  for (const c of clients) sendTo(c.sock, { ev: 'ext-up', ext: pub(e) });
  sock.on('message', (d) => {
    let m; try { m = JSON.parse(d); } catch { return; }
    if (m.ev === 'ping') return sendTo(sock, { ev: 'pong' });
    if (m.re != null) {
      const p = e.pending.get(m.re); if (!p) return;
      e.pending.delete(m.re);
      if (p.op === 'tabs.create' && !m.error && m.result != null) watch(e, m.result, p.client);
      return sendTo(p.client.sock, { ext: e.id, m: { ...m, re: p.id } });
    }
    if (m.ev && m.tabId != null) { for (const c of e.tabs.get(Number(m.tabId)) || []) sendTo(c.sock, { ext: e.id, m }); if (m.ev === 'detached') e.tabs.delete(Number(m.tabId)); }
  });
  sock.on('close', () => {
    exts.delete(e.id);
    log(`확장 끊김: ${name}`);
    for (const c of clients) sendTo(c.sock, { ev: 'ext-down', id: e.id });
  });
}

function onClient(sock, h) {
  const c = { sock, pid: h.pid || 0 };
  clients.add(c);
  sendTo(sock, { ev: 'exts', list: [...exts.values()].map(pub) });
  log(`클라이언트 연결 pid ${c.pid} · 합 ${clients.size} · 확장 ${exts.size}`);
  sock.on('message', (d) => {
    let m; try { m = JSON.parse(d); } catch { return; }
    if (m.ev === 'ping') return sendTo(sock, { ev: 'pong' });
    if (m.ext == null || !m.m) return;
    const e = exts.get(m.ext);
    if (!e || e.sock.readyState !== 1) { if (m.m.id != null) sendTo(sock, { ext: m.ext, m: { re: m.m.id, error: '확장 연결 안 됨' } }); return; }
    if (m.m.tabId != null) watch(e, m.m.tabId, c);
    if (Array.isArray(m.m.tabIds)) for (const t of m.m.tabIds) watch(e, t, c);
    if (m.m.id == null) return sendTo(e.sock, m.m);
    const gid = ++gidSeq;
    e.pending.set(gid, { client: c, id: m.m.id, op: m.m.op });
    sendTo(e.sock, { ...m.m, id: gid });
  });
  sock.on('close', () => {
    clients.delete(c);
    for (const e of exts.values()) {
      for (const [gid, p] of e.pending) if (p.client === c) e.pending.delete(gid);
      for (const [t, set] of e.tabs) { set.delete(c); if (!set.size) e.tabs.delete(t); }
    }
    log(`클라이언트 끊김 pid ${c.pid} · 합 ${clients.size}`);
  });
}

const isExt = (origin) => /^chrome-extension:\/\//.test(origin || '');
const wss = new WebSocketServer({
  host: '127.0.0.1', port: PORT,

  verifyClient: (info) => isExt(info.origin) || (!info.origin && info.req.url === '/client') || process.env.OB_RELAY_ALLOW_ANY === '1',
});
wss.on('listening', () => log(`허브 대기 127.0.0.1:${PORT} pid ${process.pid}`));
wss.on('error', (e) => { log(e.code === 'EADDRINUSE' ? `${PORT} 사용 중 — 이미 허브가 있음, 종료` : '오류 ' + e.message); process.exit(e.code === 'EADDRINUSE' ? 0 : 1); });
wss.on('connection', (sock, req) => {
  const client = req.url === '/client';
  const t = setTimeout(() => sock.close(), 5000);
  sock.once('message', (d) => {
    clearTimeout(t);
    let h; try { h = JSON.parse(d); } catch { return sock.close(); }
    if (client) { if (h.op !== 'client' || h.token !== TOKEN) { log('클라이언트 토큰 불일치 — 거부'); return sock.close(); } return onClient(sock, h); }
    if (h.op !== 'hello') return sock.close();
    onExt(sock, h);
  });
  sock.on('error', () => {});
});
process.on('unhandledRejection', (e) => log('unhandled', e?.message || e));
