// Sends the "order submitted" email and stock alerts.
//  - On your own computer: through Gmail SMTP (needs: npm install  +  .env with GMAIL_USER and the app password)
//  - Online (Render free blocks SMTP): through a Google Apps Script web app when MAIL_RELAY_URL is set (see deploy/mail-relay.gs)
let nodemailer = null;
try { nodemailer = require('nodemailer'); } catch {}

const user = () => (process.env.GMAIL_USER || '').trim();      // set in .env (locally) or in the hosting platform's settings
const pass = () => (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let tx = null;
const getTx = () => tx = tx || nodemailer.createTransport({ service: 'gmail', connectionTimeout: 15000, greetingTimeout: 15000, auth: { user: user(), pass: pass() } });
// ---- Google Apps Script relay (HTTPS, port 443) ----
const RELAY = () => (process.env.MAIL_RELAY_URL || '').trim();
const RELAY_SECRET = () => (process.env.MAIL_RELAY_SECRET || '').trim();
const viaRelay = () => !!RELAY();
function relayCall(payload) {                                   // POST to the web app; Google answers with a redirect to the result, which is followed
  const go = (url, method, body, hops) => new Promise((resolve, reject) => {
    let u; try { u = new URL(url); } catch { return reject(new Error('MAIL_RELAY_URL is not a valid address')); }
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && /^(127\.0\.0\.1|localhost)$/.test(u.hostname))) return reject(new Error('MAIL_RELAY_URL must start with https://'));
    const data = body ? Buffer.from(body) : null;
    const req = require(u.protocol === 'http:' ? 'http' : 'https').request(u, { method, timeout: 20000,
      headers: data ? { 'Content-Type': 'text/plain;charset=utf-8', 'Content-Length': data.length } : {} }, res => {
      const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 5) {
          const keep = res.statusCode === 307 || res.statusCode === 308;     // otherwise the next hop is a plain GET (the secret is not sent again)
          return go(new URL(res.headers.location, u).href, keep ? method : 'GET', keep ? body : null, hops + 1).then(resolve, reject);
        }
        resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout'))); req.on('error', reject); req.end(data || undefined);
  });
  return go(RELAY(), 'POST', JSON.stringify({ ...payload, secret: RELAY_SECRET() }), 0).then(r => {
    let o; try { o = JSON.parse(r.text); }
    catch { throw new Error(r.status === 200 ? 'the mail relay did not answer with JSON (is it deployed as a Web app with access "Anyone"?)' : 'the mail relay answered HTTP ' + r.status); }
    if (!o.ok) throw new Error('mail relay: ' + (o.error || 'unknown error'));
    return o;
  }, e => { throw new Error(/timeout|ENOTFOUND|ECONN|EAI_AGAIN|ETIMEDOUT|socket/i.test(e.message) ? 'Could not reach the mail relay (' + e.message + ')' : e.message); });
}

// one place that sends every email, whichever way is configured
async function deliver(m) {
  if (viaRelay()) {
    if (!RELAY_SECRET()) throw new Error('MAIL_RELAY_SECRET is not set');
    await relayCall({ action: 'send', name: 'Lumière Table', ...m });
    return;
  }
  if (!nodemailer) throw new Error('nodemailer is not installed (run: npm install)');
  if (!user()) throw new Error('GMAIL_USER is not set in the .env file');
  if (!pass()) throw new Error('GMAIL_APP_PASSWORD is not set in the .env file');
  try { await getTx().sendMail({ from: `"Lumière Table" <${user()}>`, ...m }); }
  catch (e) { tx = null; throw new Error(explain(e)); }
}

function explain(e) {
  const msg = String((e && e.message) || e);
  if (e && (e.code === 'EAUTH' || /535|Invalid login|Username and Password/i.test(msg)))
    return 'Gmail rejected the login. Use a Google APP PASSWORD (not the normal password) and make sure 2-Step Verification is on for ' + user();
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ESOCKET|ECONNECTION|EDNS/.test((e && e.code) + ' ' + msg))
    return 'Could not reach Gmail. Check the internet connection / firewall';
  return msg;
}
async function checkEmail() {
  if (viaRelay()) {
    if (!RELAY_SECRET()) return { ok: false, msg: 'MAIL_RELAY_SECRET is missing (it must match RELAY_SECRET in the Apps Script settings)' };
    try { const o = await relayCall({ action: 'ping' }); return { ok: true, msg: `ready, via Google Apps Script as ${o.sender}; ${o.remaining} emails left today` }; }
    catch (e) { return { ok: false, msg: e.message }; }
  }
  if (!nodemailer) return { ok: false, msg: 'nodemailer is not installed. Run: npm install   (in PowerShell: npm.cmd install)' };
  if (!user()) return { ok: false, msg: 'GMAIL_USER is missing. Add it to the .env file (or the hosting settings)' };
  if (!pass()) return { ok: false, msg: 'GMAIL_APP_PASSWORD is missing. Create the .env file (copy .env.example to .env and fill it in)' };
  try { const t = getTx(); if (t.verify) await t.verify(); return { ok: true, msg: 'ready, sending as ' + user() }; }
  catch (e) { tx = null; return { ok: false, msg: explain(e) }; }
}

async function sendConfirmation(q) {
  if (viaRelay() ? !RELAY_SECRET() : (!nodemailer || !user() || !pass())) return deliver({});   // same clear error as before, before any work

  const first = q.name.split(/\s+/)[0];
  const items = q.items.join(', ');
  const when = new Date(q.date + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

  const text = `Hi ${first},

Your order has been submitted successfully. Thank you for choosing Lumière Table!

Event: ${q.type}
Event date: ${when}
Items: ${items}

You should expect your order within 2-4 business days.

If you have any questions, just reply to this email.

With love,
Lumière Table`;

  const html = `<div style="background:#faf6ee;padding:32px 12px;font-family:Georgia,'Times New Roman',serif;color:#4a4a40">
<div style="max-width:520px;margin:auto;background:#ffffff;border:1px solid #d8d5cf;border-radius:16px;padding:32px;text-align:center">
<div style="font-size:30px;color:#C69A92;font-style:italic;margin-bottom:4px">Lumière Table</div>
<div style="color:#C3B499;letter-spacing:6px">&#10022; &#10022; &#10022;</div>
<h2 style="color:#737A6B;font-weight:normal;margin:18px 0 8px">Your order has been submitted successfully</h2>
<p style="font-size:16px;line-height:1.6;margin:0 0 20px">Hi ${h(first)}, thank you for choosing Lumière Table!</p>
<table style="margin:0 auto 20px;text-align:left;font-size:15px;line-height:1.7;border-collapse:collapse">
<tr><td style="color:#C69A92;padding-right:14px">Event</td><td>${h(q.type)}</td></tr>
<tr><td style="color:#C69A92;padding-right:14px">Event date</td><td>${h(when)}</td></tr>
<tr><td style="color:#C69A92;padding-right:14px;vertical-align:top">Items</td><td>${h(items)}</td></tr></table>
<p style="background:#faf6ee;border-radius:12px;padding:14px;font-size:16px;margin:0 0 20px">You should expect your order within <b>2&ndash;4 business days</b>.</p>
<p style="font-size:14px;color:#8a8a80;margin:0">Questions? Just reply to this email.</p></div></div>`;

  await deliver({ to: q.email, subject: 'Your Lumière Table order has been submitted ✦', text, html });
}
// plain notification to the shop owner (low stock etc.)
async function sendAlert(subject, text) {                      // with the relay and no ALERT_EMAIL, it goes to the shop's own Gmail
  await deliver({ to: (process.env.ALERT_EMAIL || user() || '').trim(), subject, text });
}
module.exports = { sendConfirmation, checkEmail, sendAlert };
