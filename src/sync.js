'use strict';

const config = require('./config');
const herdr = require('./herdr');
const state = require('./state');
const { displayLabelFor, iconForPane, labelForPane } = require('./naming');

function log(cfg, message) {
  if (cfg.debug) process.stdout.write(`copilot.session-tabs: ${message}\n`);
}

// A tab that has never been renamed carries its index as the label.
const defaultTabLabel = (tab) => String(tab.number);

function isDefaultTabLabel(tab) {
  const label = (tab.label || '').trim();
  return label === '' || label === defaultTabLabel(tab);
}

// The tab label must track the *focused* pane. A background pane churning
// through agent_status_changed events must not steal the tab label, so the
// event pane is only a last resort for tabs that hold no focus at all.
function pickPane(panes, eventPaneId, previousSourceId) {
  const focused = panes.find((p) => p.focused);
  if (focused) return focused;

  if (previousSourceId) {
    const previous = panes.find((p) => p.pane_id === previousSourceId);
    if (previous) return previous;
  }

  if (eventPaneId) {
    const fromEvent = panes.find((p) => p.pane_id === eventPaneId);
    if (fromEvent) return fromEvent;
  }

  return panes[0];
}

function eventPaneId() {
  const raw = process.env.HERDR_PLUGIN_EVENT_JSON;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const id = parsed && parsed.data && parsed.data.pane_id;
      if (id) return id;
    } catch {
      /* fall through to the env var */
    }
  }
  return process.env.HERDR_PANE_ID || null;
}

function ignorableTarget(err) {
  return (
    err.code === 'tab_not_found' ||
    err.code === 'pane_not_found' ||
    err.code === 'workspace_not_found'
  );
}

/**
 * Every managed pane gets the name of the session running *in that pane*.
 * This is deliberately independent of focus: two agent sessions split into
 * one tab must stay individually identifiable in the agent sidebar.
 */
function syncPanes(cfg, panes, tabsById, store) {
  let dirty = false;
  if (!cfg.namePanes && !cfg.setDisplayAgent) return dirty;

  for (const pane of panes) {
    const entry = store.panes[pane.pane_id] || null;
    const currentLabel = (pane.label || '').trim();
    const currentAgent = (pane.display_agent || '').trim();
    const label = labelForPane(pane, tabsById.get(pane.tab_id), cfg, cfg.paneTemplate);
    const icon = iconForPane(pane, cfg);
    if (!label) continue;

    // One token cannot be split by Herdr's " · ", so inlining the icon is the
    // only way to render "icon name" without a separator between them.
    const displayLabel = displayLabelFor(label, icon, cfg);
    const reportedIcon = cfg.inlineIcon ? null : icon;

    // A pane label is empty until somebody sets one, so "empty or ours" is the
    // whole test for "safe to write".
    if (cfg.namePanes && currentLabel !== label) {
      const ours = entry ? entry.label : null;
      // Same self-healing rule as tabs: a pane already carrying its own session
      // name is ours, even if we have no state for it.
      const free =
        !cfg.respectManualRenames ||
        currentLabel === '' ||
        currentLabel === ours ||
        currentLabel === label;
      if (free) {
        try {
          herdr.renamePane(pane.pane_id, label);
          dirty = true;
          log(cfg, `pane ${pane.pane_id} -> "${label}"`);
        } catch (err) {
          if (!ignorableTarget(err)) throw err;
        }
      } else {
        log(cfg, `skipping pane ${pane.pane_id}: label "${currentLabel}" looks manual`);
      }
    }

    // display_agent is plugin-owned metadata, so no manual-rename guard here.
    if (cfg.setDisplayAgent && (currentAgent !== displayLabel || !entry || entry.icon !== reportedIcon)) {
      try {
        herdr.setDisplayAgent(pane.pane_id, displayLabel, pane.agent, reportedIcon);
        dirty = true;
        log(cfg, `display-agent ${pane.pane_id} -> "${displayLabel}"`);
      } catch (err) {
        if (!ignorableTarget(err)) throw err;
      }
    }

    const next = {
      label: cfg.namePanes ? label : entry && entry.label,
      displayAgent: cfg.setDisplayAgent ? displayLabel : entry && entry.displayAgent,
      icon: cfg.setDisplayAgent ? reportedIcon : entry && entry.icon,
      at: Date.now(),
    };
    if (
      !entry ||
      entry.label !== next.label ||
      entry.displayAgent !== next.displayAgent ||
      entry.icon !== next.icon
    ) {
      store.panes[pane.pane_id] = next;
      dirty = true;
    }
  }

  return dirty;
}

/** Drop names from panes the agent has left, and forget panes that are gone. */
function reapPanes(cfg, panesById, managedIds, store) {
  let dirty = false;

  for (const paneId of Object.keys(store.panes)) {
    if (managedIds.has(paneId)) continue;
    const entry = store.panes[paneId];
    const pane = panesById.get(paneId);

    if (pane && cfg.restoreOnExit) {
      try {
        if (entry.label && (pane.label || '').trim() === entry.label) {
          herdr.clearPaneName(paneId);
          log(cfg, `cleared pane name on ${paneId}`);
        }
        if (entry.displayAgent || entry.icon) herdr.clearDisplayAgent(paneId);
      } catch (err) {
        if (!ignorableTarget(err)) throw err;
      }
    }

    delete store.panes[paneId];
    dirty = true;
  }

  return dirty;
}

/** The tab label tracks the focused (or event) pane, which is the desired UX. */
function syncTabs(cfg, tabs, managedByTab, focusPaneId, store) {
  let dirty = false;

  for (const tab of tabs) {
    const entry = store.tabs[tab.tab_id];
    const currentLabel = (tab.label || '').trim();
    const managed = managedByTab.get(tab.tab_id);

    if (!managed || managed.length === 0) {
      if (entry && cfg.restoreOnExit && currentLabel === entry.applied) {
        applyTabLabel(cfg, tab, defaultTabLabel(tab));
        log(cfg, `restored ${tab.tab_id} to "${defaultTabLabel(tab)}"`);
      }
      if (entry) {
        delete store.tabs[tab.tab_id];
        dirty = true;
      }
      continue;
    }

    const pane = pickPane(managed, focusPaneId, entry ? entry.source : null);
    const label = labelForPane(pane, tab, cfg);
    if (!label) continue;

    if (cfg.respectManualRenames) {
      const ours = entry ? entry.applied : null;
      // A label matching the session name of any pane in this tab was almost
      // certainly written by us. Recognising that keeps the plugin working
      // after state loss, an upgrade, or a fresh install over named tabs,
      // instead of freezing the tab forever as "manually renamed".
      const selfApplied = managed.some((p) => labelForPane(p, tab, cfg) === currentLabel);
      const untouched =
        isDefaultTabLabel(tab) || selfApplied || (ours !== null && currentLabel === ours);
      if (!untouched) {
        log(cfg, `skipping ${tab.tab_id}: label "${currentLabel}" looks manual`);
        continue;
      }
    }

    if (currentLabel === label) continue;

    applyTabLabel(cfg, tab, label);
    store.tabs[tab.tab_id] = { applied: label, source: pane.pane_id, at: Date.now() };
    dirty = true;
    log(cfg, `tab ${tab.tab_id} -> "${label}"`);
  }

  return dirty;
}

function applyTabLabel(cfg, tab, label) {
  try {
    if (cfg.target === 'tab' || cfg.target === 'both') herdr.renameTab(tab.tab_id, label);
    if (cfg.target === 'workspace' || cfg.target === 'both') {
      herdr.renameWorkspace(tab.workspace_id, label);
    }
  } catch (err) {
    // A tab can disappear between listing and renaming; that is not fatal.
    if (!ignorableTarget(err)) throw err;
  }
}

function syncOnce(cfg, focusPaneId) {
  const panes = herdr.listPanes();
  const tabs = herdr.listTabs();
  const store = state.read();
  if (!store.panes) store.panes = {};

  const tabsById = new Map(tabs.map((tab) => [tab.tab_id, tab]));
  const panesById = new Map(panes.map((pane) => [pane.pane_id, pane]));

  const managed = panes.filter((pane) => {
    const agent = (pane.agent || '').toLowerCase();
    return agent && cfg.agents.includes(agent) && pane.tab_id;
  });

  const managedByTab = new Map();
  for (const pane of managed) {
    if (!managedByTab.has(pane.tab_id)) managedByTab.set(pane.tab_id, []);
    managedByTab.get(pane.tab_id).push(pane);
  }

  let dirty = false;
  dirty = syncPanes(cfg, managed, tabsById, store) || dirty;
  dirty = reapPanes(cfg, panesById, new Set(managed.map((p) => p.pane_id)), store) || dirty;
  dirty = syncTabs(cfg, tabs, managedByTab, focusPaneId, store) || dirty;

  for (const tabId of Object.keys(store.tabs)) {
    if (!tabsById.has(tabId)) {
      delete store.tabs[tabId];
      dirty = true;
    }
  }

  if (dirty) state.write(store);
  return dirty;
}

function runLocked(cfg, focusPaneId) {
  if (!cfg.enabled) return false;

  if (!state.acquireLock()) {
    // Another sync owns the lock; make sure it runs at least once more.
    state.markPending();
    return false;
  }

  try {
    for (let pass = 0; pass < 4; pass += 1) {
      state.takePending();
      syncOnce(cfg, focusPaneId);
      if (!state.takePending()) break;
    }
  } finally {
    state.releaseLock();
  }
  return true;
}

function main() {
  runLocked(config.load(), eventPaneId());
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    process.stderr.write(`copilot.session-tabs: ${err.message}\n`);
    process.exit(1);
  }
}

module.exports = { syncOnce, runLocked, main, pickPane, isDefaultTabLabel };
