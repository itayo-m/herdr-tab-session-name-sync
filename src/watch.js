'use strict';

const config = require('./config');
const { runLocked } = require('./sync');

// Optional foreground poller. The manifest event hooks already cover the normal
// case; this exists for people who want the tab name to track a session rename
// between agent lifecycle events.
const cfg = config.load();
let stopping = false;

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopping = true;
  });
}

process.stdout.write(
  `copilot.session-tabs: watching every ${cfg.watchIntervalMs}ms (ctrl+c to stop)\n`
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  while (!stopping) {
    try {
      runLocked(cfg, null);
    } catch (err) {
      process.stderr.write(`copilot.session-tabs: ${err.message}\n`);
    }
    await sleep(cfg.watchIntervalMs);
  }
})();
