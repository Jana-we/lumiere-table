// Patience screen: a steaming teacup with rotating little messages.
// Appears by itself when a request takes longer than ~0.7 s; LTLoad.hold()/release() keep it up for known-slow things (the dashboard).
(function () {
  'use strict';
  const MSG = ['Pouring the tea…', 'Polishing the porcelain…', 'Folding the napkins…', 'Arranging the centerpiece…', 'Setting the table just so…',
               'Steeping the numbers…', 'Smoothing the tablecloth…', 'Good things take a moment…'];
  const LATE = 'Still brewing. Thank you for your patience ✦';
  const css = `
  .lt-load{position:fixed;inset:0;z-index:99999;display:grid;place-items:center;background:rgba(250,246,238,.94);backdrop-filter:blur(3px);opacity:0;transition:opacity .35s}
  .lt-load.on{opacity:1}.lt-load[hidden]{display:none}
  .lt-box{text-align:center;color:#737A6B;font-family:'Cormorant Garamond',Georgia,serif;padding:1rem}
  .lt-cup{width:190px;height:150px;overflow:visible}
  .lt-steam path{fill:none;stroke:#C69A92;stroke-width:3.5;stroke-linecap:round;opacity:0;animation:lt-steam 2.6s ease-in-out infinite}
  .lt-steam path:nth-child(2){animation-delay:.8s}.lt-steam path:nth-child(3){animation-delay:1.6s}
  .lt-tea{animation:lt-fill 3.2s ease-in-out infinite}
  .lt-cup{animation:lt-bob 3.2s ease-in-out infinite}
  .lt-msg{font-size:1.7rem;margin:.6rem 0 .2rem;min-height:2.2rem;transition:opacity .4s}
  .lt-sub{font-size:1.05rem;opacity:.75;margin:0}
  .lt-dots i{display:inline-block;width:8px;height:8px;margin:.8rem 4px 0;border-radius:50%;background:#C3B499;animation:lt-dot 1.2s infinite}
  .lt-dots i:nth-child(2){animation-delay:.2s}.lt-dots i:nth-child(3){animation-delay:.4s}
  @keyframes lt-steam{0%{transform:translateY(14px);opacity:0}30%{opacity:.9}100%{transform:translateY(-16px);opacity:0}}
  @keyframes lt-fill{0%,100%{transform:translateY(16px)}50%{transform:translateY(0)}}
  @keyframes lt-bob{0%,100%{transform:rotate(-1.5deg)}50%{transform:rotate(1.5deg)}}
  @keyframes lt-dot{0%,80%,100%{transform:scale(.5);opacity:.4}40%{transform:scale(1);opacity:1}}
  @media (prefers-reduced-motion:reduce){.lt-load *{animation:none!important}.lt-steam path{opacity:.6}}`;
  const st = document.createElement('style'); st.textContent = css; document.head.append(st);

  let root, msgEl, subEl, rot, late, shownAt = 0, timer = null, pending = 0, i = 0;
  const holds = new Set();
  function build() {
    root = document.createElement('div'); root.className = 'lt-load'; root.hidden = true; root.setAttribute('role', 'status'); root.setAttribute('aria-live', 'polite');
    root.innerHTML = '<div class="lt-box"><svg class="lt-cup" viewBox="0 0 190 150" aria-hidden="true">' +
      '<defs><clipPath id="lt-clip"><path d="M40 62h90v28a45 38 0 0 1-90 0z"/></clipPath></defs>' +
      '<g class="lt-steam"><path d="M70 50c-10-10 10-18 0-30"/><path d="M92 50c-10-10 10-18 0-30"/><path d="M114 50c-10-10 10-18 0-30"/></g>' +
      '<g clip-path="url(#lt-clip)"><rect class="lt-tea" x="30" y="70" width="110" height="80" fill="#C69A92" opacity=".75"/></g>' +
      '<path d="M40 62h90v28a45 38 0 0 1-90 0z" fill="none" stroke="#737A6B" stroke-width="4" stroke-linejoin="round"/>' +
      '<path d="M130 72c26-6 26 28-2 30" fill="none" stroke="#737A6B" stroke-width="4" stroke-linecap="round"/>' +
      '<ellipse cx="85" cy="136" rx="62" ry="8" fill="#C3B499"/></svg>' +
      '<p class="lt-msg"></p><p class="lt-sub">Please keep this page open</p><div class="lt-dots" aria-hidden="true"><i></i><i></i><i></i></div></div>';
    msgEl = root.querySelector('.lt-msg'); subEl = root.querySelector('.lt-sub'); document.body.append(root);
  }
  function say(t) { msgEl.style.opacity = 0; setTimeout(() => { msgEl.textContent = t; msgEl.style.opacity = 1 }, 300); }
  function show(first) {
    if (!document.body) return;
    if (!root) build();
    if (!root.hidden) return;
    shownAt = Date.now(); i = Math.floor(Math.random() * MSG.length); msgEl.textContent = first || MSG[i]; subEl.textContent = 'Please keep this page open';
    root.hidden = false; requestAnimationFrame(() => root.classList.add('on'));
    rot = setInterval(() => { i = (i + 1) % MSG.length; say(MSG[i]); }, 2600);
    late = setTimeout(() => { say(LATE); clearInterval(rot); }, 20000);
  }
  function hide() {
    if (!root || root.hidden || pending || holds.size) return;
    const wait = Math.max(0, 500 - (Date.now() - shownAt));                    // never flash for a split second
    setTimeout(() => {
      if (pending || holds.size) return;
      clearInterval(rot); clearTimeout(late); root.classList.remove('on'); setTimeout(() => { if (!pending && !holds.size) root.hidden = true }, 350);
    }, wait);
  }
  // every request to our own server: if it is still running after 0.7 s, the patience screen appears
  const orig = window.fetch.bind(window), SKIP = /\/api\/(assistant|session|dash-session)/;
  window.fetch = (u, o) => {
    const url = String((u && u.url) || u);
    if (SKIP.test(url)) return orig(u, o);
    pending++; if (!timer && !holds.size) timer = setTimeout(() => { timer = null; if (pending) show(); }, 700);
    return orig(u, o).finally(() => { pending--; if (!pending) { clearTimeout(timer); timer = null; hide(); } });
  };
  window.LTLoad = { hold(id, text) { holds.add(id); show(text); }, release(id) { holds.delete(id); hide(); } };
})();
