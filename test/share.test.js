'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { createFeed, createServer, loadKey, pairingLink } = require('../plugin/lib/share');

const KEY = crypto.randomBytes(32);
const open = (key, nonce, body) => {
  const d = crypto.createDecipheriv('aes-256-gcm', key, body.subarray(0, 12));
  d.setAAD(Buffer.from(nonce));
  d.setAuthTag(body.subarray(-16));
  return JSON.parse(Buffer.concat([d.update(body.subarray(12, -16)), d.final()]).toString('utf8'));
};
async function start(t, options) {
  const server = createServer({ key: KEY, ...options });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const raw = async (version, nonce) => Buffer.from(await (await fetch(`${base}/status?v=${version}&n=${nonce}`)).arrayBuffer());
  return { base, raw, get: async (version = '') => { const n = crypto.randomUUID(); return open(KEY, n, await raw(version, n)); } };
}

test('a phone gets the state at once, then waits for a change', async (t) => {
  let state = { status: 'working', activity: 'thinking', updatedAt: 1 };
  const { get } = await start(t, { read: () => state });
  const first = await get();
  assert.strictEqual(first.state.status, 'working');
  assert.ok(Math.abs(first.now - Date.now() / 1000) < 5);
  const began = Date.now();
  setTimeout(() => { state = { status: 'done', updatedAt: 2 }; }, 300);
  const second = await get(first.version);
  assert.strictEqual(second.state.status, 'done');
  assert.ok(Date.now() - began >= 250);
});

test('a waiting phone gets an answer even when nothing changes', async (t) => {
  const { get } = await start(t, { read: () => null, holdMs: 200 });
  const { version } = await get();
  const again = await get(version);
  assert.deepStrictEqual([again.version, again.state], [version, null]);
});

test('answers are unreadable without the key and cannot be replayed', async (t) => {
  const { raw } = await start(t, { read: () => ({ project: 'SECRET', updatedAt: 1 }) });
  const nonce = crypto.randomUUID();
  const body = await raw('', nonce);
  assert.ok(!body.includes('SECRET'));
  assert.strictEqual(open(KEY, nonce, body).state.project, 'SECRET');
  assert.throws(() => open(crypto.randomBytes(32), nonce, body));
  assert.throws(() => open(KEY, crypto.randomUUID(), body));
});

test('bad requests are refused and do not stop the server', async (t) => {
  const { base, get } = await start(t, { read: () => null });
  for (const p of ['/', '/status', '/status?n=short', '/../phone.key', '/status?n=%']) {
    assert.strictEqual((await fetch(base + p)).status, 404, p);
  }
  assert.strictEqual((await fetch(`${base}/status?n=${'a'.repeat(20)}`, { method: 'POST' })).status, 404);
  for (const line of ['garbage\r\n\r\n', 'GET // HTTP/1.1\r\nHost: x\r\n\r\n', 'GET http:// HTTP/1.1\r\nHost: x\r\n\r\n']) {
    await new Promise((done) => {
      const s = net.connect(new URL(base).port, '127.0.0.1', () => s.end(line));
      s.on('close', done).on('error', done).resume();
    });
  }
  assert.strictEqual((await get()).state, null);
});

test('activity words are sent only once they hold, alerts at once', () => {
  let state = { status: 'working', activity: 'thinking', updatedAt: 1 };
  const feed = createFeed(() => state);
  assert.strictEqual(feed.tick(), true);
  state = { ...state, updatedAt: 2 };
  assert.strictEqual(feed.tick(), false);
  state = { ...state, activity: 'reading' };
  assert.strictEqual(feed.tick(), false);
  assert.strictEqual(feed.tick(), true);
  state = { status: 'waiting', waitingFor: 'approval', updatedAt: 3 };
  assert.strictEqual(feed.tick(), true);
});

test('the key is kept until reset, and the link carries it', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'island-'));
  const before = process.env.SESSION_ISLAND_HOME;
  process.env.SESSION_ISLAND_HOME = dir;
  t.after(() => {
    if (before === undefined) delete process.env.SESSION_ISLAND_HOME; else process.env.SESSION_ISLAND_HOME = before;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const first = loadKey();
  assert.strictEqual(first.created, true);
  assert.deepStrictEqual(loadKey(), { key: first.key, created: false });
  const link = new URL(pairingLink(first.key));
  assert.deepStrictEqual(Buffer.from(link.searchParams.get('k'), 'base64url'), first.key);
  assert.ok(link.searchParams.getAll('h').at(-1).endsWith('.local'));
  assert.ok(!loadKey({ reset: true }).key.equals(first.key));
});

test('replies have one size, and many waiting requests do not lock a phone out', async (t) => {
  let state = { status: 'done', updatedAt: 1 };
  const { raw, get } = await start(t, { read: () => state, holdMs: 5000 });
  const size = (await raw('', crypto.randomUUID())).length;
  const { version } = await get();
  const held = Array.from({ length: 25 }, () => get(version));
  assert.strictEqual((await get()).state.status, 'done');
  state = { status: 'waiting', waitingFor: 'approval', project: 'a-longer-name', updatedAt: 2 };
  assert.ok((await Promise.all(held)).some((r) => r.state.status === 'waiting'));
  assert.strictEqual((await raw('', crypto.randomUUID())).length, size);
});

test('a read error keeps the last state instead of stopping the server', async (t) => {
  let fail = false;
  const { get } = await start(t, { read: () => { if (fail) throw new Error('EIO'); return { status: 'done', updatedAt: 1 }; } });
  fail = true;
  await new Promise((r) => setTimeout(r, 700));
  assert.strictEqual((await get()).state.status, 'done');
});

test('home network addresses come before VPN ones', (t) => {
  const at = (address) => [{ family: 'IPv4', internal: false, address }];
  t.mock.method(os, 'networkInterfaces', () => ({
    Tailscale: at('100.64.0.1'), NordLynx: at('10.5.0.2'), 'OpenVPN TAP': at('10.8.0.2'), 'vEthernet (WSL)': at('172.20.0.1'), 'Wi-Fi': at('192.168.1.5'),
  }));
  const link = new URL(pairingLink(KEY));
  assert.strictEqual(link.searchParams.get('h'), '192.168.1.5');
  assert.ok(!link.searchParams.getAll('h').includes('172.20.0.1'));
});
