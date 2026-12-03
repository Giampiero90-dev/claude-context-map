# claude-context-map

A [Claude Code](https://claude.com/claude-code) plugin that shows the model, the context window and your plan limits right under the prompt:

```
  Model   Opus 5.5   Effort ●●○○○ medium

  Context █████▒░░░░░░░░ 37% 150k/400k

  Session ██████░░░░░░░░ 48% · resets 3:20 PM    Week    ██░░░░░░░░░░░░ 13% · resets Tue 1:00 AM
```

- **Model / Effort**: the model and effort level the last main-conversation request was sent with. It appears after the first request of a session.
- **Context**: how full the window is. The bar has one coloured segment per category (system prompt, tools, MCP tools, memory, skills, messages); `▒` is the auto-compact buffer and `░` is free space. The colours are the ones `/context` uses.
- **Session / Week**: plan usage and when each limit resets. It is hidden when your account reports no limits.

Figures refresh after every turn and after a compact. Token counts are local estimates, the same ones `/context` shows in summary mode.

## The `/context-map` pane

`/context-map` opens a pane with more detail. Run it again, press `Esc` or press `q` to close it.

| Tab | Shows |
|---|---|
| `1` Overview | The context bar with a colour legend, plan usage, and how much of the used context memory, skills, MCP servers and agents take |
| `2` Memory | Each loaded CLAUDE.md and auto-memory file with its tokens, plus custom agents |
| `3` Skills | Every listed skill, heaviest first, with where it comes from |
| `4` MCP | Servers with tools loaded (●) and servers in your config that are not connected (○) |

`r` refreshes the figures.

To find servers that are not connected, the plugin reads the MCP server names from `~/.claude.json` and the project's `.mcp.json`. It reads them on your machine only and sends nothing anywhere. Claude.ai connectors that failed have no entry there, so they do not show.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install context-map --marketplace Giampiero90-dev/claude-context-map
```

From a shell:

```
claude plugin install context-map --marketplace Giampiero90-dev/claude-context-map
```

Answer `y` to add the marketplace and choose the user scope to have it in every session. Update later with `claude plugin update context-map@claude-context-map`.

## How it works

The plugin is a single hooks module, `hooks/register.tsx`, written against Claude Code's plugin API:

- `turn.complete` and `session.compact` hooks re-measure the context with `$.session.usage({ breakdown: 'summary' })`, which is local and free, and store a snapshot in session state.
- A streaming `turn.step` hook passes every model request through untouched and records the model and effort it was sent with.
- A `ui.render` hook on `PromptHint` draws the strip under the prompt's hint line; another on `Pane` draws the `/context-map` pane.

## Development

1. Edit `hooks/register.tsx`.
2. Check it: `claude plugin validate .` and `claude plugin test .`. The test draws the strip and every pane tab from sample data.
3. Bump `version` in `.claude-plugin/plugin.json`, then run `claude plugin update context-map@claude-context-map` and `/reload-plugins`. An installed plugin runs from a cached copy, so edits only show after a version bump.

## License

[MIT](LICENSE)
