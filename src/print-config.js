'use strict';

const config = require('./config');

const cfg = config.load();
process.stdout.write(`config file : ${config.configPath()}\n`);
process.stdout.write(`state dir   : ${config.stateDir()}\n`);
process.stdout.write(`\n${JSON.stringify(
  {
    enabled: cfg.enabled,
    agents: cfg.agents,
    target: cfg.target,
    template: cfg.template,
    maxLength: cfg.maxLength,
    respectManualRenames: cfg.respectManualRenames,
    restoreOnExit: cfg.restoreOnExit,
    debug: cfg.debug,
  },
  null,
  2
)}\n`);
