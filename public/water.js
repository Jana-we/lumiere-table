// Water ripples for the home-page hero.
// Move the cursor over the picture and it ripples like real water (a wave simulation bends the photo through WebGL).
// Click or tap for a soft ripple. No droplets or splashes. If WebGL is unavailable the plain background stays.
(function () {
  'use strict';
  const hero = document.querySelector('.hero');
  if (!hero || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const IMG = 'img/hero.jpg', TAU = Math.PI * 2;
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const GK = 0.9, HK = 0.5;                       // how strongly slopes / heights are packed into the texture

  /* ---------- 1. the water: a wave simulation on a coarse grid ---------- */
  class Water {
    constructor(w, h) { this.w = w; this.h = h; this.cur = new Float32Array(w * h); this.nxt = new Float32Array(w * h); this.px = new Uint8Array(w * h * 4); this.clear(); }
    clear() {
      this.cur.fill(0); this.nxt.fill(0);
      for (let i = 0; i < this.px.length; i += 4) { this.px[i] = this.px[i + 1] = this.px[i + 2] = 128; this.px[i + 3] = 255; }
    }
    drop(x, y, radius, strength) {                // a smooth dent in the surface, x/y/radius in grid cells
      const { w, h, cur } = this, r = Math.ceil(radius);
      for (let j = Math.max(1, Math.floor(y - r)); j <= Math.min(h - 2, Math.ceil(y + r)); j++)
        for (let i = Math.max(1, Math.floor(x - r)); i <= Math.min(w - 2, Math.ceil(x + r)); i++) {
          const d = Math.hypot(i - x, j - y) / radius;
          if (d < 1) cur[j * w + i] -= strength * 0.5 * (Math.cos(d * Math.PI) + 1);
        }
    }
    step() {                                      // wave equation with a little damping
      const { w, h } = this, cur = this.cur, nxt = this.nxt;
      for (let y = 1; y < h - 1; y++) {
        for (let i = y * w + 1, e = y * w + w - 1; i < e; i++) {
          nxt[i] = ((cur[i - 1] + cur[i + 1] + cur[i - w] + cur[i + w]) * 0.5 - nxt[i]) * 0.99;
        }
      }
      this.cur = nxt; this.nxt = cur;
    }
    encode() {                                    // slopes + height -> RGBA bytes for the shader; returns the steepest slope (0 = flat water)
      const { w, h, cur, px } = this; let m = 0;
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x, o = i * 4, v = cur[i];
          const dx = (cur[i + 1] - cur[i - 1]) * GK, dy = (cur[i + w] - cur[i - w]) * GK;
          px[o] = 128 + clamp(dx, -1, 1) * 127;
          px[o + 1] = 128 + clamp(dy, -1, 1) * 127;
          px[o + 2] = 128 + clamp(v * HK, -1, 1) * 127;
          const a = (dx < 0 ? -dx : dx) + (dy < 0 ? -dy : dy); if (a > m) m = a;
        }
      }
      return m;
    }
  }

  /* ---------- 2. WebGL: draws the photo bent by the water ---------- */
  const VERT = 'attribute vec2 a;varying vec2 v;void main(){v=a*0.5+0.5;gl_Position=vec4(a,0.0,1.0);}';
  const FRAG = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH', 'precision highp float;', '#else', 'precision mediump float;', '#endif',
    'varying vec2 v;uniform sampler2D uImg;uniform sampler2D uWater;uniform vec2 uCover;',
    'void main(){',
    '  vec2 p=vec2(v.x,1.0-v.y);',                                                // screen position, y pointing down
    '  vec4 w=texture2D(uWater,p);',
    '  vec2 g=(w.rg*255.0-128.0)/127.0;',                                         // surface slope
    '  float h=(w.b*255.0-128.0)/127.0;',                                         // surface height
    '  vec2 c=(p-0.5)*uCover+0.5;',                                               // same placement as CSS "cover"
    '  vec2 o=g*0.05*uCover;',                                                    // how far the water bends the picture
    '  vec3 col=vec3(texture2D(uImg,c+o).r,texture2D(uImg,c+o*1.14).g,texture2D(uImg,c+o*1.3).b);',   // tiny colour split = glassy look
    '  vec3 tint=mix(vec3(0.451,0.478,0.420),vec3(0.776,0.604,0.573),p.y);',      // the same sage-to-rose tint the CSS puts on the hero
    '  col=mix(col,tint,0.35);',
    '  float lit=dot(g,normalize(vec2(-0.55,-0.83)));',
    '  col+=vec3(1.0,0.99,0.96)*pow(max(lit,0.0),1.5)*0.9;',                      // sunlight glinting on the ripple crests
    '  col*=1.0-max(-lit,0.0)*0.3;',                                              // shade on the other side
    '  col=mix(col,vec3(0.80,0.90,0.97),clamp(abs(h)*0.3,0.0,0.24));',           // faint blue-white where the water is disturbed
    '  gl_FragColor=vec4(col,1.0);',
    '}'
  ].join('\n');

  function makeGL(canvas, img) {
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, powerPreference: 'low-power' });
    if (!gl) throw new Error('no webgl');
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const tex = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; };
    gl.activeTexture(gl.TEXTURE0); tex(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);       // the photo
    gl.uniform1i(gl.getUniformLocation(prog, 'uImg'), 0);
    gl.activeTexture(gl.TEXTURE1); const wt = tex();                                                                   // the water
    gl.uniform1i(gl.getUniformLocation(prog, 'uWater'), 1);
    const uCover = gl.getUniformLocation(prog, 'uCover'); let wsize = '';
    return {
      gl,
      draw(water) {
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, wt);
        const key = water.w + 'x' + water.h;
        if (key !== wsize) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, water.w, water.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, water.px); wsize = key; }
        else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, water.w, water.h, gl.RGBA, gl.UNSIGNED_BYTE, water.px);
        const ca = canvas.width / canvas.height, ia = img.naturalWidth / img.naturalHeight;
        gl.uniform2f(uCover, ca > ia ? 1 : ca / ia, ca > ia ? ia / ca : 1);
        gl.viewport(0, 0, canvas.width, canvas.height); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    };
  }

  /* ---------- 3. put it together ---------- */
  const mk = cls => { const c = document.createElement('canvas'); c.className = cls; c.setAttribute('aria-hidden', 'true'); hero.append(c); return c; };
  let water = null, gfx = null, waterCanvas = null, W = 0, H = 0, cell = 6, running = false, raf = 0, last = 0, acc = 0, lastActive = 0, visible = true;

  function layout() {
    W = hero.clientWidth; H = hero.clientHeight; if (!W || !H) return;
    cell = Math.max(4, W / 280); water = new Water(Math.ceil(W / cell) + 2, Math.ceil(H / cell) + 2);
    if (waterCanvas) {
      const r = Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(2.6e6 / (W * H)));      // keep the picture sharp but cheap
      waterCanvas.width = Math.max(2, Math.round(W * r)); waterCanvas.height = Math.max(2, Math.round(H * r));
      if (gfx) gfx.draw(water);
    }
  }
  function wake() { lastActive = performance.now(); if (running || !visible || !water) return; running = true; last = performance.now(); raf = requestAnimationFrame(frame); }
  function sleep() {                                   // nothing moving: stop the loop and show the calm picture
    running = false; cancelAnimationFrame(raf);
    if (water) { water.clear(); if (gfx) gfx.draw(water); }
  }
  function frame(t) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (t - last) / 1000); last = t; acc += dt;
    let n = 0; while (acc >= 1 / 60 && n < 3) { water.step(); acc -= 1 / 60; n++; } if (n === 3) acc = 0;
    const e = water.encode();
    if (gfx) gfx.draw(water);
    if (e < 0.035 && t - lastActive > 500) sleep();   // ripples too faint to see: stop drawing
  }

  // a soft ripple at (x, y) in hero pixels
  function ripple(x, y, size) { if (!water || !gfx) return; water.drop(x / cell, y / cell, size, size * 0.4); wake(); }
  let lp = null;
  function onMove(e) {
    if (!water) return;
    const r = hero.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, now = e.timeStamp;
    if (lp && now - lp.t < 120 && now > lp.t) {
      const dx = x - lp.x, dy = y - lp.y, dist = Math.hypot(dx, dy), speed = dist / ((now - lp.t) / 1000);
      if (dist > 0.5) {
        const rad = 2 + Math.min(speed / 1100, 2.2), str = (0.22 + Math.min(speed / 2600, 0.7)) * 0.5;
        const steps = Math.max(1, Math.ceil(dist / (cell * 1.1)));
        for (let i = 1; i <= steps; i++) {
          const px = lp.x + dx * i / steps, py = lp.y + dy * i / steps;
          if (gfx) water.drop(px / cell, py / cell, rad, str);
        }
        wake();
      }
    }
    lp = { x, y, t: now };
  }
  hero.addEventListener('pointermove', onMove, { passive: true });
  hero.addEventListener('pointerenter', () => { lp = null; }, { passive: true });
  hero.addEventListener('pointerleave', () => { lp = null; }, { passive: true });
  hero.addEventListener('pointerdown', e => { const r = hero.getBoundingClientRect(); ripple(e.clientX - r.left, e.clientY - r.top, 3.4); }, { passive: true });

  new ResizeObserver(layout).observe(hero);
  new IntersectionObserver(es => { visible = es[0].isIntersecting; if (!visible && running) sleep(); }, { threshold: 0.05 }).observe(hero);

  // load the photo, then switch from the plain CSS background to the live water
  layout();
  const img = new Image();
  img.onload = () => {
    try {
      waterCanvas = mk('hero-water'); hero.prepend(waterCanvas); waterCanvas.setAttribute('aria-hidden', 'true');
      layout(); gfx = makeGL(waterCanvas, img); gfx.draw(water);
      waterCanvas.addEventListener('webglcontextlost', e => { e.preventDefault(); gfx = null; waterCanvas.style.display = 'none'; });
      requestAnimationFrame(() => waterCanvas.classList.add('on')); hero.dataset.water = 'webgl';
    } catch (err) { if (waterCanvas) waterCanvas.remove(); waterCanvas = null; gfx = null; }
  };
  img.src = IMG;
})();
