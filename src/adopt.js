'use strict';

const config = require('./config');
const herdr = require('./herdr');
const state = require('./state');
const { labelForPane } = require('./naming');

function targetTabId() {
  if (process.env.HERDR_TAB_ID) return process.env.HERDR_TAB_ID;
  const raw = process.env.HERDR_PLUGIN_CONTEXT_JSON;
  if (raw) {
    try {
      const ctx = JSON.parse(raw);
      if (ctx && ctx.tab_id) return ctx.tab_id;
    } catch {
      /* fall through to the focused tab */
    }
  }
  const focused = herdr.listTabs().find((tab) => tab.focused);
  return focused ? focused.tab_id : null;
}

// Force a takeover of one tab whose label was set by hand, without turning
// `respectManualRenames` off globally.
function main() {
  const cfg = config.load();
  const tabId = targetTabId();
  if (!tabId) {
    process.stderr.write('copilot.session-tabs: no tab to adopt\n');
    process.exit(1);
  }

  const tab = herdr.listTabs().find((t) => t.tab_id === tabId);
  if (!tab) {
    process.stderr.write(`copilot.session-tabs: tab ${tabId} not found\n`);
    process.exit(1);
  }

  const panes = herdr
    .listPanes()
    .filter((p) => p.tab_id === tabId && cfg.agents.includes((p.agent || '').toLowerCase()));

  const pane = panes.find((p) => p.pane_id === process.env.HERDR_PANE_ID) || panes[0];
  if (!pane) {
    process.stderr.write(`copilot.session-tabs: no ${cfg.agents.join('/')} pane in ${tabId}\n`);
    process.exit(1);
  }

  const label = labelForPane(pane, tab, cfg);
  if (!label) {
    process.stderr.write(`copilot.session-tabs: ${pane.pane_id} has no session name yet\n`);
    process.exit(1);
  }

  herdr.renameTab(tabId, label);
  const store = state.read();
  store.tabs[tabId] = { applied: label, source: pane.pane_id, at: Date.now() };
  state.write(store);
  process.stdout.write(`copilot.session-tabs: adopted ${tabId} as "${label}"\n`);
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    process.stderr.write(`copilot.session-tabs: ${err.message}\n`);
    process.exit(1);
  }
}
