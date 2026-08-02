'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { pickPane } = require('../src/sync');
const {
  sessionNameFromPane,
  labelForPane,
  iconForPane,
  displayLabelFor,
  basename,
  sanitize,
} = require('../src/naming');
const { DEFAULTS, migrateConfig } = require('../src/config');

// Build a config the way config.load() would, without touching the real
// config file on the machine running the tests.
function cfg(overrides = {}) {
  const merged = { ...DEFAULTS, ...overrides };
  merged.stripRegexes = merged.stripPatterns.map((p) => new RegExp(p, 'i'));
  merged.ignoreRegexes = merged.ignoreTitles.map((p) => new RegExp(p, 'i'));
  return merged;
}

const pane = (id, title, extra = {}) => ({
  pane_id: id,
  tab_id: 'w1:t1',
  agent: 'copilot',
  focused: false,
  terminal_title_stripped: title,
  ...extra,
});

test('session name is taken from the terminal title', () => {
  const c = cfg();
  assert.equal(
    sessionNameFromPane({ terminal_title_stripped: 'Author Bicep module - GitHub Copilot' }, c),
    'Author Bicep module'
  );
});

test('OpenCode session name is taken from the terminal title', () => {
  const c = cfg();
  assert.equal(
    sessionNameFromPane({ agent: 'opencode', terminal_title_stripped: 'OC | Itay-test' }, c),
    'Itay-test'
  );
});

test('placeholder titles are not treated as session names', () => {
  const c = cfg({ fallbackToPaneTitle: false });
  assert.equal(sessionNameFromPane({ terminal_title_stripped: 'GitHub Copilot' }, c), null);
  assert.equal(sessionNameFromPane({ terminal_title_stripped: 'OpenCode' }, c), null);
  assert.equal(sessionNameFromPane({ terminal_title_stripped: '' }, c), null);
});

test('Copilot and OpenCode are managed by default', () => {
  assert.deepEqual(DEFAULTS.agents, ['copilot', 'opencode']);
});

test('managed agents expose harness icons for sidebar rows', () => {
  const c = cfg();
  assert.equal(iconForPane({ agent: 'copilot' }, c), '\uec1e');
  assert.equal(iconForPane({ agent: 'opencode' }, c), '\u25a3');
  assert.equal(iconForPane({ agent: 'claude' }, c), '');
});

test('inlineIcon folds the harness mark into the display agent', () => {
  const off = cfg();
  const on = cfg({ inlineIcon: true });

  // Default keeps the icon in its own $harness_icon token.
  assert.equal(displayLabelFor('Fix Login', '\uec1e', off), 'Fix Login');
  // Enabled renders as one token, so Herdr inserts no " · " between them.
  assert.equal(displayLabelFor('Fix Login', '\uec1e', on), '\uec1e Fix Login');
  // An agent with no configured mark must not gain a leading space.
  assert.equal(displayLabelFor('Fix Login', '', on), 'Fix Login');
});

test('legacy generated config is migrated to OpenCode defaults', () => {
  const result = migrateConfig({
    agents: ['copilot'],
    stripPatterns: ['\\s*[-\u2013\u2014]\\s*GitHub\\s+Copilot\\s*$'],
    ignoreTitles: ['^\\s*$', '^GitHub\\s+Copilot$', '^copilot$', '^\\s*[-\u2013\u2014]\\s*$'],
  });

  assert.equal(result.migrated, true);
  assert.deepEqual(result.user.agents, DEFAULTS.agents);
  assert.deepEqual(result.user.stripPatterns, DEFAULTS.stripPatterns);
  assert.deepEqual(result.user.ignoreTitles, DEFAULTS.ignoreTitles);
});

test('config migration preserves customized agent and title settings', () => {
  const custom = {
    agents: ['copilot', 'claude'],
    stripPatterns: ['custom'],
    ignoreTitles: ['ignored'],
  };
  const result = migrateConfig(custom);

  assert.equal(result.migrated, true);
  assert.deepEqual(result.user.agents, custom.agents);
  assert.deepEqual(result.user.stripPatterns, custom.stripPatterns);
  assert.deepEqual(result.user.ignoreTitles, custom.ignoreTitles);
});

test('control characters are stripped and whitespace collapsed', () => {
  assert.equal(sanitize('weird\u0007ctrl   chars'), 'weird ctrl chars');
});

test('labels are truncated to maxLength', () => {
  const c = cfg({ maxLength: 10 });
  const label = labelForPane(pane('w1:p1', 'A very long session name - GitHub Copilot'), null, c);
  assert.ok(label.length <= 10, `expected <=10 chars, got ${label.length}`);
  assert.ok(label.endsWith('\u2026'));
});

test('basename handles both path separators', () => {
  assert.equal(basename('C:\\Users\\me\\Code\\Vulcan'), 'Vulcan');
  assert.equal(basename('/home/me/code/vulcan'), 'vulcan');
});

// --- the split-tab regression ------------------------------------------------

test('each pane resolves its own session name, regardless of focus', () => {
  const c = cfg();
  const a = pane('w1:p1', 'Create Herdr Plugin - GitHub Copilot', { focused: true });
  const b = pane('w1:p2', 'List Directory Contents - GitHub Copilot');

  assert.equal(labelForPane(a, null, c), 'Create Herdr Plugin');
  assert.equal(labelForPane(b, null, c), 'List Directory Contents');
});

test('tab follows the focused pane, not the pane that emitted the event', () => {
  const panes = [pane('w1:p1', 'A'), pane('w1:p2', 'B', { focused: true })];

  // Regression: a background pane churning agent_status_changed events used to
  // steal the tab label away from the focused pane.
  assert.equal(pickPane(panes, 'w1:p1', null).pane_id, 'w1:p2');
});

test('tab keeps its previous source pane when nothing in it is focused', () => {
  const panes = [pane('w1:p1', 'A'), pane('w1:p2', 'B')];
  assert.equal(pickPane(panes, 'w1:p1', 'w1:p2').pane_id, 'w1:p2');
});

test('event pane is the fallback for an unfocused tab with no history', () => {
  const panes = [pane('w1:p1', 'A'), pane('w1:p2', 'B')];
  assert.equal(pickPane(panes, 'w1:p2', null).pane_id, 'w1:p2');
  assert.equal(pickPane(panes, null, null).pane_id, 'w1:p1');
});

test('a stale previous source that no longer exists does not break selection', () => {
  const panes = [pane('w1:p1', 'A')];
  assert.equal(pickPane(panes, null, 'w1:p9').pane_id, 'w1:p1');
});

// --- state migration ---------------------------------------------------------

test('v1 state is migrated instead of discarded', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cst-state-'));
  const previous = process.env.HERDR_PLUGIN_STATE_DIR;
  process.env.HERDR_PLUGIN_STATE_DIR = dir;

  try {
    // Dropping `tabs` on upgrade would make every label the plugin already
    // applied look like a manual rename, freezing those tabs forever.
    const v1 = { version: 1, tabs: { 'w1:t1': { applied: 'Old Session' } }, workspaces: {} };
    fs.writeFileSync(path.join(dir, 'tabs.json'), JSON.stringify(v1), 'utf8');

    delete require.cache[require.resolve('../src/state')];
    const state = require('../src/state');
    const store = state.read();

    assert.equal(store.tabs['w1:t1'].applied, 'Old Session');
    assert.deepEqual(store.panes, {});
  } finally {
    if (previous === undefined) delete process.env.HERDR_PLUGIN_STATE_DIR;
    else process.env.HERDR_PLUGIN_STATE_DIR = previous;
    fs.rmSync(dir, { recursive: true, force: true });
    delete require.cache[require.resolve('../src/state')];
  }
});
