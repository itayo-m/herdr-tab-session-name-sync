'use strict';

const herdr = require('./herdr');
const state = require('./state');

// Undo every rename this plugin is still responsible for and forget the state,
// so the next sync starts from a clean slate.
function main() {
  const store = state.read();
  let tabsRestored = 0;
  let panesRestored = 0;

  for (const tab of herdr.listTabs()) {
    const entry = store.tabs[tab.tab_id];
    if (!entry) continue;
    if ((tab.label || '').trim() !== entry.applied) continue;

    try {
      herdr.renameTab(tab.tab_id, String(tab.number));
      tabsRestored += 1;
    } catch (err) {
      if (err.code !== 'tab_not_found') throw err;
    }
  }

  for (const pane of herdr.listPanes()) {
    const entry = store.panes[pane.pane_id];
    if (!entry) continue;

    try {
      if (entry.label && (pane.label || '').trim() === entry.label) {
        herdr.clearPaneName(pane.pane_id);
        panesRestored += 1;
      }
      if (entry.displayAgent) herdr.clearDisplayAgent(pane.pane_id);
    } catch (err) {
      if (err.code !== 'pane_not_found') throw err;
    }
  }

  state.clear();
  process.stdout.write(
    `copilot.session-tabs: restored ${tabsRestored} tab(s) and ${panesRestored} pane(s)\n`
  );
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    process.stderr.write(`copilot.session-tabs: ${err.message}\n`);
    process.exit(1);
  }
}
