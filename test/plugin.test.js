'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { toEntry, initialState, reduce, settleDead, snapshot } = require('../plugin/lib/state');

const REPORT = path.join(__dirname, '../plugin/scripts/report.js');
const ISLAND = path.join(__dirname, '../plugin/scripts/island.js');

// Each event is [name, detail, agent], one second apart.
const run = (...events) => snapshot(
  events.map(([event, detail, agent], i) => ({ t: (i + 1) * 1000, event, detail, agent, project: 'p' }))
    .reduce(reduce, initialState('s')), events.length * 1000);

const tempHome = (t) => { // no CLAUDE_PID: the real one would leak in from a Claude session
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'island-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { ...process.env, SESSION_ISLAND_HOME: dir, CLAUDE_PROJECT_DIR: '', CLAUDE_PID: '', CLAUDE_CODE_BRIDGE_SESSION_ID: '', CLAUDE_CONFIG_DIR: dir };
};
const hook = (env, input) => spawnSync('node', [REPORT], { env, encoding: 'utf8', input: typeof input === 'string' ? input : JSON.stringify(input) });
const island = (env, ...args) => JSON.parse(spawnSync('node', [ISLAND, ...args, '--json'], { env, encoding: 'utf8' }).stdout);

const PROMPT = ['UserPromptSubmit'];

test('normal turn freezes the timer', () => {
  const s = run(['SessionStart', 'startup'], PROMPT, ['PostToolBatch'], ['Stop']);
  assert.deepStrictEqual([s.status, s.startedAt, s.endedAt], ['done', 2, 4]);
});

test('permission request waits, then resumes with the same timer', () => {
  const ask = [PROMPT, ['PermissionRequest', 'Bash']];
  assert.strictEqual(run(...ask).waitingFor, 'approval');
  const s = run(...ask, ['PostToolBatch']);
  assert.deepStrictEqual([s.status, s.startedAt], ['working', 1]);
});

test('questions and plans have their own label', () => {
  assert.strictEqual(run(PROMPT, ['PreToolUse', 'AskUserQuestion']).waitingFor, 'answer');
  assert.strictEqual(run(PROMPT, ['PreToolUse', 'ExitPlanMode']).waitingFor, 'plan');
});

test('main agent activity does not hide a waiting subagent', () => {
  const ask = [PROMPT, ['PermissionRequest', 'Bash', 'a1'], ['PostToolBatch']];
  assert.strictEqual(run(...ask).status, 'waiting');
  assert.strictEqual(run(...ask, ['PostToolBatch', undefined, 'a1']).status, 'working');
  assert.strictEqual(run(...ask, ['SubagentStop', undefined, 'a1']).status, 'working');
});

test('failure, interrupt and end', () => {
  assert.strictEqual(run(PROMPT, ['StopFailure', 'rate_limit']).error, 'rate_limit');
  assert.strictEqual(run(PROMPT, ['PermissionRequest', 'Bash'], ['Interrupt', 'permission_denied']).status, 'interrupted');
  assert.strictEqual(run(PROMPT, ['Interrupt'], ['PostToolBatch']).status, 'interrupted');
  assert.strictEqual(run(PROMPT, ['Stop'], ['SessionEnd', 'other']).endedAt, 2);
});

test('background agents keep the session working; waking up starts a new timer', () => {
  assert.strictEqual(run(PROMPT, ['Stop', 'background']).status, 'working');
  const s = run(PROMPT, ['Stop'], ['PostToolBatch']);
  assert.deepStrictEqual([s.status, s.startedAt], ['working', 3]);
});

test('compaction keeps the running turn', () => {
  assert.strictEqual(run(PROMPT, ['SessionStart', 'compact']).startedAt, 1);
});

test('silent sessions are marked stale', () => {
  const s = [{ t: 0, event: 'UserPromptSubmit' }].reduce(reduce, initialState('s'));
  assert.strictEqual(snapshot(s, 31 * 60000).stale, true);
  assert.strictEqual(snapshot(s, 60000).stale, false);
});

test('hook logs no private content and stays silent', (t) => {
  const env = tempHome(t);
  const r = hook(env, {
    hook_event_name: 'PermissionRequest', session_id: 'abc', cwd: path.join('/SECRET', 'proj'),
    prompt: 'SECRET', tool_name: 'Bash', tool_input: { command: 'SECRET' }, transcript_path: '/SECRET',
  });
  assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, '', '']);
  const raw = fs.readFileSync(path.join(env.SESSION_ISLAND_HOME, 'sessions', 'abc.jsonl'), 'utf8');
  assert.ok(!raw.includes('SECRET'), raw);
  assert.strictEqual(island(env).project, 'proj');
});

test('bad input exits 0, leaks nothing and cannot escape the folder', (t) => {
  const env = tempHome(t);
  for (const input of ['', 'SECRET not json', 'null', { hook_event_name: 'Stop' }, { hook_event_name: 'Stop', session_id: '../../x' }]) {
    const r = hook(env, input);
    assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, '', '']);
  }
  assert.deepStrictEqual(fs.readdirSync(env.SESSION_ISLAND_HOME), ['errors.log']);
  assert.ok(!fs.readFileSync(path.join(env.SESSION_ISLAND_HOME, 'errors.log'), 'utf8').includes('SECRET'));
});

test('parallel hooks lose no events', async (t) => {
  const env = tempHome(t);
  await Promise.all(Array.from({ length: 25 }, () => new Promise((done) => {
    const p = spawn('node', [REPORT], { env });
    p.on('close', done);
    p.stdin.end(JSON.stringify({ hook_event_name: 'PostToolBatch', session_id: 'par', cwd: '/p' }));
  })));
  assert.strictEqual(island(env, 'log').length, 25);
});

test('latest prefers open sessions', (t) => {
  const env = tempHome(t);
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 'open', cwd: '/p' });
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 'closed', cwd: '/p' });
  hook(env, { hook_event_name: 'SessionEnd', session_id: 'closed', cwd: '/p', reason: 'other' });
  assert.strictEqual(island(env).sessionId, 'open');
});

test('a background agent reporting back keeps the timer', () => {
  const s = run(PROMPT, ['Stop', 'background'], ['UserPromptSubmit', 'task'], ['Stop']);
  assert.deepStrictEqual([s.status, s.startedAt, s.endedAt], ['done', 1, 4]);
  assert.strictEqual(run(PROMPT, ['Stop'], ['UserPromptSubmit', 'task']).startedAt, 3);
  assert.strictEqual(run(PROMPT, PROMPT).startedAt, 2);
});

test('a subagent that died while asking does not leave the session waiting', () => {
  const ask = [PROMPT, ['Stop', 'background'], ['PermissionRequest', 'Bash', 'a1']];
  assert.strictEqual(run(...ask).status, 'waiting');
  assert.strictEqual(run(...ask, ['UserPromptSubmit'], ['Stop']).status, 'done');
});

test('notifications', () => {
  const ask = [PROMPT, ['PermissionRequest', 'mcp__x__y']];
  assert.strictEqual(run(...ask, ['Notification', 'permission_prompt']).waitingFor, 'approval');
  assert.strictEqual(run(...ask, ['Notification', 'elicitation_dialog']).waitingFor, 'answer');
  assert.strictEqual(run(...ask, ['Notification', 'elicitation_dialog'], ['Notification', 'elicitation_response']).status, 'working');
  assert.strictEqual(run(PROMPT, ['Notification', 'permission_prompt']).waitingFor, 'approval');
});

test('resuming a session resets it', () => {
  const s = run(PROMPT, ['PermissionRequest', 'Bash'], ['SessionStart', 'resume']);
  assert.deepStrictEqual([s.status, s.startedAt], ['idle', null]);
});

test('toEntry maps each payload', () => {
  const detail = (hook_event_name, rest) => toEntry({ hook_event_name, cwd: '/p', ...rest }).detail;
  assert.strictEqual(detail('SessionStart', { source: 'resume' }), 'resume');
  assert.strictEqual(detail('PermissionRequest', { tool_name: 'Bash' }), 'Bash');
  assert.strictEqual(detail('Notification', { notification_type: 'permission_prompt' }), 'permission_prompt');
  assert.strictEqual(detail('StopFailure', { error: 'rate_limit' }), 'rate_limit');
  assert.strictEqual(detail('Interrupt', { reason: 'stop' }), 'stop');
  assert.strictEqual(detail('UserPromptSubmit', { prompt: 'hi' }), undefined);
  assert.strictEqual(detail('UserPromptSubmit', { prompt: '<task-notification>\n<task-id>a</task-id>' }), 'task');
  assert.strictEqual(detail('Stop', { background_tasks: [{ type: 'subagent' }] }), 'background');
  assert.strictEqual(detail('Stop', { background_tasks: [{ type: 'shell' }] }), undefined);
  assert.strictEqual(toEntry({ hook_event_name: 'Stop', agent_id: 'a1' }).agent, 'a1');
});

test('every event the reducer needs is hooked', () => {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(__dirname, '../plugin/hooks/hooks.json'), 'utf8'));
  assert.deepStrictEqual(Object.keys(hooks).sort(), ['Interrupt', 'Notification', 'PermissionRequest', 'PostToolBatch',
    'PreCompact', 'PreToolUse', 'SessionEnd', 'SessionStart', 'Stop', 'StopFailure', 'SubagentStop', 'UserPromptSubmit']);
  assert.strictEqual(hooks.PreToolUse[0].matcher, undefined);
  for (const [{ hooks: [h] }] of Object.values(hooks)) {
    assert.ok(fs.existsSync(h.args[0].replace('${CLAUDE_PLUGIN_ROOT}', path.join(__dirname, '../plugin'))), h.args[0]);
  }
});

// Writes a log directly: entries are [ageMs, event, detail].
const writeLog = (env, id, ...entries) => {
  const dir = path.join(env.SESSION_ISLAND_HOME, 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, id + '.jsonl');
  fs.writeFileSync(file, entries.map(([age, event, detail]) => JSON.stringify({ t: Date.now() - age, event, detail, project: id }) + '\n').join(''));
  return file;
};

test('an old crashed session does not hide a newer ended one', (t) => {
  const env = tempHome(t);
  writeLog(env, 'crashed', [3 * 864e5, 'UserPromptSubmit']);
  writeLog(env, 'recent', [20000, 'UserPromptSubmit'], [10000, 'SessionEnd', 'other']);
  assert.strictEqual(island(env).sessionId, 'recent');
});

test('damaged entries and unreadable files do not break the viewer', (t) => {
  const env = tempHome(t);
  writeLog(env, 'odd', [2000, 'Notification', 5], [1500, 'Notification']);
  fs.appendFileSync(writeLog(env, 'good', [1000, 'UserPromptSubmit']), 'garbage\n{"t":1');
  fs.mkdirSync(path.join(env.SESSION_ISLAND_HOME, 'sessions', 'folder.jsonl'));
  assert.strictEqual(island(env).sessionId, 'odd'); // it counts as waiting
  const list = island(env, 'list');
  assert.strictEqual(list.length, 2);
  assert.strictEqual(list.find((x) => x.sessionId === 'good').status, 'working');
});

test('starting a session prunes only logs older than 7 days', (t) => {
  const env = tempHome(t);
  const age = (file, days) => fs.utimesSync(file, new Date(), new Date(Date.now() - days * 864e5));
  const old = writeLog(env, 'old', [0, 'Stop']);
  const kept = writeLog(env, 'kept', [0, 'Stop']);
  age(old, 7.1);
  age(kept, 6.9);
  hook(env, { hook_event_name: 'SessionStart', session_id: 'new', cwd: '/p', source: 'startup' });
  assert.deepStrictEqual([fs.existsSync(old), fs.existsSync(kept)], [false, true]);
});

test('watch prints a line per state change, not per event', async (t) => {
  const env = tempHome(t);
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 'w', cwd: '/p' });
  const p = spawn('node', [ISLAND, 'watch'], { env });
  t.after(() => p.kill());
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  const until = async (text) => {
    for (let i = 0; i < 100 && !out.includes(text); i++) await new Promise((r) => setTimeout(r, 100));
    assert.ok(out.includes(text), out);
  };
  await until('thinking');
  for (let i = 0; i < 2; i++) {
    hook(env, { hook_event_name: 'PostToolBatch', session_id: 'w', cwd: '/p' });
    await new Promise((r) => setTimeout(r, 700));
  }
  hook(env, { hook_event_name: 'Stop', session_id: 'w', cwd: '/p' });
  await until('done');
  assert.strictEqual(out.trim().split('\n').length, 2, out);
});

test('a dead process mid-turn is a crash, otherwise just ended', (t) => {
  const env = tempHome(t);
  const dead = { ...env, CLAUDE_PID: String(spawnSync('node', ['-e', '0']).pid) };
  const alive = { ...env, CLAUDE_PID: String(process.pid) };
  const status = (e, id, ...events) => {
    for (const hook_event_name of events) hook(e, { hook_event_name, session_id: id, cwd: '/p', tool_name: 'Bash' });
    return island(env, 'list').find((s) => s.sessionId === id).status;
  };
  assert.strictEqual(status(dead, 'd1', 'UserPromptSubmit'), 'crashed');
  assert.strictEqual(island(env).status, 'crashed');
  assert.notStrictEqual(island(env).endedAt, null);
  assert.strictEqual(status(dead, 'd2', 'UserPromptSubmit', 'PermissionRequest'), 'crashed');
  assert.strictEqual(status(dead, 'd3', 'UserPromptSubmit', 'Stop'), 'ended');
  assert.strictEqual(status(alive, 'a1', 'UserPromptSubmit'), 'working');
  assert.strictEqual(status(alive, 'd1', 'SessionStart', 'UserPromptSubmit'), 'working'); // resumed
});

test('the session link is present only while Remote Control is connected', (t) => {
  const env = tempHome(t);
  const send = (remote) => {
    hook({ ...env, CLAUDE_CODE_BRIDGE_SESSION_ID: remote }, { hook_event_name: 'UserPromptSubmit', session_id: 'r', cwd: '/p' });
    return island(env).url;
  };
  assert.strictEqual(send('session_01Ab'), 'https://claude.ai/code/session_01Ab');
  assert.strictEqual(send('https://evil.example'), undefined);
  assert.strictEqual(send(''), undefined);
});

// Remote Control turned on later, or in the desktop app: hooks are not told.
test('the link comes from the session record when hooks do not have it', (t) => {
  const env = { ...tempHome(t), CLAUDE_PID: String(process.pid) };
  const records = path.join(env.CLAUDE_CONFIG_DIR, 'sessions');
  const record = (r) => fs.writeFileSync(path.join(records, process.pid + '.json'), JSON.stringify(r));
  fs.mkdirSync(records, { recursive: true });
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 'l', cwd: '/p' });
  hook(env, { hook_event_name: 'PermissionRequest', session_id: 'l', cwd: '/p', tool_name: 'Write' });
  assert.strictEqual(island(env).url, undefined);
  record({ sessionId: 'l', bridgeSessionId: 'session_New' });
  assert.strictEqual(island(env).status, 'waiting');
  assert.strictEqual(island(env).url, 'https://claude.ai/code/session_New');
  record({ sessionId: 'other', bridgeSessionId: 'session_New' });
  assert.strictEqual(island(env).url, undefined);
  record({ sessionId: 'l', bridgeSessionId: 'https://evil.example' });
  assert.strictEqual(island(env).url, undefined);
});

test('an unopened spare session does not take over the island', (t) => {
  const env = tempHome(t);
  const spare = { ...env, CLAUDE_PID: String(process.pid) };
  const records = path.join(env.CLAUDE_CONFIG_DIR, 'sessions');
  fs.mkdirSync(records, { recursive: true });
  fs.writeFileSync(path.join(records, process.pid + '.json'), JSON.stringify({ sessionId: 'spare', spare: true }));
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 'mine', cwd: '/p' });
  hook(spare, { hook_event_name: 'SessionStart', session_id: 'spare', cwd: '/p', source: 'startup' });
  assert.strictEqual(island(env).sessionId, 'mine');
  hook(spare, { hook_event_name: 'UserPromptSubmit', session_id: 'spare', cwd: '/p' });
  assert.strictEqual(island(env).sessionId, 'spare');
});

test('activity follows what the main agent is doing', () => {
  const act = (...events) => run(PROMPT, ...events).activity;
  assert.strictEqual(act(), 'thinking');
  assert.strictEqual(act(['PreToolUse', 'Edit']), 'editing');
  assert.strictEqual(act(['PreToolUse', 'mcp__x__y']), 'working');
  assert.strictEqual(act(['PreToolUse', 'Agent'], ['PreToolUse', 'Bash', 'a1'], ['PostToolBatch', undefined, 'a1']), 'delegating');
  assert.strictEqual(act(['PreToolUse', 'Edit'], ['PostToolBatch']), 'thinking');
  assert.strictEqual(act(['PreCompact']), 'compacting');
  assert.strictEqual(act(['PreCompact'], ['SessionStart', 'compact']), 'thinking');
  assert.strictEqual(act(['Stop']), undefined);
  assert.strictEqual(run(PROMPT, ['PreToolUse', 'Bash'], ['PermissionRequest', 'Bash']).status, 'waiting');
});

test('every tool has the right activity word', () => {
  const words = { Read: 'reading', WebFetch: 'reading', Glob: 'searching', Grep: 'searching', WebSearch: 'searching',
    Edit: 'editing', Write: 'editing', NotebookEdit: 'editing', Bash: 'running', PowerShell: 'running', Agent: 'delegating' };
  for (const [tool, word] of Object.entries(words)) assert.strictEqual(run(PROMPT, ['PreToolUse', tool]).activity, word, tool);
  assert.strictEqual(run(PROMPT, ['Stop', 'background']).activity, 'delegating');
  assert.strictEqual(run(PROMPT, ['PreCompact', 'auto', 'a1']).activity, 'thinking');
  assert.strictEqual(run(PROMPT, ['Stop'], ['PreToolUse', 'Bash']).status, 'working');
});

test('approvals survive unrelated events', () => {
  assert.strictEqual(run(PROMPT, ['PermissionRequest', 'Bash', 'a1'], ['Stop', 'background']).waitingFor, 'approval');
  assert.strictEqual(run(PROMPT, ['PermissionRequest', 'Bash'], ['Notification', 'elicitation_response']).waitingFor, 'approval');
});

test('background workflows count as running, and dying while asking is a crash', () => {
  assert.strictEqual(toEntry({ hook_event_name: 'Stop', background_tasks: [{ type: 'workflow' }] }).detail, 'background');
  assert.strictEqual(settleDead({ ...initialState('s'), turn: 'done', pending: { a1: 'Bash' } }).turn, 'crashed');
});

test('a nested session does not show the link of its parent', (t) => {
  const env = { ...tempHome(t), CLAUDE_PID: String(process.pid), CLAUDE_CODE_BRIDGE_SESSION_ID: 'session_A' };
  const records = path.join(env.CLAUDE_CONFIG_DIR, 'sessions');
  const record = (pid, bridgeSessionId) => fs.writeFileSync(path.join(records, pid + '.json'), JSON.stringify({ bridgeSessionId }));
  const url = () => {
    hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 'n', cwd: '/p' });
    return island(env).url;
  };
  fs.mkdirSync(records, { recursive: true });
  record(process.pid, 'session_A');
  assert.strictEqual(url(), 'https://claude.ai/code/session_A');
  record(1, 'session_A');
  assert.strictEqual(url(), undefined);
});

test('a session waiting for the user is not hidden by a busier one', (t) => {
  const env = tempHome(t);
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 'asks', cwd: '/p' });
  hook(env, { hook_event_name: 'PermissionRequest', session_id: 'asks', cwd: '/p', tool_name: 'Bash' });
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 'busy', cwd: '/p' });
  assert.strictEqual(island(env).sessionId, 'asks');
  hook(env, { hook_event_name: 'PostToolBatch', session_id: 'asks', cwd: '/p' });
  hook(env, { hook_event_name: 'PostToolBatch', session_id: 'busy', cwd: '/p' });
  assert.strictEqual(island(env).sessionId, 'busy');
});

test('an answered prompt stops waiting before the tool has finished', (t) => {
  const env = { ...tempHome(t), CLAUDE_PID: String(process.pid) };
  const records = path.join(env.CLAUDE_CONFIG_DIR, 'sessions');
  const record = (r) => { fs.mkdirSync(records, { recursive: true }); fs.writeFileSync(path.join(records, process.pid + '.json'), JSON.stringify(r)); };
  const status = () => island(env).status;
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 'q', cwd: '/p' });
  record({ sessionId: 'q', status: 'busy', statusUpdatedAt: Date.now() }); // still from before the question
  hook(env, { hook_event_name: 'PreToolUse', session_id: 'q', cwd: '/p', tool_name: 'Bash' });
  hook(env, { hook_event_name: 'PermissionRequest', session_id: 'q', cwd: '/p', tool_name: 'Bash' });
  assert.strictEqual(status(), 'waiting');
  record({ sessionId: 'q', status: 'waiting', statusUpdatedAt: Date.now() });
  assert.strictEqual(status(), 'waiting');
  record({ sessionId: 'other', status: 'busy', statusUpdatedAt: Date.now() });
  assert.strictEqual(status(), 'waiting');
  record({ sessionId: 'q', status: 'busy', statusUpdatedAt: Date.now() });
  assert.strictEqual(status(), 'working');
  assert.strictEqual(island(env).activity, 'running');
  fs.writeFileSync(path.join(records, process.pid + '.json'), 'damaged');
  assert.strictEqual(status(), 'waiting'); // falls back to the hooks
});
