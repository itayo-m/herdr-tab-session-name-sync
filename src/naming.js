'use strict';

// Strip C0/C1 controls and collapse whitespace so a label always renders.
function sanitize(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(value, maxLength, ellipsis) {
  const chars = Array.from(value);
  if (chars.length <= maxLength) return value;
  const suffix = Array.from(ellipsis || '');
  const keep = Math.max(1, maxLength - suffix.length);
  return `${chars.slice(0, keep).join('').trimEnd()}${ellipsis || ''}`;
}

// Supported agents publish their session names as OSC terminal titles, which
// Herdr surfaces on the pane. The pane `title` field is a screen-scraped
// fallback and can hold the raw prompt, so it is only used when the terminal
// title has nothing usable.
function sessionNameFromPane(pane, config) {
  const candidates = [pane.terminal_title_stripped, pane.terminal_title];
  if (config.fallbackToPaneTitle) candidates.push(pane.title);

  for (const candidate of candidates) {
    let name = sanitize(candidate);
    if (!name) continue;

    for (const re of config.stripRegexes) name = sanitize(name.replace(re, ''));
    if (!name) continue;
    if (config.ignoreRegexes.some((re) => re.test(name))) continue;

    return name;
  }
  return null;
}

function basename(cwd) {
  if (!cwd) return '';
  // Handle both separators explicitly: the pane cwd style follows the machine
  // running the Herdr server, which is not always this process's platform.
  const parts = String(cwd).split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : String(cwd);
}

function render(template, tokens, config) {
  const label = sanitize(
    String(template).replace(/\{(\w+)\}/g, (match, key) =>
      Object.prototype.hasOwnProperty.call(tokens, key) ? String(tokens[key] ?? '') : match
    )
  );
  return truncate(label, config.maxLength, config.ellipsis);
}

function labelForPane(pane, tab, config, templateOverride) {
  const name = sessionNameFromPane(pane, config);
  if (!name) return null;

  return render(
    templateOverride || config.template,
    {
      name,
      agent: pane.agent || '',
      status: pane.agent_status || '',
      cwd: pane.cwd || '',
      dir: basename(pane.foreground_cwd || pane.cwd),
      number: tab ? tab.number : '',
      workspace: pane.workspace_id || '',
    },
    config
  );
}

function iconForPane(pane, config) {
  const agent = String(pane.agent || '').toLowerCase();
  return sanitize(config.agentIcons && config.agentIcons[agent]);
}

/**
 * Herdr joins two adjacent sidebar tokens with " · ", so a `$harness_icon`
 * token next to `agent` reads "icon · name". Folding the icon into the display
 * agent keeps both in a single token, which renders as "icon name".
 */
function displayLabelFor(label, icon, config) {
  return config.inlineIcon && icon ? `${icon} ${label}` : label;
}

module.exports = {
  sanitize,
  truncate,
  sessionNameFromPane,
  labelForPane,
  iconForPane,
  displayLabelFor,
  render,
  basename,
};
