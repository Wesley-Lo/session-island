'use strict';
// Sends encrypted status updates to the phone through your own relay
// (relay/worker.js), so the two never need to reach each other directly.
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const store = require('./store');
const { createFeed, readLatest, seal } = require('./share');

// Only one sender runs at a time. Tests use another port.
const LOCK_PORT = Number(process.env.SESSION_ISLAND_LOCK_PORT) || 47601;
const TICK_MS = 500;
const HEARTBEAT_MS = 60 * 1000; // the phone shows Offline after 150 s of silence
const MAX_RETRY_MS = 60 * 1000;
const AAD = 'relay';

const configFile = () => path.join(store.homeDir(), 'relay.json');

function readConfig() {
  try {
    const { url, key } = JSON.parse(fs.readFileSync(configFile(), 'utf8'));
    const bytes = Buffer.from(key, 'base64url');
    return typeof url === 'string' && bytes.length === 32 ? { url, key: bytes } : null;
  } catch {
    return null; // not set up, or being rewritten
  }
}

function writeConfig({ url, key = crypto.randomBytes(32) }) {
  fs.mkdirSync(store.homeDir(), { recursive: true, mode: 0o700 });
  const temp = `${configFile()}.${process.pid}`;
  fs.writeFileSync(temp, JSON.stringify({ url, key: key.toString('base64url') }) + '\n', { mode: 0o600 });
  fs.renameSync(temp, configFile());
  return { url, key };
}

const removeConfig = () => fs.rmSync(configFile(), { force: true });

/** Only the origin is kept. Plain http is for testing on this computer. */
function parseUrl(text) {
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  return url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1') ? url.origin : null;
}

// Both sides derive these from the key, so the QR code only needs the key.
const derive = (key, label) => crypto.createHmac('sha256', key).update(label).digest();
const roomOf = (key) => derive(key, 'room').subarray(0, 16).toString('hex');

const pairingLink = ({ url, key }) =>
  `sessionisland://pair?${new URLSearchParams({ k: key.toString('base64url'), r: url })}`;

/** Throws when the relay did not accept it. */
async function request({ url, key }, method, body) {
  const res = await fetch(`${url}/room/${roomOf(key)}`, {
    method,
    headers: { Authorization: `Bearer ${derive(key, 'write').toString('base64url')}` },
    body,
    signal: AbortSignal.timeout(10000),
  });
  if (res.status === 507) throw new Error('The relay is full. Delete it in Cloudflare and deploy it again.');
  if (res.status !== 204) throw new Error(`The relay answered ${res.status}.`);
}

const send = (config, state) => request(config, 'PUT', seal(config.key, AAD, { now: Date.now() / 1000, state }));

/** Removes the last update and disconnects phones that use this key. */
async function clear(config) {
  // A running sender needs a moment to notice that the settings changed.
  await new Promise((r) => setTimeout(r, 2 * TICK_MS));
  await request(config, 'DELETE');
}

/** How long to keep running after the last event. A prompt starts it again. */
function lingerMs(state) {
  return state && (state.status === 'working' || state.status === 'waiting') ? 8 * 60 * 60 * 1000 : 10 * 60 * 1000;
}

/** Sends changes until sharing is turned off or Claude Code goes quiet. */
async function run({ read = readLatest(), tickMs = TICK_MS, heartbeatMs = HEARTBEAT_MS, linger = lingerMs } = {}) {
  const lock = net.createServer();
  const locked = await new Promise((done) => lock.once('error', () => done(false)).listen(LOCK_PORT, '127.0.0.1', () => done(true)));
  if (!locked) return;
  const feed = createFeed(read);
  const began = Date.now();
  let sentKey = null;
  let sentAt = 0;
  let pending = true;
  let retryMs = 0;
  let retryAt = 0;
  for (let config; (config = readConfig()); await new Promise((r) => setTimeout(r, tickMs))) {
    try {
      if (feed.tick()) {
        pending = true;
        retryAt = 0;
      }
    } catch {
      // Logs unreadable right now: keep the last state.
    }
    const id = `${config.url} ${config.key.toString('hex')}`;
    if (id !== sentKey || Date.now() - sentAt >= heartbeatMs) pending = true;
    if (pending && Date.now() >= retryAt) {
      try {
        await send(config, feed.state);
        sentKey = id;
        sentAt = Date.now();
        pending = false;
        retryMs = 0;
      } catch {
        retryMs = Math.min(MAX_RETRY_MS, retryMs * 2 || 2000);
        retryAt = Date.now() + retryMs;
      }
    }
    const lastEvent = Math.max(began, (feed.state?.updatedAt || 0) * 1000);
    if (!pending && Date.now() - lastEvent > linger(feed.state)) break;
  }
  await new Promise((done) => lock.close(done));
}

/** Starts the sender without a window. It exits at once if one is running. */
function startInBackground() {
  if (!readConfig()) return;
  spawn(process.execPath, [path.join(__dirname, '../scripts/relay.js'), 'run'], {
    cwd: store.homeDir(), // not the project, or Windows would lock that folder
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  }).unref();
}

const isRunning = () => new Promise((done) => {
  const socket = net.connect(LOCK_PORT, '127.0.0.1', () => { socket.destroy(); done(true); });
  socket.on('error', () => done(false));
});

module.exports = { AAD, readConfig, writeConfig, removeConfig, parseUrl, roomOf, pairingLink, send, clear, run, startInBackground, isRunning };
