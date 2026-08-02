'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { stateDir } = require('./config');

const STATE_VERSION = 2;
const statePath = () => path.join(stateDir(), 'tabs.json');
const lockPath = () => path.join(stateDir(), 'sync.lock');
const pendingPath = () => path.join(stateDir(), 'sync.pending');

const LOCK_STALE_MS = 15000;

function read() {
  let parsed = null;
  try {
    parsed = JSON.parse(fs.readFileSync(statePath(), 'utf8'));
  } catch {
    /* first run, or corrupted state we can safely rebuild */
  }

  if (parsed && parsed.tabs) {
    // v1 had no `panes` map. Migrate rather than discard: dropping `tabs` would
    // make every label this plugin already applied look like a manual rename.
    if (!parsed.panes) parsed.panes = {};
    if (!parsed.workspaces) parsed.workspaces = {};
    parsed.version = STATE_VERSION;
    return parsed;
  }

  return { version: STATE_VERSION, tabs: {}, panes: {}, workspaces: {} };
}

function write(state) {
  const file = statePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

function clear() {
  try {
    fs.unlinkSync(statePath());
  } catch {
    /* already gone */
  }
}

// Every event hook spawns its own process, so several syncs can race. The
// winner keeps the lock; losers drop a marker and exit, and the winner loops
// once more so the last event is never lost.
function acquireLock() {
  const file = lockPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      return true;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      let stale = true;
      try {
        stale = Date.now() - fs.statSync(file).mtimeMs > LOCK_STALE_MS;
      } catch {
        stale = true;
      }
      if (!stale) return false;
      try {
        fs.unlinkSync(file);
      } catch {
        /* another process cleaned it up first */
      }
    }
  }
  return false;
}

function releaseLock() {
  try {
    fs.unlinkSync(lockPath());
  } catch {
    /* already released */
  }
}

function markPending() {
  try {
    fs.mkdirSync(path.dirname(pendingPath()), { recursive: true });
    fs.writeFileSync(pendingPath(), String(Date.now()));
  } catch {
    /* best effort */
  }
}

function takePending() {
  try {
    fs.unlinkSync(pendingPath());
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  read,
  write,
  clear,
  acquireLock,
  releaseLock,
  markPending,
  takePending,
  statePath,
};
