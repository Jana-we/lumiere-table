'use strict';
// Lumière Table backend.  Run: node server.js   (Node 18+)
require('./env');                                               // loads .env
const http = require('http'), https = require('https'), net = require('net'), fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const { spawn, execFile } = require('child_process');
const { sendConfirmation, checkEmail, sendAlert } = require('./mailer');
const { buildXlsx } = require('./xlsx');
const shopper = require('./shopper');
const storeLib = require('./store');
const jws = require('./jws');

// ---------------- settings ----------------
const PORT = Number(process.env.PORT) || 3000;
let DASH_PORT = Number(process.env.DASH_PORT) || 8501;       // moves to the next free port if this one is busy
const HOST = process.env.HOST || '127.0.0.1';                   // only this computer. Use HOST=0.0.0.0 when hosting online
const TRUST_PROXY = process.env.TRUST_PROXY === '1';            // set when a host/proxy (Render, Caddy, nginx...) sits in front
const FORCE_HTTPS = process.env.FORCE_HTTPS === '1';            // redirect http -> https + HSTS (use online)
const DATA = path.join(__dirname, 'data'), PUBLIC = path.join(__dirname, 'public');
const UPLOADS = path.join(PUBLIC, 'img', 'uploads');
const XLSX = path.join(DATA, 'orders.xlsx'), KEYFILE = path.join(DATA, 'admin-key.txt');
const KEY_PEM = process.env.SSL_KEY || path.join(__dirname, 'certs', 'key.pem');
const CERT_PEM = process.env.SSL_CERT || path.join(__dirname, 'certs', 'cert.pem');
const USE_TLS = fs.existsSync(KEY_PEM) && fs.existsSync(CERT_PEM);
const SESSION_MS = 8 * 3600 * 1000;
const STATUSES = ['New', 'Contacted', 'Quoted', 'Confirmed', 'Delivered', 'Lost'];
const TYPES = ['Wedding', 'Tea party', 'Birthday', 'Corporate catering', 'Other'];
const MIME = {'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.jpg':'image/jpeg','.png':'image/png','.json':'application/json','.ico':'image/x-icon','.svg':'image/svg+xml'};
const EMAIL = /^[A-Za-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
fs.mkdirSync(DATA, {recursive: true});

// ---------------- database & backups (see store.js) ----------------
const store = storeLib.open({ root: __dirname, keep: process.env.BACKUP_KEEP, delay: process.env.BACKUP_DELAY_MS === undefined ? undefined : Number(process.env.BACKUP_DELAY_MS) });

// ---------------- files ----------------
function writeAtomic(file, data) {                              // write to a temp file, then swap: never leaves half-written data
  const tmp = file + '.' + process.pid + '.tmp';
  try { fs.writeFileSync(tmp, data, {mode: 0o600}); fs.renameSync(tmp, file); }
  catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
}
const loadQuotes = () => store.loadQuotes();
const saveQuotes = all => store.saveQuotes(all);

// ---------------- products & stock ----------------
const RANK = {ok: 0, low: 1, out: 2};
const stateOf = p => p.stock <= 0 ? 'out' : (p.stock <= p.threshold ? 'low' : 'ok');   // low = stock at or below the admin's threshold
function normalizeProduct(p) {                                                         // also upgrades older products.json files
  const num = typeof p.price === 'number' ? p.price : parseFloat(String(p.price || '').replace(/[^0-9.]/g, '')) || 0;
  const o = { id: String(p.id), name: String(p.name), price: num, description: String(p.description || ''),
              stock: Number.isInteger(p.stock) ? p.stock : 20, threshold: Number.isInteger(p.threshold) ? p.threshold : 5,
              image: p.image || 'img/placeholder.svg', blend: p.blend !== false };
  o.alerted = ['ok', 'low', 'out'].includes(p.alerted) ? p.alerted : stateOf(o);
  return o;
}
const loadProducts = () => store.loadProducts().map(normalizeProduct);
const saveProducts = list => store.saveProducts(list);
const publicProduct = p => { const st = stateOf(p); return { id: p.id, name: p.name, price: p.price, description: p.description, image: p.image, blend: p.blend, status: st, ...(st === 'low' ? { left: p.stock } : {}) }; };
function notifyIfWorse(prod) {                                                          // email the shop owner once each time stock gets worse
  const st = stateOf(prod), prev = prod.alerted || 'ok';
  if (RANK[st] > RANK[prev]) {
    const subject = st === 'out' ? `Out of stock: ${prod.name}` : `Low stock: ${prod.name} (${prod.stock} left)`;
    console.log('STOCK ALERT -', subject);
    sendAlert(subject, `${subject}\n\nYou asked to be told when ${prod.name} drops to ${prod.threshold} or fewer.\nOpen the Products page in your admin area to restock it.`)
      .catch(e => console.warn('Stock alert email NOT sent:', e.message));
  }
  prod.alerted = st;
}
function adjustStock(q) {                                                               // stock goes down when a lead is Confirmed, back up if it is changed back / Lost
  const hold = ['Confirmed', 'Delivered'].includes(q.status), warnings = [];
  if (hold === !!q.stockHeld) return warnings;
  const list = loadProducts();
  if (hold) {
    q.heldItems = [];
    for (const n of q.items || []) {
      const pr = list.find(x => x.name === n); if (!pr) continue;
      if (pr.stock <= 0) { warnings.push(`${pr.name} was already out of stock, so its stock was not reduced.`); continue; }
      pr.stock -= 1; q.heldItems.push(n); notifyIfWorse(pr);
    }
  } else {
    for (const n of q.heldItems || []) { const pr = list.find(x => x.name === n); if (pr) { pr.stock += 1; notifyIfWorse(pr); } }
    q.heldItems = [];
  }
  q.stockHeld = hold; saveProducts(list); return warnings;
}
const toInt = v => { const t = String(v ?? '').trim(); return /^\d{1,6}$/.test(t) ? parseInt(t, 10) : NaN; };
const imageOk = img => typeof img === 'string' && /^img\/(uploads\/)?[A-Za-z0-9._-]+\.(jpg|jpeg|png|svg)$/.test(img) && fs.existsSync(path.join(PUBLIC, img));

function saveXlsx(all) {
  try { writeAtomic(XLSX, buildXlsx(all)); }
  catch { console.warn('Could not update data/orders.xlsx (is it open in Excel? close it). The request IS saved in quotes.json.'); }
}
saveXlsx(loadQuotes());
function setEmailStatus(id, status) {
  const all = loadQuotes(), q = all.find(x => x.id === id);
  if (q) { q.emailStatus = status; saveQuotes(all); }
}

// ---------------- admin key & sessions ----------------
// The key is never kept in plain text: data/admin-key.jws holds a signed, salted scrypt hash and the key's exact length.
const KEYJWS = path.join(DATA, 'admin-key.jws');
const hashKey = (k, salt) => crypto.scryptSync(k, salt, 32);
const keyRecord = k => { const salt = crypto.randomBytes(16).toString('hex'); return { n: k.length, salt, hash: hashKey(k, salt).toString('hex') }; };
let KEY_REC, NEW_KEY = '';                                               // NEW_KEY is shown once, at creation
if (process.env.ADMIN_KEY) KEY_REC = keyRecord(process.env.ADMIN_KEY);
else if (fs.existsSync(KEYJWS)) {
  KEY_REC = jws.verify(fs.readFileSync(KEYJWS, 'utf8').trim());
  if (!KEY_REC) { console.error('data/admin-key.jws was altered or the signing secret changed. Delete it and restart to create a new key.'); process.exit(1); }
} else {
  try { NEW_KEY = fs.readFileSync(KEYFILE, 'utf8').trim(); } catch {}       // keep your existing key
  if (!NEW_KEY) NEW_KEY = crypto.randomBytes(16).toString('hex');
  KEY_REC = keyRecord(NEW_KEY); writeAtomic(KEYJWS, jws.sign(KEY_REC));
}
if (fs.existsSync(KEYJWS) && fs.existsSync(KEYFILE)) fs.unlinkSync(KEYFILE);
// exact length first: anything shorter or longer is refused outright
const keyOk = k => typeof k === 'string' && k.length === KEY_REC.n && crypto.timingSafeEqual(hashKey(k, KEY_REC.salt), Buffer.from(KEY_REC.hash, 'hex'));
const newToken = (sub, ms) => jws.sign({ sub, jti: crypto.randomBytes(16).toString('hex'), exp: Math.floor((Date.now() + ms) / 1000) });
const sessions = new Map();                                              // token -> expiry time
// The dashboard has its OWN unlock: being logged in on the Leads page is not enough, you must type the key on the dashboard page.
const DASH_MS = 30 * 60 * 1000, dashSessions = new Map();              // idle for 30 minutes (or closing the browser) = key needed again
const PROXY_TOKEN = crypto.randomBytes(24).toString('hex');            // secret shared only with the Streamlit process we start, so port 8501 cannot be opened directly
function isDashOk(req) {
  const t = parseCookies(req.headers.cookie).lt_dash, exp = t && dashSessions.get(t);
  if (exp && exp > Date.now() && jws.verify(t)?.sub === 'dash') { dashSessions.set(t, Date.now() + DASH_MS); return true; }
  if (t) dashSessions.delete(t);
  return false;
}
const dashCookie = (tok, secure, clear) => `lt_dash=${tok}; HttpOnly; SameSite=Strict; Path=/${clear ? '; Max-Age=0' : ''}${secure ? '; Secure' : ''}`;   // no Max-Age: it also ends when the browser closes
const parseCookies = h => Object.fromEntries(String(h || '').split(';').map(c => { const i = c.indexOf('='); return i < 0 ? ['', ''] : [c.slice(0, i).trim(), c.slice(i + 1).trim()]; }));
function isAdmin(req) {
  const t = parseCookies(req.headers.cookie).lt_session, exp = t && sessions.get(t);
  if (exp && exp > Date.now() && jws.verify(t)?.sub === 'admin') return true;
  if (t) sessions.delete(t);
  return false;
}
const sessionCookie = (tok, secure, secs) => `lt_session=${tok}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${secs}${secure ? '; Secure' : ''}`;

// ---------------- rate limiting ----------------
const buckets = new Map(), loginFails = new Map();
function allow(key, max, windowMs) {                                     // true while under the limit
  const now = Date.now(), a = (buckets.get(key) || []).filter(t => now - t < windowMs);
  if (a.length >= max) { buckets.set(key, a); return false; }
  a.push(now); buckets.set(key, a); return true;
}
setInterval(() => {                                                      // housekeeping so memory never grows
  const n = Date.now();
  for (const [k, v] of sessions) if (v < n) sessions.delete(k);
  for (const [k, v] of dashSessions) if (v < n) dashSessions.delete(k);
  for (const [k, a] of buckets) if (!a.length || n - a[a.length - 1] > 86400000) buckets.delete(k);
  for (const [k, f] of loginFails) if (f.until < n && n - (f.last || 0) > 900000) loginFails.delete(k);
}, 600000).unref();

// ---------------- helpers ----------------
const clientIp = req => (TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || 'unknown';
const isSecure = req => !!req.socket.encrypted || (TRUST_PROXY && req.headers['x-forwarded-proto'] === 'https');
const send = (res, code, obj) => { res.writeHead(code, {'Content-Type': 'application/json'}); res.end(JSON.stringify(obj)); };
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
const oneLine = (s, max) => clean(s, max).replace(/\s+/g, ' ');
function readBody(req, limit = 10000) {
  return new Promise((resolve, reject) => {
    let data = '', size = 0;
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('too big')); req.destroy(); } else data += c; });
    req.on('end', () => { try { const o = JSON.parse(data || '{}'); (o && typeof o === 'object' && !Array.isArray(o)) ? resolve(o) : reject(new Error('bad')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; " +
            "img-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'";
function securityHeaders(res, secure, isDash) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (!isDash) res.setHeader('Content-Security-Policy', CSP);             // Streamlit needs its own scripts, so no CSP on /dash
  if (secure && FORCE_HTTPS) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}
const sameOrigin = req => { const o = req.headers.origin; if (!o) return true; try { return new URL(o).host === req.headers.host; } catch { return false; } };

// ---------------- reverse proxy to the Streamlit dashboard (admin only) ----------------
const stripSession = c => String(c || '').split(';').map(s => s.trim()).filter(s => s && !s.startsWith('lt_session=') && !s.startsWith('lt_dash=')).join('; ');
function proxyHttp(req, res) {
  const headers = { ...req.headers }, c = stripSession(headers.cookie);   // never forward our admin cookie
  if (c) headers.cookie = c; else delete headers.cookie;
  headers['x-lumiere-proxy'] = PROXY_TOKEN;                          // overwrites anything the visitor sent
  const wantsGzip = /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));
  delete headers['accept-encoding'];                                 // the dashboard always answers uncompressed; we compress below
  const up = http.request({ host: '127.0.0.1', port: DASH_PORT, path: req.url, method: req.method, headers }, r => {
    // Compress text files (the dashboard's scripts are several MB) so they cross slow connections 3-4x faster.
    const h = { ...r.headers }, type = String(h['content-type'] || '');
    if (wantsGzip && req.method !== 'HEAD' && !h['content-encoding'] && r.statusCode === 200 && /javascript|css|html|json|svg|text\/|wasm/i.test(type)) {
      delete h['content-length']; h['content-encoding'] = 'gzip'; h.vary = h.vary ? h.vary + ', Accept-Encoding' : 'Accept-Encoding';
      res.writeHead(r.statusCode, h);
      const z = zlib.createGzip({ level: 6 });
      z.on('error', () => res.destroy());
      return r.pipe(z).pipe(res);
    }
    res.writeHead(r.statusCode, h); r.pipe(res);
  });
  up.on('error', () => { if (!res.headersSent) send(res, 502, {error: 'The dashboard is not running.'}); else res.end(); });
  req.pipe(up);
}
function onUpgrade(req, socket, head) {                                  // websockets (Streamlit live updates)
  const ok = (req.url === '/dash' || req.url.startsWith('/dash/')) && isDashOk(req) && sameOrigin(req);
  if (!ok) { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return socket.destroy(); }
  const up = net.connect(DASH_PORT, '127.0.0.1', () => {
    const h = { ...req.headers }, c = stripSession(h.cookie);
    if (c) h.cookie = c; else delete h.cookie;
    h['x-lumiere-proxy'] = PROXY_TOKEN;
    up.write(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n` + Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n\r\n');
    if (head && head.length) up.write(head);
    socket.pipe(up); up.pipe(socket);
  });
  up.on('error', () => socket.destroy()); socket.on('error', () => up.destroy());
}

// ---------------- request handler ----------------
async function handle(req, res) {
  const secure = isSecure(req), ip = clientIp(req), now = Date.now();
  if (FORCE_HTTPS && !secure) {
    const host = String(req.headers.host || '');
    if (!/^[A-Za-z0-9.\-:\[\]]+$/.test(host)) return send(res, 400, {error: 'Bad request'});
    res.writeHead(301, {Location: 'https://' + host + req.url}); return res.end();
  }
  let url; try { url = new URL(req.url, 'http://x'); } catch { return send(res, 400, {error: 'Bad request'}); }
  const p0 = url.pathname, isDash = p0 === '/dash' || p0.startsWith('/dash/');
  securityHeaders(res, secure, isDash);
  if (!allow('g:' + ip, 600, 60000)) return send(res, 429, {error: 'Too many requests. Slow down.'});

  if (isDash) { if (!isDashOk(req)) return send(res, 401, {error: 'Please open dashboard.html and enter the admin key first.'}); return proxyHttp(req, res); }

  if (p0.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'POST') {                                          // CSRF + content-type protection for every write
      if (!sameOrigin(req)) return send(res, 403, {error: 'Forbidden'});
      if (!/^application\/json/i.test(req.headers['content-type'] || '')) return send(res, 415, {error: 'JSON only'});
    }
    return api(req, res, p0, ip, now, secure);
  }

  // ---- static files (only inside /public) ----
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, {error: 'Method not allowed'});
  let p; try { p = decodeURIComponent(p0); } catch { return send(res, 400, {error: 'Bad request'}); }
  if (p === '/') p = '/index.html';
  if (p.includes('\0') || p.split('/').some(seg => seg.startsWith('.'))) return send(res, 404, {error: 'Not found'});
  const file = path.normalize(path.join(PUBLIC, p));
  const type = MIME[path.extname(file)];
  if (!file.startsWith(PUBLIC + path.sep) || !type) return send(res, 404, {error: 'Not found'});
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, {error: 'Not found'});
    const html = type.startsWith('text/html');
    res.setHeader('Cache-Control', html ? 'no-cache' : 'public, max-age=86400');
    if (/^\/(admin|dashboard)\.(html|js)$/.test(p)) { res.setHeader('X-Robots-Tag', 'noindex'); res.setHeader('Cache-Control', 'no-store'); }
    res.writeHead(200, {'Content-Type': type}); res.end(req.method === 'HEAD' ? undefined : buf);
  });
}

async function api(req, res, p, ip, now, secure) {
  const get = req.method === 'GET', post = req.method === 'POST';
  const body = async (limit) => { try { return await readBody(req, limit); } catch { return null; } };

  if (post && p === '/api/assistant') {                                     // shopping assistant (public chat)
    if (!allow('a:' + ip, 20, 600000)) return send(res, 429, {error: 'You are chatting very fast. Please try again in a few minutes.'});
    const b = await body(12000); if (!b) return send(res, 400, {error: 'Invalid request.'});
    const message = oneLine(b.message, 500);
    if (!message) return send(res, 400, {error: 'Please type a message.'});
    const history = (Array.isArray(b.history) ? b.history : []).slice(-6)
      .map(h => ({ role: h && h.role === 'assistant' ? 'assistant' : 'user', text: oneLine(h && h.text, 600) })).filter(h => h.text);
    const out = await shopper.answer({ message, history, products: loadProducts(), quotes: loadQuotes() });
    return send(res, 200, { reply: out.reply, products: out.products.map(publicProduct) });
  }
  if (get && p === '/api/products') return send(res, 200, loadProducts().map(publicProduct));

  if (post && p === '/api/quote') {
    if (!allow('q:' + ip, 20, 3600000)) return send(res, 429, {error: 'Too many requests. Please try again later.'});
    const b = await body(); if (!b) return send(res, 400, {error: 'Invalid request.'});
    if (b.website) return send(res, 200, {ok: true});                      // honeypot: bots fill this, silently dropped
    const prods = loadProducts();
    const q = {
      name: oneLine(b.name, 100), email: oneLine(b.email, 254), age: /^\d{1,3}$/.test(String(b.age ?? '').trim()) ? parseInt(b.age, 10) : NaN,
      type: oneLine(b.type, 30), date: oneLine(b.date, 10), message: clean(b.message, 2000),
      items: [...new Set((Array.isArray(b.items) ? b.items : []).slice(0, 20).map(x => oneLine(x, 80)).filter(x => prods.some(pr => pr.name === x)))],
    };
    const soldOut = q.items.find(n => stateOf(prods.find(pr => pr.name === n)) === 'out');
    const yesterday = new Date(now - 86400000).toISOString().slice(0, 10);
    if (!q.name) return send(res, 400, {error: 'Please enter your name.'});
    if (!EMAIL.test(q.email)) return send(res, 400, {error: 'Please enter a valid email.'});
    if (!(q.age >= 1 && q.age <= 120)) return send(res, 400, {error: 'Please enter a valid age.'});
    if (!TYPES.includes(q.type)) return send(res, 400, {error: 'Please choose your event.'});
    if (soldOut) return send(res, 400, {error: soldOut + ' is out of stock. Please remove it and try again.'});
    if (!q.items.length) return send(res, 400, {error: 'Please choose at least one item.'});
    if (!/^\d{4}-\d{2}-\d{2}$/.test(q.date) || q.date < yesterday) return send(res, 400, {error: 'Please pick a valid event date.'});
    const all = loadQuotes(); all.push({ id: now, received: new Date(now).toISOString(), ...q, status: 'New', internalNote: '' });
    saveQuotes(all); saveXlsx(all);
    // confirmation email, in the background. Max 3 per address per day so the form can't be used to spam someone.
    if (!allow('e:' + q.email.toLowerCase(), 3, 86400000)) setEmailStatus(now, 'skipped: too many emails to this address');
    else sendConfirmation(q).then(() => setEmailStatus(now, 'sent'))
      .catch(e => { console.warn('Confirmation email NOT sent:', e.message); setEmailStatus(now, 'failed: ' + String(e.message).slice(0, 160)); });
    return send(res, 200, {ok: true});
  }

  // ---- admin login (cookie session; 5 wrong tries = 15 minute lock) ----
  if (post && (p === '/api/login' || p === '/api/dash-login')) {      // dash-login = the key box on dashboard.html
    let f = loginFails.get(ip);
    if (f && f.until && f.until <= now) { loginFails.delete(ip); f = null; }
    if (f && f.until > now) return send(res, 429, {error: 'Too many attempts. Try again in 15 minutes.'});
    const b = await body(); if (!b) return send(res, 400, {error: 'Invalid request.'});
    if (keyOk(b.key ?? '')) {
      loginFails.delete(ip);
      const dash = p === '/api/dash-login', tok = newToken(dash ? 'dash' : 'admin', SESSION_MS);
      if (p === '/api/dash-login') { dashSessions.set(tok, now + DASH_MS); res.setHeader('Set-Cookie', dashCookie(tok, secure)); }
      else { sessions.set(tok, now + SESSION_MS); res.setHeader('Set-Cookie', sessionCookie(tok, secure, SESSION_MS / 1000)); }
      return send(res, 200, {ok: true});
    }
    const n = ((f && f.n) || 0) + 1; loginFails.set(ip, { n, until: n >= 5 ? now + 900000 : 0, last: now });
    console.warn('Failed admin login from', ip, '(' + n + ')');
    return send(res, 401, {error: 'Wrong key.'});
  }
  if (post && p === '/api/logout') {
    const ck = parseCookies(req.headers.cookie); if (ck.lt_session) sessions.delete(ck.lt_session); if (ck.lt_dash) dashSessions.delete(ck.lt_dash);
    res.setHeader('Set-Cookie', [sessionCookie('', secure, 0), dashCookie('', secure, true)]); return send(res, 200, {ok: true});
  }
  if (post && p === '/api/dash-logout') {
    const t = parseCookies(req.headers.cookie).lt_dash; if (t) dashSessions.delete(t);
    res.setHeader('Set-Cookie', dashCookie('', secure, true)); return send(res, 200, {ok: true});
  }
  if (get && p === '/api/dash-session') return send(res, 200, {ok: isDashOk(req)});
  if (get && p === '/api/session') return send(res, 200, {ok: isAdmin(req)});

  // ---- everything below is admin only ----
  if (p.startsWith('/api/admin/') || ['/api/quotes', '/api/quotes/update', '/api/resend', '/api/export.xlsx'].includes(p)) {
    if (!isAdmin(req)) return send(res, 401, {error: 'Unauthorized'});
    // ---- inventory ----
    if (get && p === '/api/admin/products') return send(res, 200, loadProducts().map(x => ({ ...x, status: stateOf(x) })));
    if (get && p === '/api/admin/products/archived') return send(res, 200, store.loadArchived());
    // ---- database & backups ----
    if (get && p === '/api/admin/db-status') return send(res, 200, store.status());
    if (post && p === '/api/admin/backup') {
      try { const name = store.backupNow(); return send(res, 200, {ok: true, name, ...store.status()}); }
      catch (e) { return send(res, 500, {error: 'Backup failed: ' + e.message}); }
    }
    if (get && p === '/api/admin/backup.db') {                              // download a fresh copy of the whole database
      if (store.mode !== 'sqlite') return send(res, 400, {error: 'Database download needs the SQLite database (Node 22.5 or newer).'});
      try {
        const file = store.backupPath(store.backupNow());
        res.writeHead(200, {'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${path.basename(file)}"`, 'Content-Length': fs.statSync(file).size});
        return fs.createReadStream(file).pipe(res);
      } catch (e) { return send(res, 500, {error: 'Backup failed: ' + e.message}); }
    }
    if (get && p === '/api/admin/stock-alerts') return send(res, 200, loadProducts().filter(x => stateOf(x) !== 'ok').map(x => ({ name: x.name, stock: x.stock, state: stateOf(x) })));
    if (post && p === '/api/admin/upload-image') {                         // only real PNG/JPEG files are accepted (checked by their first bytes)
      const b = await body(3000000); if (!b) return send(res, 400, {error: 'Image too large (max 2 MB).'});
      const buf = Buffer.from(String(b.data || '').replace(/^data:[^,]*,/, ''), 'base64');
      const png = buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]));
      const jpg = buf.length > 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;
      if (buf.length > 2000000 || !(png || jpg)) return send(res, 400, {error: 'Please upload a PNG or JPG image under 2 MB.'});
      fs.mkdirSync(UPLOADS, {recursive: true});
      const name = crypto.randomBytes(8).toString('hex') + (png ? '.png' : '.jpg');
      fs.writeFileSync(path.join(UPLOADS, name), buf);
      return send(res, 200, {image: 'img/uploads/' + name});
    }
    if (post && p === '/api/admin/products/save') {
      const b = await body(); if (!b) return send(res, 400, {error: 'Invalid request.'});
      const name = oneLine(b.name, 80), priceTxt = String(b.price ?? '').trim(), price = Math.round(Number(priceTxt) * 100) / 100;
      const stock = toInt(b.stock), threshold = toInt(b.threshold);
      if (!name) return send(res, 400, {error: 'Please enter a product name.'});
      if (!priceTxt || !(price >= 0 && price <= 100000)) return send(res, 400, {error: 'Please enter a valid price.'});
      if (Number.isNaN(stock)) return send(res, 400, {error: 'Stock must be a whole number (0 or more).'});
      if (Number.isNaN(threshold)) return send(res, 400, {error: 'The alert level must be a whole number (0 or more).'});
      const image = b.image ? String(b.image) : 'img/placeholder.svg';
      if (!imageOk(image)) return send(res, 400, {error: 'Please choose a valid image (PNG or JPG).'});
      const list = loadProducts(), id = b.id ? String(b.id) : null, cur = id && list.find(x => x.id === id);
      if (id && !cur) return send(res, 404, {error: 'Product not found.'});
      if (list.some(x => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) return send(res, 409, {error: 'A product with this name already exists.'});
      const fields = { name, price, description: clean(b.description, 300), stock, threshold, image, blend: b.blend === true };
      let prod;
      if (cur) {
        if (cur.name !== name) {                                            // keep old leads (and the Excel dataset) in step with the new name
          const all = loadQuotes(), ren = n => n === cur.name ? name : n;
          all.forEach(q => { q.items = (q.items || []).map(ren); if (q.heldItems) q.heldItems = q.heldItems.map(ren); });
          saveQuotes(all); saveXlsx(all);
        }
        Object.assign(cur, fields); prod = cur; notifyIfWorse(prod);
      } else { prod = { id: 'p_' + crypto.randomBytes(4).toString('hex'), ...fields }; prod.alerted = stateOf(prod); list.push(prod); }
      saveProducts(list);
      return send(res, 200, {ok: true, id: prod.id, status: stateOf(prod)});
    }
    if (post && p === '/api/admin/products/delete') {
      const b = await body(); if (!b) return send(res, 400, {error: 'Invalid request.'});
      const list = loadProducts(), gone = list.find(x => x.id === String(b.id));
      if (!gone) return send(res, 404, {error: 'Product not found.'});
      store.archiveProduct(gone);                                            // kept forever, image included
      saveProducts(list.filter(x => x !== gone));
      return send(res, 200, {ok: true});
    }
    if (post && p === '/api/admin/products/purge') {                         // PERMANENT: removes archived products for good (one by id, or all)
      const b = await body(); if (!b) return send(res, 400, {error: 'Invalid request.'});
      const all = store.loadArchived(), gone = b.all === true ? all : all.filter(x => String(x.id) === String(b.id));
      if (!gone.length) return send(res, 404, {error: 'Archived product not found.'});
      gone.forEach(x => store.removeArchived(x.id));
      const used = new Set([...loadProducts(), ...store.loadArchived()].map(x => x.image));           // delete an uploaded photo only if nothing else uses it
      gone.forEach(x => { if (String(x.image).startsWith('img/uploads/') && !used.has(x.image)) { try { fs.unlinkSync(path.join(PUBLIC, x.image)); } catch {} } });
      return send(res, 200, {ok: true, count: gone.length});
    }
    if (post && p === '/api/admin/products/restore') {                      // bring an archived product back exactly as it was (price, stock, alert level, photo...)
      const b = await body(); if (!b) return send(res, 400, {error: 'Invalid request.'});
      const old = store.loadArchived().find(x => String(x.id) === String(b.id));
      if (!old) return send(res, 404, {error: 'Archived product not found.'});
      const list = loadProducts();
      if (list.some(x => x.id === String(old.id))) return send(res, 409, {error: 'This product is already in your inventory.'});
      if (list.some(x => x.name.toLowerCase() === String(old.name).toLowerCase())) return send(res, 409, {error: `A product named "${old.name}" already exists. Rename or delete it first, then restore this one.`});
      const prod = normalizeProduct({ ...old, image: imageOk(old.image) ? old.image : 'img/placeholder.svg' });
      prod.alerted = stateOf(prod);                                         // no stock-alert email for a product that was already low or out when it was archived
      list.push(prod); saveProducts(list);                                  // saved first, so the product can never be lost half-way
      store.removeArchived(old.id);
      return send(res, 200, {ok: true, id: prod.id, name: prod.name, stock: prod.stock, status: stateOf(prod)});
    }
    if (get && p === '/api/quotes') return send(res, 200, loadQuotes());
    if (get && p === '/api/export.xlsx') {
      res.writeHead(200, {'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="lumiere-orders.xlsx"'});
      return res.end(buildXlsx(loadQuotes()));
    }
    if (post && p === '/api/quotes/update') {
      const b = await body(); if (!b) return send(res, 400, {error: 'Invalid request.'});
      const all = loadQuotes(), q = all.find(x => x.id === Number(b.id));
      if (!q) return send(res, 404, {error: 'Lead not found'});
      let warnings = [];
      if (b.status !== undefined) { if (!STATUSES.includes(b.status)) return send(res, 400, {error: 'Bad status'}); q.status = b.status; warnings = adjustStock(q); }
      if (b.note !== undefined) q.internalNote = clean(b.note, 500);
      saveQuotes(all); saveXlsx(all); return send(res, 200, {ok: true, warnings});
    }
    if (post && p === '/api/resend') {
      const b = await body(); if (!b) return send(res, 400, {error: 'Invalid request.'});
      const q = loadQuotes().find(x => x.id === Number(b.id));
      if (!q) return send(res, 404, {error: 'Lead not found'});
      try { await sendConfirmation(q); setEmailStatus(q.id, 'sent'); return send(res, 200, {ok: true}); }
      catch (e) { setEmailStatus(q.id, 'failed: ' + String(e.message).slice(0, 160)); return send(res, 500, {error: e.message}); }
    }
  }
  return send(res, 404, {error: 'Not found'});
}

// ---------------- start ----------------
const handler = (req, res) => handle(req, res).catch(e => {
  console.error('Request error:', e && e.message);
  if (!res.headersSent) send(res, 500, {error: 'Server error'}); else res.end();
});
const server = USE_TLS ? https.createServer({ key: fs.readFileSync(KEY_PEM), cert: fs.readFileSync(CERT_PEM), minVersion: 'TLSv1.2' }, handler) : http.createServer(handler);
server.requestTimeout = 20000; server.headersTimeout = 10000; server.keepAliveTimeout = 5000;   // slow-connection (slowloris) protection
server.on('upgrade', onUpgrade);
['SIGINT', 'SIGTERM'].forEach(sig => process.on(sig, () => process.exit()));
process.on('exit', () => { try { store.close(); } catch {} });                // final backup + clean close of the database
process.on('unhandledRejection', e => console.error('Unhandled:', e && e.message));
process.on('uncaughtException', e => console.error('Uncaught:', e && e.message));

server.listen(PORT, HOST, () => {
  const proto = USE_TLS ? 'https' : 'http', shown = HOST === '127.0.0.1' ? 'localhost' : HOST;
  console.log(`Lumière Table running at ${proto}://${shown}:${PORT}`);
  console.log(`Admin dashboard:      ${proto}://${shown}:${PORT}/admin.html`);
  if (NEW_KEY) console.log('Admin key:            ' + NEW_KEY + '   SAVE IT NOW. It will not be shown again.');
  if (KEY_REC.n < 24) console.log('WARNING: your admin key is short. Delete data/admin-key.jws and restart to get a stronger one.');
  if (!USE_TLS && !FORCE_HTTPS) console.log('NOTE: running over plain HTTP. Fine on your own computer; for a live website use HTTPS (run: npm run make-cert, or host behind HTTPS).');
  console.log('Database:            ' + store.describe());
  store.notes.forEach(n => console.log('  Database note: ' + n));
  console.log('Shopping assistant:   ' + shopper.modeText());
  shopper.selfTest().catch(() => {});                                     // prints the real reason in this window if the AI cannot be reached
  checkEmail().then(r => console.log('Confirmation emails:  ' + (r.ok ? 'OK - ' : 'NOT WORKING - ') + r.msg));
  startDashboard();
});
if (USE_TLS && process.env.HTTP_REDIRECT_PORT)                              // optional: send plain-http visitors to https
  http.createServer((q, r) => { const h = String(q.headers.host || '').replace(/:\d+$/, ''); if (!/^[A-Za-z0-9.\-]+$/.test(h)) { r.writeHead(400); return r.end(); } r.writeHead(301, {Location: `https://${h}:${PORT}${q.url}`}); r.end(); }).listen(Number(process.env.HTTP_REDIRECT_PORT), HOST);

// ---- start the Streamlit dashboard alongside the website (set DASHBOARD=off to skip) ----
function freePort(start) {                                                    // first free port from `start` upwards
  return new Promise(resolve => {
    let p = start;
    const attempt = () => {
      const t = net.createServer();
      t.once('error', () => { if (++p > start + 20) resolve(null); else attempt(); });
      t.once('listening', () => t.close(() => resolve(p)));
      t.listen(p, '127.0.0.1');
    };
    attempt();
  });
}
function startDashboard() {
  if (process.env.DASHBOARD === 'off') return;
  const py = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  // 1) can this Python actually import everything the dashboard needs?
  execFile(py, ['-c', 'import streamlit, pandas, plotly, openpyxl'], { timeout: 90000 }, async (err, _out, stderr) => {
    if (err) {
      if (err.code === 'ENOENT') console.log(`Dashboard not started: "${py}" was not found. Install Python (tick "Add to PATH"), or set PYTHON in .env to its location.`);
      else console.log('Dashboard not started. Python says: ' + String(stderr || err.message).trim().split(/\r?\n/).pop() +
                       `\n  Fix: run   ${py} -m pip install -r requirements.txt   (this exact Python is the one that runs the dashboard)`);
      return;
    }
    // 2) find a free port (8501 is often still held by an older dashboard)
    const want = DASH_PORT, port = await freePort(want);
    if (!port) return console.log(`Dashboard not started: no free port between ${want} and ${want + 20}.`);
    if (port !== want) console.log(`Dashboard: port ${want} is busy (probably an older dashboard still running), using ${port} instead.`);
    DASH_PORT = port;
    const child = spawn(py, ['-m', 'streamlit', 'run', 'dashboard/app.py', '--server.port', String(port), '--server.address', '127.0.0.1', '--server.baseUrlPath', 'dash'],
      { cwd: __dirname, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, LUMIERE_PROXY_TOKEN: PROXY_TOKEN } });   // Streamlit only trusts requests that carry this secret (they come through this server, after the key was checked)
    child.on('error', e => console.log('Dashboard could not start: ' + e.message));
    child.on('exit', code => { if (code) console.log(`Dashboard stopped (exit code ${code}). Read the message just above this line for the reason.`); });
    const stop = () => { try { child.kill(); } catch {} };
    process.on('exit', stop);
    ['SIGINT', 'SIGTERM'].forEach(sig => process.on(sig, () => { stop(); process.exit(); }));
  });
}
