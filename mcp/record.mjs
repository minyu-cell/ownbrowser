import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { OB_ROOT, FFMPEG } from './backends.mjs';

const OUT_DIR = path.join(os.homedir(), 'Movies/ownbrowser');
const OBREC = path.join(OB_ROOT, 'rec/obrec');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Recorder {
  constructor(chrome) { this.chrome = chrome; this.jobs = new Map(); this.active = null; }

  async findTab(marker) {
    for (const be of await this.chrome.allBackends()) {
      try { await be.connect(); for (const t of await be.listTabs()) if ((t.title || '').includes(marker)) return { be, tab: t.tabId, title: t.title }; } catch {}
    }
    return null;
  }

  async desktop_record(a) {
    if (a.action === 'start') return this.start(a);
    const j = this.jobs.get(a.id) || (a.id ? null : this.active);
    if (!j) throw new Error('녹화 id 없음: ' + a.id);
    if (a.action === 'stop') { if (j.state === 'recording' || j.state === 'waiting') { j.stopNow = true; if (j.proc) j.proc.kill('SIGINT'); } await j.finished; return this.view(j); }
    if (a.action === 'status') { if (a.wait_ms) await Promise.race([j.finished, sleep(Math.min(a.wait_ms, 45000))]); return this.view(j); }
    throw new Error('모르는 action: ' + a.action);
  }
  view(j) { return { id: j.id, state: j.state, file: j.file, method: j.method, computer: os.hostname(), frames: j.frames ?? null, error: j.error, target: j.target, hiddenFrames: j.hidden || undefined }; }

  async start(a) {
    if (this.active && ['waiting', 'recording', 'encoding'].includes(this.active.state)) throw new Error('이미 녹화 중: ' + this.active.id);
    if (!a.marker || !/^__rec_[A-Za-z0-9_-]{1,74}$/.test(a.marker)) throw new Error('marker 는 __rec_ + 영문·숫자·_·- 형식');
    const secs = Math.max(1, Math.min(600, a.seconds || 10));
    const startAt = a.start_at || Date.now() + 1500;
    if (startAt - Date.now() > 60000) throw new Error('start_at 은 60초 안');
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const id = 'rec-' + new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-') + '-' + Math.random().toString(36).slice(2, 6);
    const file = path.join(OUT_DIR, id + '.mp4');
    const j = { id, file, state: 'waiting', seconds: secs };
    let done; j.finished = new Promise((r) => (done = r));
    this.jobs.set(id, j); this.active = j;
    const begin = startAt - 1500;

    const t = await this.findTab(a.marker);
    if (t) {
      j.method = 'cdp-screencast'; j.target = { browser: t.be.name, tabId: t.tab, title: t.title };

      if (t.be.kind === 'relay') {
        const hid = await t.be.send(t.tab, 'Runtime.evaluate', { expression: 'document.hidden', returnByValue: true }).then((r) => r.result.value).catch(() => null);
        if (hid === true) { j.target.move = await t.be.call('tabs.toOwnWindow', { tabId: Number(t.tab) }).catch((e) => { j.moveError = e.message; }); j.target.madeVisible = !j.moveError && j.target.move?.visibility === 'visible'; if (j.moveError) j.target.moveError = j.moveError; if (j.target.move?.visibility === 'hidden') j.target.warning = '탭 창이 다른 창에 가려져 hidden — 그 창이 화면에 보여야 그려진다'; await sleep(300); }
      }
      this.screencast(j, t.be, t.tab, begin, secs).catch((e) => { j.state = 'failed'; j.error = e.message; }).finally(done);
    } else {

      const list = await new Promise((ok) => execFile(OBREC, ['--list'], { encoding: 'utf8', timeout: 10000 }, (e, so) => { try { ok(JSON.parse(so)); } catch { ok({ ok: false, error: (so || e?.message || '').slice(0, 300) }); } }));
      if (!list.ok) { this.jobs.delete(id); this.active = null; throw new Error('창 녹화기 사용 불가: ' + (list.error || '') + (list.need ? ' — ' + list.need : '')); }
      const m = list.windows.filter((w) => w.title.includes(a.marker));
      if (m.length !== 1) { this.jobs.delete(id); this.active = null; throw new Error(m.length ? `표식 ${a.marker} 가 든 창이 ${m.length}개` : `표식 ${a.marker} 가 든 탭·창 없음 — chrome_demo_cursor {action:"title", title:"${a.marker}"} 먼저`); }
      j.method = 'screencapturekit'; j.target = { app: m[0].app, windowId: m[0].id, title: m[0].title };
      this.sck(j, m[0].id, begin, secs).catch((e) => { j.state = 'failed'; j.error = e.message; }).finally(done);
    }
    return { id, computer: os.hostname(), file, method: j.method, target: j.target, startsAt: new Date(begin).toISOString() };
  }

  async screencast(j, be, tab, begin, secs) {
    const dir = fs.mkdtempSync(path.join(OB_ROOT, 'mcp/.tmp/sc-'));
    const frames = [];
    let hidden = 0;

    if (be.kind === 'direct') await be.activateTab(tab).catch(() => {});
    const vis = await be.send(tab, 'Runtime.evaluate', { expression: 'document.hidden', returnByValue: true }).then((r) => r.result.value).catch(() => null);
    if (vis === true) hidden++;
    const off = be.onEvent((t, m, p) => {
      if (t !== tab || m !== 'Page.screencastFrame') return;
      const n = frames.length;
      const f = path.join(dir, `f${String(n).padStart(5, '0')}.jpg`);
      fs.writeFileSync(f, Buffer.from(p.data, 'base64'));
      frames.push({ f, ts: p.metadata.timestamp ? p.metadata.timestamp * 1000 : Date.now() });
      be.send(tab, 'Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {});
    });
    try {
      await sleep(Math.max(0, begin - Date.now()));
      j.state = 'recording';
      const vp = await be.send(tab, 'Runtime.evaluate', { expression: '({w:innerWidth,h:innerHeight})', returnByValue: true }).then((r) => r.result.value);
      await be.send(tab, 'Page.enable').catch(() => {});
      await be.send(tab, 'Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: vp.w * 2, maxHeight: vp.h * 2, everyNthFrame: 1 });
      const t0 = Date.now();

      while (!j.stopNow && Date.now() - t0 < secs * 1000) await sleep(100);
      await be.send(tab, 'Page.stopScreencast').catch(() => {});
      const tEnd = Date.now();
      await sleep(150);
      off();
      if (!frames.length) {

        const s = await be.send(tab, 'Page.captureScreenshot', { format: 'jpeg', quality: 85 });
        const f = path.join(dir, 'f00000.jpg'); fs.writeFileSync(f, Buffer.from(s.data, 'base64')); frames.push({ f, ts: t0 });
      }
      j.state = 'encoding'; j.frames = frames.length; j.hidden = hidden;
      const lines = [];

      frames[0].ts = Math.min(frames[0].ts, t0);
      frames.forEach((fr, i) => { const nx = frames[i + 1] ? frames[i + 1].ts : tEnd; lines.push(`file '${fr.f}'`, `duration ${Math.max(0.001, (nx - fr.ts) / 1000).toFixed(3)}`); });
      lines.push(`file '${frames.at(-1).f}'`);
      fs.writeFileSync(path.join(dir, 'list.txt'), lines.join('\n'));
      await run(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'), '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', j.file], Math.max(60000, secs * 4000));
      j.state = j.stopNow ? 'stopped' : 'done';
    } finally { off(); fs.rmSync(dir, { recursive: true, force: true }); }
  }

  async sck(j, windowId, begin, secs) {
    const p = spawn(OBREC, ['--window-id', String(windowId), '--seconds', String(secs), '--out', j.file, '--start-at', String(begin)], { stdio: ['ignore', 'pipe', 'pipe'] });
    j.proc = p;
    let buf = '';
    p.stdout.on('data', (d) => { buf += d; for (const l of buf.split('\n').slice(0, -1)) { try { const m = JSON.parse(l); if (m.state === 'recording') j.state = 'recording'; if (m.state === 'done') j.frames = m.frames; if (m.ok === false) j.error = m.error + (m.need ? ' — ' + m.need : ''); } catch {} } buf = buf.split('\n').at(-1); });
    let err = ''; p.stderr.on('data', (d) => (err += d));
    const code = await new Promise((r) => p.on('close', r));
    j.proc = null;
    if (code === 0) j.state = j.stopNow ? 'stopped' : 'done';
    else { j.state = j.stopNow && fs.existsSync(j.file) ? 'stopped' : 'failed'; j.error = j.error || err.slice(-300) || `종료 코드 ${code}`; }
  }
}

function run(cmd, args, timeout) {
  return new Promise((ok, no) => execFile(cmd, args, { timeout }, (e, so, se) => (e ? no(new Error(`${path.basename(cmd)} 실패: ${(se || e.message).slice(0, 400)}`)) : ok())));
}
