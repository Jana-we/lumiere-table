// Search engine shared by the public site (search.js) and the admin inventory page (products.js).
// Understands: several words at once, typos ("teacp"), plurals, related words (cup ~ mug), prices ("mug under 5", "over $20").
(function (root) {
  'use strict';

  // lower-case, accents removed, everything that is not a letter/number becomes a space. Same length as the input, so highlights line up.
  const flat = s => String(s == null ? '' : s).toLowerCase().replace(/[\u00c0-\u024f]/g, c => c.normalize('NFD')[0]).replace(/[^a-z0-9]/g, ' ');
  const words = s => flat(s).split(' ').filter(Boolean);

  const STOP = new Set('a an the for of and with my me to in on some i we need want looking something please is are any'.split(' '));
  // related words: searching the key also finds the values (at a lower rank)
  const SYN = {
    cup: ['mug', 'teacup', 'tea', 'coffee'], mug: ['cup', 'teacup', 'coffee', 'tea'], teacup: ['cup', 'tea', 'saucer'], tea: ['teacup', 'cup', 'mug'], coffee: ['mug', 'cup'],
    plate: ['saucer', 'dish', 'platter'], dish: ['plate', 'bowl', 'dome'], bowl: ['dish'], saucer: ['plate', 'teacup'],
    vase: ['urn', 'planter', 'flowers', 'florals'], flower: ['floral', 'blooms', 'bloom', 'urn', 'planter'], flowers: ['floral', 'blooms', 'urn', 'planter'],
    floral: ['flowers', 'blooms', 'urn', 'planter'], florals: ['flowers', 'blooms', 'urn', 'planter'], plant: ['planter', 'blooms'],
    centerpiece: ['urn', 'decor', 'display', 'centrepiece'], centrepiece: ['centerpiece', 'urn', 'decor'], decor: ['centerpiece', 'display', 'urn'], decoration: ['decor', 'centerpiece'],
    cake: ['dessert', 'tier', 'stand', 'fountain', 'pastries'], dessert: ['cake', 'pastries', 'dome', 'stand'], pastry: ['pastries', 'dessert', 'dome'], pastries: ['dessert', 'dome'],
    stand: ['tier', 'pedestal', 'display'], display: ['stand', 'dome', 'pedestal'], garden: ['planter', 'urn', 'gazebo', 'florals'], party: ['tea', 'dessert'],
    out: ['sold'], sold: ['out'], low: ['running'], available: ['stock']
  };

  function lev(a, b, max) {                       // edit distance, gives up early once it is above `max`
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i]; let min = i;
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (cur[j] < min) min = cur[j];
      }
      if (min > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }

  function tokenScore(t, word) {                  // how well one typed word fits one word of the product (0 = not at all)
    if (word === t) return 1;
    if (/^\d+$/.test(t)) return 0;                // numbers must match exactly ("12" must not match "120")
    if (word.startsWith(t)) return 0.8;           // "tea" -> "teacup"
    if (t.length >= 4 ? word.includes(t) : (t.length === 3 && word.endsWith(t))) return 0.5;   // 3 letters only match the END of a word ("cup" in "teacup", not "low" in "overflowing")
    if (t.length >= 4) {                          // typos
      const tol = t.length >= 7 ? 2 : 1;
      if (lev(word, t, tol) <= tol) return 0.45;
    }
    return 0;
  }

  const num = '\\$?\\s*(\\d+(?:\\.\\d+)?)';
  // strips anything that looks like markup or code from a search, but keeps price searches such as "<5"
  const safe = s => String(s == null ? '' : s).replace(/<(?=\s*[a-z\/!?])/gi, '').replace(/>(?!\s*\$?\s*\d)/g, '').replace(/[`"{};\\=()]/g, '').slice(0, 60);

  function parse(query) {
    let s = ' ' + safe(query).toLowerCase() + ' ', min = null, max = null;
    s = s.replace(new RegExp('\\b(?:under|below|less than|cheaper than|up to|max(?:imum)?)\\s*' + num, 'g'), (_, n) => { max = +n; return ' '; })
      .replace(new RegExp('\\b(?:over|above|more than|at least|min(?:imum)?)\\s*' + num, 'g'), (_, n) => { min = +n; return ' '; })
      .replace(new RegExp('<\\s*' + num, 'g'), (_, n) => { max = +n; return ' '; })
      .replace(new RegExp('>\\s*' + num, 'g'), (_, n) => { min = +n; return ' '; });
    const tokens = words(s).filter(t => !STOP.has(t));
    return { tokens, min, max, empty: !tokens.length && min == null && max == null };
  }

  // item = { name, description, price, extra }.  Returns 0 when it does not match, otherwise a score (higher = better).
  function match(item, P) {
    if (P.empty) return 1;
    const price = item.price == null || item.price === '' ? null : +item.price;
    if (P.max != null || P.min != null) {
      if (price == null || isNaN(price)) return 0;
      if (P.max != null && price > P.max) return 0;
      if (P.min != null && price < P.min) return 0;
    }
    if (!P.tokens.length) return 1;
    const fields = [[words(item.name), 10], [words(item.description), 3], [words(item.extra), 2]];
    let total = 0;
    for (const t of P.tokens) {
      const cand = [t]; if (t.length > 3 && t.endsWith('s')) cand.push(t.slice(0, -1));       // plurals
      let best = 0;
      for (const [ws, w] of fields) for (const word of ws) for (const c of cand) best = Math.max(best, w * tokenScore(c, word));
      if (!best) for (const c of cand) for (const syn of (SYN[c] || []))                      // related words
        for (const [ws, w] of fields) for (const word of ws) if (word === syn) best = Math.max(best, w * 0.4);   // related words must match a whole word
      if (!best) return 0;                                                                     // every word must be found somewhere
      total += best;
    }
    const nm = words(item.name).join(' '), q = P.tokens.join(' ');
    if (nm.startsWith(q)) total += 6; else if (nm.includes(q)) total += 3;
    return total;
  }

  // put `text` into `el`, wrapping the parts that match the typed words in <mark> (built with DOM nodes, never innerHTML)
  function highlight(el, text, tokens) {
    text = String(text == null ? '' : text);
    const f = flat(text), spans = [];
    for (const t of tokens || []) for (const c of new Set([t, t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t])) {
      if (c.length < 2) continue;
      for (let i = f.indexOf(c); i > -1; i = f.indexOf(c, i + 1)) spans.push([i, i + c.length]);
    }
    spans.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const s of spans) { const l = merged[merged.length - 1]; if (l && s[0] <= l[1]) l[1] = Math.max(l[1], s[1]); else merged.push(s.slice()); }
    const nodes = []; let pos = 0;
    for (const [a, b] of merged) {
      if (a > pos) nodes.push(document.createTextNode(text.slice(pos, a)));
      const m = document.createElement('mark'); m.textContent = text.slice(a, b); nodes.push(m); pos = b;
    }
    if (pos < text.length) nodes.push(document.createTextNode(text.slice(pos)));
    el.replaceChildren(...nodes);
    return el;
  }

  // a short piece of `text` around the first match
  function excerpt(text, tokens, len) {
    text = String(text || '').replace(/\s+/g, ' ').trim(); len = len || 120;
    if (text.length <= len) return text;
    const f = flat(text); let at = -1;
    for (const t of tokens || []) { const i = f.indexOf(t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t); if (i > -1 && (at < 0 || i < at)) at = i; }
    if (at < 0) return text.slice(0, len).replace(/\s+\S*$/, '') + '…';
    const a = Math.max(0, at - 30), b = Math.min(text.length, a + len);
    return (a > 0 ? '…' : '') + text.slice(a, b).trim() + (b < text.length ? '…' : '');
  }

  const api = { safe, flat, words, parse, match, highlight, excerpt };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.LTSearch = api;
})(typeof window !== 'undefined' ? window : globalThis);
