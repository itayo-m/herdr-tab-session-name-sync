# Agent Session Tabs

A [Herdr](https://herdr.dev) plugin that names your Herdr panes, agents and tabs after the
**Copilot or OpenCode session name**, so a wall of tabs labelled `1`, `2`, `3` becomes
`Implement MSRC client`, `Fix flaky egress test`, `Author Bicep module`.

Works on **macOS, Linux and Windows**. Pure Node.js, zero dependencies, no build step.

## What gets named

| Surface | Named after | Follows focus |
| --- | --- | --- |
| Pane label | that pane's own session | no |
| Agent sidebar row (`display_agent`) | that pane's own session | no |
| Tab label | the **focused** pane's session | yes |

Per-pane naming matters when you split one tab across two agent sessions: each agent row
keeps its own name instead of both rows showing the shared tab label and flipping as focus
moves.

To see pane names in the sidebar, include the `pane` token in your Herdr config:

```toml
[ui.sidebar.agents]
rows = [["state_icon", "workspace", "pane"], ["agent"]]
```

The `agent` token is covered automatically — this plugin overrides the agent kind with the
session name. It also reports `$harness_icon` for a compact product mark:

```toml
[ui.sidebar.agents]
rows = [
  ["state_icon", "$harness_icon", { token = "agent", bold = true, dim = false }],
  [{ token = "workspace", dim = true }, "tab"],
]
```

Herdr joins two adjacent tokens with ` · `, so the row above reads `icon · name`. Set
`inlineIcon` to fold the mark into the session name instead and drop `$harness_icon` from
the row — one token renders as `icon name`, with no separator:

```toml
[ui.sidebar.agents]
rows = [
  ["state_icon", { token = "agent", bold = true, dim = false }],
  [{ token = "workspace", bold = false }],
]
```

## How it works

Copilot CLI publishes `<session name> - GitHub Copilot` as its terminal title, while OpenCode
publishes `OC | <session name>`. Herdr exposes that title on the pane as
`terminal_title_stripped`, together with the detected `agent` and `agent_session` id.

The plugin hooks Herdr's agent lifecycle events, reads `herdr pane list` / `herdr tab list`,
then calls `herdr pane rename`, `herdr pane report-metadata --display-agent` and
`herdr tab rename` when the derived name differs from what is already set. Everything goes
through `HERDR_BIN_PATH`, so it is portable across Unix sockets and Windows named pipes.

Agents name sessions after the first turn, which is when `pane.agent_status_changed` fires,
so names appear as soon as they exist.

## Install

```sh
herdr plugin install itayo-m/herdr-tab-session-name-sync
```

Local development:

```sh
git clone https://github.com/itayo-m/herdr-tab-session-name-sync.git
herdr plugin link ./herdr-tab-session-name-sync
```

Requires Herdr `0.7.5+` and `node` on `PATH`. For native lifecycle and session reporting,
install the integrations for the agents you use:

```sh
herdr integration install copilot
herdr integration install opencode
```

The plugin registers itself under the id
`copilot.session-tabs`, which is what the `herdr plugin` subcommands below expect.

## Actions

```sh
herdr plugin action invoke copilot.session-tabs.sync     # re-sync every tab now
herdr plugin action invoke copilot.session-tabs.adopt    # take over the focused tab
herdr plugin action invoke copilot.session-tabs.reset    # restore default tab names
herdr plugin action invoke copilot.session-tabs.config   # print config path + effective config
herdr plugin pane open --plugin copilot.session-tabs --entrypoint watch   # optional poller
```

Bind one in your Herdr config:

```toml
[[keybindings]]
key = "ctrl+b t"
command = "copilot.session-tabs.sync"
description = "sync agent session tab names"
```

## Configuration

`herdr plugin config-dir copilot.session-tabs` prints the directory; the file is `config.json`
and is created with defaults on first run.

| Key | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | Master switch. |
| `agents` | `["copilot", "opencode"]` | Detected agent kinds to manage. Add `"claude"`, `"codex"`, … to cover more. |
| `target` | `"tab"` | `"tab"`, `"workspace"` or `"both"`. |
| `namePanes` | `true` | Give each pane its own session name (`herdr pane rename`). |
| `setDisplayAgent` | `true` | Replace the agent kind on the agent row with the session name. |
| `agentIcons` | Copilot and OpenCode marks | Values reported through the `$harness_icon` sidebar token. |
| `inlineIcon` | `false` | Fold the harness mark into `display_agent` so the sidebar shows `icon name` as one token, with no ` · ` between them. Leaves `$harness_icon` empty. |
| `template` | `"{name}"` | Tokens: `{name}` `{agent}` `{status}` `{dir}` `{cwd}` `{number}` `{workspace}`. |
| `paneTemplate` | `null` | Template for pane/agent names. Falls back to `template`. |
| `maxLength` | `40` | Label cap (4–80), truncated with `ellipsis`. |
| `ellipsis` | `"…"` | Truncation marker. |
| `stripPatterns` | Copilot suffix and OpenCode prefix | Case-insensitive regexes removed from the terminal title. |
| `ignoreTitles` | see `src/config.js` | Titles that are not real session names yet. |
| `fallbackToPaneTitle` | `true` | Before an agent names a session, use Herdr's scraped pane title. |
| `respectManualRenames` | `true` | Never overwrite a label you set by hand. |
| `restoreOnExit` | `true` | Put the default numeric label back when the managed agent leaves the tab. |
| `watchIntervalMs` | `1500` | Poll interval for the `watch` pane only. |
| `debug` | `false` | Log decisions to `herdr plugin log list --plugin copilot.session-tabs`. |

Example — show the repo folder alongside the session name:

```json
{
  "template": "{dir}: {name}",
  "maxLength": 48
}
```

### Manual renames

With `respectManualRenames: true` (the default), a tab is only renamed while its label is
still the default number, a name this plugin last applied, or a name matching one of its
panes' sessions. Rename a tab yourself and the plugin backs off for that tab. Use the `adopt`
action to hand one tab back, or set `respectManualRenames: false` to always win.

## Tests

```sh
npm test
```

Pure-logic tests only — no running Herdr server required.

## Troubleshooting

```sh
herdr plugin list --plugin copilot.session-tabs --json
herdr plugin log list --plugin copilot.session-tabs
herdr pane list                 # check terminal_title_stripped and agent are populated
herdr integration status        # check installed Copilot/OpenCode integrations
```

If `agent` is empty, install the matching integration (`copilot` or `opencode`) and start a
fresh session.

## Notes

* Event hooks spawn one short-lived process per event. A lock file plus a pending marker in
  `HERDR_PLUGIN_STATE_DIR` coalesces bursts and guarantees the last event is still applied.
* State lives in `HERDR_PLUGIN_STATE_DIR/tabs.json`; config lives in `HERDR_PLUGIN_CONFIG_DIR`.
  Nothing is written to the plugin checkout.
* To list this in the Herdr marketplace, add the `herdr-plugin` GitHub topic to the repo.

## License

MIT
