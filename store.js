'use strict';
// Storage layer: SQLite database (data/lumiere.db) + automatic verified backups.
// Needs Node 22.5+ (built in, nothing to install). On older Node it falls back to the JSON files and still backs them up.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const jws = require('./jws');
const digest = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
let DatabaseSync = null;
{ const w = process.emitWarning; process.emitWarning = () => {};            // hide Node's "experimental" notice
  try { ({ DatabaseSync } = require('node:sqlite')); } catch {} finally { process.emitWarning = w; } }

const hooks = { onBackup: null };                                            // optional: called with each new verified backup file (start.js uses it for the GitHub copy)
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
const lit = s => "'" + String(s).replace(/'/g, "''") + "'";
const j = (f, d) => { try { return JSON.parse(f); } catch { return d; } };

function paths(root) {
  const data = path.join(root, 'data');
  return { data, db: path.join(data, 'lumiere.db'), backups: process.env.BACKUP_DIR ? path.resolve(root, process.env.BACKUP_DIR) : path.join(data, 'backups') };
}

function integrityOk(file) {                                                   // true if the file is a healthy database
  let t; try { t = new DatabaseSync(file, { readOnly: true }); return Object.values(t.prepare('PRAGMA integrity_check').get())[0] === 'ok'; }
  catch { return false; } finally { try { t && t.close(); } catch {} }
}
function listBackups(P) {
  try {
    return fs.readdirSync(P.backups).filter(n => /^lumiere-[\w-]+(\.db)?$/.test(n)).map(n => { const s = fs.statSync(path.join(P.backups, n)); return { name: n, size: s.isDirectory() ? 0 : s.size, time: s.mtimeMs }; })
      .sort((a, b) => b.name.localeCompare(a.name));
  } catch { return []; }
}
function prune(P, keep) {
  for (const b of listBackups(P).slice(keep)) { try { fs.rmSync(path.join(P.backups, b.name), { recursive: true, force: true }); } catch {} }
}
const uniqueName = (dir, base, ext) => { let n = base + ext, i = 1; while (fs.existsSync(path.join(dir, n))) n = `${base}-${i++}${ext}`; return n; };

// ============================ SQLite ============================
function sqliteStore(P, o) {
  let db, dirty = false, timer = null, lastBackup = null;
  const notes = o.notes;
  const openDb = file => {
    const d = new DatabaseSync(file);
    try { d.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
      if (Object.values(d.prepare('PRAGMA integrity_check').get())[0] !== 'ok') throw new Error('integrity check failed'); }
    catch (e) { try { d.close(); } catch {} throw e; }
    return d;
  };
  function recover() {                                                         // damaged file: set it aside, restore the newest healthy backup
    const tag = stamp();
    [P.db, P.db + '-wal', P.db + '-shm'].forEach(f => { if (fs.existsSync(f)) { try { fs.renameSync(f, f + '.damaged-' + tag); } catch {} } });
    for (const b of listBackups(P).filter(x => x.name.endsWith('.db'))) {
      const src = path.join(P.backups, b.name);
      if (integrityOk(src)) { fs.copyFileSync(src, P.db); notes.push(`The database file was damaged. It was set aside (lumiere.db.damaged-${tag}) and restored from backup ${b.name}.`); return; }
    }
    notes.push(`The database file was damaged and no healthy backup exists. A new empty database was started (the damaged file was kept as lumiere.db.damaged-${tag}).`);
  }
  fs.mkdirSync(P.data, { recursive: true });
  try { db = openDb(P.db); } catch { recover(); db = openDb(P.db); }

  db.exec(`
    CREATE TABLE IF NOT EXISTS quotes(
      id INTEGER PRIMARY KEY, received TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, age INTEGER, type TEXT, event_date TEXT,
      message TEXT NOT NULL DEFAULT '', items TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'New', internal_note TEXT NOT NULL DEFAULT '',
      email_status TEXT, stock_held INTEGER NOT NULL DEFAULT 0, held_items TEXT NOT NULL DEFAULT '[]');
    CREATE INDEX IF NOT EXISTS idx_quotes_email ON quotes(email COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS idx_quotes_status ON quotes(status);
    CREATE TABLE IF NOT EXISTS products(
      id TEXT PRIMARY KEY, position INTEGER NOT NULL, name TEXT NOT NULL UNIQUE COLLATE NOCASE, price REAL NOT NULL, description TEXT NOT NULL DEFAULT '',
      stock INTEGER NOT NULL, threshold INTEGER NOT NULL, image TEXT, blend INTEGER NOT NULL DEFAULT 1, alerted TEXT);
    CREATE TABLE IF NOT EXISTS archived_products(id TEXT PRIMARY KEY, name TEXT NOT NULL, price REAL, stock INTEGER, threshold INTEGER, archived_at TEXT NOT NULL, jws TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS signatures(kind TEXT, id TEXT, jws TEXT NOT NULL, PRIMARY KEY(kind, id));
    CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);`);

  const tx = fn => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; } };

  // ---- quotes ----
  const toRow = q => [Number(q.id), String(q.received || ''), String(q.name || ''), String(q.email || ''), q.age == null ? null : Number(q.age), q.type ?? null, q.date ?? null,
    String(q.message ?? ''), JSON.stringify(q.items || []), q.status || 'New', String(q.internalNote || ''), q.emailStatus || null, q.stockHeld ? 1 : 0, JSON.stringify(q.heldItems || [])];
  const fromRow = r => ({ id: r.id, received: r.received, name: r.name, email: r.email, age: r.age, type: r.type, date: r.event_date, message: r.message, items: j(r.items, []),
    status: r.status, internalNote: r.internal_note, ...(r.email_status ? { emailStatus: r.email_status } : {}), stockHeld: !!r.stock_held, heldItems: j(r.held_items, []) });
  const cache = new Map();                                                     // id -> serialized row, so only changed leads are written
  const upsertQ = db.prepare(`INSERT INTO quotes(id,received,name,email,age,type,event_date,message,items,status,internal_note,email_status,stock_held,held_items)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET received=excluded.received,name=excluded.name,email=excluded.email,age=excluded.age,type=excluded.type,
    event_date=excluded.event_date,message=excluded.message,items=excluded.items,status=excluded.status,internal_note=excluded.internal_note,email_status=excluded.email_status,
    stock_held=excluded.stock_held,held_items=excluded.held_items`);
  const delQ = db.prepare('DELETE FROM quotes WHERE id=?');
  const loadQuotes = () => db.prepare('SELECT * FROM quotes ORDER BY id').all().map(fromRow);
  loadQuotes().forEach(q => cache.set(q.id, JSON.stringify(toRow(q))));
  function saveQuotes(all) {
    const ids = new Set(all.map(q => Number(q.id))), del = [...cache.keys()].filter(id => !ids.has(id)), ups = [];
    for (const q of all) { const r = toRow(q), s = JSON.stringify(r); if (cache.get(r[0]) !== s) ups.push([r, s]); }
    if (!del.length && !ups.length) return;
    tx(() => { del.forEach(id => delQ.run(id)); ups.forEach(([r]) => { upsertQ.run(...r); seal('quote', r[0]); }); });
    del.forEach(id => cache.delete(id)); ups.forEach(([r, s]) => cache.set(r[0], s));
    changed();
  }

  // ---- products ----
  const loadProducts = () => db.prepare('SELECT * FROM products ORDER BY position, rowid').all().map(r => ({ id: r.id, name: r.name, price: r.price, description: r.description, stock: r.stock, threshold: r.threshold, image: r.image, blend: !!r.blend, alerted: r.alerted }));
  const upsertP = db.prepare(`INSERT INTO products(id,position,name,price,description,stock,threshold,image,blend,alerted) VALUES(?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET position=excluded.position,name=excluded.name,price=excluded.price,description=excluded.description,stock=excluded.stock,threshold=excluded.threshold,image=excluded.image,blend=excluded.blend,alerted=excluded.alerted`);
  function saveProducts(list) {
    tx(() => {
      const keep = new Set(list.map(p => String(p.id)));
      db.prepare('SELECT id FROM products').all().forEach(r => { if (!keep.has(r.id)) db.prepare('DELETE FROM products WHERE id=?').run(r.id); });
      list.forEach((p, i) => upsertP.run(String(p.id), i, String(p.name), Number(p.price) || 0, String(p.description || ''), Math.trunc(p.stock) || 0, Math.trunc(p.threshold) || 0, p.image || null, p.blend === false ? 0 : 1, p.alerted || null));
      list.forEach(p => seal('product', String(p.id)));
    });
    changed();
  }

  // ---- signatures: each lead and product row is sealed with a JWS, so edits made outside the app are noticed ----
  function seal(kind, id) {
    const row = db.prepare(`SELECT * FROM ${kind === 'quote' ? 'quotes' : 'products'} WHERE id=?`).get(id);
    db.prepare('INSERT OR REPLACE INTO signatures(kind,id,jws) VALUES(?,?,?)').run(kind, String(id), jws.sign({ kind, id: String(id), sha256: digest(row) }));
  }
  function checkSeals() {
    const first = !db.prepare("SELECT value FROM meta WHERE key='sealed'").get();
    for (const [kind, table] of [['quote', 'quotes'], ['product', 'products']]) for (const row of db.prepare(`SELECT * FROM ${table}`).all()) {
      if (first) { seal(kind, row.id); continue; }
      const s = db.prepare('SELECT jws FROM signatures WHERE kind=? AND id=?').get(kind, String(row.id));
      if (jws.verify(s && s.jws)?.sha256 !== digest(row)) notes.push(`WARNING: ${kind} ${row.id} was changed outside the app (signature does not match).`);
    }
    db.prepare("INSERT OR REPLACE INTO meta(key,value) VALUES('sealed','1')").run();
  }

  // ---- archived (deleted) products ----
  function archiveProduct(p) {
    const at = new Date().toISOString();
    db.prepare('INSERT OR REPLACE INTO archived_products(id,name,price,stock,threshold,archived_at,jws) VALUES(?,?,?,?,?,?,?)')
      .run(p.id, p.name, p.price, p.stock, p.threshold, at, jws.sign({ ...p, archivedAt: at }));
    changed();
  }
  const loadArchived = () => db.prepare('SELECT jws FROM archived_products ORDER BY archived_at DESC').all().map(r => jws.verify(r.jws)).filter(Boolean);
  function removeArchived(id) { db.prepare('DELETE FROM archived_products WHERE id=?').run(String(id)); changed(); }   // used when a product is restored

  // ---- one-time import of the older JSON files ----
  if (!db.prepare('SELECT value FROM meta WHERE key=?').get('imported_json')) {
    const qf = path.join(P.data, 'quotes.json'), pf = path.join(P.data, 'products.json');
    try {
      if (!db.prepare('SELECT COUNT(*) c FROM products').get().c && fs.existsSync(pf)) {
        const list = j(fs.readFileSync(pf, 'utf8'), []).filter(p => p && p.id && p.name);
        const seen = new Set(); const clean = list.filter(p => { const k = String(p.name).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
          .map(p => ({ ...p, price: typeof p.price === 'number' ? p.price : parseFloat(String(p.price || '').replace(/[^0-9.]/g, '')) || 0,
            stock: Number.isInteger(p.stock) ? p.stock : 20, threshold: Number.isInteger(p.threshold) ? p.threshold : 5 }));
        if (clean.length) { saveProducts(clean); notes.push(`Imported ${clean.length} products from products.json into the database.`); }
      }
      if (!db.prepare('SELECT COUNT(*) c FROM quotes').get().c && fs.existsSync(qf)) {
        const list = j(fs.readFileSync(qf, 'utf8'), []).filter(q => q && q.id);
        if (list.length) { saveQuotes(list); notes.push(`Imported ${list.length} leads from quotes.json into the database (the old file was left untouched).`); }
      }
    } catch (e) { notes.push('Could not import the older JSON files: ' + e.message); }
    db.prepare('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)').run('imported_json', '1');
  }

  checkSeals();

  // ---- backups ----
  function backupNow() {
    fs.mkdirSync(P.backups, { recursive: true, mode: 0o700 });
    const file = path.join(P.backups, uniqueName(P.backups, 'lumiere-' + stamp(), '.db'));
    db.exec(`VACUUM INTO ${lit(file)}`);                                        // a consistent copy, safe while the site is running
    try { fs.chmodSync(file, 0o600); } catch {}
    if (!integrityOk(file)) { try { fs.unlinkSync(file); } catch {} throw new Error('the new backup failed its integrity check'); }   // an unchecked backup is not a backup
    dirty = false; lastBackup = { name: path.basename(file), time: Date.now() }; prune(P, o.keep);
    if (hooks.onBackup) { try { hooks.onBackup(file); } catch (e) { console.warn('Backup hook failed:', e.message); } }
    return lastBackup.name;
  }
  function changed() {                                                          // back up shortly after any change (one backup for a burst of changes)
    dirty = true; if (timer || o.delay < 0) return;
    timer = setTimeout(() => { timer = null; try { backupNow(); } catch (e) { console.warn('Automatic backup FAILED:', e.message); } }, o.delay); timer.unref();
  }
  const newest = listBackups(P)[0]; if (newest) lastBackup = { name: newest.name, time: newest.time };
  if (!lastBackup || Date.now() - lastBackup.time > 3600000) { try { backupNow(); } catch (e) { notes.push('Startup backup FAILED: ' + e.message); } }

  return {
    mode: 'sqlite', notes, archiveProduct, loadArchived, removeArchived, loadQuotes, saveQuotes, loadProducts, saveProducts, backupNow,
    close() { if (timer) clearTimeout(timer); if (dirty) { try { backupNow(); } catch {} } try { db.close(); } catch {} },
    describe: () => `SQLite (data/lumiere.db). Backups: ${P.backups}`,
    status: () => ({ mode: 'sqlite', backupDir: P.backups, lastBackup: lastBackup && lastBackup.time, backups: listBackups(P).slice(0, 10), leads: cache.size }),
    backupPath: name => /^lumiere-[\w-]+\.db$/.test(name) ? path.join(P.backups, name) : null,
  };
}

// ============================ JSON fallback ============================
function jsonStore(P, o) {
  const qf = path.join(P.data, 'quotes.json'), pf = path.join(P.data, 'products.json');
  let dirty = false, timer = null, lastBackup = null;
  const af = path.join(P.data, 'archived.json');
  const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return []; } };
  const write = (f, v) => { const t = f + '.' + process.pid + '.tmp'; fs.writeFileSync(t, JSON.stringify(v, null, 2), { mode: 0o600 }); fs.renameSync(t, f); };
  function backupNow() {
    const dir = path.join(P.backups, uniqueName(P.backups, 'lumiere-' + stamp(), '')); fs.mkdirSync(dir, { recursive: true });
    [qf, pf, af].forEach(f => { if (fs.existsSync(f)) fs.copyFileSync(f, path.join(dir, path.basename(f))); });
    dirty = false; lastBackup = { name: path.basename(dir), time: Date.now() }; prune(P, o.keep); return lastBackup.name;
  }
  function changed() { dirty = true; if (timer || o.delay < 0) return; timer = setTimeout(() => { timer = null; try { backupNow(); } catch {} }, o.delay); timer.unref(); }
  const newest = listBackups(P)[0]; if (newest) lastBackup = { name: newest.name, time: newest.time };
  if (!lastBackup || Date.now() - lastBackup.time > 3600000) { try { backupNow(); } catch {} }
  return { mode: 'json', notes: o.notes, backupNow,
    archiveProduct: p => { write(af, [jws.sign({ ...p, archivedAt: new Date().toISOString() }), ...read(af)]); changed(); },
    loadArchived: () => read(af).map(jws.verify).filter(Boolean),
    removeArchived: id => { write(af, read(af).filter(t => { const o = jws.verify(t); return !(o && String(o.id) === String(id)); })); changed(); },
    loadQuotes: () => read(qf), saveQuotes: a => { write(qf, a); changed(); }, loadProducts: () => read(pf), saveProducts: l => { write(pf, l); changed(); },
    close() { if (timer) clearTimeout(timer); if (dirty) { try { backupNow(); } catch {} } },
    describe: () => `JSON files (data/quotes.json, data/products.json). Backups: ${P.backups}`,
    status: () => ({ mode: 'json', backupDir: P.backups, lastBackup: lastBackup && lastBackup.time, backups: listBackups(P).slice(0, 10), leads: read(qf).length }),
    backupPath: () => null };
}

function open(o = {}) {
  const P = paths(o.root || __dirname), notes = [], opts = { keep: Number(o.keep) || 60, delay: o.delay ?? 30000, notes };
  fs.mkdirSync(P.data, { recursive: true });
  const forced = process.env.LUMIERE_STORE === 'json';
  if (!DatabaseSync && !forced) notes.push('Your Node.js is too old for the database (it needs 22.5 or newer). Using the JSON files for now. Install the current LTS from nodejs.org to switch to the database.');
  return (DatabaseSync && !forced) ? sqliteStore(P, opts) : jsonStore(P, opts);
}

// restore a backup into place (the server must be stopped). which = 'latest' or a backup file name.
function restore(root, which) {
  const P = paths(root), all = listBackups(P);
  if (!all.length) throw new Error('No backups found in ' + P.backups);
  const pick = (which === 'latest' || !which) ? all[0] : all.find(b => b.name === which);
  if (!pick) throw new Error('Backup not found: ' + which);
  const src = path.join(P.backups, pick.name);
  if (pick.name.endsWith('.db')) {
    if (!DatabaseSync) throw new Error('This Node.js has no database support');
    if (!integrityOk(src)) throw new Error(pick.name + ' failed its integrity check. Try an older backup.');
    const tag = stamp();
    if (fs.existsSync(P.db)) fs.copyFileSync(P.db, P.db + '.before-restore-' + tag);          // safety copy of what is being replaced
    [P.db + '-wal', P.db + '-shm'].forEach(f => { try { fs.unlinkSync(f); } catch {} });
    fs.copyFileSync(src, P.db);
  } else {                                                                                   // JSON backup folder
    for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(P.data, f));
  }
  return pick.name;
}
module.exports = { open, restore, listBackups: root => listBackups(paths(root)), paths, hooks, integrityOk: f => !!DatabaseSync && integrityOk(f) };
