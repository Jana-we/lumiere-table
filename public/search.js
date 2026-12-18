// Product search for the public pages (needs searchcore.js).
//  1) a magnifier in the nav (or press "/" or Ctrl+K) opens a search box that finds products in the inventory only
//  2) on the Shop page a search bar above the collection filters the cards live
(function () {
  'use strict';
  const S = window.LTSearch; if (!S) return;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const money = p => '$' + (+p).toFixed(p % 1 ? 2 : 0);

  // ---------- data: the products in the inventory (loaded once, when first needed) ----------
  let productsP = null;
  const loadProducts = () => productsP || (productsP = fetch('/api/products').then(r => r.ok ? r.json() : []).catch(() => []));

  // ---------- ranking ----------
  const statusWords = p => p.status === 'out' ? 'out of stock sold out' : (p.status === 'low' ? 'low stock running low' : 'in stock available');
  function rankProducts(products, P) {
    return products.map(p => ({ p, s: S.match({ name: p.name, description: p.description, price: p.price, extra: statusWords(p) }, P) })).filter(r => r.s > 0).sort((a, b) => b.s - a.s);
  }
  // ---------- the search overlay ----------
  let root, input, body, active = -1, opts = [], lastFocus = null, current = { q: '' };
  const SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>';

  function build() {
    root = el('div', 'sx'); root.hidden = true; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Search products');
    const back = el('div', 'sx-back'), box = el('div', 'sx-box'), top = el('div', 'sx-top');
    const ic = el('span', 'sx-ic'); ic.innerHTML = SVG;
    input = el('input', 'sx-in'); input.type = 'search'; input.placeholder = 'Search products: mugs, plates, centerpieces…'; input.autocomplete = 'off'; input.spellcheck = false;
    input.setAttribute('role', 'combobox'); input.setAttribute('aria-expanded', 'true'); input.setAttribute('aria-controls', 'sx-list'); input.setAttribute('aria-label', 'Search');
    const x = el('button', 'sx-x', 'Esc'); x.type = 'button'; x.setAttribute('aria-label', 'Close search');
    top.append(ic, input, x);
    body = el('div', 'sx-body'); body.id = 'sx-list'; body.setAttribute('role', 'listbox');
    const foot = el('div', 'sx-foot', '↑ ↓ to move · Enter to open · Esc to close · try “mug under 5”');
    box.append(top, body, foot); root.append(back, box); document.body.append(root);
    back.onclick = x.onclick = close;
    input.maxLength = 60;
    input.addEventListener('input', () => { const v = S.safe(input.value); if (v !== input.value) input.value = v; render(v); });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); const o = opts[active]; if (o) o.click(); else if (input.value.trim()) location.href = 'shop.html?q=' + encodeURIComponent(input.value.trim()); }
    });
    root.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === input ? x : input).focus(); }       // keep keyboard focus inside the box
    });
  }
  function move(d) {
    if (!opts.length) return;
    active = (active + d + opts.length) % opts.length;
    opts.forEach((o, i) => { o.classList.toggle('on', i === active); o.setAttribute('aria-selected', i === active); });
    input.setAttribute('aria-activedescendant', opts[active].id); opts[active].scrollIntoView({ block: 'nearest' });
  }
  const addOpt = a => { a.id = 'sx-o' + opts.length; a.setAttribute('role', 'option'); a.setAttribute('aria-selected', 'false'); a.tabIndex = -1; a.onmousemove = () => { const i = opts.indexOf(a); if (i !== active) { active = i; move(0); } }; opts.push(a); return a; };
  const group = t => el('div', 'sx-group', t);

  function productRow(p, tokens) {
    const out = p.status === 'out', a = el(out ? 'div' : 'a', 'sx-row' + (out ? ' out' : ''));
    if (!out) a.href = 'contact.html?item=' + encodeURIComponent(p.name);
    const img = el('img'); img.src = p.image; img.alt = ''; if (p.blend) img.className = 'cut';
    const mid = el('div', 'sx-mid'), nm = el('b'); S.highlight(nm, p.name, tokens);
    const ds = el('span', 'sx-sub'); S.highlight(ds, S.excerpt(p.description, tokens, 90), tokens);
    mid.append(nm, ds);
    const right = el('div', 'sx-right', 'from ' + money(p.price) + ' / day');
    if (p.status !== 'ok') right.append(el('span', 'sx-badge ' + p.status, out ? 'Out of stock' : 'Only ' + p.left + ' left'));
    a.append(img, mid, right); return a;
  }
  function chips(list, label) {
    const w = el('div', 'sx-empty'); if (label) w.append(el('p', null, label));
    const c = el('div', 'sx-chips');
    list.forEach(t => { const b = el('button', null, t); b.type = 'button'; b.onclick = () => { input.value = t; render(t); input.focus(); }; c.append(b); });
    w.append(c); return w;
  }
  async function render(q) {
    current = { q };
    const products = await loadProducts(); if (current.q !== q) return;                // typed on while loading
    const P = S.parse(q); opts = []; active = -1; body.replaceChildren();
    const names = products.filter(p => p.status !== 'out').map(p => p.name);
    if (P.empty) {
      body.append(chips(names.slice(0, 5).concat(['mug under 5']), 'Try searching for'));
      const all = el('a', 'sx-all', 'Browse the whole collection →'); all.href = 'shop.html'; body.append(all); return;
    }
    const prods = rankProducts(products, P);
    if (!prods.length) {
      const w = chips(names.slice(0, 4), 'No products matched “' + q.trim() + '”. Try one of these, or ask our assistant:');
      const ask = el('button', 'sx-ask', '✦ Ask our shopping assistant'); ask.type = 'button';
      ask.onclick = () => { close(); const f = document.querySelector('.chat-fab'); if (f) f.click(); };
      w.append(ask); body.append(w); return;
    }
    body.append(group('Products · ' + prods.length));
    prods.slice(0, 6).forEach(r => body.append(addOpt(productRow(r.p, P.tokens))));
    const all = el('a', 'sx-all', 'See ' + (prods.length > 6 ? 'all ' + prods.length + ' matches' : 'these') + ' in the shop →'); all.href = 'shop.html?q=' + encodeURIComponent(q.trim()); body.append(all);
    const first = opts.findIndex(o => !o.classList.contains('out')); active = first < 0 ? -1 : first - 1; if (opts.length) move(1);   // start on the first product you can actually open
  }
  function open(q) {
    if (!root) build();
    lastFocus = document.activeElement; root.hidden = false; document.body.classList.add('sx-lock');
    input.value = S.safe(q); render(input.value); setTimeout(() => input.focus(), 30);
  }
  function close() { if (!root || root.hidden) return; root.hidden = true; document.body.classList.remove('sx-lock'); if (lastFocus && lastFocus.focus) lastFocus.focus(); }

  // nav button
  const nav = document.querySelector('nav');
  if (nav) {
    const b = el('button', 'nav-search'); b.type = 'button'; b.setAttribute('aria-label', 'Search products'); b.title = 'Search products  ( / )'; b.innerHTML = SVG;
    b.onclick = () => open(''); nav.append(b);
  }
  document.addEventListener('keydown', e => {
    const t = e.target, typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
    if ((e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) { e.preventDefault(); open(''); }
  });

  // ---------- Shop page: live filter above the collection ----------
  const grid = document.getElementById('products');
  if (grid && !grid.dataset.limit) {
    const bar = el('div', 'shopsearch'), wrap = el('div', 'ss-field'), ic = el('span', 'sx-ic'); ic.innerHTML = SVG;
    const inp = el('input'); inp.type = 'search'; inp.placeholder = 'Search products: “mug”, “urn”, “under $5”…'; inp.setAttribute('aria-label', 'Search the collection'); inp.autocomplete = 'off';
    const clr = el('button', 'ss-x', '×'); clr.type = 'button'; clr.hidden = true; clr.setAttribute('aria-label', 'Clear search');
    wrap.append(ic, inp, clr);
    const count = el('p', 'ss-count'); count.setAttribute('role', 'status'); count.setAttribute('aria-live', 'polite');
    bar.append(wrap, count); grid.before(bar);
    const none = el('div', 'ss-none'); none.hidden = true; grid.after(none);
    let products = [], order = [];
    const apply = () => {
      const q = inp.value, P = S.parse(q); clr.hidden = !q;
      const byId = new Map(rankProducts(products, P).map(r => [r.p.id, r.s]));
      const cards = [...grid.querySelectorAll('.card')];
      if (!order.length) order = cards.slice();
      let shown = 0;
      cards.forEach(c => {
        const hit = P.empty || byId.has(c.dataset.id); c.hidden = !hit; if (hit) shown++;
        const nm = c.querySelector('b'); if (nm) { if (!nm.dataset.t) nm.dataset.t = nm.textContent; S.highlight(nm, nm.dataset.t, P.empty ? [] : P.tokens); }
      });
      const seq = P.empty ? order : cards.filter(c => !c.hidden).sort((a, b) => (byId.get(b.dataset.id) || 0) - (byId.get(a.dataset.id) || 0)).concat(cards.filter(c => c.hidden));
      grid.append(...seq);
      count.textContent = P.empty ? '' : (shown ? 'Showing ' + shown + ' of ' + products.length + ' pieces' : '');
      none.hidden = P.empty || shown > 0; none.replaceChildren();
      if (!none.hidden) {
        none.append(el('p', null, 'Nothing matched “' + q.trim() + '”.'));
        const a = el('a', 'btn', 'Request something special'); a.href = 'contact.html'; a.style.color = 'var(--sage)';
        none.append(el('p', 'sub', 'Try a simpler word like “cup” or “urn”, or tell us what you need and we’ll find it for you.'), a);
      }
      const u = new URL(location.href); if (q.trim()) u.searchParams.set('q', q.trim()); else u.searchParams.delete('q'); history.replaceState(null, '', u);
    };
    inp.maxLength = 60;
    inp.addEventListener('input', () => { const v = S.safe(inp.value); if (v !== inp.value) inp.value = v; apply(); });
    clr.onclick = () => { inp.value = ''; apply(); inp.focus(); };
    inp.addEventListener('keydown', e => { if (e.key === 'Escape' && inp.value) { inp.value = ''; apply(); } });
    document.addEventListener('products-rendered', async () => { products = await loadProducts(); order = []; inp.value = S.safe(new URLSearchParams(location.search).get('q') || inp.value); apply(); });
  }
})();
