'use strict';
// Start command for hosts whose disk is wiped on restart (Render free):   node start.js
//   1) brings back the database + uploaded photos from the private GitHub data repository (see cloudsync.js)
//   2) starts the normal server (server.js), and copies every later change back to GitHub
// On your own computer keep using:  npm start   (it runs server.js directly, exactly as before)
require('./env');
const cloud = require('./cloudsync'), store = require('./store');

(async () => {
  try { await cloud.restore(__dirname, store.integrityOk); }
  catch (e) {
    console.error('Could not bring back the data from GitHub: ' + e.message);
    console.error('The site was NOT started, so the saved copy is never replaced by an empty database. Fix the setting above and deploy again.');
    process.exit(1);
  }
  if (cloud.enabled()) store.hooks.onBackup = cloud.onBackup;
  require('./server');
})();
