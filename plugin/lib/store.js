'use strict';
// One append-only JSONL file per session in ~/.session-island/sessions.
const fs = require('fs');
const os = require('os');
const path = require('path');
const records = require('./records');
const { STALE_MS, initialState, reduce, settleDead, settleAnswered, settleLink } = require('./state');

const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const VALID_ID = /^[A-Za-z0-9_-]{1,128}$/;

const homeDir = () => process.env.SESSION_ISLAND_HOME || path.join(os.homedir(), '.session-island');
const sessionsDir = () => path.join(homeDir(), 'sessions');
const fileFor = (id) => path.join(sessionsDir(), `${id}.jsonl`);

function append(sessionId, entry) {
  if (!VALID_ID.test(sessionId || '')) throw new Error('invalid session_id');
  fs.mkdirSync(sessionsDir(), { recursive: true, mode: 0o700 });
  // A single O_APPEND write, so parallel hooks cannot overwrite each other.
  fs.appendFileSync(fileFor(sessionId), JSON.stringify(entry) + '\n');
}

function readEntries(sessionId) {
  const entries = [];
  for (const line of fs.readFileSync(fileFor(sessionId), 'utf8').split('\n')) {
    if (!line) continue;
    try {
      const e = JSON.parse(line);
      if (e && typeof e.t === 'number' && typeof e.event === 'string') entries.push(e);
    } catch {
      // Skip a damaged line rather than losing the session.
    }
  }
  return entries;
}

function listIds() {
  try {
    return fs.readdirSync(sessionsDir())
      .filter((f) => f.endsWith('.jsonl'))
      .map((f) => f.slice(0, -'.jsonl'.length))
      .filter((id) => VALID_ID.test(id));
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

// Signal 0 only checks that the process exists.
function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code !== 'ESRCH';
  }
}

// cache (a Map) lets a polling caller skip files that have not changed.
function loadAll(cache = new Map()) {
  const states = [];
  for (const id of listIds()) {
    let hit = cache.get(id);
    try {
      const { size, mtimeMs } = fs.statSync(fileFor(id));
      if (!hit || hit.size !== size || hit.mtimeMs !== mtimeMs) {
        const entries = readEntries(id);
        hit = { size, mtimeMs, state: entries.length ? entries.reduce(reduce, initialState(id)) : null };
        cache.set(id, hit);
      }
    } catch (err) {
      // Pruned while reading, or briefly locked (antivirus): then keep the last known state.
      if (err.code === 'ENOENT') hit = null;
    }
    if (hit && hit.state) {
      let { state } = hit;
      if (state.pid && !isAlive(state.pid)) state = settleDead(state);
      else if (state.pid) {
        const record = records.read(state.pid);
        // The desktop app keeps spare sessions ready that nobody has opened yet.
        if (record?.spare && record.sessionId === id && state.turn === 'idle') continue;
        state = settleLink(state, record);
        if (Object.keys(state.pending).length) state = settleAnswered(state, record);
      }
      states.push(state);
    }
  }
  return states.sort((a, b) => b.updatedAt - a.updatedAt);
}

// A session waiting for the user comes first, or a busy one would hide it.
// Then the most recently active open session, else the most recent of any kind.
// A long-silent session may be dead without us knowing, so it does not count as open.
function latest(states, now = Date.now()) {
  const open = states.filter((s) => s.turn !== 'ended' && now - s.updatedAt <= STALE_MS);
  return open.find((s) => Object.keys(s.pending).length) || open[0] || states[0] || null;
}

function prune(now = Date.now()) {
  for (const id of listIds()) {
    try {
      if (now - fs.statSync(fileFor(id)).mtimeMs > KEEP_MS) fs.unlinkSync(fileFor(id));
    } catch {
      // Best effort: another session may be pruning too.
    }
  }
}

module.exports = { append, readEntries, listIds, loadAll, latest, prune, homeDir };
