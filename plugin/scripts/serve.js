#!/usr/bin/env node
'use strict';
// Shares your latest session with the iPhone app: serve.js [--pair] [--reset]
const { showPairing } = require('../lib/qr');
const { PORT, loadKey, hosts, pairingLink, createServer } = require('../lib/share');

const args = process.argv.slice(2);
if (args.some((a) => a !== '--pair' && a !== '--reset')) {
  console.error('Usage: serve.js [--pair] [--reset]\n  --pair   show the QR code for a phone\n  --reset  make a new key, which disconnects every phone');
  process.exit(1);
}

let contacted = false;
const options = {
  key: null,
  onContact() {
    if (!contacted) console.log('A device on your network asked for the status.');
    contacted = true;
  },
};
const server = createServer(options);
server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? 'Already running in another window. Stop that one first.' : err.message);
  process.exit(1);
});
// The key is only touched once this is the one running server.
server.listen(PORT, () => {
  const { key, created } = loadKey({ reset: args.includes('--reset') });
  options.key = key;
  if (created || args.includes('--pair')) {
    showPairing(pairingLink(key));
  } else {
    console.log('To connect a phone, run this with --pair.');
  }
  console.log(`Sharing your latest session on ${hosts().join(', ')} (port ${PORT}). Press Ctrl+C to stop.`);
});
