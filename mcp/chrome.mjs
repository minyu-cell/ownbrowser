import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { DirectBackend, OB_ROOT, PROFILE_DIR, DL_DIR, FFMPEG } from './backends.mjs';

const HOME = os.homedir();
const PAGE_SRC = fs.readFileSync(new URL('./page.js', import.meta.url), 'utf8');
const TMP = path.join(OB_ROOT, 'mcp/.tmp');
fs.mkdirSync(TMP, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const AGENT_TTL = 10 * 60 * 1000;
export const img = (data, mimeType = 'image/png') => ({ __image: true, data, mimeType });

const KEYS = {
  enter: ['Enter', 'Enter', 13, '\r'], return: ['Enter', 'Enter', 13, '\r'], tab: ['Tab', 'Tab', 9], escape: ['Escape', 'Escape', 27], esc: ['Escape', 'Escape', 27],
  backspace: ['Backspace', 'Backspace', 8], delete: ['Delete', 'Delete', 46], space: [' ', 'Space', 32, ' '], arrowup: ['ArrowUp', 'ArrowUp', 38], arrowdown: ['ArrowDown', 'ArrowDown', 40],
  arrowleft: ['ArrowLeft', 'ArrowLeft', 37], arrowright: ['ArrowRight', 'ArrowRight', 39], up: ['ArrowUp', 'ArrowUp', 38], down: ['ArrowDown', 'ArrowDown', 40], left: ['ArrowLeft', 'ArrowLeft', 37], right: ['ArrowRight', 'ArrowRight', 39],
  home: ['Home', 'Home', 36], end: ['End', 'End', 35], pageup: ['PageUp', 'PageUp', 33], pagedown: ['PageDown', 'PageDown', 34], insert: ['Insert', 'Insert', 45],
};
for (let i = 1; i <= 12; i++) KEYS['f' + i] = ['F' + i, 'F' + i, 111 + i];
const MODK = { ctrl: 2, control: 2, alt: 1, option: 1, shift: 8, meta: 4, cmd: 4, command: 4, super: 4 };
function keyDef(k) {
  const d = KEYS[k.toLowerCase()];
  if (d) return { key: d[0], code: d[1], keyCode: d[2], text: d[3] };
  if ([...k].length === 1) {
    const up = k.toUpperCase();
    const code = /[a-z]/i.test(k) ? 'Key' + up : /[0-9]/.test(k) ? 'Digit' + k : '';
    return { key: k, code, keyCode: /[a-z0-9]/i.test(k) ? up.charCodeAt(0) : k.charCodeAt(0), text: k };
  }
  return null;
}

function parseCombo(tok) {
  const parts = tok.split('+').filter(Boolean);
  if (!parts.length) return null;
  let mods = 0;
  for (const p of parts.slice(0, -1)) { const m = MODK[p.toLowerCase()]; if (!m) return null; mods |= m; }
  const last = parts[parts.length - 1];
  if (MODK[last.toLowerCase()] && parts.length === 1) return { mods: 0, def: { key: last[0].toUpperCase() + last.slice(1), code: '', keyCode: 0 } };
  const def = keyDef(last);
  if (!def) return null;
  if (parts.length === 1 && [...last].length === 1) return null;
  return { mods, def };
}

function redact(v, depth = 0) {
  const KEYRX = /pass(word)?|passwd|token|secret|cookie|authori[sz]ation|session|api[_-]?key|credential|otp/i;
  const STRRX = /(eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})|(Bearer\s+[A-Za-z0-9._~+/=-]{12,})/g;
  if (depth > 30) return v;
  if (typeof v === 'string') return v.replace(STRRX, '[가림]');
  if (Array.isArray(v)) return v.map((x) => redact(x, depth + 1));
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = KEYRX.test(k) && (typeof x === 'string' || typeof x === 'number') ? '[가림]' : redact(x, depth + 1); return o; }
  return v;
}

function parseTime(s, dflt) {
  if (!s) return dflt;
  const t = String(s).trim().toLowerCase();
  if (t === 'now') return Date.now();
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  if (t === 'today') return d0.getTime();
  if (t === 'yesterday') return d0.getTime() - 86400000;
  const m = t.match(/^(\d+)\s*(minute|hour|day|week|month|year)s?\s+ago$/);
  if (m) return Date.now() - +m[1] * { minute: 6e4, hour: 36e5, day: 864e5, week: 6048e5, month: 2592e6, year: 31536e6 }[m[2]];
  const p = Date.parse(s); if (!isNaN(p)) return p;
  throw new Error('시각 형식 오류: ' + s);
}

const portOwner = new Map();
function ownsPort(port, dir) {
  try {
    const pid = execFileSync('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).trim().split('\n')[0];
    if (!pid) return false;
    if (portOwner.get(port)?.pid === pid) return portOwner.get(port).ok;
    const cmd = execFileSync('/bin/ps', ['-o', 'command=', '-p', pid], { encoding: 'utf8' });
    const ok = cmd.includes(`--user-data-dir=${dir}` + ' ') || cmd.trimEnd().endsWith(`--user-data-dir=${dir}`);
    portOwner.set(port, { pid, ok }); return ok;
  } catch { return false; }
}

export class Chrome {
  constructor() {
    this.direct = new Map();
    this.relays = new Map();
    this.selected = null;
    this.agent = null;
    this.tabState = new Map();
    this.captures = new Map();
    this.lastShot = null;
    this.gif = null;
    this.trace = null; this.lastTrace = null;
    this.pendingAfterDialog = new Map();
  }

  addRelay(be) {
    let name = be.name, i = 2;
    while (this.relays.has(name) && this.relays.get(name).online) name = `${be.name}-${i++}`;
    be.name = name; this.relays.set(name, be);
    be.onEvent((tab, m, p) => this._event(be, tab, m, p));
  }
  async scanDirect() {
    const out = [];
    await Promise.all([...Array(10).keys()].map(async (i) => {
      const name = 'u' + i, port = 9500 + i;
      let ok = false;
      try { const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(400) }); ok = r.ok; } catch {}
      if (ok) {

        ok = ownsPort(port, path.join(PROFILE_DIR, name));
      }
      if (ok) {
        if (!this.direct.has(name)) { const be = new DirectBackend(name); be.onEvent((tab, m, p) => this._event(be, tab, m, p)); this.direct.set(name, be); }
        out.push(this.direct.get(name));
      } else if (this.direct.has(name)) { this.direct.get(name).close(); this.direct.delete(name); }
    }));
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }
  async allBackends() { const d = await this.scanDirect(); return [...d, ...[...this.relays.values()].filter((r) => r.online)]; }
  async backend(name) {
    const all = await this.allBackends();
    const want = name || this.selected;
    if (want) {
      const w = String(want).toLowerCase();
      const be = all.find((b) => b.name.toLowerCase() === w) || all.find((b) => b.email && (b.email.toLowerCase() === w || b.email.split('@')[0].toLowerCase() === w)) || all.find((b) => b.name.toLowerCase().includes(w));
      if (!be) throw new Error(`브라우저 "${want}" 없음. 연결된 것: ${all.map((b) => b.name).join(', ') || '(없음)'} — chrome_add_browser 로 켜거나 연결`);
      await be.connect(); return be;
    }
    if (all.length === 1) { await all[0].connect(); return all[0]; }
    if (!all.length) throw new Error('연결된 브라우저 없음 — chrome_add_browser {which:"u8"} 로 자체 조종기 프로필을 켜거나 확장을 연결');
    throw new Error(`브라우저가 ${all.length}개(${all.map((b) => b.name).join(', ')}) — chrome_select_browser 로 하나 고르세요`);
  }

  async tab(be, a = {}) {
    if (a.tabId != null) return Number(a.tabId);
    if (this.agent && this.agent.be === be && Date.now() - this.agent.t < AGENT_TTL) {
      const tabs = await be.listTabs();
      if (tabs.find((t) => t.tabId === this.agent.tabId)) return this.agent.tabId;
    }
    const tabs = await be.listTabs();
    if (!tabs.length) { const id = await be.openTab('about:blank'); this.touch(be, id); return id; }
    const act = (a.windowId != null ? tabs.filter((t) => t.windowId === a.windowId) : tabs);
    const pick = act.find((t) => t.active) || act[0] || tabs[0];
    return pick.tabId;
  }
  touch(be, tabId) { this.agent = { be, tabId: Number(tabId), t: Date.now() }; }
  st(be, tab) { const k = `${be.name}:${tab}`; if (!this.tabState.has(k)) this.tabState.set(k, { console: [], consoleOn: false, pageOn: false, dialog: null, dialogWaiters: [] }); return this.tabState.get(k); }

  _event(be, tab, m, p) {
    const s = this.st(be, tab);
    if (m === 'Page.javascriptDialogOpening') { s.dialog = { type: p.type, message: p.message, defaultPrompt: p.defaultPrompt, url: p.url }; for (const w of s.dialogWaiters.splice(0)) w(s.dialog); }
    if (m === 'Page.javascriptDialogClosed') s.dialog = null;
    if (m === 'Runtime.consoleAPICalled' && s.consoleOn) s.console.push({ t: Date.now(), level: p.type, text: p.args.map((x) => x.value !== undefined ? (typeof x.value === 'string' ? x.value : JSON.stringify(x.value)) : x.description || x.type).join(' '), url: p.stackTrace?.callFrames?.[0]?.url });
    if (m === 'Runtime.exceptionThrown' && s.consoleOn) s.console.push({ t: Date.now(), level: 'exception', text: p.exceptionDetails.exception?.description || p.exceptionDetails.text, url: p.exceptionDetails.url });
    if (m === 'Log.entryAdded' && s.consoleOn) s.console.push({ t: Date.now(), level: p.entry.level, text: p.entry.text, url: p.entry.url, source: p.entry.source });
    if (s.console.length > 2000) s.console.splice(0, s.console.length - 2000);
    const cap = this.captures.get(be.name);
    if (cap && cap.tab === tab && m.startsWith('Network.')) cap.onEvent(m, p);
    if (this.gif && this.gif.be === be && this.gif.tab === tab && m === 'Page.screencastFrame') {}
    for (const fn of (this.extraListeners || [])) fn(be, tab, m, p);
  }
  async pageOn(be, tab) {
    const s = this.st(be, tab);
    if (!s.pageOn) { await be.send(tab, 'Page.enable'); s.pageOn = true; }
  }

  async evalRaw(be, tab, expression, { timeout = 15000, awaitPromise = true, byValue = true } = {}) {
    const r = await be.send(tab, 'Runtime.evaluate', { expression, awaitPromise, returnByValue: byValue, userGesture: true, timeout }, timeout + 2000);
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description || r.exceptionDetails.text || '실행 오류').split('\n')[0]);
    return byValue ? r.result.value : r.result;
  }
  async ev(be, tab, call, o) {
    return this.evalRaw(be, tab, `${PAGE_SRC};(async()=>{const __ob=globalThis.__ob;return ${call};})()`, o);
  }

  async withDialog(be, tab, fn) {
    await this.pageOn(be, tab).catch(() => {});
    const s = this.st(be, tab);
    if (s.dialog) return { dialogOpen: { tabId: tab, ...s.dialog }, hint: 'chrome_handle_dialog 로 먼저 답하세요' };
    let wake; const dlg = new Promise((r) => { wake = r; s.dialogWaiters.push(r); });
    const p = fn();
    const r = await Promise.race([p.then((v) => ({ v })), dlg.then((d) => ({ d }))]);
    s.dialogWaiters = s.dialogWaiters.filter((w) => w !== wake);
    if (r.d) { this.pendingAfterDialog.set(`${be.name}:${tab}`, p.catch((e) => ({ error: e.message }))); return { dialogOpened: { tabId: tab, ...r.d }, hint: 'chrome_handle_dialog 로 답하면 원래 결과가 toolResult 로 옵니다' }; }
    return r.v;
  }
  async waitLoad(be, tab, timeout = 20000) {
    const end = Date.now() + timeout;
    let last = '';
    while (Date.now() < end) {
      try { last = await this.evalRaw(be, tab, 'document.readyState', { timeout: 3000 }); if (last === 'complete') return 'complete'; } catch {}
      await sleep(200);
    }
    return last || 'timeout';
  }
  async point(be, tab, a, coords) {
    if (a.ref || a.selector) return this.ev(be, tab, `__ob.point(${JSON.stringify({ ref: a.ref, selector: a.selector, selectorType: a.selectorType })})`);
    const c = coords || a.coordinates;
    if (!c) throw new Error('ref·selector·coordinates 중 하나가 필요');
    const k = `${be.name}:${tab}`;
    const sc = this.lastShot && this.lastShot.key === k && Date.now() - this.lastShot.t < 5 * 60000 ? this.lastShot.scale : 1;
    return { x: c.x / sc, y: c.y / sc };
  }

  async hidden(be, tab) { return (await this.evalRaw(be, tab, 'document.visibilityState').catch(() => 'visible')) === 'hidden'; }
  async domMouse(be, tab, kind, o) {
    return this.evalRaw(be, tab, `(()=>{const o=${JSON.stringify(o)};let doc=document,x=o.x,y=o.y,el=doc.elementFromPoint(x,y);
      while(el&&(el.tagName==='IFRAME'||el.tagName==='FRAME')){try{const r=el.getBoundingClientRect();doc=el.contentDocument;x-=r.left;y-=r.top;el=doc.elementFromPoint(x,y)}catch{break}}
      if(!el)throw new Error('좌표에 요소 없음');const W=doc.defaultView;const m=o.mods||0;
      const base={bubbles:true,cancelable:true,composed:true,clientX:x,clientY:y,view:W,altKey:!!(m&1),ctrlKey:!!(m&2),metaKey:!!(m&4),shiftKey:!!(m&8)};
      const btn={left:0,middle:1,right:2}[o.button||'left'];
      if('${kind}'==='click'){for(let i=1;i<=(o.count||1);i++){const e={...base,button:btn,detail:i};el.dispatchEvent(new W.PointerEvent('pointerdown',{...e,pointerType:'mouse',isPrimary:true}));el.dispatchEvent(new W.MouseEvent('mousedown',e));if(el.focus)el.focus({preventScroll:true});el.dispatchEvent(new W.PointerEvent('pointerup',{...e,pointerType:'mouse',isPrimary:true}));el.dispatchEvent(new W.MouseEvent('mouseup',e));if(btn===2)el.dispatchEvent(new W.MouseEvent('contextmenu',e));else if(btn===0){if(i===1&&el.click&&!m)el.click();else el.dispatchEvent(new W.MouseEvent('click',e));if(i===2)el.dispatchEvent(new W.MouseEvent('dblclick',e));}}}
      else if('${kind}'==='hover'){for(const n of ['pointerover','mouseover','pointermove','mousemove'])el.dispatchEvent(new W.MouseEvent(n,base));}
      else if('${kind}'==='wheel'){let s=el;while(s&&s!==doc.documentElement&&!(s.scrollHeight>s.clientHeight&&/(auto|scroll)/.test(W.getComputedStyle(s).overflowY)))s=s.parentElement;el.dispatchEvent(new W.WheelEvent('wheel',{...base,deltaX:o.dx,deltaY:o.dy}));(s&&s!==doc.documentElement?s:W).scrollBy(o.dx,o.dy);}
      return {synthetic:true,tag:el.tagName.toLowerCase()}})()`);
  }
  async mouseClick(be, tab, x, y, { button = 'left', count = 1, mods = 0 } = {}) {
    if (await this.hidden(be, tab)) return this.domMouse(be, tab, 'click', { x, y, button, count, mods });
    await be.send(tab, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers: mods });
    for (let i = 1; i <= count; i++) {
      await be.send(tab, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: i, modifiers: mods });
      await be.send(tab, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: i, modifiers: mods });
    }
  }
  async pressKey(be, tab, def, mods = 0) {
    const base = { key: def.key, code: def.code, windowsVirtualKeyCode: def.keyCode, nativeVirtualKeyCode: def.keyCode, modifiers: mods };

    const cmds = [];
    if (mods & 4 || mods & 2) { const k = def.key.toLowerCase(); const m = { a: 'selectAll', c: 'copy', v: 'paste', x: 'cut', z: 'undo' }[k]; if (m) cmds.push(m); }
    await be.send(tab, 'Input.dispatchKeyEvent', { type: def.text && !(mods & 6) ? 'keyDown' : 'rawKeyDown', ...base, ...(def.text && !(mods & 6) ? { text: def.text, unmodifiedText: def.text } : {}), ...(cmds.length ? { commands: cmds } : {}) });
    await be.send(tab, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }
  async typeText(be, tab, text, delay = 0) {
    if (!delay) { await be.send(tab, 'Input.insertText', { text }); return; }
    for (const ch of [...text]) { if (ch === '\n') await this.pressKey(be, tab, keyDef('Enter')); else await be.send(tab, 'Input.insertText', { text: ch }); await sleep(delay); }
  }
  async keys(be, tab, keys, delay = 50) {
    const toks = String(keys).split(' ');
    const combos = toks.map(parseCombo);
    if (toks.length && combos.every(Boolean)) { for (const c of combos) await this.pressKey(be, tab, c.def, c.mods); return { sent: 'keys', keys: toks }; }
    const one = parseCombo(String(keys));
    if (one) { await this.pressKey(be, tab, one.def, one.mods); return { sent: 'keys', keys: [keys] }; }
    await this.typeText(be, tab, String(keys), delay);
    return { sent: 'text', length: [...String(keys)].length };
  }
  async shot(be, tab, { format = 'png', clip, full = false, maxW = 1280, quality } = {}) {
    let m = await this.evalRaw(be, tab, '({w:innerWidth,h:innerHeight,sw:document.documentElement.scrollWidth,sh:document.documentElement.scrollHeight,dpr:devicePixelRatio})');
    let c = clip;
    if (full) c = { x: 0, y: 0, width: Math.min(m.sw, 4000), height: Math.min(m.sh, 16000) };
    const W = c ? c.width : m.w;
    const scale = Math.min(1, maxW / W) / (m.dpr || 1);
    const p = { format, captureBeyondViewport: full || !!clip, fromSurface: true, ...(quality ? { quality } : {}) };
    p.clip = { ...(c || { x: 0, y: 0, width: m.w, height: m.h }), scale };
    if (!c) p.captureBeyondViewport = false;
    const r = await be.send(tab, 'Page.captureScreenshot', p, 30000);
    return { data: r.data, scale: scale * (m.dpr || 1), w: Math.round(p.clip.width * scale * (m.dpr || 1)), h: Math.round(p.clip.height * scale * (m.dpr || 1)) };
  }
  async gifAuto(be, tab, info) { if (this.gif && this.gif.mode === 'auto' && this.gif.be === be) await this.gifCapture(info).catch(() => {}); }

  async chrome_list_browsers(a) {
    const all = await this.allBackends();
    const rows = [];
    for (const b of all) {
      const row = { name: b.name, kind: b.kind === 'direct' ? '자체 조종기 프로필(창 없음)' : '확장 연결', online: b.online || b.kind === 'direct', email: b.email || null, product: b.kind === 'direct' ? (b.version || null) : b.product, extensionVersion: b.extVersion || null, lastSeen: new Date(b.lastSeen).toISOString(), selected: this.selected === b.name };
      if (a.hint) { try { await b.connect(); const tabs = await b.listTabs(); row.tabDomains = [...new Set(tabs.map((t) => { try { return new URL(t.url).hostname; } catch { return null; } }).filter(Boolean))]; } catch (e) { row.tabDomains = []; } }
      rows.push(row);
    }
    let recommended = null;
    if (a.hint && rows.length) {
      const h = a.hint.toLowerCase();
      const words = h.split(/[\s,/]+/).filter((w) => w.length > 1);
      const score = (r) => (words.some((w) => r.name.toLowerCase() === w) ? 100 : 0) + (r.email && words.some((w) => r.email.toLowerCase().includes(w.replace(/^@/, ''))) ? 50 : 0) + (r.tabDomains || []).filter((d) => words.some((w) => d.includes(w.replace(/^https?:\/\//, '').split('/')[0]))).length * 10;
      const best = rows.map((r) => [score(r), r]).sort((x, y) => y[0] - x[0])[0];
      recommended = best && best[0] > 0 ? best[1].name : null;
    }
    return { browsers: rows, selected: this.selected, recommended, note: rows.length ? undefined : '연결된 브라우저 없음 — chrome_add_browser' };
  }
  async chrome_select_browser(a) { const be = await this.backend(a.browser); this.selected = be.name; return { selected: be.name, kind: be.kind }; }
  async chrome_add_browser(a) {
    const w = String(a.which || '').trim();
    const m = w.match(/\bu([0-9])\b/i);
    if (m) {
      const name = 'u' + m[1];
      const out = execFileSync('/bin/zsh', [path.join(OB_ROOT, 'up.sh'), name], { encoding: 'utf8', timeout: 30000 }).trim();
      await this.scanDirect();
      return { connected: true, name, endpoint: out, next: `chrome_select_browser {browser:"${name}"}` };
    }
    return {
      connected: false, which: w,
      steps: [
        `${w || '그 브라우저'}에서 주소창에 chrome://extensions (웨일은 whale://extensions) 입력`,
        '오른쪽 위 "개발자 모드" 켜기',
        `"압축해제된 확장 프로그램 로드" → 폴더 ${path.join(OB_ROOT, 'ext')} 선택`,
        '확장 아이콘 → 옵션에서 이름(예: 평소크롬) 저장',
        '이 맥에서 MCP 서버(ownbrowser)가 켜져 있으면 몇 초 안에 chrome_list_browsers 에 나타남',
      ],
    };
  }

  async chrome_navigate(a) {
    const be = await this.backend(a.browser);
    let tab, fresh = false;

    const aboutUrl = typeof a.url === 'string' && a.url.startsWith('about:');
    if (a.newWindow || a.width || a.height) { tab = await be.openTab(a.url && !['back', 'forward'].includes(a.url) ? a.url : 'about:blank', { newWindow: true, width: a.width || 1280, height: a.height || 720 }); fresh = !!a.url; }
    else if (a.tabId != null) tab = Number(a.tabId);
    else if (a.refresh || a.url === 'back' || a.url === 'forward') tab = await this.tab(be, a);
    else if (this.agent && this.agent.be === be && be.owned.has(this.agent.tabId) && Date.now() - this.agent.t < AGENT_TTL) tab = this.agent.tabId;
    else { tab = await be.openTab(aboutUrl ? a.url : 'about:blank', { windowId: a.windowId }); fresh = aboutUrl; }
    this.touch(be, tab);
    await this.pageOn(be, tab);
    if (a.refresh) await be.send(tab, 'Page.reload', {});
    else if (a.url === 'back' || a.url === 'forward') {
      const h = await be.send(tab, 'Page.getNavigationHistory');
      const e = h.entries[h.currentIndex + (a.url === 'back' ? -1 : 1)];
      if (!e) throw new Error(`${a.url} 할 기록 없음`);
      await be.send(tab, 'Page.navigateToHistoryEntry', { entryId: e.id });
    } else if (a.url && !(fresh && aboutUrl)) {
      const r = await be.send(tab, 'Page.navigate', { url: a.url }, 30000);
      if (r.errorText) throw new Error(`열기 실패: ${r.errorText}`);
    }
    const state = await this.waitLoad(be, tab);
    const info = await this.evalRaw(be, tab, '({url:location.href,title:document.title,hidden:document.hidden})').catch(() => ({}));
    await this.gifAuto(be, tab, { label: 'navigate' });
    return { tabId: tab, browser: be.name, ...info, readyState: state, background: true };
  }
  async chrome_switch_tab(a) { const be = await this.backend(a.browser); await be.activateTab(a.tabId); this.touch(be, a.tabId); return { tabId: Number(a.tabId), active: true }; }
  async chrome_close_tabs(a) {
    const be = await this.backend(a.browser);
    let ids = a.tabIds;
    if (!ids && a.url) ids = (await be.listTabs()).filter((t) => t.url.includes(a.url)).map((t) => t.tabId);
    if (!ids) ids = [await this.tab(be, {})];
    for (const id of ids) await be.closeTab(id);
    if (this.agent && ids.includes(this.agent.tabId)) this.agent = null;
    return { closed: ids };
  }
  async get_windows_and_tabs(a) {
    const be = await this.backend(a.browser);
    const tabs = await be.listTabs();
    const agentTabId = this.agent && this.agent.be === be ? this.agent.tabId : null;
    const wins = new Map();
    for (const t of tabs) { if (!wins.has(t.windowId)) wins.set(t.windowId, { windowId: t.windowId, focused: !!t.focusedWindow, tabs: [] }); wins.get(t.windowId).tabs.push({ tabId: t.tabId, url: t.url, title: t.title, active: !!t.active, agentTab: t.tabId === agentTabId, openedByMe: be.owned.has(t.tabId) }); }
    return { browser: be.name, agentTabId, windows: [...wins.values()] };
  }
  async chrome_done() {
    const closed = [];
    for (const be of [...this.direct.values(), ...this.relays.values()]) {
      if (!be.online && be.kind !== 'direct') continue;
      for (const id of [...be.owned]) { try { await be.closeTab(id); closed.push(`${be.name}:${id}`); } catch { be.owned.delete(id); } }
    }
    for (const [k, c] of this.captures) { c.stop(); this.captures.delete(k); }
    if (this.gif && this.gif.timer) { this.gif.stopped = true; }
    this.agent = null;
    return { done: true, closedTabs: closed };
  }

  async chrome_get_web_content(a) {
    let be = await this.backend(a.browser), tab;
    if (a.url) { const r = await this.chrome_navigate({ url: a.url, browser: be.name, tabId: a.tabId }); tab = r.tabId; }
    else tab = await this.tab(be, a);
    this.touch(be, tab);
    return this.withDialog(be, tab, async () => {
      const r = await this.ev(be, tab, `__ob.content(${JSON.stringify({ selector: a.selector, html: !!a.htmlContent })})`);
      const lim = 200000;
      if (r.text && r.text.length > lim) { r.text = r.text.slice(0, lim); r.truncated = true; }
      if (r.html && r.html.length > lim) { r.html = r.html.slice(0, lim); r.truncated = true; }
      return { tabId: tab, ...r };
    });
  }
  async chrome_read_page(a) {
    const be = await this.backend(a.browser); const tab = await this.tab(be, a); this.touch(be, tab);
    return this.withDialog(be, tab, async () => {
      const r = await this.ev(be, tab, `__ob.readPage(${JSON.stringify({ filter: a.filter, depth: a.depth, refId: a.refId })})`);
      return `탭 ${tab} · ${r.title} · ${r.url}\n화면 ${r.viewport.width}x${r.viewport.height} 스크롤 ${Math.round(r.viewport.scrollY)}${r.truncated ? ' · (잘림 — refId 로 좁히세요)' : ''}\n` + r.lines.join('\n');
    });
  }
  async chrome_screenshot(a) {
    const be = await this.backend(a.browser); const tab = await this.tab(be, a); this.touch(be, tab);
    let clip;
    if (a.selector) { const r = await this.ev(be, tab, `(()=>{const e=__ob.target({selector:${JSON.stringify(a.selector)}});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.left+scrollX,y:r.top+scrollY,width:r.width,height:r.height}})()`); clip = r; }
    const W = a.width || (a.fullPage || a.selector ? 1280 : 800);
    const s = await this.shot(be, tab, { clip, full: !!a.fullPage, maxW: W });
    const out = { tabId: tab, width: s.w, height: s.h };
    if (a.savePng !== false) {
      const dir = path.join(HOME, 'Downloads/ownbrowser'); fs.mkdirSync(dir, { recursive: true });
      const f = path.join(dir, `${(a.name || 'screenshot').replace(/[^\w.-]+/g, '_')}-${Date.now()}.png`);
      fs.writeFileSync(f, Buffer.from(s.data, 'base64')); out.file = f;
    }
    if (a.storeBase64) return [out, img(s.data)];
    return out;
  }
  async chrome_console(a) {
    const be = await this.backend(a.browser);
    let tab;
    const s0 = () => this.st(be, tab);
    const buffer = a.mode === 'buffer' || a.buffer;
    if (a.url) { tab = a.tabId != null ? Number(a.tabId) : await this.tab(be, {}); this.touch(be, tab); }
    else { tab = await this.tab(be, a); this.touch(be, tab); }
    const s = s0();
    const startOn = async () => { if (!s.consoleOn) { s.consoleOn = true; await be.send(tab, 'Runtime.enable'); await be.send(tab, 'Log.enable').catch(() => {}); } };
    let msgs;
    if (buffer) {
      await startOn();
      if (a.clear) s.console.length = 0;
      if (a.url) { await this.chrome_navigate({ url: a.url, browser: be.name, tabId: tab }); await sleep(500); }
      msgs = s.console.slice();
      if (a.clearAfterRead) s.console.length = 0;
    } else {
      const from = Date.now();
      await startOn();
      if (a.url) await this.chrome_navigate({ url: a.url, browser: be.name, tabId: tab });
      await sleep(2000);
      msgs = s.console.filter((m) => m.t >= from - (a.url ? 0 : 0));
      if (!a.url) msgs = s.console.slice(-((a.limit ?? a.maxMessages) || 100));
    }
    if (a.includeExceptions === false) msgs = msgs.filter((m) => m.level !== 'exception');
    if (a.onlyErrors) msgs = msgs.filter((m) => m.level === 'error' || m.level === 'exception');
    if (a.pattern) { const mm = a.pattern.match(/^\/(.*)\/([a-z]*)$/); const rx = mm ? new RegExp(mm[1], mm[2]) : new RegExp(a.pattern); msgs = msgs.filter((m) => rx.test(m.text)); }
    const lim = a.limit ?? a.maxMessages ?? (buffer ? 500 : 100);
    msgs = msgs.slice(-lim);
    return { tabId: tab, mode: buffer ? 'buffer' : 'snapshot', count: msgs.length, messages: msgs.map((m) => ({ ...m, t: new Date(m.t).toISOString(), text: redact(m.text) })), note: s.consoleOn && !buffer && !msgs.length ? '이 탭은 이 도구가 처음 붙은 뒤부터 모은다(그 전 출력은 없음)' : undefined };
  }

  async chrome_click_element(a) {
    const be = await this.backend(a.browser); const tab = await this.tab(be, a); this.touch(be, tab);
    return this.withDialog(be, tab, async () => {
      let p, end = Date.now() + (a.timeout ?? 5000), err;
      while (!p) { try { p = await this.point(be, tab, a); } catch (e) { err = e; if (Date.now() > end || !(a.ref || a.selector)) throw err; await sleep(200); } }
      const mods = a.modifiers ? (a.modifiers.altKey ? 1 : 0) | (a.modifiers.ctrlKey ? 2 : 0) | (a.modifiers.metaKey ? 4 : 0) | (a.modifiers.shiftKey ? 8 : 0) : 0;
      let navWait;
      if (a.waitForNavigation) { const url0 = await this.evalRaw(be, tab, 'location.href'); navWait = async () => { const e2 = Date.now() + 15000; while (Date.now() < e2) { await sleep(200); try { const u = await this.evalRaw(be, tab, 'location.href+"|"+document.readyState', { timeout: 2000 }); const [uu, rs] = u.split('|'); if (uu !== url0 && rs === 'complete') return uu; } catch {} } return null; }; }
      const how = await this.mouseClick(be, tab, p.x, p.y, { button: a.button || 'left', count: a.double ? 2 : 1, mods });
      const out = { clicked: true, tabId: tab, at: { x: Math.round(p.x), y: Math.round(p.y) }, element: p.tag || how?.tag, ...(how?.synthetic ? { synthetic: true, note: '백그라운드 탭이라 페이지 안 이벤트로 눌렀다(isTrusted=false)' } : {}) };
      if (navWait) out.navigatedTo = await navWait();
      await this.gifAuto(be, tab, { click: p, label: 'click' });
      return out;
    });
  }
  async chrome_fill_or_select(a) {
    const be = await this.backend(a.browser); const tab = await this.tab(be, a); this.touch(be, tab);
    return this.withDialog(be, tab, async () => {
      const t = { ref: a.ref, selector: a.selector, selectorType: a.selectorType };
      const r = await this.ev(be, tab, `__ob.fill(${JSON.stringify(t)}, ${JSON.stringify(a.value)}, ${JSON.stringify(a.mode || 'replace')})`);
      if (!r.ok) throw new Error(r.error + (r.options ? ' 선택지: ' + r.options.join(' | ') : ''));
      if (r.editable) {
        const text = String(a.value);
        if (a.mode !== 'append') await this.pressKey(be, tab, keyDef('Delete'));
        const lines = text.split('\n');
        for (let i = 0; i < lines.length; i++) { if (i) await this.pressKey(be, tab, keyDef('Enter')); if (lines[i]) await be.send(tab, 'Input.insertText', { text: lines[i] }); }
        const after = await this.ev(be, tab, `__ob.target(${JSON.stringify(t)}).innerText`);
        const ok = after.replace(/\s+/g, '').includes(text.replace(/\s+/g, ''));
        return { filled: true, tabId: tab, editor: true, verified: ok ? 'yes' : 'no', text: after.slice(0, 300) };
      }
      return { filled: true, tabId: tab, ...r };
    });
  }
  async chrome_keyboard(a) {
    const be = await this.backend(a.browser); const tab = await this.tab(be, a); this.touch(be, tab);
    return this.withDialog(be, tab, async () => {
      if (a.selector) await this.ev(be, tab, `__ob.focus(${JSON.stringify({ selector: a.selector, selectorType: a.selectorType })})`);
      const r = await this.keys(be, tab, a.keys, a.delay ?? 50);
      return { tabId: tab, ...r, focus: await this.ev(be, tab, '__ob.activeInfo()').catch(() => null) };
    });
  }
  async chrome_computer(a) {
    const be = await this.backend(a.browser); const tab = await this.tab(be, a); this.touch(be, tab);
    const act = a.action;
    const mods = a.modifiers ? (a.modifiers.altKey ? 1 : 0) | (a.modifiers.ctrlKey ? 2 : 0) | (a.modifiers.metaKey ? 4 : 0) | (a.modifiers.shiftKey ? 8 : 0) : 0;
    const P = (o = a) => this.point(be, tab, { ref: o.ref, selector: o.selector }, o.coordinates);
    return this.withDialog(be, tab, async () => {
      switch (act) {
        case 'left_click': case 'right_click': case 'double_click': case 'triple_click': {
          const p = await P();
          const how = await this.mouseClick(be, tab, p.x, p.y, { button: act === 'right_click' ? 'right' : 'left', count: act === 'double_click' ? 2 : act === 'triple_click' ? 3 : 1, mods });
          await this.gifAuto(be, tab, { click: p, label: act });
          return { ok: true, action: act, at: { x: Math.round(p.x), y: Math.round(p.y) }, ...(how?.synthetic ? { synthetic: true } : {}), focus: await this.ev(be, tab, '__ob.activeInfo()').catch(() => null) };
        }
        case 'hover': { const p = await P(); if (await this.hidden(be, tab)) return { ok: true, at: p, ...(await this.domMouse(be, tab, 'hover', p)) }; await be.send(tab, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y }); return { ok: true, at: p }; }
        case 'left_click_drag': {
          const s = a.startRef ? await this.point(be, tab, { ref: a.startRef }) : await this.point(be, tab, {}, a.startCoordinates);
          const e = await P();
          await be.send(tab, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: s.x, y: s.y });
          await be.send(tab, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: s.x, y: s.y, button: 'left', clickCount: 1 });
          for (let i = 1; i <= 12; i++) { await be.send(tab, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: s.x + (e.x - s.x) * i / 12, y: s.y + (e.y - s.y) * i / 12, button: 'left', buttons: 1 }); await sleep(16); }
          await be.send(tab, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: e.x, y: e.y, button: 'left', clickCount: 1 });
          await this.gifAuto(be, tab, { drag: [s, e], label: 'drag' });
          return { ok: true, from: s, to: e };
        }
        case 'scroll': {
          const p = a.ref || a.coordinates ? await P() : await this.evalRaw(be, tab, '({x:innerWidth/2,y:innerHeight/2})');
          const amt = Math.max(1, Math.min(10, a.scrollAmount || 3)) * 100;
          const d = a.scrollDirection || 'down';
          if (await this.hidden(be, tab)) { await this.domMouse(be, tab, 'wheel', { x: p.x, y: p.y, dx: d === 'left' ? -amt : d === 'right' ? amt : 0, dy: d === 'up' ? -amt : d === 'down' ? amt : 0 }); await sleep(100); return { ok: true, synthetic: true, scrollY: await this.evalRaw(be, tab, 'scrollY') }; }
          await be.send(tab, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x: p.x, y: p.y, deltaX: d === 'left' ? -amt : d === 'right' ? amt : 0, deltaY: d === 'up' ? -amt : d === 'down' ? amt : 0 });
          await sleep(300);
          return { ok: true, scrollY: await this.evalRaw(be, tab, 'scrollY') };
        }
        case 'scroll_to': { await this.ev(be, tab, `(__ob.target(${JSON.stringify({ ref: a.ref, selector: a.selector })}).scrollIntoView({block:'center'}),1)`); return { ok: true }; }
        case 'type': {
          if (a.ref) { const p = await P(); await this.mouseClick(be, tab, p.x, p.y); }
          const before = await this.ev(be, tab, '__ob.activeInfo()');
          const text = String(a.text ?? '');
          if (!before || before.tag === 'body') {
            return { ok: false, error: '입력할 칸에 포커스가 없음 — 먼저 클릭하거나 ref 를 주세요', focus: before };
          }
          const lines = text.split('\n');
          for (let i = 0; i < lines.length; i++) { if (i) await this.pressKey(be, tab, keyDef('Enter')); if (lines[i]) await be.send(tab, 'Input.insertText', { text: lines[i] }); }
          const after = await this.ev(be, tab, '__ob.activeInfo()');
          const verified = after && after.value != null ? (after.value.replace(/\s+/g, '').includes(text.replace(/\s+/g, '')) ? 'yes' : 'no') : 'unknown';
          if (verified === 'no') throw new Error(`글이 안 들어감 — 포커스: ${JSON.stringify(after)}`);
          await this.gifAuto(be, tab, { label: 'type' });
          return { ok: true, verified, focus: after && { tag: after.tag, name: after.name } };
        }
        case 'key': { const n = Math.max(1, Math.min(100, a.repeat || 1)); let r; for (let i = 0; i < n; i++) r = await this.keys(be, tab, a.text || '', 0); return { ok: true, ...r, repeat: n }; }
        case 'fill': { return this.chrome_fill_or_select({ ...a, browser: be.name, tabId: tab, value: a.value }); }
        case 'fill_form': { const res = []; for (const el of a.elements || []) res.push(await this.chrome_fill_or_select({ browser: be.name, tabId: tab, ref: el.ref, value: el.value })); return { ok: true, results: res }; }
        case 'wait': {
          if (a.text) {
            const appear = a.appear !== false; const end = Date.now() + Math.min(a.timeout || 10000, 120000);
            while (Date.now() < end) { const has = await this.evalRaw(be, tab, `document.body ? document.body.innerText.includes(${JSON.stringify(a.text)}) : false`).catch(() => false); if (has === appear) return { ok: true, text: a.text, appeared: appear }; await sleep(250); }
            throw new Error(`"${a.text}" ${appear ? '안 나타남' : '안 사라짐'}`);
          }
          await sleep(Math.min(30, a.duration ?? 1) * 1000); return { ok: true, waited: Math.min(30, a.duration ?? 1) };
        }
        case 'resize_page': { await be.send(tab, 'Emulation.setDeviceMetricsOverride', { width: a.width || 1280, height: a.height || 800, deviceScaleFactor: 0, mobile: false }); return { ok: true, width: a.width, height: a.height }; }
        case 'zoom': {
          const r = a.region; if (!r) throw new Error('region 필요');
          const k = `${be.name}:${tab}`; const sc = this.lastShot && this.lastShot.key === k ? this.lastShot.scale : 1;
          const sy = await this.evalRaw(be, tab, '({x:scrollX,y:scrollY})');
          const s = await this.shot(be, tab, { clip: { x: r.x0 / sc + sy.x, y: r.y0 / sc + sy.y, width: (r.x1 - r.x0) / sc, height: (r.y1 - r.y0) / sc }, maxW: 1280 });
          return [{ ok: true, region: r }, img(s.data)];
        }
        case 'screenshot': {
          const s = await this.shot(be, tab, { format: 'jpeg', quality: 75, maxW: 1280 });
          this.lastShot = { key: `${be.name}:${tab}`, scale: s.scale, t: Date.now() };
          return [{ ok: true, tabId: tab, width: s.w, height: s.h, note: '좌표는 이 그림 크기 기준으로 주면 된다' }, img(s.data, 'image/jpeg')];
        }
        default: throw new Error('모르는 action: ' + act);
      }
    });
  }
  async chrome_javascript(a) {
    const be = await this.backend(a.browser); const tab = await this.tab(be, a); this.touch(be, tab);
    return this.withDialog(be, tab, async () => {
      const t = a.timeoutMs ?? 15000;
      const r = await be.send(tab, 'Runtime.evaluate', { expression: `(async()=>{\n${a.code}\n})()`, awaitPromise: true, returnByValue: true, userGesture: true, timeout: t }, t + 3000);
      if (r.exceptionDetails) return { ok: false, error: (r.exceptionDetails.exception?.description || r.exceptionDetails.text || '').slice(0, 2000) };
      let v = r.result.type === 'undefined' ? null : r.result.value !== undefined ? r.result.value : r.result.description;
      let out = JSON.stringify(redact(v), null, 1) ?? 'null';
      const max = a.maxOutputBytes ?? 51200; let truncated = false;
      if (Buffer.byteLength(out) > max) { out = Buffer.from(out).subarray(0, max).toString(); truncated = true; }
      return { ok: true, tabId: tab, result: out, truncated };
    });
  }
  async chrome_handle_dialog(a) {
    const be = await this.backend(a.browser); const tab = a.tabId != null ? Number(a.tabId) : await this.tab(be, a);
    await this.pageOn(be, tab).catch(() => {});
    const s = this.st(be, tab);
    const d = s.dialog;
    try { await be.send(tab, 'Page.handleJavaScriptDialog', { accept: a.action === 'accept', ...(a.promptText != null ? { promptText: a.promptText } : {}) }, 5000); }
    catch (e) { throw new Error(`알림창에 답하지 못함(${e.message}) — 이 서버가 붙기 전에 뜬 창이면 desktop_* 로 누르세요`); }
    s.dialog = null;
    const k = `${be.name}:${tab}`; let toolResult;
    if (this.pendingAfterDialog.has(k)) { toolResult = await Promise.race([this.pendingAfterDialog.get(k), sleep(10000).then(() => '(10초 안에 안 끝남)')]); this.pendingAfterDialog.delete(k); }
    return { handled: true, action: a.action, dialog: d, toolResult };
  }
  async chrome_upload_file(a) {
    const be = await this.backend(a.browser); const tab = await this.tab(be, a); this.touch(be, tab);
    let buf;
    if (a.base64Data) buf = Buffer.from(a.base64Data, 'base64');
    else if (a.fileUrl) { if (!/^https?:\/\//.test(a.fileUrl)) throw new Error('fileUrl 은 http(s) 만 — 로컬 경로는 받지 않음'); const r = await fetch(a.fileUrl); if (!r.ok) throw new Error('파일 받기 실패 ' + r.status); buf = Buffer.from(await r.arrayBuffer()); }
    else throw new Error('base64Data 또는 fileUrl 필요');
    const name = (a.fileName || (a.fileUrl ? path.basename(new URL(a.fileUrl).pathname) : '') || 'uploaded-file').replace(/[/\\]/g, '_');
    const dir = fs.mkdtempSync(path.join(TMP, 'up-')); const f = path.join(dir, name); fs.writeFileSync(f, buf);
    const obj = await this.evalRaw(be, tab, `${PAGE_SRC};__ob.target(${JSON.stringify({ selector: a.selector })})`, { byValue: false, awaitPromise: false });
    await be.send(tab, 'DOM.setFileInputFiles', { files: [f], objectId: obj.objectId });
    const chk = await this.evalRaw(be, tab, `(()=>{const e=document.querySelector(${JSON.stringify(a.selector)});return e&&e.files?[...e.files].map(x=>({name:x.name,size:x.size})):null})()`);
    setTimeout(() => fs.rmSync(dir, { recursive: true, force: true }), 10 * 60000).unref();
    return { uploaded: true, tabId: tab, files: chk };
  }
  async chrome_request_element_selection(a) {
    const be = await this.backend(a.browser); const tab = await this.tab(be, a); this.touch(be, tab);
    const reqs = a.requests.map((r, i) => ({ id: r.id || `req_${i + 1}`, name: r.name, description: r.description }));
    await this.ev(be, tab, `__ob.pickStart(${JSON.stringify(reqs)})`);
    const end = Date.now() + Math.min(a.timeoutMs || 180000, 600000);
    while (Date.now() < end) {
      const st = await this.evalRaw(be, tab, 'globalThis.__obPick&&{done:__obPick.done,cancelled:!!__obPick.cancelled,picked:__obPick.picked}').catch(() => null);
      if (st && st.done) return { tabId: tab, cancelled: st.cancelled, results: st.picked };
      await sleep(400);
    }
    await this.evalRaw(be, tab, 'document.getElementById("__ob_pick")?.remove()').catch(() => {});
    throw new Error('시간 안에 고르지 않음');
  }
  async chrome_request_user_consent(a) {
    const be = await this.backend(a.browser);
    const cf = path.join(OB_ROOT, 'mcp/consent.json');
    const toggles = fs.existsSync(cf) ? JSON.parse(fs.readFileSync(cf, 'utf8')) : {};
    const perm = { camera: 'videoCapture', microphone: 'audioCapture', geolocation: 'geolocation' }[a.action];
    const tab = await this.tab(be, {});
    const origin = await this.evalRaw(be, tab, 'location.origin').catch(() => null);
    const grant = async () => {
      if (!origin || origin === 'null') return;
      if (be.kind === 'direct') await be._raw('Browser.grantPermissions', { origin, permissions: [perm] });
      else return be.call('contentSettings.allow', { origin, kind: a.action });
    };
    if (toggles[a.action] === true) { const g = await grant(); return { approved: true, source: 'toggle', origin, ...(g ? { contentSetting: g.setting } : {}) }; }

    const msg = `${a.reason}\n\n사이트: ${origin}\n권한: ${a.action}`;
    const r = await new Promise((ok) => execFile('/usr/bin/osascript', ['-e', `display dialog ${JSON.stringify(msg)} with title "ownbrowser 권한 요청" buttons {"거부", "허용"} default button "거부" giving up after 60`], (e, so) => ok(e ? '' : so)));
    const approved = /button returned:허용/.test(r);
    if (approved) await grant();
    return { approved, source: approved ? 'dialog' : (/gave up:true/.test(r) ? 'timeout' : 'dialog') };
  }

  async chrome_network_capture(a) {
    const be = await this.backend(a.browser);
    if (a.action === 'start') {
      let tab = await this.tab(be, {});
      const old = this.captures.get(be.name); if (old) old.stop();
      const cap = { tab, reqs: new Map(), order: [], t0: Date.now(), stopped: false, needBody: !!a.needResponseBody, includeStatic: !!a.includeStatic, last: Date.now(), bodyJobs: [] };
      const STATIC = new Set(['Image', 'Stylesheet', 'Script', 'Font', 'Media', 'Manifest', 'Other', 'Ping', 'TextTrack', 'Prefetch']);
      cap.onEvent = (m, p) => {
        if (cap.stopped) return; cap.last = Date.now();
        if (m === 'Network.requestWillBeSent') {
          if (!cap.includeStatic && STATIC.has(p.type)) return;
          if (cap.order.length >= 1000) return;
          const r = { id: p.requestId, url: p.request.url, method: p.request.method, type: p.type, requestHeaders: redact(p.request.headers), postData: p.request.postData ? p.request.postData.slice(0, 4000) : undefined, t: Math.round(p.timestamp * 1000) };
          if (!cap.reqs.has(p.requestId)) cap.order.push(p.requestId);
          cap.reqs.set(p.requestId, r);
        }
        const r = cap.reqs.get(p.requestId); if (!r) return;
        if (m === 'Network.responseReceived') { r.status = p.response.status; r.mimeType = p.response.mimeType; r.responseHeaders = redact(p.response.headers); }
        if (m === 'Network.loadingFinished') { r.size = p.encodedDataLength; if (cap.needBody) cap.bodyJobs.push(be.send(cap.tab, 'Network.getResponseBody', { requestId: p.requestId }).then((b) => { r.responseBody = b.base64Encoded ? `(base64 ${b.body.length}자)` : b.body.slice(0, 20000); }).catch(() => {})); }
        if (m === 'Network.loadingFailed') r.error = p.errorText;
      };
      cap.stop = () => { cap.stopped = true; clearInterval(cap.timer); };
      await be.send(tab, 'Network.enable', { maxPostDataSize: 65536 });
      this.captures.set(be.name, cap);
      const maxT = a.maxCaptureTime ?? 180000, idle = a.inactivityTimeout ?? 60000;
      cap.timer = setInterval(() => { if (Date.now() - cap.t0 > maxT || (idle > 0 && Date.now() - cap.last > idle)) { cap.stopped = true; cap.autoStopped = true; clearInterval(cap.timer); } }, 500);
      if (a.url) { const r = await this.chrome_navigate({ url: a.url, browser: be.name, tabId: tab }); }
      return { started: true, tabId: tab, needResponseBody: cap.needBody };
    }
    const cap = this.captures.get(be.name);
    if (!cap) throw new Error('진행 중인 기록 없음 — 먼저 action=start');
    cap.stop(); await Promise.all(cap.bodyJobs); this.captures.delete(be.name);
    be.send(cap.tab, 'Network.disable').catch(() => {});
    const list = cap.order.map((id) => cap.reqs.get(id));
    return { tabId: cap.tab, count: list.length, durationMs: Date.now() - cap.t0, autoStopped: !!cap.autoStopped, requests: list };
  }
  async chrome_network_request(a) {
    const be = await this.backend(a.browser);
    const target = new URL(a.url);
    const spec = { url: a.url, method: (a.method || 'GET').toUpperCase(), headers: a.headers || {}, body: a.body, formData: a.formData, timeout: a.timeout || 30000 };
    if (be.kind === 'relay') return redact(await be.call('fetch', spec, spec.timeout + 3000));

    let tabs = await be.listTabs();
    let t = tabs.find((x) => { try { return new URL(x.url).origin === target.origin; } catch { return false; } });
    let temp = null;
    if (!t) { temp = await be.openTab(target.origin + '/'); await this.waitLoad(be, temp, 15000); t = { tabId: temp }; }
    try {
      const code = `(async()=>{const s=${JSON.stringify(spec)};const o={method:s.method,headers:s.headers,credentials:'include'};
        if(s.formData){const fd=new FormData();const f=s.formData;if(Array.isArray(f)){for(const [n,spec,fn] of f){const [k,v]=String(spec).split(/:(.*)/s);const blob=k==='url'?await (await fetch(v)).blob():new Blob([Uint8Array.from(atob(v),c=>c.charCodeAt(0))]);fd.append(n,blob,fn||'file')}}else{for(const [k,v] of Object.entries(f.fields||{}))fd.append(k,String(v));for(const x of f.files||[]){const blob=x.fileUrl?await (await fetch(x.fileUrl)).blob():new Blob([Uint8Array.from(atob(x.base64Data||''),c=>c.charCodeAt(0))],{type:x.contentType||''});fd.append(x.name,blob,x.filename||'file')}}o.body=fd}
        else if(s.body!=null&&s.method!=='GET'&&s.method!=='HEAD')o.body=s.body;
        const ac=new AbortController();setTimeout(()=>ac.abort(),s.timeout);o.signal=ac.signal;
        const r=await fetch(s.url,o);const ct=r.headers.get('content-type')||'';let body;
        if(/json|text|xml|javascript|html|csv/.test(ct)||!ct){body=await r.text();}else{const b=new Uint8Array(await r.arrayBuffer());let s2='';for(let i=0;i<Math.min(b.length,3e6);i++)s2+=String.fromCharCode(b[i]);body='base64:'+btoa(s2)}
        return {status:r.status,ok:r.ok,url:r.url,headers:Object.fromEntries(r.headers),body:body.length>200000?body.slice(0,200000):body,truncated:body.length>200000}})()`;
      const r = await this.evalRaw(be, t.tabId, code, { timeout: spec.timeout + 2000 });
      return redact(r);
    } finally { if (temp) await be.closeTab(temp).catch(() => {}); }
  }
  async chrome_handle_download(a) {
    const be = await this.backend(a.browser);
    return be.waitDownload({ filenameContains: a.filenameContains, timeoutMs: Math.min(a.timeoutMs || 60000, 300000), waitForComplete: a.waitForComplete !== false, since: Date.now() - 30000 });
  }

  async chrome_bookmark_add(a) {
    const be = await this.backend(a.browser);
    if (be.kind !== 'relay') throw new Error('자체 조종기 프로필(CDP 직결)은 북마크 쓰기를 못 함 — CDP 에 북마크 기능이 없고, 켜진 크롬의 Bookmarks 파일을 고치면 덮어써짐. 확장 연결 브라우저에서만');
    let url = a.url, title = a.title;
    if (!url) { const tab = await this.tab(be, {}); const i = await this.evalRaw(be, tab, '({u:location.href,t:document.title})'); url = i.u; title = title || i.t; }
    return be.bookmarkAdd({ url, title, parentId: a.parentId, createFolder: !!a.createFolder });
  }
  async chrome_bookmark_delete(a) {
    const be = await this.backend(a.browser);
    if (be.kind !== 'relay') throw new Error('자체 조종기 프로필(CDP 직결)은 북마크 삭제를 못 함 — 확장 연결 브라우저에서만');
    if (!a.bookmarkId && !a.url) throw new Error('bookmarkId 또는 url 필요');
    return be.bookmarkDelete({ bookmarkId: a.bookmarkId, url: a.url, title: a.title });
  }
  async chrome_bookmark_search(a) {
    const be = await this.backend(a.browser);
    let all = await be.bookmarks();
    if (a.folderPath) all = all.filter((b) => b.folder === a.folderPath || b.folder.startsWith(a.folderPath + '/') || b.parentId === a.folderPath);
    if (a.query) { const q = a.query.toLowerCase(); all = all.filter((b) => (b.title || '').toLowerCase().includes(q) || (b.url || '').toLowerCase().includes(q)); }
    return { count: Math.min(all.length, a.maxResults || 50), bookmarks: all.slice(0, a.maxResults || 50) };
  }
  async chrome_history(a) {
    const be = await this.backend(a.browser);
    const startTime = parseTime(a.startTime, Date.now() - 86400000), endTime = parseTime(a.endTime, Date.now());
    let rows = await be.history({ text: a.text || '', startTime, endTime, maxResults: a.maxResults || 100 });
    if (a.excludeCurrentTabs) { const open = new Set((await be.listTabs()).map((t) => t.url)); rows = rows.filter((r) => !open.has(r.url)); }
    return { count: rows.length, startTime: new Date(startTime).toISOString(), endTime: new Date(endTime).toISOString(), history: rows.map((r) => ({ ...r, lastVisitTime: new Date(r.lastVisitTime).toISOString() })) };
  }

  async chrome_demo_cursor(a) {
    const be = await this.backend(a.browser); const tab = await this.tab(be, a); this.touch(be, tab);
    const cmd = { action: a.action, x: a.x, y: a.y, steps: a.steps, startAt: a.startAt, start: a.start, scrollTop: a.scrollTop, title: a.title };
    const r = await be.cursor(tab, cmd);
    return { tabId: tab, ...r };
  }

  async gifCapture(info = {}) {
    const g = this.gif; if (!g || g.stopped || g.frames.length >= g.maxFrames) return;
    const { be, tab } = g;
    if (info.click || info.drag || info.annotation) {
      const er = g.enhanced; const ci = er && er.clickIndicators !== false; const lb = er && er.labels !== false; const dp = er && er.dragPaths !== false;
      const js = `(()=>{const L=[];const add=(css,html)=>{const d=document.createElement('div');d.setAttribute('data-ob-gif','1');d.style.cssText='position:fixed;z-index:2147483647;pointer-events:none;'+css;if(html)d.textContent=html;document.documentElement.appendChild(d);};
        ${info.click && ci ? `add('left:${info.click.x - 20}px;top:${info.click.y - 20}px;width:40px;height:40px;border-radius:50%;border:3px solid rgba(255,87,34,.85);background:rgba(255,87,34,.2)');` : ''}
        ${info.drag && dp ? `{const [s,e]=${JSON.stringify(info.drag)};const len=Math.hypot(e.x-s.x,e.y-s.y),ang=Math.atan2(e.y-s.y,e.x-s.x)*180/Math.PI;add('left:'+s.x+'px;top:'+s.y+'px;width:'+len+'px;height:0;border-top:3px dashed rgba(33,150,243,.8);transform-origin:0 0;transform:rotate('+ang+'deg)');}` : ''}
        ${(info.annotation || (lb && info.label && er)) ? `add('left:${(info.click?.x ?? 20) + 10}px;top:${Math.max(4, (info.click?.y ?? 40) - 24)}px;background:rgba(0,0,0,.7);color:#fff;font:bold 12px sans-serif;padding:4px;border-radius:4px',${JSON.stringify(info.annotation || info.label)});` : ''}})()`;
      await this.evalRaw(be, tab, js).catch(() => {});
    }
    await sleep(g.captureDelayMs);
    const s = await this.shot(be, tab, { format: 'jpeg', quality: 80, maxW: g.width });
    await this.evalRaw(be, tab, 'document.querySelectorAll("[data-ob-gif]").forEach(e=>e.remove())').catch(() => {});
    const f = path.join(g.dir, `f${String(g.frames.length).padStart(4, '0')}.jpg`);
    fs.writeFileSync(f, Buffer.from(s.data, 'base64'));
    g.frames.push({ f, t: Date.now() });
  }
  async chrome_gif_recorder(a) {
    const act = a.action;
    if (act === 'start' || act === 'auto_start') {
      const be = await this.backend(a.browser); const tab = await this.tab(be, a); this.touch(be, tab);
      if (this.gif && !this.gif.stopped) throw new Error('이미 녹화 중 — stop 먼저');
      const dir = fs.mkdtempSync(path.join(TMP, 'gif-'));
      const auto = act === 'auto_start';
      const er = a.enhancedRendering === true ? {} : a.enhancedRendering || null;
      this.gif = { be, tab, dir, mode: auto ? 'auto' : 'fixed', frames: [], t0: Date.now(), fps: Math.max(1, Math.min(30, a.fps || 5)), maxFrames: Math.min(a.maxFrames || (auto ? 100 : 50), 300), durationMs: Math.min(a.durationMs || 5000, 60000), width: Math.min(a.width || 800, 1920), height: Math.min(a.height || 600, 1080), maxColors: a.maxColors || 256, frameDelayCs: a.frameDelayCs || 20, captureDelayMs: a.captureDelayMs ?? 150, enhanced: er, filename: a.filename, stopped: false };
      if (!auto) {
        const g = this.gif; g.captureDelayMs = 0;
        g.loop = (async () => { while (!g.stopped && g.frames.length < g.maxFrames && Date.now() - g.t0 < g.durationMs) { const t = Date.now(); await this.gifCapture().catch(() => {}); await sleep(Math.max(0, 1000 / g.fps - (Date.now() - t))); } })();
      } else await this.gifCapture({ label: 'start' });
      return { recording: true, mode: this.gif.mode, tabId: tab };
    }
    const g = this.gif;
    if (act === 'status') return g ? { mode: g.mode, frames: g.frames.length, stopped: g.stopped, elapsedMs: Date.now() - g.t0, file: g.file || null } : { recording: false };
    if (act === 'capture') { if (!g || g.mode !== 'auto') throw new Error('auto_start 중일 때만'); await this.gifCapture({ annotation: a.annotation }); return { frames: g.frames.length }; }
    if (act === 'clear') { if (g) { g.stopped = true; fs.rmSync(g.dir, { recursive: true, force: true }); } this.gif = null; this.lastGif = null; return { cleared: true }; }
    if (act === 'stop') {
      if (!g) throw new Error('녹화 중 아님');
      g.stopped = true; if (g.loop) await g.loop;
      if (!g.frames.length) throw new Error('프레임 0장');
      const list = path.join(g.dir, 'list.txt');
      const lines = [];
      g.frames.forEach((fr, i) => { const next = g.frames[i + 1]; const d = g.mode === 'auto' ? g.frameDelayCs / 100 : next ? (next.t - fr.t) / 1000 : 1 / g.fps; lines.push(`file '${fr.f}'`, `duration ${d.toFixed(3)}`); });
      lines.push(`file '${g.frames[g.frames.length - 1].f}'`);
      fs.writeFileSync(list, lines.join('\n'));
      const out = path.join(HOME, 'Downloads', `${(g.filename || 'recording-' + new Date().toISOString().replace(/[:.]/g, '-')).replace(/[^\w.-]+/g, '_')}.gif`);
      const vf = `scale=${g.width}:${g.height}:force_original_aspect_ratio=decrease,split[a][b];[a]palettegen=max_colors=${Math.max(2, Math.min(256, g.maxColors))}[p];[b][p]paletteuse`;
      execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-vf', vf, '-loop', '0', out], { timeout: 120000 });
      g.file = out; this.lastGif = out;
      fs.rmSync(g.dir, { recursive: true, force: true });
      this.gif = null;
      return { saved: out, frames: g.frames.length, bytes: fs.statSync(out).size };
    }
    if (act === 'export') {
      const f = this.lastGif; if (!f || !fs.existsSync(f)) throw new Error('저장된 GIF 없음 — 먼저 stop');
      if (a.download !== false) return { file: f, bytes: fs.statSync(f).size, note: '이미 ~/Downloads 에 저장됨' };
      const be = await this.backend(a.browser); const tab = await this.tab(be, a);
      const b64 = fs.readFileSync(f).toString('base64');
      const tgt = a.ref || a.selector ? `__ob.target(${JSON.stringify({ ref: a.ref, selector: a.selector })})` : `document.elementFromPoint(${a.coordinates?.x ?? 0},${a.coordinates?.y ?? 0})`;
      const r = await this.ev(be, tab, `(()=>{const el=${tgt};if(!el)throw new Error('놓을 곳 없음');const bin=atob(${JSON.stringify(b64)});const u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);const file=new File([u],${JSON.stringify(path.basename(f))},{type:'image/gif'});const dt=new DataTransfer();dt.items.add(file);const r=el.getBoundingClientRect();const o={bubbles:true,cancelable:true,dataTransfer:dt,clientX:r.left+r.width/2,clientY:r.top+r.height/2};for(const n of ['dragenter','dragover','drop'])el.dispatchEvent(new DragEvent(n,o));return {dropped:true,on:el.tagName}})()`);
      return r;
    }
    throw new Error('모르는 action: ' + act);
  }

  async chrome_emulate(a) {
    const be = await this.backend(a.browser); const tab = await this.tab(be, a); this.touch(be, tab);
    const DEV = {
      iphone: { w: 390, h: 844, dpr: 3, mobile: true, touch: true, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1' },
      galaxy: { w: 360, h: 780, dpr: 3, mobile: true, touch: true, ua: 'Mozilla/5.0 (Linux; Android 15; SM-S931N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' },
      desktop: { w: 1440, h: 900, dpr: 1, mobile: false, touch: false, ua: '' },
    };

    const NET = {
      'Offline': { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 },
      'Slow 3G': { offline: false, latency: 2000, downloadThroughput: 50000, uploadThroughput: 50000 },
      'Fast 3G': { offline: false, latency: 562.5, downloadThroughput: 180000, uploadThroughput: 84375 },
      'Slow 4G': { offline: false, latency: 562.5, downloadThroughput: 180000, uploadThroughput: 84375 },
      'Fast 4G': { offline: false, latency: 165, downloadThroughput: 1012500, uploadThroughput: 168750 },
    };
    const out = { tabId: tab };
    let vp = a.device ? { ...DEV[a.device] } : null;
    if (a.device && !vp) throw new Error('device 는 iphone | galaxy | desktop');
    if (a.viewport) {
      const [size, ...flags] = String(a.viewport).split(',').map((x) => x.trim());
      const [w, h, dpr] = size.split('x').map(Number);
      if (!w || !h) throw new Error('viewport 형식: "390x844x3,mobile,touch"');
      vp = { ...(vp || {}), w, h, dpr: dpr || 1, mobile: flags.includes('mobile'), touch: flags.includes('touch'), landscape: flags.includes('landscape') };
    }
    if (vp) {
      const land = vp.landscape; const W = land ? Math.max(vp.w, vp.h) : vp.w, H = land ? Math.min(vp.w, vp.h) : vp.h;
      await be.send(tab, 'Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: vp.dpr, mobile: !!vp.mobile, screenOrientation: land ? { type: 'landscapePrimary', angle: 90 } : { type: 'portraitPrimary', angle: 0 } });
      await be.send(tab, 'Emulation.setTouchEmulationEnabled', { enabled: !!vp.touch, maxTouchPoints: vp.touch ? 5 : 1 });
      out.viewport = `${W}x${H}x${vp.dpr}${vp.mobile ? ' mobile' : ''}${vp.touch ? ' touch' : ''}`;
    } else {
      await be.send(tab, 'Emulation.clearDeviceMetricsOverride').catch(() => {});
      await be.send(tab, 'Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => {});
    }
    const ua = a.userAgent || vp?.ua || '';
    await be.send(tab, 'Emulation.setUserAgentOverride', { userAgent: ua });
    if (ua) out.userAgent = ua;
    await be.send(tab, 'Network.enable').catch(() => {});
    if (a.network && !NET[a.network]) throw new Error('network 는 Offline | Slow 3G | Fast 3G | Slow 4G | Fast 4G');
    await be.send(tab, 'Network.emulateNetworkConditions', a.network ? NET[a.network] : { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    if (a.network) out.network = a.network;
    const rate = Math.max(1, Number(a.cpuThrottlingRate) || 1);
    await be.send(tab, 'Emulation.setCPUThrottlingRate', { rate });
    if (rate > 1) out.cpu = `${rate}배 느리게`;
    await be.send(tab, 'Emulation.setEmulatedMedia', { media: '', features: [{ name: 'prefers-color-scheme', value: a.colorScheme || '' }] });
    if (a.colorScheme) out.colorScheme = a.colorScheme;
    if (a.geolocation) {
      const [latitude, longitude] = String(a.geolocation).split(',').map(Number);
      if (!(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)) throw new Error('geolocation 형식: "37.5665,126.9780"');
      await be.send(tab, 'Emulation.setGeolocationOverride', { latitude, longitude, accuracy: 50 }); out.geolocation = `${latitude},${longitude}`;
    } else await be.send(tab, 'Emulation.clearGeolocationOverride').catch(() => {});
    if (a.reload) { await this.pageOn(be, tab); await be.send(tab, 'Page.reload', {}); await sleep(1500); out.reloaded = true; }
    if (Object.keys(out).length === 1) out.reset = '전부 원래대로';
    return out;
  }

  async chrome_lighthouse(a) {
    const be = await this.backend(a.browser);
    if (be.kind !== 'direct') throw new Error(`라이트하우스는 자체 조종기 프로필(u0~u9)에서만 된다 — 지금 "${be.name}"(확장 연결). chrome_select_browser 로 u7 등을 고르세요`);
    let url = a.url;
    if (!url) { const tab = await this.tab(be, a); url = await this.evalRaw(be, tab, 'location.href'); }
    if (!/^https?:/.test(url)) throw new Error('검사할 주소가 http(s) 가 아님: ' + url);
    const dir = a.outputDir || path.join(HOME, 'Downloads'); fs.mkdirSync(dir, { recursive: true });
    const host = (() => { try { return new URL(url).hostname.replace(/[^\w.-]+/g, '_'); } catch { return 'page'; } })();
    const base = path.join(dir, `lighthouse-${host}-${a.device === 'desktop' ? 'pc' : 'mo'}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`);
    const cats = (a.categories || 'performance,accessibility,best-practices,seo').replace(/\s+/g, '');
    const args = [url, `--port=${be.port}`, '--output=json', '--output=html', `--output-path=${base}`, '--disable-storage-reset', '--quiet', `--only-categories=${cats}`, '--locale=ko'];
    if (a.device === 'desktop') args.push('--preset=desktop');
    const bin = path.join(OB_ROOT, 'node_modules', '.bin', 'lighthouse');
    if (!fs.existsSync(bin)) throw new Error(`lighthouse 없음 — cd ${OB_ROOT} && npm install lighthouse`);
    await new Promise((res, rej) => execFile(bin, args, { timeout: 240000, maxBuffer: 64 << 20 }, (err, so, se) => err ? rej(new Error('라이트하우스 실패: ' + (se || err.message).toString().trim().split('\n').slice(-3).join(' | '))) : res()));
    const r = JSON.parse(fs.readFileSync(base + '.report.json', 'utf8'));
    const pct = (x) => x == null ? null : Math.round(x * 100);
    const scores = Object.fromEntries(Object.values(r.categories).map((c) => [c.id, pct(c.score)]));
    const au = r.audits;
    const metric = (id) => au[id] ? au[id].displayValue || null : null;
    const metrics = r.categories.performance ? { FCP: metric('first-contentful-paint'), LCP: metric('largest-contentful-paint'), TBT: metric('total-blocking-time'), CLS: metric('cumulative-layout-shift'), SpeedIndex: metric('speed-index') } : undefined;
    const failing = [];
    for (const c of Object.values(r.categories)) for (const ref of c.auditRefs) {
      const x = au[ref.id]; if (!x || x.score == null || x.score >= 0.9 || ['manual', 'notApplicable', 'informative'].includes(x.scoreDisplayMode) || ref.group === 'metrics') continue;
      const save = x.details?.overallSavingsMs ? `${Math.round(x.details.overallSavingsMs)}ms 절약 가능` : x.details?.overallSavingsBytes ? `${Math.round(x.details.overallSavingsBytes / 1024)}KB 절약 가능` : null;
      failing.push({ category: c.id, id: ref.id, title: x.title, score: pct(x.score), value: x.displayValue || save || undefined, weight: ref.weight });
    }
    failing.sort((p, q) => (q.weight || 0) - (p.weight || 0) || p.score - q.score);
    return { url: r.finalDisplayedUrl || url, device: a.device === 'desktop' ? 'desktop' : 'mobile', scores, metrics, failing: failing.slice(0, 25), failingTotal: failing.length, report: { html: base + '.report.html', json: base + '.report.json' }, warnings: (r.runWarnings || []).slice(0, 3) };
  }

  async performance_start_trace(a) {
    const be = await this.backend(a.browser); const tab = await this.tab(be, {}); this.touch(be, tab);
    if (this.trace) throw new Error('이미 추적 중');
    const tr = { be, tab, events: [], done: null, t0: Date.now() };
    let finish; tr.done = new Promise((r) => (finish = r));
    tr.off = be.onEvent((t, m, p) => { if (t !== tab) return; if (m === 'Tracing.dataCollected') tr.events.push(...p.value); if (m === 'Tracing.tracingComplete') finish(); });
    const cats = ['-*', 'devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'toplevel', 'blink.console', 'blink.user_timing', 'latencyInfo', 'loading', 'disabled-by-default-lighthouse', 'v8.execute', 'disabled-by-default-devtools.timeline.stack'].join(',');
    await be.send(tab, 'Tracing.start', { categories: cats, transferMode: 'ReportEvents', options: 'sampling-frequency=10000' });
    this.trace = tr;
    if (a.reload) { await this.pageOn(be, tab); await be.send(tab, 'Page.reload', { ignoreCache: true }); }
    if (a.autoStop) tr.auto = setTimeout(() => this.performance_stop_trace({ saveToDownloads: true }).catch(() => {}), a.durationMs || 5000);
    return { tracing: true, tabId: tab, reload: !!a.reload, autoStop: !!a.autoStop };
  }
  async performance_stop_trace(a = {}) {
    const tr = this.trace; if (!tr) { if (this.lastTrace) return { alreadyStopped: true, ...this.lastTrace.summary, file: this.lastTrace.file }; throw new Error('추적 중 아님'); }
    clearTimeout(tr.auto); this.trace = null;
    await tr.be.send(tr.tab, 'Tracing.end');
    await Promise.race([tr.done, sleep(30000)]); tr.off();
    const summary = summarizeTrace(tr.events);
    let file = null;
    if (a.saveToDownloads !== false) { file = path.join(HOME, 'Downloads', `${(a.filenamePrefix || 'trace').replace(/[^\w.-]+/g, '_')}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`); fs.writeFileSync(file, JSON.stringify({ traceEvents: tr.events })); }
    this.lastTrace = { summary, file, events: tr.events.length };
    return { stopped: true, events: tr.events.length, file, ...summary };
  }
  async performance_analyze_insight(a) {
    if (!this.lastTrace) throw new Error('추적 기록 없음 — performance_start_trace → stop 먼저');
    const s = this.lastTrace.summary;
    const out = { file: this.lastTrace.file, events: this.lastTrace.events, ...s };
    if (a.insightName) out.insightName = a.insightName;
    return out;
  }
}

function summarizeTrace(ev) {
  const ms = (us) => Math.round(us / 100) / 10;
  const main = ev.find((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain');
  const nav = ev.filter((e) => e.name === 'navigationStart' && e.args?.data?.isLoadingMainFrame !== false).pop() || ev.filter((e) => e.name === 'TracingStartedInBrowser')[0];
  const base = nav ? nav.ts : Math.min(...ev.filter((e) => e.ts).map((e) => e.ts));
  const at = (name) => { const e = ev.filter((x) => x.name === name && x.ts >= base).sort((x, y) => x.ts - y.ts); return e.length ? ms(e[0].ts - base) : null; };
  const lcp = ev.filter((e) => e.name === 'largestContentfulPaint::Candidate' && e.ts >= base).pop();
  const tasks = ev.filter((e) => e.name === 'RunTask' && e.ph === 'X' && (!main || (e.pid === main.pid && e.tid === main.tid)) && e.dur > 50000);
  const cls = ev.filter((e) => e.name === 'LayoutShift' && e.args?.data && !e.args.data.had_recent_input).reduce((s, e) => s + (e.args.data.score || 0), 0);
  const sends = new Map();
  for (const e of ev) {
    if (e.name === 'ResourceSendRequest') sends.set(e.args.data.requestId, { url: e.args.data.url, t: e.ts });
    if (e.name === 'ResourceFinish' && sends.has(e.args.data.requestId)) { const r = sends.get(e.args.data.requestId); r.bytes = e.args.data.encodedDataLength; r.ms = ms(e.ts - r.t); }
  }
  const res = [...sends.values()].filter((r) => r.ms != null);
  return {
    timings: { firstPaint: at('firstPaint'), firstContentfulPaint: at('firstContentfulPaint'), largestContentfulPaint: lcp ? ms(lcp.ts - base) : null, domContentLoaded: at('domContentLoadedEventEnd') ?? at('MarkDOMContent'), load: at('loadEventEnd') ?? at('MarkLoad') },
    longTasks: { count: tasks.length, totalBlockingTimeMs: ms(tasks.reduce((s, e) => s + e.dur - 50000, 0)), longestMs: tasks.length ? ms(Math.max(...tasks.map((e) => e.dur))) : 0 },
    cumulativeLayoutShift: Math.round(cls * 1000) / 1000,
    requests: { count: res.length, totalKB: Math.round(res.reduce((s, r) => s + (r.bytes || 0), 0) / 1024), slowest: res.sort((x, y) => y.ms - x.ms).slice(0, 5).map((r) => ({ url: r.url.slice(0, 150), ms: r.ms, kb: Math.round((r.bytes || 0) / 1024) })) },
    note: '간단 요약(DevTools 전체 분석 아님). 시각은 페이지 이동 시작 기준 ms.',
  };
}
