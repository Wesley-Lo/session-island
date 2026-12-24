'use strict';
// Pure logic: hook payload -> log entry, and log entries -> session state.
const path = require('path');

const MAIN = 'main';
const STALE_MS = 30 * 60 * 1000;
const REMOTE_ID = /^session_\w+$/;

// What Claude is doing, by tool. Anything else (MCP tools) is just "working".
const ASKS = ['AskUserQuestion', 'ExitPlanMode'];
const ACTIVITY = {
  Read: 'reading', Glob: 'searching', Grep: 'searching', WebSearch: 'searching', WebFetch: 'reading',
  Edit: 'editing', Write: 'editing', NotebookEdit: 'editing',
  Bash: 'running', PowerShell: 'running',
  Agent: 'delegating',
};

// Keeps only what the island needs. Prompts, replies, commands, tool input
// and full paths must never reach the log.
function toEntry(input, { projectDir, pid, remoteId, now = Date.now() } = {}) {
  const event = input.hook_event_name;
  const entry = {
    t: now,
    event,
    project: path.basename(projectDir || input.cwd || '') || 'unknown',
  };
  if (input.agent_id) entry.agent = input.agent_id;
  if (Number(pid) > 0) entry.pid = Number(pid);
  if (REMOTE_ID.test(remoteId || '')) entry.remote = remoteId;

  if (event === 'SessionStart') entry.detail = input.source;
  else if (event === 'PreToolUse' || event === 'PermissionRequest') entry.detail = input.tool_name;
  else if (event === 'Notification') entry.detail = input.notification_type;
  else if (event === 'StopFailure') entry.detail = /^[a-z_]{1,40}$/.test(input.error) ? input.error : 'unknown'; // a code, never free text
  else if (event === 'Interrupt' || event === 'SessionEnd') entry.detail = input.reason;
  else if (event === 'UserPromptSubmit') {
    // Claude Code submits this prompt itself when background work reports back.
    if (String(input.prompt).startsWith('<task-notification>')) entry.detail = 'task';
  } else if (event === 'Stop') {
    // Background agents wake Claude again when they finish, so the session is
    // not done yet. Background shells (dev servers) can run forever: ignore them.
    const busy = (input.background_tasks || []).some((b) => b.type === 'subagent' || b.type === 'workflow');
    if (busy) entry.detail = 'background';
  }
  return entry;
}

function initialState(sessionId) {
  return {
    sessionId,
    project: 'unknown',
    turn: 'idle', // idle | working | done | error | interrupted | ended
    activity: null, // what a working turn is doing
    pending: {}, // agent -> tool waiting on the user
    askedAt: 0,
    startedAt: null,
    endedAt: null,
    updatedAt: 0,
    error: null,
    pid: null,
    remote: null, // Remote Control session ID, while connected
  };
}

function reduce(prev, e) {
  const s = { ...prev, pending: { ...prev.pending }, project: typeof e.project === 'string' ? e.project : prev.project, updatedAt: e.t };
  if (e.pid) s.pid = e.pid;
  s.remote = e.remote || null;
  const who = e.agent || MAIN;
  const finish = (turn) => {
    if (s.turn === 'working') s.endedAt = e.t;
    s.turn = turn;
  };
  const ask = (what, agent = who) => {
    s.pending[agent] = what;
    s.askedAt = e.t;
  };
  const start = () => Object.assign(s, { turn: 'working', activity: 'thinking', startedAt: e.t, endedAt: null, error: null });
  // Claude can resume by itself (background work finished, usage limit reset)
  // without a new prompt. Not after an interrupt: that would be a late event.
  const resume = () => {
    if (who === MAIN && ['idle', 'done', 'error'].includes(s.turn)) start();
  };

  // Turn-level events from a subagent say nothing about the main turn.
  if (e.agent && ['UserPromptSubmit', 'Stop', 'StopFailure', 'Interrupt'].includes(e.event)) return s;

  switch (e.event) {
    case 'SessionStart':
      if (e.detail === 'compact') s.activity = 'thinking';
      else Object.assign(s, { turn: 'idle', pending: {}, startedAt: null, endedAt: null, error: null });
      break;
    case 'UserPromptSubmit':
      delete s.pending[MAIN];
      // Background work reporting back continues the turn: keep its timer.
      if (e.detail !== 'task' || s.turn !== 'working') start();
      break;
    case 'PreCompact':
      if (who === MAIN) s.activity = 'compacting';
      break;
    case 'PreToolUse':
      resume();
      if (ASKS.includes(e.detail)) ask(e.detail);
      else if (who === MAIN) s.activity = ACTIVITY[e.detail] || 'working';
      break;
    case 'PermissionRequest':
      resume();
      ask(e.detail || 'tool');
      break;
    case 'Notification':
      if (e.detail === 'elicitation_response') {
        if (String(s.pending[MAIN]).startsWith('elicitation')) delete s.pending[MAIN];
      }
      // A permission_prompt repeats a PermissionRequest that is already pending.
      else if (e.detail !== 'permission_prompt' || !Object.keys(s.pending).length) ask(e.detail, MAIN);
      break;
    case 'PostToolBatch':
      delete s.pending[who];
      if (who === MAIN) s.activity = 'thinking';
      resume();
      break;
    case 'SubagentStop':
      if (e.agent) delete s.pending[e.agent];
      break;
    case 'Stop':
      if (e.detail === 'background') {
        delete s.pending[MAIN];
        s.activity = 'delegating';
      } else {
        s.pending = {}; // no agents left, so nobody can still be asking
        finish('done');
      }
      break;
    case 'StopFailure':
      delete s.pending[MAIN];
      finish('error');
      s.error = e.detail || 'unknown';
      break;
    case 'Interrupt':
      s.pending = {};
      finish('interrupted');
      break;
    case 'SessionEnd':
      s.pending = {};
      finish('ended');
      break;
  }
  return s;
}

// Corrects a session whose process is gone but never logged an end.
function settleDead(s) {
  if (s.turn === 'ended') return s;
  const active = s.turn === 'working' || Object.keys(s.pending).length > 0;
  return {
    ...s,
    turn: active ? 'crashed' : 'ended',
    pending: {},
    // The last event is the last time we know it was alive.
    endedAt: s.turn === 'working' ? s.updatedAt : s.endedAt,
  };
}

// Claude Code does not always tell the hooks about Remote Control, for example
// when it is turned on later. The session's own record has the link too.
function settleLink(s, record) {
  const id = record && record.sessionId === s.sessionId ? record.bridgeSessionId : null;
  return REMOTE_ID.test(id || '') ? { ...s, remote: id } : s;
}

// No hook says that the user answered, only that the tool finished, which can be
// much later. Claude Code's own record turns busy as soon as they answer.
function settleAnswered(s, record) {
  const answered = record && record.sessionId === s.sessionId && record.status === 'busy' && record.statusUpdatedAt > s.askedAt;
  return answered ? { ...s, pending: {} } : s;
}

function waitingFor(pending) {
  const tools = Object.values(pending).map(String);
  if (!tools.length) return null;
  if (tools.includes('AskUserQuestion') || tools.some((t) => t.startsWith('elicitation'))) return 'answer';
  if (tools.includes('ExitPlanMode')) return 'plan';
  return 'approval';
}

// What the island shows. Times are Unix seconds, matching the Swift ContentState.
function snapshot(s, now = Date.now()) {
  const waiting = waitingFor(s.pending);
  const status = waiting ? 'waiting' : s.turn;
  const active = status === 'working' || status === 'waiting';
  const out = {
    sessionId: s.sessionId,
    project: s.project,
    status,
    startedAt: s.startedAt === null ? null : s.startedAt / 1000,
    endedAt: active || s.endedAt === null ? null : s.endedAt / 1000,
    updatedAt: s.updatedAt / 1000,
    stale: active && now - s.updatedAt > STALE_MS,
  };
  if (waiting) out.waitingFor = waiting;
  if (status === 'working') out.activity = s.activity;
  if (s.remote) out.url = `https://claude.ai/code/${s.remote}`;
  if (status === 'error') out.error = s.error;
  return out;
}

module.exports = { STALE_MS, toEntry, initialState, reduce, settleDead, settleAnswered, settleLink, snapshot };
