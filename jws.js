'use strict';
// Compact JWS (RFC 7515, HS256). A JWS is SIGNED, not encrypted: anyone can read it, nobody can change it unnoticed.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const DATA = path.join(__dirname, 'data'), FILE = path.join(DATA, 'jws-secret.key');
function secret() {
  if (process.env.JWS_SECRET) return process.env.JWS_SECRET;
  fs.mkdirSync(DATA, { recursive: true });
  try { fs.writeFileSync(FILE, crypto.randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  return fs.readFileSync(FILE, 'utf8').trim();
}
const b64 = v => Buffer.from(v).toString('base64url');
const mac = s => crypto.createHmac('sha256', secret()).update(s).digest('base64url');
const sign = obj => { const s = b64('{"alg":"HS256","typ":"JWT"}') + '.' + b64(JSON.stringify(obj)); return s + '.' + mac(s); };
function verify(token) {                                   // payload, or null if forged, altered or expired
  const [h, p, sig, extra] = String(token || '').split('.');
  if (!h || !p || !sig || extra !== undefined) return null;
  const good = Buffer.from(mac(h + '.' + p)), got = Buffer.from(sig);
  if (good.length !== got.length || !crypto.timingSafeEqual(good, got)) return null;
  try {
    if (JSON.parse(Buffer.from(h, 'base64url')).alg !== 'HS256') return null;
    const o = JSON.parse(Buffer.from(p, 'base64url'));
    return o.exp && o.exp * 1000 < Date.now() ? null : o;
  } catch { return null; }
}
module.exports = { sign, verify };
