'use strict';
// Claude Code keeps a small live record of each session. It is not documented,
// so everything here must keep working when a record is missing or different.
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'sessions');

function read(pid) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir(), `${pid}.json`), 'utf8'));
  } catch {
    return null; // missing, or being rewritten right now
  }
}

/** A session started from inside another one inherits its Remote Control ID. */
function belongsToAnother(remoteId, pid) {
  try {
    return fs.readdirSync(dir())
      .filter((f) => f.endsWith('.json') && f !== `${pid}.json`)
      .some((f) => read(f.slice(0, -'.json'.length))?.bridgeSessionId === remoteId);
  } catch {
    return false;
  }
}

module.exports = { read, belongsToAnother };
