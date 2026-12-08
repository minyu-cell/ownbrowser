(() => {
  if (globalThis.__obCursor) return;
  const Z = 2147483647;
  const st = { el: null, ring: null, x: 40, y: 40, log: [], t0: 0, origTitle: null };
  const now = () => performance.now();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const frame = () => new Promise((r) => setTimeout(r, 16));

  function ensure() {
    if (st.el && st.el.isConnected) return;
    const el = document.createElement('div');
    el.setAttribute('data-ob-cursor', '1');
    el.style.cssText = `position:fixed;left:0;top:0;width:24px;height:32px;z-index:${Z};pointer-events:none;transform-origin:3px 2px;will-change:transform;transition:none;`;
    el.innerHTML = '<svg width="24" height="32" viewBox="0 0 24 32" xmlns="http://www.w3.org/2000/svg"><path d="M3 2 L3 24 L8.5 18.8 L12.2 27.6 L15.8 26.1 L12.2 17.5 L19.8 17.5 Z" fill="#111" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>';
    (document.body || document.documentElement).appendChild(el);
    st.el = el;
    place(st.x, st.y, 1);
  }
  function place(x, y, s) {
    st.x = x; st.y = y;
    if (st.el) st.el.style.transform = `translate(${x - 3}px, ${y - 2}px) scale(${s || 1})`;
  }
  function mark(label) { st.log.push([Math.round(now() - st.t0), label, document.hidden]); }

  function resolvePoint(to, fx) {
    if (Array.isArray(to)) return { x: +to[0], y: +to[1], el: document.elementFromPoint(+to[0], +to[1]) };
    if (to && typeof to === 'object' && 'x' in to) return { x: +to.x, y: +to.y, el: document.elementFromPoint(+to.x, +to.y) };
    if (typeof to === 'string') {
      const el = document.querySelector(to);
      if (!el) throw new Error('요소 없음: ' + to);
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width * (fx ?? 0.35), y: r.top + r.height / 2, el };
    }
    throw new Error('to 형식 오류');
  }

  async function glide(x, y, ms) {
    ensure();
    const x0 = st.x, y0 = st.y, dx = x - x0, dy = y - y0;
    const dist = Math.hypot(dx, dy);
    const dur = ms ?? Math.min(1100, 280 + dist * 0.9);

    const bend = Math.min(80, dist * 0.12);
    const nx = dist ? -dy / dist : 0, ny = dist ? dx / dist : 0;
    const t0 = now();
    for (;;) {
      const t = Math.min(1, (now() - t0) / dur);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const arc = Math.sin(Math.PI * e) * bend;
      place(x0 + dx * e + nx * arc, y0 + dy * e + ny * arc, 1);
      if (t >= 1) break;
      await frame();
    }
    place(x, y, 1);
  }

  function ripple(x, y) {
    const r = document.createElement('div');
    r.setAttribute('data-ob-cursor', '1');
    r.style.cssText = `position:fixed;left:${x - 22}px;top:${y - 22}px;width:44px;height:44px;border-radius:50%;border:4px solid rgb(255,122,26);background:rgba(255,122,26,.35);box-sizing:border-box;z-index:${Z - 1};pointer-events:none;transform:scale(.4);opacity:1;`;
    (document.body || document.documentElement).appendChild(r);

    r.animate([
      { transform: 'scale(.4)', opacity: 1 },
      { transform: 'scale(1.25)', opacity: 1, offset: 0.5 },
      { transform: 'scale(1.7)', opacity: 0 },
    ], { duration: 650, easing: 'ease-out', fill: 'forwards' });
    setTimeout(() => r.remove(), 700);
  }

  function realClick(el, x, y) {
    if (!el) return;
    const o = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, view: window };
    el.dispatchEvent(new PointerEvent('pointerdown', { ...o, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    el.dispatchEvent(new MouseEvent('mousedown', o));
    if (typeof el.focus === 'function') el.focus({ preventScroll: true });
    el.dispatchEvent(new PointerEvent('pointerup', { ...o, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    el.dispatchEvent(new MouseEvent('mouseup', o));
    if (typeof el.click === 'function') el.click(); else el.dispatchEvent(new MouseEvent('click', o));
  }

  async function click(to, fx, ms) {
    const p = resolvePoint(to, fx);
    await glide(p.x, p.y, ms);
    place(p.x, p.y, 0.82); await sleep(90);
    ripple(p.x, p.y);
    const el = document.elementFromPoint(p.x, p.y) || p.el;
    realClick(el, p.x, p.y);
    place(p.x, p.y, 1); await sleep(160);
  }

  function setNative(el, v) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const d = Object.getOwnPropertyDescriptor(proto, 'value');
    d && d.set ? d.set.call(el, v) : (el.value = v);
  }
  async function type(target, text, msPer, clear) {
    let el = document.activeElement;
    if (target != null) {
      const p = resolvePoint(target, 0.5);
      await click(target, 0.5);
      el = (typeof target === 'string' ? document.querySelector(target) : null) || document.activeElement || p.el;
    }
    if (!el) throw new Error('입력할 칸 없음');
    const editable = el.isContentEditable;
    if (!editable && !('value' in el)) throw new Error('입력 칸이 아님: ' + el.tagName);
    if (clear) {
      if (editable) el.textContent = ''; else setNative(el, '');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    for (const ch of [...String(text)]) {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
      if (editable) document.execCommand('insertText', false, ch);
      else { setNative(el, el.value + ch); el.dispatchEvent(new InputEvent('input', { bubbles: true, data: ch, inputType: 'insertText' })); }
      el.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true }));
      await sleep(msPer ?? 70);
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  async function key(target, k) {
    let el = document.activeElement || document.body;
    if (target != null) { el = resolvePoint(target).el || el; if (el.focus) el.focus(); }
    const o = { key: k, bubbles: true, cancelable: true };
    const go = el.dispatchEvent(new KeyboardEvent('keydown', o));
    if (go && k === 'Enter' && el.form && el.tagName === 'INPUT') el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit();
    el.dispatchEvent(new KeyboardEvent('keyup', o));
  }
  async function scroll(step) {
    const ms = step.ms ?? 600;
    const y0 = scrollY;
    let y1;
    if (step.to != null) {
      if (typeof step.to === 'string') { const el = document.querySelector(step.to); if (!el) throw new Error('요소 없음: ' + step.to); y1 = y0 + el.getBoundingClientRect().top - innerHeight / 3; }
      else y1 = Array.isArray(step.to) ? +step.to[1] : +step.to.y;
    } else y1 = y0 + (+step.by || 0);
    const t0 = now();
    for (;;) { const t = Math.min(1, (now() - t0) / ms); const e = 1 - Math.pow(1 - t, 3); scrollTo(0, y0 + (y1 - y0) * e); if (t >= 1) break; await frame(); }
  }

  async function play(c) {
    const startAt = c.startAt || Date.now();
    st.log = [];
    await sleep(Math.max(0, startAt - 1000 - Date.now()));

    try { getSelection().removeAllRanges(); document.activeElement && document.activeElement.blur && document.activeElement.blur(); } catch {}
    if (c.scrollTop) scrollTo(0, 0);
    ensure();
    if (Array.isArray(c.start)) place(+c.start[0], +c.start[1], 1);
    await sleep(Math.max(0, startAt - Date.now()));
    st.t0 = now();
    mark('start');
    const steps = (c.steps || []).slice(0, 200);
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      const lab = s.label || `${i}:${s.op}`;
      try {
        if (s.op === 'move') { const p = resolvePoint(s.to, s.fx); await glide(p.x, p.y, s.ms); }
        else if (s.op === 'click') await click(s.to, s.fx, s.ms);
        else if (s.op === 'type') await type(s.target, s.text ?? '', s.msPer, s.clear);
        else if (s.op === 'key') await key(s.target, s.key);
        else if (s.op === 'scroll') await scroll(s);
        else if (s.op === 'wait') await sleep(+s.ms || 0);
        else if (s.op === 'mark') {}
        else throw new Error('모르는 op: ' + s.op);
        mark(lab);
      } catch (e) {
        mark(`${lab} 실패: ${e.message}`);
        return { ok: false, failedStep: i, error: e.message, log: st.log };
      }
    }
    mark('end');
    return { ok: true, log: st.log };
  }

  function info() {
    return { log: st.log, hidden: document.hidden, window: { x: screenX, y: screenY, width: outerWidth, height: outerHeight }, viewport: { width: innerWidth, height: innerHeight }, cursor: { x: st.x, y: st.y, shown: !!(st.el && st.el.isConnected) } };
  }

  globalThis.__obCursor = {
    async run(c) {
      switch (c.action) {
        case 'show': ensure(); place(c.x ?? st.x, c.y ?? st.y, 1); return { ok: true, ...info() };
        case 'play': return play(c);
        case 'status': return { ok: true, ...info() };
        case 'title':
          if (c.title) { if (st.origTitle == null) st.origTitle = document.title; document.title = c.title; }
          else if (st.origTitle != null) { document.title = st.origTitle; st.origTitle = null; }
          return { ok: true, title: document.title };
        case 'hide':
          document.querySelectorAll('[data-ob-cursor]').forEach((n) => n.remove());
          st.el = null; return { ok: true };
        default: throw new Error('모르는 action: ' + c.action);
      }
    },
  };
})();
