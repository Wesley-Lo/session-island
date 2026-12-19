'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
process.env.SESSION_ISLAND_LOCK_PORT = '47699';
const relay = require('../plugin/lib/relay');

const wait = async (ok) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(ok()); };
const open = (key, body) => {
  const d = crypto.createDecipheriv('aes-256-gcm', key, body.subarray(0, 12));
  d.setAAD(Buffer.from(relay.AAD));
  d.setAuthTag(body.subarray(-16));
  return JSON.parse(Buffer.concat([d.update(body.subarray(12, -16)), d.final()]).toString('utf8'));
};

/** A temporary home folder and a relay that records what it is sent. */
async function setUp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'island-'));
  const before = process.env.SESSION_ISLAND_HOME;
  process.env.SESSION_ISLAND_HOME = dir;
  const got = [];
  const fake = { status: 204, got };
  const server = http.createServer(async (req, res) => {
    const parts = [];
    for await (const p of req) parts.push(p);
    got.push({ method: req.method, path: req.url, auth: req.headers.authorization, body: Buffer.concat(parts) });
    res.writeHead(fake.status).end();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  fake.url = `http://127.0.0.1:${server.address().port}`;
  t.after(() => {
    relay.removeConfig();
    server.closeAllConnections();
    server.close();
    if (before === undefined) delete process.env.SESSION_ISLAND_HOME; else process.env.SESSION_ISLAND_HOME = before;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return fake;
}

test('updates are encrypted and the relay learns neither key nor content', async (t) => {
  const fake = await setUp(t);
  const config = relay.writeConfig({ url: fake.url });
  await relay.send(config, { project: 'SECRET' });
  const [{ path: where, auth, body }] = fake.got;
  assert.match(where, /^\/room\/[0-9a-f]{32}$/);
  assert.match(auth, /^Bearer [\w-]{43}$/);
  assert.ok(!body.includes('SECRET'));
  for (const form of ['hex', 'base64url']) assert.ok(!(where + auth).includes(config.key.toString(form)));
  assert.strictEqual(open(config.key, body).state.project, 'SECRET');
});

test('the sender sends changes and heartbeats, follows a new key, and stops when turned off', async (t) => {
  const fake = await setUp(t);
  const first = relay.writeConfig({ url: fake.url });
  let state = { status: 'working', updatedAt: Date.now() / 1000 };
  const running = relay.run({ read: () => state, tickMs: 10, heartbeatMs: 300 });
  await wait(() => fake.got.length === 1);
  assert.strictEqual(await relay.isRunning(), true);
  await relay.run(); // a second one returns at once
  state = { ...state, status: 'done' };
  await wait(() => fake.got.length === 2);
  assert.strictEqual(open(first.key, fake.got[1].body).state.status, 'done');
  await wait(() => fake.got.length === 3);
  const second = relay.writeConfig({ url: fake.url });
  await wait(() => fake.got.at(-1).path.endsWith(relay.roomOf(second.key)));
  relay.removeConfig();
  await running;
  assert.strictEqual(await relay.isRunning(), false);
});

test('a failed update is sent again', async (t) => {
  const fake = await setUp(t);
  relay.writeConfig({ url: fake.url });
  fake.status = 500;
  let state = { status: 'working', updatedAt: Date.now() / 1000 };
  const running = relay.run({ read: () => state, tickMs: 10 });
  await wait(() => fake.got.length === 1);
  fake.status = 204;
  state = { ...state, status: 'done' }; // a change does not wait for the retry
  await wait(() => fake.got.length === 2);
  relay.removeConfig();
  await running;
});

test('the sender stops by itself when nothing happens any more', async (t) => {
  const fake = await setUp(t);
  relay.writeConfig({ url: fake.url });
  await relay.run({ read: () => ({ status: 'ended', updatedAt: 1 }), tickMs: 10, linger: () => 50 });
  assert.strictEqual(fake.got.length, 1);
});

test('only https relays are accepted, and the link has what a phone needs', () => {
  assert.strictEqual(relay.parseUrl('https://x.workers.dev/path?q'), 'https://x.workers.dev');
  for (const bad of ['', 'x.workers.dev', 'http://x.workers.dev', 'ftp://x', 'http://127.0.0.1.evil.com']) assert.strictEqual(relay.parseUrl(bad), null, bad);
  const key = crypto.randomBytes(32);
  const link = new URL(relay.pairingLink({ url: 'https://x.workers.dev', key }));
  assert.strictEqual(link.searchParams.get('r'), 'https://x.workers.dev');
  assert.deepStrictEqual(Buffer.from(link.searchParams.get('k'), 'base64url'), key);
});

test('clearing removes the room with the same credentials', async (t) => {
  const fake = await setUp(t);
  const config = relay.writeConfig({ url: fake.url });
  await relay.send(config, null);
  await relay.clear(config);
  assert.deepStrictEqual(fake.got.map((g) => g.method), ['PUT', 'DELETE']);
  assert.deepStrictEqual([fake.got[0].path, fake.got[0].auth], [fake.got[1].path, fake.got[1].auth]);
  fake.status = 507;
  await assert.rejects(relay.send(config, null), /full/);
});

test('what is shared has no session ID and no free text', async (t) => {
  await setUp(t);
  const store = require('../plugin/lib/store');
  const { toEntry } = require('../plugin/lib/state');
  const entry = (hook_event_name, rest) => toEntry({ hook_event_name, cwd: '/SECRET/proj', ...rest });
  store.append('SECRET-id', entry('UserPromptSubmit', { prompt: 'SECRET' }));
  store.append('SECRET-id', entry('StopFailure', { error: 'SECRET /path' }));
  const shared = require('../plugin/lib/share').readLatest()();
  assert.strictEqual(shared.error, 'unknown');
  assert.ok(!JSON.stringify(shared).includes('SECRET'), JSON.stringify(shared));
});
