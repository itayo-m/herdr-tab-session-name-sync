'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CONFIG_VERSION = 2;
const LEGACY_DEFAULTS = {
  agents: ['copilot'],
  stripPatterns: ['\\s*[-\u2013\u2014]\\s*GitHub\\s+Copilot\\s*$'],
  ignoreTitles: ['^\\s*$', '^GitHub\\s+Copilot$', '^copilot$', '^\\s*[-\u2013\u2014]\\s*$'],
};

const DEFAULTS = {
  enabled: true,

  // Which detected agent kinds this plugin manages.
  agents: ['copilot', 'opencode'],

  // What gets renamed: "tab", "workspace", or "both".
  target: 'tab',

  // Each pane keeps its own session name, independent of which pane is focused.
  // This is what makes two agents in one split tab distinguishable.
  namePanes: true,

  // Replaces the agent kind on the sidebar row with the session name.
  setDisplayAgent: true,

  // Reported as the $harness_icon sidebar token when display-agent naming is enabled.
  agentIcons: {
    copilot: '\uec1e',
    opencode: '\u25a3',
  },

  // Herdr joins two sidebar tokens with " · ", so ["$harness_icon", "agent"]
  // reads "icon · name". Set this to fold the icon into the display agent
  // instead, which renders as one token: "icon name". The $harness_icon token
  // is left empty in that case so the mark never shows up twice.
  inlineIcon: false,

  // Applied to the terminal title to recover the bare session name.
  stripPatterns: [
    '\\s*[-\u2013\u2014]\\s*GitHub\\s+Copilot\\s*$',
    '^OC\\s*\\|\\s*',
  ],

  // Titles that are not real session names yet.
  ignoreTitles: [
    '^\\s*$',
    '^GitHub\\s+Copilot$',
    '^copilot$',
    '^OpenCode$',
    '^\\s*[-\u2013\u2014]\\s*$',
  ],

  // Before an agent names a session, fall back to Herdr's screen-scraped pane
  // title (usually the current prompt) instead of leaving the tab number.
  fallbackToPaneTitle: true,

  // Tokens: {name} {agent} {status} {dir} {cwd} {number} {workspace}
  template: '{name}',

  // Template for the per-pane name. Defaults to `template` when null.
  paneTemplate: null,

  maxLength: 40,
  ellipsis: '\u2026',

  // Never overwrite a label a human chose.
  respectManualRenames: true,

  // Put the default numeric label back when the managed agent leaves the tab.
  restoreOnExit: true,

  // Poll interval for `src/watch.js` only; events drive the normal flow.
  watchIntervalMs: 1500,

  debug: false,
};

function pluginDir(envVar, fallbackLeaf) {
  const fromEnv = process.env[envVar];
  if (fromEnv) return fromEnv;
  return path.join(os.homedir(), '.herdr', 'plugins', 'copilot.session-tabs', fallbackLeaf);
}

const configDir = () => pluginDir('HERDR_PLUGIN_CONFIG_DIR', 'config');
const stateDir = () => pluginDir('HERDR_PLUGIN_STATE_DIR', 'state');
const configPath = () => path.join(configDir(), 'config.json');

function load() {
  const file = configPath();
  let user = {};
  let loaded = false;

  try {
    user = JSON.parse(fs.readFileSync(file, 'utf8'));
    loaded = true;
  } catch (err) {
    if (err.code === 'ENOENT') {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(
          file,
          `${JSON.stringify({ ...DEFAULTS, configVersion: CONFIG_VERSION }, null, 2)}\n`,
          'utf8'
        );
      } catch {
        /* config seeding is best effort */
      }
    } else {
      process.stderr.write(`copilot.session-tabs: ignoring invalid config at ${file}: ${err.message}\n`);
    }
  }

  const migration = migrateConfig(user);
  user = migration.user;
  if (loaded && migration.migrated) {
    try {
      fs.writeFileSync(file, `${JSON.stringify(user, null, 2)}\n`, 'utf8');
    } catch (err) {
      process.stderr.write(`copilot.session-tabs: could not migrate config at ${file}: ${err.message}\n`);
    }
  }

  const merged = { ...DEFAULTS, ...user };
  merged.agents = (Array.isArray(merged.agents) ? merged.agents : DEFAULTS.agents).map((a) =>
    String(a).toLowerCase()
  );
  merged.agentIcons =
    merged.agentIcons && typeof merged.agentIcons === 'object' && !Array.isArray(merged.agentIcons)
      ? merged.agentIcons
      : DEFAULTS.agentIcons;
  merged.stripRegexes = compile(merged.stripPatterns, DEFAULTS.stripPatterns);
  merged.ignoreRegexes = compile(merged.ignoreTitles, DEFAULTS.ignoreTitles);
  merged.maxLength = clampInt(merged.maxLength, 4, 80, DEFAULTS.maxLength);
  merged.watchIntervalMs = clampInt(merged.watchIntervalMs, 250, 60000, DEFAULTS.watchIntervalMs);
  if (!['tab', 'workspace', 'both'].includes(merged.target)) merged.target = DEFAULTS.target;
  return merged;
}

function migrateConfig(user) {
  const current = user && typeof user === 'object' && !Array.isArray(user) ? user : {};
  if (Number(current.configVersion) >= CONFIG_VERSION) {
    return { user: current, migrated: false };
  }

  const next = { ...current, configVersion: CONFIG_VERSION };
  if (sameArray(current.agents, LEGACY_DEFAULTS.agents)) next.agents = DEFAULTS.agents;
  if (sameArray(current.stripPatterns, LEGACY_DEFAULTS.stripPatterns)) {
    next.stripPatterns = DEFAULTS.stripPatterns;
  }
  if (sameArray(current.ignoreTitles, LEGACY_DEFAULTS.ignoreTitles)) {
    next.ignoreTitles = DEFAULTS.ignoreTitles;
  }
  return { user: next, migrated: true };
}

function sameArray(left, right) {
  return (
    Array.isArray(left) &&
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function compile(patterns, fallback) {
  const source = Array.isArray(patterns) ? patterns : fallback;
  const out = [];
  for (const pattern of source) {
    try {
      out.push(new RegExp(pattern, 'i'));
    } catch (err) {
      process.stderr.write(`copilot.session-tabs: skipping bad pattern ${pattern}: ${err.message}\n`);
    }
  }
  return out;
}

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

module.exports = { DEFAULTS, load, migrateConfig, configDir, stateDir, configPath };
