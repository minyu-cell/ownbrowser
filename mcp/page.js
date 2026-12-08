(() => {
  if (globalThis.__ob && globalThis.__ob.v === 3) return;
  const refs = new Map();
  const ids = new WeakMap();
  const frameIds = new WeakMap();
  let seq = 0, fseq = 0;
  const INTER = new Set(['a', 'button', 'input', 'select', 'textarea', 'summary', 'details', 'option', 'label']);
  const ROLE_INTER = new Set(['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'treeitem']);
  const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'path', 'meta', 'link', 'head']);

  function refOf(el, prefix) {
    let r = ids.get(el);
    if (!r) { r = (prefix || '') + 'ref_' + (++seq); ids.set(el, r); }
    refs.set(r, new WeakRef(el));
    return r;
  }
  function roleOf(el) {
    const r = el.getAttribute('role'); if (r) return r;
    const t = el.tagName.toLowerCase();
    if (t === 'a') return el.hasAttribute('href') ? 'link' : 'generic';
    if (t === 'button' || t === 'summary') return 'button';
    if (t === 'select') return el.multiple ? 'listbox' : 'combobox';
    if (t === 'textarea') return 'textbox';
    if (t === 'option') return 'option';
    if (t === 'img') return 'img';
    if (/^h[1-6]$/.test(t)) return 'heading';
    if (t === 'input') {
      const ty = (el.type || 'text').toLowerCase();
      return ({ checkbox: 'checkbox', radio: 'radio', button: 'button', submit: 'button', reset: 'button', image: 'button', range: 'slider', number: 'spinbutton', search: 'searchbox', file: 'button' })[ty] || 'textbox';
    }
    if (el.isContentEditable && (!el.parentElement || !el.parentElement.isContentEditable)) return 'textbox';
    return ({ nav: 'navigation', main: 'main', header: 'banner', footer: 'contentinfo', form: 'form', table: 'table', tr: 'row', td: 'cell', th: 'columnheader', ul: 'list', ol: 'list', li: 'listitem', dialog: 'dialog', p: 'paragraph', label: 'label' })[t] || 'generic';
  }
  function nameOf(el) {
    const a = el.getAttribute('aria-label'); if (a) return a.trim();
    const lb = el.getAttribute('aria-labelledby');
    if (lb) { const s = lb.split(/\s+/).map((i) => el.ownerDocument.getElementById(i)?.innerText || '').join(' ').trim(); if (s) return s; }
    const t = el.tagName.toLowerCase();
    if (t === 'input' || t === 'textarea' || t === 'select') {
      if (el.id) { const l = el.ownerDocument.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) return l.innerText.trim(); }
      const pl = el.closest('label'); if (pl) return pl.innerText.trim();
      if (el.type === 'submit' || el.type === 'button') return el.value || '';
      return el.getAttribute('placeholder') || el.getAttribute('title') || el.name || '';
    }
    if (t === 'img') return el.alt || el.title || '';
    return (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120) || el.title || '';
  }
  function isInteractive(el) {
    const t = el.tagName.toLowerCase();
    if (INTER.has(t)) return !(t === 'a' && !el.hasAttribute('href')) && t !== 'label';
    const r = el.getAttribute('role'); if (r && ROLE_INTER.has(r)) return true;
    if (el.isContentEditable && (!el.parentElement || !el.parentElement.isContentEditable)) return true;
    if (el.hasAttribute('onclick') || el.tabIndex >= 0 && el.hasAttribute('tabindex')) return true;
    return false;
  }
  function visible(el, win) {
    const cs = win.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }
  function inViewport(el, win) {
    const r = el.getBoundingClientRect();
    return r.bottom > 0 && r.right > 0 && r.top < win.innerHeight && r.left < win.innerWidth;
  }

  function readPage(o) {
    o = o || {};
    const filter = o.filter || 'viewport';
    const maxDepth = o.depth == null ? 60 : +o.depth;
    const lines = [];
    let count = 0;
    const LIMIT = 4000;
    function walk(el, depth, win, prefix, indent) {
      if (count > LIMIT) return;
      if (depth > maxDepth) return;
      const t = el.tagName ? el.tagName.toLowerCase() : '';
      if (SKIP.has(t) || el.hasAttribute?.('data-ob-cursor')) return;
      if (!visible(el, win)) return;
      const inter = isInteractive(el);
      const role = roleOf(el);
      const inView = filter === 'all' || inViewport(el, win);
      let shown = false;
      if (inView) {
        const directText = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').replace(/\s+/g, ' ').trim();
        const want = filter === 'interactive' ? inter : (inter || role !== 'generic' || directText);
        if (want) {
          const nm = inter || role !== 'generic' ? nameOf(el) : directText.slice(0, 200);
          let line = `${'  '.repeat(indent)}- ${role === 'generic' ? 'text' : role}`;
          if (nm) line += ` "${nm.replace(/"/g, '\\"')}"`;
          if (inter || role === 'heading' || role === 'img') line += ` [ref=${refOf(el, prefix)}]`;
          if ('value' in el && t !== 'button' && t !== 'option' && el.type !== 'submit' && el.value !== undefined && el.value !== '' && !/password/i.test(el.type)) line += ` value="${String(el.value).slice(0, 200)}"`;
          if (el.type === 'password') line += ' (password)';
          if (el.checked) line += ' checked';
          if (el.disabled) line += ' disabled';
          if (t === 'a' && el.href) line += ` href="${el.getAttribute('href').slice(0, 200)}"`;
          if (el.isContentEditable && role === 'textbox') line += ' editable';
          if (t === 'select') line += ` options=[${[...el.options].slice(0, 30).map((op) => (op.selected ? '*' : '') + op.text.trim()).join(' | ')}]`;
          if (el.ownerDocument.activeElement === el && el.isContentEditable) line += ' caret';
          lines.push(line); count++; shown = true;
        }
      }
      if (t === 'iframe' || t === 'frame') {
        try {
          const d = el.contentDocument;
          if (d && d.documentElement) {
            if (!frameIds.has(d)) frameIds.set(d, ++fseq);
            const fp = `f${frameIds.get(d)}_`;
            lines.push(`${'  '.repeat(indent + 1)}- iframe [ref=${refOf(el, prefix)}]`);
            walk(d.body || d.documentElement, depth + 1, el.contentWindow, fp, indent + 2);
          } else lines.push(`${'  '.repeat(indent + 1)}- iframe (다른 출처 — 안 읽힘) src="${(el.src || '').slice(0, 120)}"`);
        } catch { lines.push(`${'  '.repeat(indent + 1)}- iframe (다른 출처 — 안 읽힘)`); }
        return;
      }
      if (t === 'select') return;
      const kids = el.shadowRoot ? [...el.shadowRoot.children, ...el.children] : el.children;
      for (const c of kids) walk(c, depth + 1, win, prefix, shown ? indent + 1 : indent);
    }
    let root = document.body || document.documentElement;
    if (o.refId) { root = get(o.refId); if (!root) throw new Error('ref 만료/없음: ' + o.refId); }
    walk(root, 0, root.ownerDocument.defaultView, '', 0);
    return { url: location.href, title: document.title, viewport: { width: innerWidth, height: innerHeight, scrollY }, truncated: count > LIMIT, lines };
  }

  function get(ref) { const w = refs.get(ref); const el = w && w.deref(); return el && el.isConnected ? el : null; }

  function find(sel, type) {
    if (type === 'xpath' || /^(\/|\(\/)/.test(sel)) {
      return document.evaluate(sel, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
    }
    let el = document.querySelector(sel);
    if (el) return el;
    for (const f of document.querySelectorAll('iframe,frame')) { try { el = f.contentDocument?.querySelector(sel); if (el) return el; } catch {} }
    return null;
  }

  function target(t) {
    const el = t.ref ? get(t.ref) : t.selector ? find(t.selector, t.selectorType) : null;
    if (!el) throw new Error(t.ref ? `ref 만료/없음: ${t.ref} — chrome_read_page 를 다시 부르세요` : `요소 없음: ${t.selector}`);
    return el;
  }

  function point(t) {
    const el = target(t);
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    let x = r.left + r.width / 2, y = r.top + r.height / 2;
    let w = el.ownerDocument.defaultView;
    while (w && w !== w.parent && w.frameElement) { const fr = w.frameElement.getBoundingClientRect(); x += fr.left; y += fr.top; w = w.parent; }
    return { x, y, w: r.width, h: r.height, tag: el.tagName.toLowerCase() };
  }

  function setNative(el, v) {
    const proto = el instanceof el.ownerDocument.defaultView.HTMLTextAreaElement ? el.ownerDocument.defaultView.HTMLTextAreaElement.prototype : el.ownerDocument.defaultView.HTMLInputElement.prototype;
    const d = Object.getOwnPropertyDescriptor(proto, 'value');
    d && d.set ? d.set.call(el, v) : (el.value = v);
  }
  const fire = (el, n) => el.dispatchEvent(new Event(n, { bubbles: true }));

  function fill(t, value, mode) {
    const el = target(t);
    const tag = el.tagName.toLowerCase();
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    if (tag === 'select') {
      const v = String(value);
      const op = [...el.options].find((o) => o.value === v) || [...el.options].find((o) => o.text.trim() === v.trim()) || [...el.options].find((o) => o.text.includes(v));
      if (!op) return { ok: false, error: '선택지 없음: ' + v, options: [...el.options].map((o) => o.text.trim()) };
      el.value = op.value; fire(el, 'input'); fire(el, 'change');
      return { ok: true, verified: el.value === op.value ? 'yes' : 'no', value: op.text.trim() };
    }
    if (tag === 'input' && (el.type === 'checkbox' || el.type === 'radio')) {
      const want = value === true || value === 'true' || value === 1 || value === 'on';
      if (el.checked !== want) el.click();
      return { ok: true, verified: el.checked === want ? 'yes' : 'no', checked: el.checked };
    }
    if (el.isContentEditable) {
      el.focus();
      const sel = el.ownerDocument.getSelection(); const rg = el.ownerDocument.createRange();
      rg.selectNodeContents(el); if (mode === 'append') rg.collapse(false);
      sel.removeAllRanges(); sel.addRange(rg);
      return { ok: true, editable: true, before: el.innerText };
    }
    if ('value' in el) {
      el.focus();
      setNative(el, mode === 'append' ? el.value + String(value) : String(value));
      fire(el, 'input'); fire(el, 'change');
      const exp = mode === 'append' ? null : String(value);
      return { ok: true, verified: exp == null || el.value === exp ? 'yes' : 'no', value: /password/i.test(el.type) ? '(숨김)' : el.value.slice(0, 200) };
    }
    return { ok: false, error: '입력할 수 없는 요소: ' + tag };
  }

  function focus(t) { const el = target(t); el.focus(); return { tag: el.tagName.toLowerCase() }; }
  function activeInfo() {
    let a = document.activeElement;
    while (a && a.tagName === 'IFRAME') { try { a = a.contentDocument.activeElement; } catch { break; } }
    if (!a) return null;
    return { tag: a.tagName.toLowerCase(), editable: !!a.isContentEditable, value: a.isContentEditable ? a.innerText : ('value' in a ? String(a.value) : null), name: nameOf(a).slice(0, 60) };
  }

  function content(o) {
    o = o || {};
    let el = document.documentElement;
    if (o.selector) { el = find(o.selector); if (!el) throw new Error('요소 없음: ' + o.selector); }
    if (o.html) return { url: location.href, title: document.title, html: el.outerHTML };
    const meta = {};
    for (const m of document.querySelectorAll('meta[name],meta[property]')) { const k = m.getAttribute('name') || m.getAttribute('property'); if (/^(description|og:|twitter:title|keywords)/.test(k)) meta[k] = (m.content || '').slice(0, 300); }
    let text = (o.selector ? el.innerText : (document.body ? document.body.innerText : el.innerText)) || '';
    if (!o.selector) {
      for (const f of document.querySelectorAll('iframe')) { try { const t = f.contentDocument?.body?.innerText; if (t && t.trim()) text += '\n[iframe]\n' + t; } catch {} }
    }
    return { url: location.href, title: document.title, meta, text };
  }

  function pickStart(requests) {
    const old = document.getElementById('__ob_pick'); if (old) old.remove();
    const st = { requests, i: 0, picked: [], done: false };
    const box = document.createElement('div'); box.id = '__ob_pick';
    box.style.cssText = 'position:fixed;right:12px;top:12px;z-index:2147483646;background:#111;color:#fff;font:13px system-ui;padding:10px 12px;border-radius:8px;max-width:320px;box-shadow:0 4px 16px rgba(0,0,0,.4)';
    const hl = document.createElement('div');
    hl.style.cssText = 'position:fixed;z-index:2147483645;pointer-events:none;border:2px solid #ff7a1a;background:rgba(255,122,26,.12);display:none';
    document.documentElement.append(box, hl);
    const paint = () => { const r = requests[st.i]; box.innerHTML = r ? `<b>요소 선택 ${st.i + 1}/${requests.length}</b><br>${r.name}${r.description ? '<br><small>' + r.description + '</small>' : ''}<br><small>클릭해서 고르세요 · Esc 취소</small>` : '완료'; };
    paint();
    const over = (e) => { if (box.contains(e.target)) return; const r = e.target.getBoundingClientRect(); Object.assign(hl.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' }); };
    const click = (e) => {
      if (box.contains(e.target)) return;
      e.preventDefault(); e.stopPropagation();
      const r = requests[st.i];
      st.picked.push({ id: r.id, name: r.name, ref: refOf(e.target), tag: e.target.tagName.toLowerCase(), text: nameOf(e.target).slice(0, 80) });
      st.i++; if (st.i >= requests.length) finish(); else paint();
    };
    const key = (e) => { if (e.key === 'Escape') { st.cancelled = true; finish(); } };
    function finish() { st.done = true; document.removeEventListener('mouseover', over, true); document.removeEventListener('click', click, true); document.removeEventListener('keydown', key, true); box.remove(); hl.remove(); }
    document.addEventListener('mouseover', over, true); document.addEventListener('click', click, true); document.addEventListener('keydown', key, true);
    globalThis.__obPick = st;
    return { started: true };
  }

  globalThis.__ob = { v: 3, readPage, get, target, point, fill, focus, activeInfo, content, pickStart, refOf };
})();
