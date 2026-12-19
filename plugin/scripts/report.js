'use strict';
// Hook entry point. It must never disturb Claude: no stdout, always exit 0.
const fs = require('fs');
const path = require('path');

async function main() {
  const { toEntry } = require('../lib/state');
  const store = require('../lib/store');
  const records = require('../lib/records');
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const { CLAUDE_PID: pid, CLAUDE_CODE_BRIDGE_SESSION_ID: remoteId } = process.env;
  store.append(input.session_id, toEntry(input, {
    projectDir: process.env.CLAUDE_PROJECT_DIR,
    pid,
    remoteId: remoteId && !records.belongsToAnother(remoteId, pid) ? remoteId : undefined,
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
