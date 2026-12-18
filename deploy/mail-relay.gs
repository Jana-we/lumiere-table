// Lumière Table: mail relay (Google Apps Script). Lets the online shop send email through the shop's Gmail over HTTPS,
// because the free Render plan blocks the normal Gmail (SMTP) connection.
// This file holds NO secret. The secret lives in the script's settings (Script Properties) and on Render.
//
// SET UP (signed in to the SHOP's Gmail account):
//  1. script.google.com > New project. Replace everything in Code.gs with this file. Save.
//  2. Project Settings (gear) > Script Properties > Add property:
//        RELAY_SECRET = the same long random text you put in MAIL_RELAY_SECRET on Render (at least 32 characters)
//  3. In the editor choose the function "authorize" and press Run once. Google asks for permission to send email
//     ("Google hasn't verified this app": it is your own script; click Advanced > Go to ... > Allow).
//  4. Deploy > New deployment > type "Web app".  Execute as: Me.  Who has access: Anyone.  Deploy.
//     Copy the Web app URL (ends with /exec) into MAIL_RELAY_URL on Render.
//  Changing this code later: Deploy > Manage deployments > pencil > Version: New version > Deploy (the URL stays the same).

var MAX_SUBJECT = 200, MAX_BODY = 50000;

function doPost(e) {
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var secret = PropertiesService.getScriptProperties().getProperty('RELAY_SECRET') || '';
    if (secret.length < 32) return reply({ ok: false, error: 'RELAY_SECRET is missing or shorter than 32 characters (Project Settings > Script Properties)' });
    if (!safeEqual(String(req.secret || ''), secret)) { Utilities.sleep(1000); return reply({ ok: false, error: 'wrong secret (MAIL_RELAY_SECRET must equal RELAY_SECRET)' }); }

    var owner = Session.getEffectiveUser().getEmail();
    if (req.action === 'ping') return reply({ ok: true, sender: owner, remaining: MailApp.getRemainingDailyQuota() });
    if (req.action !== 'send') return reply({ ok: false, error: 'unknown action' });

    var to = String(req.to || owner).trim();                               // no recipient = the shop's own Gmail (stock alerts)
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)) return reply({ ok: false, error: 'invalid recipient (one address only)' });
    var subject = String(req.subject || '').slice(0, MAX_SUBJECT), text = String(req.text || '').slice(0, MAX_BODY);
    if (!subject || !text) return reply({ ok: false, error: 'subject and text are required' });
    if (MailApp.getRemainingDailyQuota() < 1) return reply({ ok: false, error: 'the daily Gmail sending limit is reached, try again tomorrow' });

    var opts = { name: String(req.name || 'Lumière Table').slice(0, 80) };
    if (req.html) opts.htmlBody = String(req.html).slice(0, MAX_BODY);
    MailApp.sendEmail(to, subject, text, opts);
    return reply({ ok: true, remaining: MailApp.getRemainingDailyQuota() });
  } catch (err) {
    return reply({ ok: false, error: String((err && err.message) || err).slice(0, 300) });
  }
}

function doGet() { return reply({ ok: false, error: 'POST only' }); }

function reply(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function safeEqual(a, b) {                                                 // compares without leaking how many characters matched
  if (a.length !== b.length) return false;
  var d = 0; for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// Run once from the editor to grant the "send email" permission (step 3 above).
function authorize() {
  Logger.log('Sender: ' + Session.getEffectiveUser().getEmail() + '. Emails left today: ' + MailApp.getRemainingDailyQuota());
}
