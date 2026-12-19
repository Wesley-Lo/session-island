'use strict';
// Shares the latest session with the iPhone app over the local network.
//
// GET /status?v=<last version>&n=<random> answers when the state differs from
// that version, or after HOLD_MS. The body is AES-256-GCM: iv, ciphertext, tag.
// Only a phone that scanned the QR code has the key, so requests need no login.
// The request's n is authenticated too, so an old answer cannot be replayed.
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const store = require('./store');
const { snapshot } = require('./state');

const PORT = 47600;
const HOLD_MS = 20000;
const TICK_MS = 500;
const MAX_WAITING = 20;
const PAD = 1024;
const VIRTUAL = /vEthernet|WSL|VirtualBox|VMware|Docker|Hyper-V|Loopback/i;
const VPN = /Tailscale|ZeroTier|NordLynx|WireGuard|OpenVPN|TAP|VPN|utun|tun\d/i;

const keyFile = () => path.join(store.homeDir(), 'phone.key');

/** Returns the key and whether it was just created. */
function loadKey({ reset = false } = {}) {
  if (!reset) {
    try {
      const key = Buffer.from(fs.readFileSync(keyFile(), 'utf8').trim(), 'base64url');
      if (key.length === 32) return { key, created: false };
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }
  const key = crypto.randomBytes(32);
  fs.mkdirSync(store.homeDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(keyFile(), key.toString('base64url') + '\n', { mode: 0o600 });
  return { key, created: true };
}

/** Addresses the phone can try, home network first. The name survives an IP address change. */
function hosts() {
  const home = [];
  const other = [];
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    if (VIRTUAL.test(name)) continue;
    for (const a of addresses) {
      if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) {
        (VPN.test(name) ? other : home).push(a.address);
      }
    }
  }
  return [...[...home, ...other].slice(0, 3), `${os.hostname().replace(/\.local$/i, '')}.local`];
}

function pairingLink(key, port = PORT) {
  const query = new URLSearchParams({ k: key.toString('base64url'), p: String(port) });
  for (const h of hosts()) query.append('h', h);
  return `sessionisland://pair?${query}`;
}

function seal(key, nonce, message) {
  const iv = crypto.randomBytes(12);
  // Padded, so the size does not give the status away.
  const json = Buffer.from(JSON.stringify(message), 'utf8');
  const padded = Buffer.concat([json, Buffer.alloc(PAD - (json.length % PAD), ' ')]);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(nonce, 'utf8'));
  return Buffer.concat([iv, cipher.update(padded), cipher.final(), cipher.getAuthTag()]);
}

/** Decides what is worth sending: activity words only once they hold for a tick. */
function createFeed(read) {
  const boot = crypto.randomBytes(4).toString('hex');
  let count = 0;
  let sent;
  let candidate;
  const keyOf = (s, skip) => JSON.stringify(s && { ...s, updatedAt: 0, ...(skip && { activity: '' }) });
  return {
    state: null,
    version: '',
    /** Returns true when there is something new to send. */
    tick() {
      const next = read();
      const key = keyOf(next);
      const onlyActivity = sent !== undefined && keyOf(next, true) === keyOf(this.state, true);
      const ready = key !== sent && (!onlyActivity || key === candidate);
      candidate = key;
      if (!ready) return false;
      sent = key;
      this.state = next;
      this.version = `${boot}-${++count}`;
      return true;
    },
  };
}

/** Returns a function that reads the latest session, without its ID, for a feed to poll. */
function readLatest() {
  const cache = new Map();
  return () => {
    const s = store.latest(store.loadAll(cache));
    if (!s) return null;
    const { sessionId, ...shared } = snapshot(s);
    return shared;
  };
}

/** options.key is read for each answer, so it may be set after listening. */
function createServer(options) {
  const { read, holdMs = HOLD_MS, onContact = () => {} } = options;
  const feed = createFeed(read || readLatest());
  const waiting = new Set();
  const answer = (w) => {
    clearTimeout(w.timer);
    waiting.delete(w);
    const body = seal(options.key, w.nonce, { version: feed.version, now: Date.now() / 1000, state: feed.state });
    w.res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
    w.res.end(body);
  };

  const server = http.createServer((req, res) => {
    const url = URL.canParse(req.url, 'http://local') ? new URL(req.url, 'http://local') : null;
    const nonce = url?.searchParams.get('n') || '';
    if (req.method !== 'GET' || url?.pathname !== '/status' || !/^[\w-]{16,64}$/.test(nonce)) {
      res.writeHead(404).end();
      return;
    }
    onContact();
    const w = { res, nonce };
    if (url.searchParams.get('v') !== feed.version) {
      answer(w);
      return;
    }
    if (waiting.size >= MAX_WAITING) answer(waiting.values().next().value);
    waiting.add(w);
    w.timer = setTimeout(answer, holdMs, w);
    res.on('close', () => {
      clearTimeout(w.timer);
      waiting.delete(w);
    });
  });
  // A malformed request must not stop the server.
  server.on('clientError', (err, socket) => socket.destroy());
  const tick = () => {
    try {
      return feed.tick();
    } catch {
      return false; // Logs unreadable right now: keep the last state.
    }
  };
  tick();
  const ticker = setInterval(() => {
    if (tick()) for (const w of [...waiting]) answer(w);
  }, TICK_MS);
  server.on('close', () => clearInterval(ticker));
  return server;
}

module.exports = { PORT, loadKey, hosts, pairingLink, seal, readLatest, createFeed, createServer };
