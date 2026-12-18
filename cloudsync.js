'use strict';
// Keeps a copy of the database (data/lumiere.db) and of uploaded product photos in a PRIVATE GitHub repository,
// so a host whose disk is wiped on every restart (Render free) loses nothing.
//   - after every verified backup (see store.js), the new copy is uploaded (each upload is a commit = full history)
//   - when the site starts on an empty disk, start.js calls restore() to bring the last copy back
// Active ONLY when GITHUB_DATA_REPO and GITHUB_DATA_TOKEN are set. On your own computer it does nothing.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), https = require('https'), http = require('http');

const REPO = () => (process.env.GITHUB_DATA_REPO || '').trim();             // owner/name of the private data repository
const TOKEN = () => (process.env.GITHUB_DATA_TOKEN || '').trim();           // fine-grained token: this repository only, Contents read & write
const BRANCH = () => (process.env.GITHUB_DATA_BRANCH || 'main').trim();
const API = () => (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');   // only changed for tests
const enabled = () => !!(REPO() && TOKEN());
const DB_FILE = 'lumiere.db', PHOTO = /^[A-Za-z0-9._-]+\.(png|jpe?g)$/i;
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function call(method, apiPath, body, accept) {
  return new Promise((resolve, reject) => {
    const u = new URL(API() + apiPath), data = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = (u.protocol === 'http:' ? http : https).request(u, { method, timeout: 30000, headers: {
      Authorization: 'Bearer ' + TOKEN(), Accept: accept || 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'lumiere-table-backup',
      ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}) } }, res => {
      const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(chunks) }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout'))); req.on('error', reject); req.end(data || undefined);
  });
}
const json = r => { try { return JSON.parse(r.buf.toString('utf8')); } catch { return {}; } };
function fail(r, what) {                                                      // a clear reason, never the token itself
  const why = r.status === 401 ? 'the token is wrong or has expired'
    : r.status === 403 ? 'the token has no permission (it needs Contents: Read and write on this repository)'
    : r.status === 404 ? 'repository not found (check GITHUB_DATA_REPO and that the token can access it)'
    : (json(r).message || 'HTTP ' + r.status);
  const e = new Error(what + ': ' + why); e.status = r.status; return e;
}
const cpath = p => `/repos/${REPO()}/contents/${p.split('/').map(encodeURIComponent).join('/')}`;
const ref = () => '?ref=' + encodeURIComponent(BRANCH());

const shas = new Map();                                                      // repo path -> current blob sha (needed to replace a file)
async function getRaw(p) {                                                   // file bytes, or null if it is not in the repository
  const r = await call('GET', cpath(p) + ref(), null, 'application/vnd.github.raw+json');
  if (r.status === 404) return null;
  if (r.status !== 200) throw fail(r, 'download of ' + p);
  return r.buf;
}
async function getSha(p) {
  const r = await call('GET', cpath(p) + ref());
  if (r.status === 404) return null;
  if (r.status !== 200) throw fail(r, 'reading ' + p);
  return json(r).sha || null;
}
async function put(p, buf, message) {
  for (let i = 0; i < 2; i++) {
    if (!shas.has(p)) shas.set(p, await getSha(p));
    const sha = shas.get(p);
    const r = await call('PUT', cpath(p), { message, content: buf.toString('base64'), branch: BRANCH(), ...(sha ? { sha } : {}) });
    if (r.status === 200 || r.status === 201) { shas.set(p, (json(r).content || {}).sha || null); return; }
    if ((r.status === 409 || r.status === 422) && i === 0) { shas.delete(p); continue; }   // changed elsewhere: read it again and retry once
    throw fail(r, 'upload of ' + p);
  }
}
async function listPhotos() {                                                // names of the photos already saved in the repository
  const r = await call('GET', cpath('uploads') + ref());
  if (r.status === 404) return [];
  if (r.status !== 200) throw fail(r, 'listing photos');
  const list = Array.isArray(json(r)) ? json(r) : [];
  return list.filter(f => f.type === 'file' && PHOTO.test(f.name)).map(f => { shas.set('uploads/' + f.name, f.sha); return f.name; });
}
async function retry(fn, tries = 3) {                                        // network hiccups only; wrong token / missing repo fail at once
  for (let i = 1; ; i++) {
    try { return await fn(); }
    catch (e) { if (i >= tries || [401, 403, 404].includes(e.status)) throw e; await sleep(3000 * i); }
  }
}

let root = null, ready = false, lastHash = null, busy = false, pending = null;
const remotePhotos = new Set();
const uploadsDir = () => path.join(root, 'public', 'img', 'uploads');

// Called by start.js BEFORE the server starts. Throws if the saved copy cannot be brought back,
// so the site never starts with an empty database that would then overwrite the good copy.
async function restore(projectRoot, integrityOk) {
  root = projectRoot;
  if (!enabled()) { console.log('Cloud backup:         off (GITHUB_DATA_REPO / GITHUB_DATA_TOKEN not set)'); return 'off'; }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(REPO())) throw new Error('GITHUB_DATA_REPO must look like owner/name');
  await retry(async () => { const r = await call('GET', `/repos/${REPO()}`); if (r.status !== 200) throw fail(r, 'opening ' + REPO()); });

  const db = path.join(root, 'data', 'lumiere.db');
  if (fs.existsSync(db)) console.log('Cloud backup:         a database is already on this disk, keeping it');
  else {
    const buf = await retry(() => getRaw(DB_FILE));
    if (!buf) console.log('Cloud backup:         no saved copy yet in ' + REPO() + ', starting a new database');
    else {
      fs.mkdirSync(path.dirname(db), { recursive: true });
      const tmp = db + '.download';
      fs.writeFileSync(tmp, buf, { mode: 0o600 });
      if (!integrityOk(tmp)) { try { fs.unlinkSync(tmp); } catch {} throw new Error('the copy saved in GitHub failed its integrity check (restore an older version of lumiere.db in that repository)'); }
      fs.renameSync(tmp, db); lastHash = sha256(buf);
      console.log(`Cloud backup:         database restored from ${REPO()} (${Math.round(buf.length / 1024)} KB)`);
    }
  }
  let got = 0;
  for (const name of await retry(listPhotos)) {
    remotePhotos.add(name);
    const file = path.join(uploadsDir(), name);
    if (fs.existsSync(file)) continue;
    const buf = await retry(() => getRaw('uploads/' + name));
    if (buf) { fs.mkdirSync(uploadsDir(), { recursive: true }); fs.writeFileSync(file, buf); got++; }
  }
  if (got) console.log(`Cloud backup:         ${got} product photo(s) restored`);
  ready = true;
  console.log('Cloud backup:         on, every change is copied to ' + REPO());
  return 'on';
}

async function pushPhotos() {                                                // photos uploaded in the admin area that GitHub does not have yet
  let names = []; try { names = fs.readdirSync(uploadsDir()); } catch { return; }
  for (const name of names) {
    if (!PHOTO.test(name) || remotePhotos.has(name)) continue;
    await put('uploads/' + name, fs.readFileSync(path.join(uploadsDir(), name)), 'photo ' + name);
    remotePhotos.add(name);
  }
}
async function pump() {                                                      // one upload at a time; a burst of changes becomes one upload
  busy = true;
  while (pending) {
    const buf = pending; pending = null;
    try {
      const h = sha256(buf);
      if (h !== lastHash) { await put(DB_FILE, buf, 'backup ' + new Date().toISOString()); lastHash = h; }
      await pushPhotos();
    } catch (e) {
      console.warn('Cloud backup FAILED (will retry in 1 minute): ' + e.message);
      setTimeout(() => { if (!pending) { pending = buf; if (!busy) pump(); } }, 60000);
    }
  }
  busy = false;
}
function onBackup(file) {                                                    // store.js calls this after each verified backup
  if (!ready) return;
  try { pending = fs.readFileSync(file); } catch { return; }
  if (!busy) pump();
}

module.exports = { enabled, restore, onBackup };
