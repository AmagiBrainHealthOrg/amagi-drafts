/* Minimal runtime for the Amagi design pages: renders a <template> with
   {{holes}}, <sc-for>, <sc-if>, onClick and ref, and patches the DOM in place
   so CSS transitions survive re-renders. */
(function () {
  'use strict';
  class DCLogic {
    constructor(props) { this.props = props || {}; this.state = {}; this._q = false; }
    setState(patch) {
      this.state = Object.assign({}, this.state, typeof patch === 'function' ? patch(this.state) : patch);
      if (!this._q) { this._q = true; requestAnimationFrame(() => { this._q = false; this._render(); }); }
    }
    forceUpdate() { this.setState({}); }
  }
  window.DCLogic = DCLogic;

  const HOLE = /\{\{\s*([^}]+?)\s*\}\}/g;
  function lookup(path, scopes) {
    path = path.trim();
    if (path === 'true') return true;
    if (path === 'false') return false;
    if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
    const parts = path.split('.');
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i] && parts[0] in scopes[i]) {
        let v = scopes[i][parts[0]];
        for (let k = 1; k < parts.length; k++) v = v == null ? undefined : v[parts[k]];
        return v;
      }
    }
    return undefined;
  }
  function whole(str) { const m = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/.exec(str); return m ? m[1] : null; }
  function interp(str, scopes) {
    return str.replace(HOLE, (_, p) => { const v = lookup(p, scopes); return v == null ? '' : String(v); });
  }

  function build(tpl, scopes, ctx, out) {
    if (tpl.nodeType === 3) { out.push(document.createTextNode(tpl.nodeValue.indexOf('{{') >= 0 ? interp(tpl.nodeValue, scopes) : tpl.nodeValue)); return; }
    if (tpl.nodeType !== 1) return;
    const tag = tpl.localName;
    if (tag === 'sc-for') {
      const list = lookup(whole(tpl.getAttribute('list')) || '', scopes) || [];
      const as = tpl.getAttribute('as') || 'item';
      list.forEach((item, i) => { const sc = scopes.concat([{ [as]: item, $index: i }]); tpl.childNodes.forEach((c) => build(c, sc, ctx, out)); });
      return;
    }
    if (tag === 'sc-if') {
      if (lookup(whole(tpl.getAttribute('value')) || 'false', scopes)) tpl.childNodes.forEach((c) => build(c, scopes, ctx, out));
      return;
    }
    const el = tpl.cloneNode(false);
    for (const a of Array.from(tpl.attributes)) {
      const n = a.name;
      if (n === 'onclick' || n === 'ref') {
        el.removeAttribute(n);
        const fn = lookup(whole(a.value) || '', scopes);
        if (typeof fn === 'function') {
          const id = 'h' + (ctx.n++);
          if (n === 'onclick') { ctx.handlers[id] = fn; el.setAttribute('data-dc-click', id); }
          else { ctx.refs[id] = fn; el.setAttribute('data-dc-ref', id); }
        }
        continue;
      }
      if (n.indexOf('hint-') === 0) { el.removeAttribute(n); continue; }
      if (a.value.indexOf('{{') >= 0) el.setAttribute(n, interp(a.value, scopes));
    }
    const kids = [];
    (tag === 'template' ? [] : Array.from(tpl.childNodes)).forEach((c) => build(c, scopes, ctx, kids));
    kids.forEach((k) => el.appendChild(k));
    out.push(el);
  }

  function sameKind(a, b) { return a.nodeType === b.nodeType && (a.nodeType !== 1 || (a.namespaceURI === b.namespaceURI && a.localName === b.localName)); }
  function morph(oldEl, newEl) {
    if (oldEl.nodeType === 3) { if (oldEl.nodeValue !== newEl.nodeValue) oldEl.nodeValue = newEl.nodeValue; return; }
    const keep = oldEl.localName === 'input' || oldEl.localName === 'textarea' || oldEl.localName === 'select';
    for (const a of Array.from(oldEl.attributes)) if (!newEl.hasAttribute(a.name) && !(a.name === 'open' && oldEl.localName === 'details')) oldEl.removeAttribute(a.name);
    for (const a of Array.from(newEl.attributes)) {
      if (keep && a.name === 'value') continue;
      if (oldEl.getAttribute(a.name) !== a.value) oldEl.setAttribute(a.name, a.value);
    }
    morphChildren(oldEl, newEl);
  }
  function morphChildren(oldP, newP) {
    const o = Array.from(oldP.childNodes), n = Array.from(newP.childNodes);
    for (let i = 0; i < n.length; i++) {
      if (i < o.length && sameKind(o[i], n[i])) morph(o[i], n[i]);
      else if (i < o.length) oldP.replaceChild(n[i], o[i]);
      else oldP.appendChild(n[i]);
    }
    for (let i = o.length - 1; i >= n.length; i--) oldP.removeChild(o[i]);
  }

  window.dcBoot = function (Component, props) {
    const tpl = document.getElementById('dc-template').content;
    const root = document.getElementById('dc-root');
    const comp = new Component(props);
    let handlers = {}, mounted = false;
    comp._render = function () {
      const ctx = { n: 0, handlers: {}, refs: {} };
      const vals = comp.renderVals() || {};
      const frag = document.createElement('div');
      const out = [];
      tpl.childNodes.forEach((c) => build(c, [vals], ctx, out));
      out.forEach((k) => frag.appendChild(k));
      morphChildren(root, frag);
      handlers = ctx.handlers;
      for (const id in ctx.refs) { const el = root.querySelector('[data-dc-ref="' + id + '"]'); if (el) ctx.refs[id](el); }
      if (!mounted) { mounted = true; if (comp.componentDidMount) comp.componentDidMount(); }
    };
    root.addEventListener('click', (e) => {
      const t = e.target.closest('[data-dc-click]');
      if (t && handlers[t.getAttribute('data-dc-click')]) handlers[t.getAttribute('data-dc-click')](e);
    });
    comp._render();
    let want = location.hash ? location.hash.slice(1) : '';
    try { const saved = sessionStorage.getItem('dc-scroll'); sessionStorage.removeItem('dc-scroll'); if (!want && saved) want = saved; } catch (e) {}
    if (want) {
      const go = () => { const t = document.getElementById(want); if (t) t.scrollIntoView(); };
      setTimeout(go, 60);
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => setTimeout(go, 60));
    }
  };

  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href*="#"]');
    if (!a) return;
    const url = new URL(a.getAttribute('href'), location.href);
    if (url.pathname !== location.pathname && url.hash) { try { sessionStorage.setItem('dc-scroll', url.hash.slice(1)); } catch (err) {} }
  }, true);

  document.addEventListener('click', (e) => {
    const b = e.target.closest('form button');
    if (!b) return;
    e.preventDefault();
    const f = b.closest('form');
    if (!f.reportValidity()) return;
    let note = f.querySelector('.dc-note');
    if (!note) { note = document.createElement('p'); note.className = 'dc-note'; note.setAttribute('role', 'status'); note.style.cssText = 'margin:0;padding:12px 14px;border-radius:8px;background:#e3eefa;color:#00407A;font-size:15px'; f.appendChild(note); }
    note.textContent = 'Thanks. This is a preview of the site, so nothing has been sent yet.';
  });
})();
