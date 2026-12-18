// Usage:   node restore.js              -> list backups
//          node restore.js latest       -> restore the newest backup
//          node restore.js <file name>  -> restore a specific backup
// STOP the server first (Ctrl+C), then start it again afterwards.
require('./env');
const s = require('./store'), arg = process.argv[2];
if (!arg) {
  const l = s.listBackups(__dirname);
  console.log(l.length ? 'Backups (newest first) in ' + s.paths(__dirname).backups + ':' : 'No backups yet in ' + s.paths(__dirname).backups);
  l.forEach(b => console.log('  ' + b.name + '   ' + new Date(b.time).toLocaleString() + (b.size ? '   ' + Math.round(b.size / 1024) + ' KB' : '')));
  console.log('\nTo restore:  node restore.js latest   (or give a file name)');
} else {
  try { console.log('Restored from ' + s.restore(__dirname, arg) + '. Now start the server again: node server.js'); }
  catch (e) { console.log('Could not restore: ' + e.message); process.exitCode = 1; }
}
