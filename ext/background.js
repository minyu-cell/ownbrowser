const URL_ = 'ws://127.0.0.1:9520';
let ws = null, myName = null, backoff = 1000;
const attached = new Set();

async function nameOf() {
  const s = await chrome.storage.local.get(['name', 'autoName']);
  if (s.name) return s.name;
  if (s.autoName) return s.autoName;
  const ua = navigator.userAgentData?.brands?.map((b) => b.brand) || [];
  const prod = ua.find((b) => /Whale/i.test(b)) ? 'whale' : ua.find((b) => /Edge/i.test(b)) ? 'edge' : ua.find((b) => /Google Chrome/i.test(b)) ? 'chrome' : 'chromium';

  let who = '';
  try { who = ((await chrome.identity.getProfileUserInfo({ accountStatus: 'ANY' })).email || '').split('@')[0].replace(/[^\w.-]/g, '').slice(0, 24); } catch {}
  const n = `${prod}-${who || Math.random().toString(36).slice(2, 6)}`;
  await chrome.storage.local.set({ autoName: n });
  return n;
}
function product() { const b = navigator.userAgentData?.brands?.find((x) => !/Not|Chromium/i.test(x.brand)) || navigator.userAgentData?.brands?.[0]; return b ? `${b.brand} ${b.version}` : navigator.userAgent; }

async function connect() {
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
  let s;
  try { s = new WebSocket(URL_); } catch { return retry(); }
  ws = s;

  const guard = setTimeout(() => { if (s.readyState === 0) { try { s.close(); } catch {} if (ws === s) ws = null; retry(); } }, 5000);
  s.onopen = async () => {
    clearTimeout(guard);
    backoff = 1000;
    myName = await nameOf();
    let email = '';
    try { email = (await chrome.identity.getProfileUserInfo({ accountStatus: 'ANY' })).email || ''; } catch {}
    s.send(JSON.stringify({ op: 'hello', name: myName, product: product(), version: chrome.runtime.getManifest().version, email }));
  };
  s.onmessage = (m) => { let d; try { d = JSON.parse(m.data); } catch { return; } if (d.ev) return; handle(d); };
  s.onclose = () => { if (ws === s) ws = null; retry(); };
  s.onerror = () => {};
}
function retry() { setTimeout(connect, backoff); backoff = Math.min(backoff * 2, 15000); }
const reply = (id, result, error) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(error ? { re: id, error: String(error.message || error) } : { re: id, result: result === undefined ? null : result })); };
const fwd = (o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); };

setInterval(() => fwd({ ev: 'ping' }), 20000);
chrome.alarms.create('ob-keep', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(() => connect());
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);

chrome.tabs.onUpdated.addListener(() => connect());
chrome.tabs.onActivated.addListener(() => connect());
chrome.tabs.onCreated.addListener(() => connect());
chrome.windows.onFocusChanged.addListener(() => connect());
chrome.runtime.onMessage.addListener((m, _s, send) => {
  if (m.q === 'status') send({ connected: !!(ws && ws.readyState === 1), name: myName });
  if (m.q === 'reconnect') { try { ws && ws.close(); } catch {} ws = null; connect(); send({ ok: true }); }
  return true;
});

chrome.debugger.onEvent.addListener((src, method, params) => { if (src.tabId != null) fwd({ ev: 'cdp', tabId: src.tabId, method, params }); });
chrome.debugger.onDetach.addListener((src, reason) => { attached.delete(src.tabId); fwd({ ev: 'detached', tabId: src.tabId, reason }); });
chrome.tabs.onRemoved.addListener((id) => attached.delete(id));

async function attach(tabId) {
  if (attached.has(tabId)) return;
  try { await chrome.debugger.attach({ tabId }, '1.3'); }
  catch (e) { if (!/already attached/i.test(e.message)) throw e; }
  attached.add(tabId);
}
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(`${what} 시간 초과 ${ms}ms`)), ms))]);

async function flatBookmarks() {
  const [root] = await chrome.bookmarks.getTree();
  const out = [];
  const walk = (n, p) => { if (n.url) out.push({ id: n.id, title: n.title, url: n.url, folder: p, parentId: n.parentId }); for (const c of n.children || []) walk(c, n.url ? p : n.id === '0' ? '' : (p ? p + '/' : '') + n.title); };
  walk(root, '');
  return out;
}
async function folderId(spec, create) {
  if (!spec) return '1';
  try { const [n] = await chrome.bookmarks.get(spec); if (n && !n.url) return n.id; } catch {}
  const parts = spec.split('/').filter(Boolean);
  const [root] = await chrome.bookmarks.getTree();
  let cur = root.children.find((c) => c.title === parts[0]) ? root : (await chrome.bookmarks.getSubTree('1'))[0];
  for (const p of parts) {
    let nx = (cur.children || []).find((c) => !c.url && c.title === p);
    if (!nx) { if (!create) throw new Error('폴더 없음: ' + spec); nx = await chrome.bookmarks.create({ parentId: cur.id, title: p }); nx.children = []; }
    else nx = (await chrome.bookmarks.getSubTree(nx.id))[0];
    cur = nx;
  }
  return cur.id;
}

async function handle(d) {
  const { id, op } = d;
  try {
    switch (op) {
      case 'cdp': {
        await attach(d.tabId);
        const r = await withTimeout(chrome.debugger.sendCommand({ tabId: d.tabId }, d.method, d.params || {}), d.timeout || 30000, d.method);
        return reply(id, r);
      }
      case 'tabs.list': {
        const [tabs, wins] = await Promise.all([chrome.tabs.query({}), chrome.windows.getAll()]);
        const focused = new Set(wins.filter((w) => w.focused).map((w) => w.id));
        return reply(id, tabs.map((t) => ({ tabId: t.id, windowId: t.windowId, url: t.url || t.pendingUrl || '', title: t.title || '', active: t.active, focusedWindow: focused.has(t.windowId) })));
      }
      case 'tabs.create': {
        if (d.newWindow) { const w = await chrome.windows.create({ url: d.url, focused: false, width: d.width, height: d.height }); return reply(id, w.tabs[0].id); }
        const t = await chrome.tabs.create({ url: d.url, active: false, ...(d.windowId ? { windowId: d.windowId } : {}) });
        return reply(id, t.id);
      }
      case 'tabs.toOwnWindow': {

        const t = await chrome.tabs.get(d.tabId);
        const visOf = async () => (await chrome.scripting.executeScript({ target: { tabId: d.tabId }, func: () => document.visibilityState }).catch(() => [{}]))[0]?.result;
        const settle = async () => { await new Promise((r) => setTimeout(r, 1200)); return visOf(); };
        if (t.active) return reply(id, { moved: false, already: 'active', visibility: await visOf() });

        if (/Headless/.test(navigator.userAgent)) { await chrome.tabs.update(d.tabId, { active: true }); return reply(id, { moved: false, activated: true, visibility: await settle() }); }

        const src = await chrome.windows.get(t.windowId).catch(() => ({}));
        const w = await chrome.windows.create({ tabId: d.tabId, focused: false, state: 'normal', width: src.width || 1280, height: src.height || 800 });
        return reply(id, { moved: true, windowId: w.id, visibility: await settle() });
      }
      case 'tabs.remove': await chrome.tabs.remove(d.tabIds); return reply(id, true);
      case 'tabs.activate': { const t = await chrome.tabs.update(d.tabId, { active: true }); await chrome.windows.update(t.windowId, { focused: true }); return reply(id, true); }
      case 'cursor': {
        await chrome.scripting.executeScript({ target: { tabId: d.tabId }, files: ['cursor.js'] });
        const [r] = await chrome.scripting.executeScript({ target: { tabId: d.tabId }, func: (c) => globalThis.__obCursor.run(c), args: [d.cmd] });
        return reply(id, r.result);
      }
      case 'downloads.wait': {
        const end = Date.now() + (d.timeoutMs || 60000);
        for (;;) {
          const items = (await chrome.downloads.search({ startedAfter: new Date(d.since).toISOString(), orderBy: ['-startTime'] })).filter((x) => !d.filenameContains || (x.filename + ' ' + x.url).includes(d.filenameContains));
          const x = items[0];
          if (x && (!d.waitForComplete || x.state !== 'in_progress')) return reply(id, { id: x.id, filename: x.filename, url: x.url, state: x.state, size: x.fileSize || x.totalBytes });
          if (Date.now() > end) throw new Error(x ? `다운로드 미완료(${x.state})` : '다운로드 없음');
          await new Promise((r) => setTimeout(r, 300));
        }
      }
      case 'history.search': {
        const r = await chrome.history.search({ text: d.text || '', startTime: d.startTime, endTime: d.endTime, maxResults: d.maxResults || 100 });
        return reply(id, r.map((h) => ({ url: h.url, title: h.title, visitCount: h.visitCount, lastVisitTime: Math.round(h.lastVisitTime) })));
      }
      case 'bookmarks.all': return reply(id, await flatBookmarks());
      case 'bookmarks.add': { const parentId = await folderId(d.parentId, d.createFolder); const b = await chrome.bookmarks.create({ parentId, title: d.title || d.url, url: d.url }); return reply(id, { added: true, id: b.id, parentId, title: b.title, url: b.url }); }
      case 'bookmarks.remove': {
        let ids = d.bookmarkId ? [d.bookmarkId] : (await chrome.bookmarks.search({ url: d.url })).filter((b) => !d.title || b.title === d.title).map((b) => b.id);
        if (!ids.length) throw new Error('북마크 없음');
        for (const b of ids) await chrome.bookmarks.remove(b);
        return reply(id, { deleted: ids });
      }
      case 'fetch': {
        const o = { method: d.method, headers: d.headers, credentials: 'include' };
        if (d.formData) {
          const fd = new FormData(); const f = d.formData;
          const blobOf = async (x) => x.fileUrl ? await (await fetch(x.fileUrl)).blob() : new Blob([Uint8Array.from(atob(x.base64Data || ''), (c) => c.charCodeAt(0))], { type: x.contentType || '' });
          if (Array.isArray(f)) for (const [n, spec, fn] of f) { const [k, v] = String(spec).split(/:(.*)/s); fd.append(n, await blobOf(k === 'url' ? { fileUrl: v } : { base64Data: v }), fn || 'file'); }
          else { for (const [k, v] of Object.entries(f.fields || {})) fd.append(k, String(v)); for (const x of f.files || []) fd.append(x.name, await blobOf(x), x.filename || 'file'); }
          o.body = fd;
        } else if (d.body != null && !['GET', 'HEAD'].includes(d.method)) o.body = d.body;
        const ac = new AbortController(); setTimeout(() => ac.abort(), d.timeout || 30000); o.signal = ac.signal;
        const r = await fetch(d.url, o);
        const ct = r.headers.get('content-type') || '';
        let body;
        if (/json|text|xml|javascript|html|csv/.test(ct) || !ct) body = await r.text();
        else { const b = new Uint8Array(await r.arrayBuffer()); let s = ''; for (let i = 0; i < Math.min(b.length, 3e6); i++) s += String.fromCharCode(b[i]); body = 'base64:' + btoa(s); }
        return reply(id, { status: r.status, ok: r.ok, url: r.url, headers: Object.fromEntries(r.headers), body: body.slice(0, 200000), truncated: body.length > 200000 });
      }
      case 'contentSettings.allow': {
        const api = { camera: chrome.contentSettings.camera, microphone: chrome.contentSettings.microphone, geolocation: chrome.contentSettings.location }[d.kind];
        await api.set({ primaryPattern: d.origin + '/*', setting: 'allow' });
        const now = await api.get({ primaryUrl: d.origin + '/' });
        return reply(id, { setting: now.setting });
      }
      default: throw new Error('모르는 op: ' + op);
    }
  } catch (e) { reply(id, null, e); }
}
connect();
