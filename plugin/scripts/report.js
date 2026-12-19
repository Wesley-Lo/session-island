'use strict';
// Hook entry point. It must never disturb Claude: no stdout, always exit 0.
const fs = require('fs');
const os = require('os');
const path = require('path');

// A session started from inside another one inherits its Remote Control ID.
// Claude Code's own session records show who it really belongs to. They are
// undocumented, so if they cannot be read the ID is kept.
function ownRemoteId() {
  const id = process.env.CLAUDE_CODE_BRIDGE_SESSION_ID;
  if (!id) return undefined;
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'sessions');
  try {
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.json') || file === `${process.env.CLAUDE_PID}.json`) continue;
      try {
        if (JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')).bridgeSessionId === id) return undefined;
      } catch {
        // Being rewritten right now: skip it.
      }
    }
  } catch {
    // No records.
  }
  return id;
}

async function main() {
  const { toEntry } = require('../lib/state');
  const store = require('../lib/store');
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  store.append(input.session_id, toEntry(input, {
    projectDir: process.env.CLAUDE_PROJECT_DIR,
    pid: process.env.CLAUDE_PID,
    remoteId: ownRemoteId(),
  }));
  if (input.hook_event_name === 'SessionStart') store.prune();
  // Does nothing unless relay.js setup was run.
  if (['SessionStart', 'UserPromptSubmit'].includes(input.hook_event_name)) require('../lib/relay').startInBackground();
}

main().catch((err) => {
  try {
    // err.message can quote the payload (JSON.parse does), so log only its type.
    const dir = require('../lib/store').homeDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'errors.log'), `${new Date().toISOString()} ${err.code || err.name}\n`);
  } catch {
    // Nothing left to do.
  }
}).finally(() => { process.exitCode = 0; });
