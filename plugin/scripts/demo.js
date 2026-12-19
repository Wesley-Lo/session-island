#!/usr/bin/env node
'use strict';
// Plays every status on the island through a temporary fake session: demo.js [seconds]
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const store = require('../lib/store');
const { snapshot } = require('../lib/state');

const seconds = Number(process.argv[2]) || 6;
const id = 'island-demo', dead = spawnSync('node', ['-e', '0']).pid;
const add = (event, detail, pid = process.pid) => store.append(id, { t: Date.now(), event, project: 'demo', pid, ...(detail && { detail }) });
const prompt = () => add('UserPromptSubmit');
const steps = [
  ['Working', () => { add('SessionStart', 'startup'); prompt(); }],
  ['Approve?', () => add('PermissionRequest', 'Bash')],
  ['Answer?', () => { add('PostToolBatch'); add('PreToolUse', 'AskUserQuestion'); }],
  ['Plan?', () => { add('PostToolBatch'); add('PreToolUse', 'ExitPlanMode'); }],
  ['Done', () => add('Stop')],
  ['Failed', () => { prompt(); add('StopFailure', 'server_error'); }],
  ['Crashed', () => add('UserPromptSubmit', undefined, dead)],
  ['Stopped', () => { prompt(); add('Interrupt', 'stop'); }],
  ['Ready', () => add('SessionStart', 'startup')],
];
(async () => {
  try {
    for (const [name, go] of steps) {
      go();
      const s = store.latest(store.loadAll());
      console.log(name.padEnd(9), '->', s.sessionId === id ? snapshot(s).status + (snapshot(s).waitingFor ? '/' + snapshot(s).waitingFor : '') : 'another session is showing');
      await new Promise((r) => setTimeout(r, seconds * 1000));
    }
  } finally {
    fs.rmSync(path.join(store.homeDir(), 'sessions', id + '.jsonl'), { force: true });
  }
})();
