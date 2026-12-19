#!/usr/bin/env node
'use strict';
// Shares your latest session with the iPhone app through your own relay.
const relay = require('../lib/relay');
const { readLatest } = require('../lib/share');
const { showPairing } = require('../lib/qr');

const USAGE = `Usage: relay.js <command>
  setup <https address>  use this relay and show the QR code for a phone
  pair                   show the QR code again
  reset                  make a new key, which disconnects every phone
  status                 check that sharing works
  off                    stop sharing and forget the relay`;

async function check(config) {
  try {
    await relay.send(config, readLatest()());
    return null;
  } catch (err) {
    return err.cause?.code || err.message;
  }
}

async function forget(config) {
  try {
    await relay.clear(config);
  } catch (err) {
    console.log(`The old update could not be removed from the relay: ${err.cause?.code || err.message}\nIt stays there, encrypted, for up to 7 days.`);
  }
}

async function main([command, address]) {
  if (command === 'run') return relay.run();

  if (command === 'setup') {
    const url = relay.parseUrl(address || '');
    if (!url) throw new Error('Give the https address of your relay.');
    const config = { url, key: relay.readConfig()?.key };
    const ready = relay.writeConfig(config);
    const problem = await check(ready);
    if (problem) throw new Error(`Saved, but the relay could not be used: ${problem}\nA new address can take a few minutes to work. Wait, then run this again.`);
    showPairing(relay.pairingLink(ready));
    console.log('Sharing now starts by itself whenever you use Claude Code.');
    return relay.startInBackground();
  }

  const config = relay.readConfig();
  if (command === 'off') {
    relay.removeConfig();
    if (config) await forget(config);
    console.log('Sharing is off.');
  } else if (!['pair', 'reset', 'status'].includes(command)) {
    throw new Error(USAGE);
  } else if (!config) {
    throw new Error('Not set up yet. Run: relay.js setup <https address>');
  } else if (command === 'pair') {
    showPairing(relay.pairingLink(config));
  } else if (command === 'reset') {
    const fresh = relay.writeConfig({ url: config.url });
    await forget(config);
    showPairing(relay.pairingLink(fresh));
    relay.startInBackground();
  } else {
    const problem = await check(config);
    console.log(`Relay:   ${config.url}\nReached: ${problem ? `no (${problem})` : 'yes'}\nSharing: ${await relay.isRunning() ? 'running' : 'starts with your next prompt'}`);
    if (problem) process.exitCode = 1;
  }
}

main(process.argv.slice(2)).catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
