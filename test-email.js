// Usage:  node test-email.js your.own@email.com   -> checks the Gmail login and sends a sample confirmation
require('./env');
const { checkEmail, sendConfirmation } = require('./mailer');
(async () => {
  const to = process.argv[2];
  const r = await checkEmail();
  console.log(r.ok ? 'Gmail login OK: ' + r.msg : 'PROBLEM: ' + r.msg);
  if (!r.ok || !to) { if (r.ok) console.log('Add an address to send a test:  node test-email.js you@example.com'); return; }
  const d = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  try { await sendConfirmation({ name: 'Test Customer', email: to, type: 'Tea party', date: d, items: ['Sky Stoneware Mug'] }); console.log('Sent! Check the inbox (and the Spam folder) of ' + to); }
  catch (e) { console.log('PROBLEM: ' + e.message); }
})();
