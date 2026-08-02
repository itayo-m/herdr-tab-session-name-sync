'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

let cachedBin = null;

// Herdr injects HERDR_BIN_PATH into plugin commands. When the plugin is run by
// hand (or from the watch pane) we still need a working binary, and spawning
// through a shell would break argument quoting for labels that contain spaces,
// so resolve the executable off PATH ourselves instead.
function resolveBin() {
  if (cachedBin) return cachedBin;

  const injected = process.env.HERDR_BIN_PATH;
  if (injected && fs.existsSync(injected)) {
    cachedBin = injected;
    return cachedBin;
  }

  const isWindows = process.platform === 'win32';
  const exts = isWindows
    ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    : [''];
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `herdr${ext}`);
      try {
        if (fs.statSync(candidate).isFile()) {
          cachedBin = candidate;
          return cachedBin;
        }
      } catch {
        /* not here, keep looking */
      }
    }
  }

  cachedBin = injected || 'herdr';
  return cachedBin;
}

function run(args) {
  const bin = resolveBin();
  const res = spawnSync(bin, args, {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });

  if (res.error) {
    throw new Error(`failed to run "${bin} ${args.join(' ')}": ${res.error.message}`);
  }

  const stdout = (res.stdout || '').trim();
  let payload = null;
  if (stdout) {
    try {
      payload = JSON.parse(stdout);
    } catch {
      /* non-JSON output, handled below */
    }
  }

  if (payload && payload.error) {
    const err = new Error(payload.error.message || 'herdr returned an error');
    err.code = payload.error.code;
    throw err;
  }

  if (res.status !== 0) {
    const stderr = (res.stderr || '').trim();
    throw new Error(`herdr ${args.join(' ')} exited ${res.status}${stderr ? `: ${stderr}` : ''}`);
  }

  return payload ? payload.result : null;
}

const listPanes = () => run(['pane', 'list']).panes || [];
const listTabs = () => run(['tab', 'list']).tabs || [];
const renameTab = (tabId, label) => run(['tab', 'rename', tabId, label]);
const renameWorkspace = (workspaceId, label) => run(['workspace', 'rename', workspaceId, label]);
const renamePane = (paneId, label) => run(['pane', 'rename', paneId, label]);
const clearPaneName = (paneId) => run(['pane', 'rename', paneId, '--clear']);

const SOURCE = 'copilot.session-tabs';

// `--agent` scopes the metadata to the detected agent, so Herdr drops it by
// itself if a different agent (or a plain shell) takes over the terminal.
function setDisplayAgent(paneId, label, agent, icon) {
  const args = ['pane', 'report-metadata', paneId, '--source', SOURCE, '--display-agent', label];
  if (agent) args.push('--agent', agent);
  if (icon) args.push('--token', `harness_icon=${icon}`);
  else args.push('--clear-token', 'harness_icon');
  return run(args);
}

const clearDisplayAgent = (paneId) =>
  run([
    'pane',
    'report-metadata',
    paneId,
    '--source',
    SOURCE,
    '--clear-display-agent',
    '--clear-token',
    'harness_icon',
  ]);

module.exports = {
  run,
  resolveBin,
  listPanes,
  listTabs,
  renameTab,
  renameWorkspace,
  renamePane,
  clearPaneName,
  setDisplayAgent,
  clearDisplayAgent,
};
