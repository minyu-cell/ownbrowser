import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { img } from './chrome.mjs';

const AD = process.env.OB_AGENT_DESKTOP || path.join(os.homedir(), '.local/bin/agent-desktop');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function ad(args, timeout = 30000) {
  return new Promise((ok, no) => {
    execFile(AD, args, { timeout, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8' }, (err, so, se) => {
      let j = null;
      try { j = JSON.parse(so); } catch {}
      if (j && j.ok) return ok(j.data);
      if (j && j.error) { const e = new Error(`${j.error.code}: ${j.error.message}${j.error.suggestion ? ' — ' + j.error.suggestion : ''}`); e.detail = j.error; return no(e); }
      no(new Error(`agent-desktop ${args[0]} 실패: ${(se || err?.message || so || '').slice(0, 500)}`));
    });
  });
}
const notThisMac = (c) => { if (c && !['this', 'local', 'mac', os.hostname().toLowerCase(), os.hostname().split('.')[0].toLowerCase()].includes(String(c).toLowerCase())) throw new Error(`컴퓨터 "${c}" 없음 — 이 맥(${os.hostname()}) 하나만 연결됨`); };

async function windowIdOf(app) {
  const w = await ad(['list-windows', '--app', app]);
  const list = Array.isArray(w) ? w : w.windows || [];
  if (!list.length) throw new Error(`${app} 창 없음`);
  return String(list[0].id ?? list[0].window_id);
}

export const desktop = {
  async desktop_list(a) {
    if (a.computer) { notThisMac(a.computer); const apps = await ad(['list-apps']); return { computer: os.hostname(), apps }; }
    const st = await ad(['status']);
    return { computers: [{ name: os.hostname(), id: 'this', online: true, platform: st.platform, permissions: st.permissions, agentDesktop: st.version }] };
  },
  async desktop_app(a) {
    notThisMac(a.computer);
    if (a.action === 'launch') {

      await new Promise((ok, no) => execFile('/usr/bin/open', ['-g', '-a', a.app], (e) => (e ? no(new Error(`${a.app} 열기 실패: ${e.message}`)) : ok())));
      const end = Date.now() + 15000; let wins = [];
      while (Date.now() < end) { try { const w = await ad(['list-windows', '--app', a.app], 6000); wins = Array.isArray(w) ? w : w.windows || []; if (wins.length) break; } catch {} await sleep(400); }
      return { launched: true, app: a.app, frontmost: false, windows: wins };
    }
    if (a.action === 'close') return ad(['close-app', a.app]);
    if (a.action === 'focus') return ad(['focus-window', ...(a.window_id ? ['--window-id', a.window_id] : ['--app', a.app]), ...(a.title ? ['--title', a.title] : [])]);
    if (a.action === 'windows') return ad(['list-windows', '--app', a.app]);
    throw new Error('모르는 action: ' + a.action);
  },
  async desktop_snapshot(a) {
    notThisMac(a.computer);
    const args = ['snapshot', '--app', a.app];
    if (a.interactive_only !== false) args.push('-i');
    if (a.compact !== false) args.push('--compact');
    if (a.skeleton) args.push('--skeleton');
    if (a.root) args.push('--root', a.root);
    if (a.max_depth) args.push('--max-depth', String(a.max_depth));
    if (a.surface) args.push('--surface', a.surface);
    if (a.window_id) args.push('--window-id', a.window_id);
    return ad(args, 45000);
  },
  async desktop_find(a) {
    notThisMac(a.computer);
    const args = ['find', '--app', a.app];
    for (const k of ['role', 'name', 'text', 'value', 'description', 'root']) if (a[k] != null) args.push('--' + k, String(a[k]));
    if (a.window_id) args.push('--window-id', a.window_id);
    if (a.exact) args.push('--exact');
    if (a.first) args.push('--first'); else if (a.last) args.push('--last'); else if (a.nth != null) args.push('--nth', String(a.nth));
    const r = await ad(args, 30000);
    if (r && Array.isArray(r.matches)) {

      const q = { app: a.app, window_id: a.window_id, role: a.role, name: a.name, text: a.text, value: a.value, description: a.description, root: a.root, exact: a.exact };
      r.matches.forEach((m, i) => { if (!m.ref_id) m.ref_id = '@find:' + Buffer.from(JSON.stringify({ ...q, i: a.nth != null ? a.nth : a.last ? -1 : i })).toString('base64url'); });
      if (a.limit) r.matches = r.matches.slice(0, a.limit);
    }
    return r;
  },
  async desktop_get(a) {
    notThisMac(a.computer);
    if (String(a.ref).startsWith('@find:')) {
      const q = JSON.parse(Buffer.from(String(a.ref).slice(6), 'base64url').toString());
      const args = ['find', '--app', q.app];
      for (const k of ['role', 'name', 'text', 'value', 'description', 'root']) if (q[k] != null) args.push('--' + k, String(q[k]));
      if (q.window_id) args.push('--window-id', q.window_id);
      if (q.exact) args.push('--exact');
      const ms = (await ad(args, 30000)).matches || [];
      const m = q.i === -1 ? ms[ms.length - 1] : ms[q.i];
      if (!m) throw new Error('그 요소가 더 이상 없음(화면이 바뀜) — desktop_find 다시');
      if (a.state) return { ref: a.ref, state: a.state, value: (m.states || []).includes(a.state) };
      const p = a.property || 'text';
      const v = p === 'text' ? (m.value ?? m.name ?? '') : p === 'title' ? (m.name ?? '') : m[p];
      return { ref: a.ref, property: p, value: v };
    }
    if (a.state) return ad(['is', a.ref, '--property', a.state]);
    return ad(['get', a.ref, '--property', a.property || 'text']);
  },
  async desktop_act(a) {
    notThisMac(a.computer);
    const need = (k) => { if (a[k] == null) throw new Error(`${a.action} 에는 ${k} 가 필요`); return String(a[k]); };
    switch (a.action) {
      case 'click': case 'clear': case 'focus': case 'toggle': case 'check': case 'uncheck': case 'expand': case 'collapse': case 'scroll_to':
        return ad([a.action.replace('_', '-'), need('ref')]);
      case 'double_click': return ad(['double-click', need('ref')]);
      case 'type': return ad(['type', need('ref'), need('text')]);
      case 'set_value': return ad(['set-value', need('ref'), need('value')]);
      case 'select': return ad(['select', need('ref'), need('value')]);
      case 'scroll':
        if (a.ref) return ad(['scroll', a.ref, '--direction', a.direction || 'down', '--amount', String(a.amount || 3)]);
        if (a.app) { const wid = await windowIdOf(a.app); const k = { down: 'pagedown', up: 'pageup', left: 'left', right: 'right' }[a.direction || 'down']; const out = []; for (let i = 0; i < Math.min(a.amount || 1, 10); i++) out.push(await ad(['press', k, '--window-id', wid])); return out.at(-1); }
        throw new Error('scroll 에는 ref 또는 app 이 필요');
      case 'press': {
        const args = ['press', need('combo')];
        if (a.app) args.push('--window-id', await windowIdOf(a.app));
        return ad(args);
      }
      default: throw new Error('모르는 action: ' + a.action);
    }
  },
  async desktop_wait(a) {
    notThisMac(a.computer);
    const t = String(Math.min(a.timeout ?? 30000, 45000));
    if (a.ref) return ad(['wait', '--element', a.ref, '--predicate', a.predicate || 'exists', ...(a.value != null ? ['--value', a.value] : []), '--timeout', t], 50000);
    if (a.text) return ad(['wait', '--text', a.text, ...(a.app ? ['--app', a.app] : []), '--timeout', t], 50000);
    const ms = Math.min(a.ms ?? 1000, 45000); await sleep(ms); return { waited: ms };
  },
  async desktop_screenshot(a) {
    notThisMac(a.computer);
    const f = path.join(os.tmpdir(), `ob-ds-${process.pid}-${Date.now()}.png`);
    try {
      let via = 'agent-desktop';
      try { await ad(['screenshot', ...(a.window_id ? ['--window-id', a.window_id] : ['--app', a.app]), f]); }
      catch (e) {

        const wid = String(a.window_id || await windowIdOf(a.app)).replace(/^w-/, '');
        if (!/^\d+$/.test(wid)) throw e;
        await new Promise((ok, no) => execFile('/usr/sbin/screencapture', ['-x', '-o', '-l', wid, f], { timeout: 15000 }, (err, so, se) => (err ? no(new Error(`screencapture 실패: ${se || err.message} (화면 기록 권한 필요)`)) : ok())));
        via = 'screencapture';
      }
      return [{ app: a.app, via }, img(fs.readFileSync(f).toString('base64'))];
    } finally { fs.rmSync(f, { force: true }); }
  },
};
