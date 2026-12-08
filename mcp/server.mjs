#!/usr/bin/env node
import { createRequire } from 'node:module';
import readline from 'node:readline';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { TOOLS } from './tools.mjs';
import { Chrome } from './chrome.mjs';
import { RelayBackend, OB_ROOT } from './backends.mjs';
import { desktop } from './desktop.mjs';
import { Recorder } from './record.mjs';

const require = createRequire(import.meta.url);
const WebSocket = require('ws');
const OB_HOME = OB_ROOT;
const HUB_TOKEN_FILE = process.env.OB_HUB_TOKEN_FILE || path.join(OB_HOME, 'data/hub.token');
const RELAY_PORT = Number(process.env.OB_RELAY_PORT || 9520);
const log = (...a) => process.stderr.write('[ob-mcp] ' + a.join(' ') + '\n');

const chrome = new Chrome();
const rec = new Recorder(chrome);
if (process.env.OB_DEFAULT_BROWSER) chrome.selected = process.env.OB_DEFAULT_BROWSER;

let hub = null, hubSpawned = 0;
function spawnHub() {
  if (Date.now() - hubSpawned < 15000) return;
  hubSpawned = Date.now();
  try {
    fs.mkdirSync(path.join(OB_HOME, 'logs'), { recursive: true });
    const out = fs.openSync(path.join(OB_HOME, 'logs/hub.err'), 'a');
    spawn(process.execPath, [path.join(OB_HOME, 'mcp/hub.mjs')], { detached: true, stdio: ['ignore', out, out], env: process.env }).unref();
    log('허브가 없어 띄움');
  } catch (e) { log('허브 띄우기 실패', e.message); }
}
function startRelay() {
  const vs = new Map();
  const s = new WebSocket(`ws://127.0.0.1:${RELAY_PORT}/client`);
  hub = s;
  const up = (e) => {
    if (vs.has(e.id)) return;
    const v = new EventEmitter();
    v.readyState = 1;
    v.send = (str) => { if (s.readyState === 1) s.send(JSON.stringify({ ext: e.id, m: JSON.parse(str) })); };
    v.close = () => { if (v.readyState === 3) return; v.readyState = 3; v.emit('close'); };
    vs.set(e.id, v);
    chrome.addRelay(new RelayBackend(v, { name: e.name, product: e.product, email: e.email, version: e.version }));
    log(`확장 연결: ${e.name} (${e.product || '?'})`);
  };
  const down = (id) => { const v = vs.get(id); if (v) { vs.delete(id); v.close(); } };
  s.on('open', () => {
    let token = ''; try { token = fs.readFileSync(HUB_TOKEN_FILE, 'utf8').trim(); } catch {}
    s.send(JSON.stringify({ op: 'client', token, pid: process.pid }));
  });
  s.on('message', (d) => {
    let m; try { m = JSON.parse(d); } catch { return; }
    if (m.ev === 'exts') { for (const e of m.list) up(e); return; }
    if (m.ev === 'ext-up') return up(m.ext);
    if (m.ev === 'ext-down') return down(m.id);
    if (m.ext != null && m.m) vs.get(m.ext)?.emit('message', JSON.stringify(m.m));
  });
  s.on('error', (e) => { if (e.code === 'ECONNREFUSED') spawnHub(); else log('허브 연결 오류', e.message); });
  s.on('close', () => { for (const id of [...vs.keys()]) down(id); setTimeout(startRelay, 3000).unref(); });
}
if (process.env.OB_NO_RELAY !== '1') startRelay();

const AUTO_GIF = new Set(['chrome_navigate', 'chrome_click_element', 'chrome_computer']);
async function callTool(name, args) {
  const a = args || {};
  if (name.startsWith('desktop_') && name !== 'desktop_record') return desktop[name](a);
  if (name === 'desktop_record') return rec.desktop_record(a);
  if (typeof chrome[name] !== 'function') throw new Error('모르는 도구: ' + name);
  return chrome[name](a);
}
function toContent(r) {
  const parts = Array.isArray(r) ? r : [r];
  return parts.map((p) => p && p.__image ? { type: 'image', data: p.data, mimeType: p.mimeType } : { type: 'text', text: typeof p === 'string' ? p : JSON.stringify(p, null, 1) });
}

const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let m; try { m = JSON.parse(line); } catch { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); }
  const { id, method, params } = m;
  try {
    if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'ownbrowser', version: '0.1.0' }, instructions: '자체 조종기(ownbrowser) — 브라우저 = 자체 조종기 프로필 u0~u9(창 없음) + 확장 연결 브라우저. 먼저 chrome_list_browsers → chrome_select_browser. 끝나면 chrome_done.' } });
    if (method === 'notifications/initialized' || method?.startsWith('notifications/')) return;
    if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
    if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    if (method === 'tools/call') {
      const t0 = Date.now();
      try {
        const r = await callTool(params.name, params.arguments);
        log(`${params.name} ok ${Date.now() - t0}ms`);
        return send({ jsonrpc: '2.0', id, result: { content: toContent(r) } });
      } catch (e) {
        log(`${params.name} 실패 ${Date.now() - t0}ms: ${e.message}`);
        return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: '오류: ' + e.message }], isError: true } });
      }
    }
    if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found: ' + method } });
  } catch (e) { if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32603, message: e.message } }); }
});
rl.on('close', () => { try { hub?.close(); } catch {} process.exit(0); });
process.on('unhandledRejection', (e) => log('unhandled', e?.message || e));
