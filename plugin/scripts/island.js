#!/usr/bin/env node
'use strict';
// Viewer: island.js [status|watch|list|log] [--json]
const store = require('../lib/store');
const { snapshot } = require('../lib/state');

const ICON = { idle: '⚪', working: '✳️ ', waiting: '🟠', done: '✅', error: '🔴', interrupted: '⏹️ ', crashed: '💥', ended: '⚫' };
const ASK = { approval: 'Approve?', answer: 'Answer?', plan: 'Plan?' };

function clock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

function render(snap) {
  if (!snap) return 'No Claude Code sessions logged yet.';
  // When a crash happened is unknown, only when the last event was.
  const time = snap.startedAt === null || snap.status === 'crashed' ? '' : clock((snap.endedAt ?? Date.now() / 1000) - snap.startedAt);
  const label = snap.waitingFor ? ASK[snap.waitingFor] : snap.error ? `error: ${snap.error}` : snap.activity || snap.status;
  return [ICON[snap.status], label, time, `· ${snap.project}`, snap.stale ? '(stale)' : ''].filter(Boolean).join(' ');
}

const current = (cache) => {
  const s = store.latest(store.loadAll(cache));
  return s && snapshot(s);
};

function watch(json) {
  const cache = new Map();
  let last;
  const tick = () => {
    const snap = current(cache);
    // updatedAt moves on every event but is not shown in the text view.
    const key = JSON.stringify(json || !snap ? snap : { ...snap, updatedAt: 0 });
    const changed = key !== last;
    last = key;
    if (json) {
      if (changed) console.log(key);
    } else if (process.stdout.isTTY) {
      // Keep finished states on screen; redraw the running timer in place.
      if (changed) process.stdout.write('\n');
      process.stdout.write(`\r\x1b[K${render(snap)}`);
    } else if (changed) {
      console.log(render(snap));
    }
  };
  tick();
  setInterval(tick, 500);
}

const args = process.argv.slice(2);
const json = args.includes('--json');
const command = args.find((a) => !a.startsWith('--')) || 'status';

if (command === 'status') {
  const snap = current();
  console.log(json ? JSON.stringify(snap) : render(snap));
} else if (command === 'watch') {
  watch(json);
} else if (command === 'list') {
  const snaps = store.loadAll().map((s) => snapshot(s));
  if (json) console.log(JSON.stringify(snaps));
  else console.log(snaps.map((s) => `${s.sessionId.slice(0, 8)}  ${render(s)}`).join('\n') || render(null));
} else if (command === 'log') {
  const s = store.latest(store.loadAll());
  const entries = s ? store.readEntries(s.sessionId) : [];
  if (json) console.log(JSON.stringify(entries));
  else if (!entries.length) console.log(render(null));
  else for (const e of entries) {
    console.log([new Date(e.t).toLocaleTimeString(), e.event.padEnd(17), e.detail || '', e.agent ? `[agent ${e.agent}]` : ''].join('  ').trimEnd());
  }
} else {
  console.error('Usage: island.js [status|watch|list|log] [--json]');
  process.exitCode = 1;
}
