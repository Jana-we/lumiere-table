// npm run make-cert  -> creates certs/key.pem + certs/cert.pem so the site runs on https://localhost:3000
const fs = require('fs');
(async () => {
  let selfsigned; try { selfsigned = require('selfsigned'); } catch { console.log('Run "npm install" first (use npm.cmd in PowerShell).'); process.exit(1); }
  const pems = await selfsigned.generate([{ name: 'commonName', value: 'localhost' }], {
    days: 365, keySize: 2048, algorithm: 'sha256',
    extensions: [{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }] }],
  });
  fs.mkdirSync('certs', { recursive: true });
  fs.writeFileSync('certs/key.pem', pems.private, { mode: 0o600 });
  fs.writeFileSync('certs/cert.pem', pems.cert);
  console.log('Done. Restart the server: it will now use https://localhost:3000');
  console.log('Your browser will warn that the certificate is self-made: click Advanced > Continue. (For no warning at all, use mkcert instead.)');
})();
