import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HOME = os.homedir();
export const OB_ROOT = process.env.OB_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FFMPEG = process.env.OB_FFMPEG || ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find((p) => fs.existsSync(p)) || 'ffmpeg';
export const PROFILE_DIR = path.join(HOME, 'Library/Application Support/ownbrowser');
export const DL_DIR = path.join(HOME, 'Downloads/ownbrowser');
const CURSOR_SRC = () => fs.readFileSync(path.join(OB_ROOT, 'ext/cursor.js'), 'utf8');
const log = (...a) => process.stderr.write('[ob-mcp] ' + a.join(' ') + '\n');

function isHeadless(port) {
  try {
    const pid = execFileSync('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).trim().split('\n')[0];
    return /--headless/.test(execFileSync('/bin/ps', ['-o', 'command=', '-p', pid], { encoding: 'utf8' }));
  } catch { return true; }
}

class Base {
  constructor() { this.listeners = new Set(); this.owned = new Set(); this.lastSeen = Date.now(); }
  onEvent(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(tabId, method, params) { for (const fn of this.listeners) { try { fn(tabId, method, params); } catch (e) { log('listener', e.message); } } }
}

export class DirectBackend extends Base {
  constructor(profile) {
    super();
    this.kind = 'direct'; this.profile = profile; this.name = profile;
    this.port = 9500 + Number(profile.slice(1));
    this.ws = null; this.seq = 0; this.pending = new Map();
    this.sessions = new Map();
    this.bySession = new Map();
    this.tid = new Map(); this.nid = new Map(); this.nextId = 1;
    this.downloads = [];
  }
  get online() { return !!this.ws && this.ws.readyState === 1; }
  tabIdOf(targetId) { if (!this.tid.has(targetId)) { const n = this.nextId++; this.tid.set(targetId, n); this.nid.set(n, targetId); } return this.tid.get(targetId); }
  targetOf(tabId) { const t = this.nid.get(Number(tabId)); if (!t) throw new Error(`탭 ${tabId} 없음 (이 브라우저 ${this.name})`); return t; }

  async connect() {
    if (this.online) return this;
    const r = await fetch(`http://127.0.0.1:${this.port}/json/version`, { signal: AbortSignal.timeout(2000) });
    const v = await r.json();
    this.version = v.Browser;
    this.headless = isHeadless(this.port);
    const ws = new WebSocket(v.webSocketDebuggerUrl);
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('CDP 연결 실패 ' + this.port)); });
    this.ws = ws;
    ws.onmessage = (m) => this._msg(JSON.parse(m.data));
    ws.onclose = () => { this.ws = null; this.sessions.clear(); this.bySession.clear(); for (const p of this.pending.values()) p.no(new Error('CDP 연결 끊김')); this.pending.clear(); };
    fs.mkdirSync(DL_DIR, { recursive: true });
    await this._raw('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL_DIR, eventsEnabled: true });
    await this._raw('Target.setDiscoverTargets', { discover: true });
    return this;
  }
  _msg(m) {
    if (m.id && this.pending.has(m.id)) {
      const p = this.pending.get(m.id); this.pending.delete(m.id);
      m.error ? p.no(new Error(`${p.method}: ${m.error.message}`)) : p.ok(m.result);
      return;
    }
    if (!m.method) return;
    if (m.method === 'Browser.downloadWillBegin') this.downloads.push({ guid: m.params.guid, url: m.params.url, filename: m.params.suggestedFilename, state: 'in_progress', t: Date.now() });
    if (m.method === 'Browser.downloadProgress') {
      const d = this.downloads.find((x) => x.guid === m.params.guid);
      if (d) { d.state = m.params.state === 'completed' ? 'complete' : m.params.state === 'canceled' ? 'interrupted' : 'in_progress'; d.totalBytes = m.params.totalBytes; d.receivedBytes = m.params.receivedBytes; if (m.params.filePath) d.path = m.params.filePath; }
    }
    if (m.method === 'Target.detachedFromTarget') { const t = this.bySession.get(m.params.sessionId); if (t) { this.sessions.delete(t); this.bySession.delete(m.params.sessionId); } }
    if (m.method === 'Target.targetDestroyed') { const n = this.tid.get(m.params.targetId); if (n) this.emit(n, 'Target.destroyed', {}); }
    if (m.sessionId) { const t = this.bySession.get(m.sessionId); if (t) this.emit(this.tabIdOf(t), m.method, m.params); }
  }
  _raw(method, params = {}, sessionId, timeout = 30000) {
    if (!this.online) return Promise.reject(new Error(`${this.name} 연결 안 됨`));
    const id = ++this.seq;
    return new Promise((ok, no) => {
      const timer = setTimeout(() => { this.pending.delete(id); no(new Error(`${method} 시간 초과 ${timeout}ms`)); }, timeout);
      this.pending.set(id, { ok: (r) => { clearTimeout(timer); ok(r); }, no: (e) => { clearTimeout(timer); no(e); }, method });
      this.ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
    });
  }
  async _session(tabId) {
    await this.connect();
    const t = this.targetOf(tabId);
    if (this.sessions.has(t)) return this.sessions.get(t);
    const { sessionId } = await this._raw('Target.attachToTarget', { targetId: t, flatten: true });
    this.sessions.set(t, sessionId); this.bySession.set(sessionId, t);
    await this._raw('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
    return sessionId;
  }
  async send(tabId, method, params = {}, timeout) { const s = await this._session(tabId); this.lastSeen = Date.now(); return this._raw(method, params, s, timeout); }
  async listTabs() {
    await this.connect();
    const { targetInfos } = await this._raw('Target.getTargets');
    const out = [];
    for (const t of targetInfos) {
      if (t.type !== 'page' || t.url.startsWith('devtools://')) continue;
      let windowId = 0; try { windowId = (await this._raw('Browser.getWindowForTarget', { targetId: t.targetId })).windowId; } catch {}
      out.push({ tabId: this.tabIdOf(t.targetId), windowId, url: t.url, title: t.title, active: !!t.attached && false, opener: t.openerId ? this.tabIdOf(t.openerId) : undefined });
    }
    return out;
  }
  async openTab(url, o = {}) {
    await this.connect();
    const p = { url: url || 'about:blank', background: true };

    if (this.headless && !o.newWindow) p.newWindow = true;
    if (o.newWindow) { p.newWindow = true; if (o.width) p.width = o.width; if (o.height) p.height = o.height; }
    const { targetId } = await this._raw('Target.createTarget', p);
    const id = this.tabIdOf(targetId); this.owned.add(id); return id;
  }
  async closeTab(tabId) { await this.connect(); await this._raw('Target.closeTarget', { targetId: this.targetOf(tabId) }); this.owned.delete(Number(tabId)); }
  async activateTab(tabId) { await this.connect(); await this._raw('Target.activateTarget', { targetId: this.targetOf(tabId) }); }
  async cursor(tabId, cmd) {
    const src = CURSOR_SRC();
    await this.send(tabId, 'Runtime.evaluate', { expression: src, returnByValue: true });
    const r = await this.send(tabId, 'Runtime.evaluate', { expression: `globalThis.__obCursor.run(${JSON.stringify(cmd)})`, awaitPromise: true, returnByValue: true }, 180000);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  async waitDownload({ filenameContains, timeoutMs = 60000, waitForComplete = true, since }) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const d = this.downloads.filter((x) => x.t >= since && (!filenameContains || (x.filename + ' ' + x.url).includes(filenameContains))).pop();
      if (d && (!waitForComplete || d.state !== 'in_progress')) {
        const p = d.path || path.join(DL_DIR, d.filename);
        return { id: d.guid, filename: p, url: d.url, state: d.state, size: d.totalBytes ?? (fs.existsSync(p) ? fs.statSync(p).size : null) };
      }
      if (Date.now() > end) throw new Error(d ? `다운로드 미완료(${d.state})` : `다운로드 없음(${timeoutMs}ms 대기)`);
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  async history({ text, startTime, endTime, maxResults = 100 }) {
    const src = path.join(PROFILE_DIR, this.profile, 'Default/History');
    if (!fs.existsSync(src)) return [];
    const tmp = path.join(os.tmpdir(), `ob-hist-${process.pid}.sqlite`);
    fs.copyFileSync(src, tmp);
    const toChrome = (ms) => Math.round((ms + 11644473600000) * 1000);
    const q = `select url,title,visit_count,last_visit_time from urls where last_visit_time between ${toChrome(startTime)} and ${toChrome(endTime)}` +
      (text ? ` and (url like '%'||char(${[...text].map((c) => c.charCodeAt(0)).join(',')})||'%' or title like '%'||char(${[...text].map((c) => c.charCodeAt(0)).join(',')})||'%')` : '') +
      ` order by last_visit_time desc limit ${Math.min(+maxResults || 100, 5000)}`;
    try {
      const out = execFileSync('/usr/bin/sqlite3', ['-json', tmp, q], { encoding: 'utf8' });
      return (out.trim() ? JSON.parse(out) : []).map((r) => ({ url: r.url, title: r.title, visitCount: r.visit_count, lastVisitTime: Math.round(r.last_visit_time / 1000 - 11644473600000) }));
    } finally { fs.rmSync(tmp, { force: true }); }
  }
  async bookmarks() {
    const f = path.join(PROFILE_DIR, this.profile, 'Default/Bookmarks');
    if (!fs.existsSync(f)) return [];
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const out = [];
    const walk = (n, p) => { if (n.type === 'url') out.push({ id: n.id, title: n.name, url: n.url, folder: p }); for (const c of n.children || []) walk(c, n.type === 'folder' ? (p ? p + '/' : '') + n.name : p); };
    for (const [k, r] of Object.entries(j.roots || {})) if (r && r.children) walk(r, ({ bookmark_bar: 'Bookmarks Bar', other: 'Other Bookmarks', synced: 'Mobile Bookmarks' })[k] || k);
    return out;
  }
  close() { try { this.ws?.close(); } catch {} }
}

export class RelayBackend extends Base {
  constructor(sock, hello) {
    super();
    this.kind = 'relay'; this.sock = sock;
    this.name = hello.name; this.product = hello.product; this.email = hello.email || ''; this.extVersion = hello.version;
    this.seq = 0; this.pending = new Map();
    sock.on('message', (d) => { let m; try { m = JSON.parse(d); } catch { return; } this._msg(m); });
    sock.on('close', () => { for (const p of this.pending.values()) p.no(new Error('확장 연결 끊김')); this.pending.clear(); this.closed = true; });
  }
  get online() { return !this.closed && this.sock.readyState === 1; }
  _msg(m) {
    this.lastSeen = Date.now();
    if (m.re && this.pending.has(m.re)) { const p = this.pending.get(m.re); this.pending.delete(m.re); m.error ? p.no(new Error(m.error)) : p.ok(m.result); return; }
    if (m.ev === 'cdp') this.emit(m.tabId, m.method, m.params);
    if (m.ev === 'detached') this.emit(m.tabId, 'Target.detached', { reason: m.reason });
    if (m.ev === 'ping') this.sock.send(JSON.stringify({ ev: 'pong' }));
  }
  call(op, args = {}, timeout = 30000) {
    if (!this.online) return Promise.reject(new Error(`${this.name} 확장 연결 안 됨`));
    const id = ++this.seq;
    return new Promise((ok, no) => {
      const timer = setTimeout(() => { this.pending.delete(id); no(new Error(`${op} 시간 초과 ${timeout}ms`)); }, timeout);
      this.pending.set(id, { ok: (r) => { clearTimeout(timer); ok(r); }, no: (e) => { clearTimeout(timer); no(e); } });
      this.sock.send(JSON.stringify({ id, op, ...args }));
    });
  }
  async connect() { return this; }
  send(tabId, method, params = {}, timeout = 30000) { return this.call('cdp', { tabId: Number(tabId), method, params, timeout }, timeout + 2000); }
  async listTabs() { return this.call('tabs.list'); }
  async openTab(url, o = {}) { const id = await this.call('tabs.create', { url: url || 'about:blank', windowId: o.windowId, newWindow: !!o.newWindow, width: o.width, height: o.height }); this.owned.add(id); return id; }
  async closeTab(tabId) { await this.call('tabs.remove', { tabIds: [Number(tabId)] }); this.owned.delete(Number(tabId)); }
  async activateTab(tabId) { await this.call('tabs.activate', { tabId: Number(tabId) }); }
  async cursor(tabId, cmd) { return this.call('cursor', { tabId: Number(tabId), cmd }, 180000); }
  async waitDownload(o) { return this.call('downloads.wait', o, (o.timeoutMs || 60000) + 3000); }
  async history(o) { return this.call('history.search', o); }
  async bookmarks() { return this.call('bookmarks.all'); }
  async bookmarkAdd(o) { return this.call('bookmarks.add', o); }
  async bookmarkDelete(o) { return this.call('bookmarks.remove', o); }
  close() { try { this.sock.close(); } catch {} }
}
