[← Back to README](../README.md)

# Claude Code setup

Claude Code runs the hook before every `Write`, `Edit` and `MultiEdit`. The hook rewrites text only when a route matches.

## Install

Copy the hook, the bundled rewriter and the examples to a stable path. The hook needs Node 18 or later and has no dependencies.

```sh
git clone <this repo> write-time-routing
mkdir -p ~/.write-time-routing ~/.config/write-time-routing
cp -R write-time-routing/wtr write-time-routing/rewriters write-time-routing/examples ~/.write-time-routing/
```

Add the hook to `~/.claude/settings.json`, or to a project's `.claude/settings.json`. Keep any hooks you already have. The same block is in `examples/claude-code/settings.json`.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write|Edit|MultiEdit",
        "hooks": [ { "type": "command", "command": "node ~/.write-time-routing/wtr/route.mjs hook", "timeout": 300 } ]
      }
    ]
  }
}
```

The repo also ships a Claude Code plugin manifest (`.claude-plugin/plugin.json` and `hooks/hooks.json`) that registers the same hook from the plugin folder.

## Config

The hook checks for a config in this order:

1. `WTR_CONFIG`
2. The hook checks `.write-time-routing.json` in the session's working directory.
3. `~/.config/write-time-routing/config.json`

```sh
cp write-time-routing/examples/config.example.json ~/.config/write-time-routing/config.json
```

Edit the routes to match your project. Each route needs `match` and `rewriter.command`. Every other field has a default.

| Field | Default | Meaning |
|---|---|---|
| `name` | `route N` | The route has a name shown in context and logs. |
| `match` | required | The route has globs for the files it handles. |
| `exclude` | `[]` | The route has globs that it skips. |
| `extractor` | `auto` | `markdown`, `html`, `code`, `text`, `auto`, or a path to a `.mjs` module |
| `min_words` | `6` | The route sets the fewest words a string needs before it is sent. |
| `fact_lock` | `true` | The route can keep the original when a rewrite drops a fact. |
| `retries` | `1` | The route sets the number of second attempts after a fact-lock failure. |
| `instructions` | `""` | The route sends this value to the rewriter with every batch. |
| `context_files` | `[]` | The route reads these files from the project and passes them as context. |
| `context_chars` | `40000` | The route sets the most context characters sent. |
| `rewriter.command` | required | The route sets the argv of the rewriter. |
| `rewriter.timeout_seconds` | `240` | The route sets how long the hook waits for the rewriter. |
| `rewriter.env` | `{}` | The route sets extra environment variables for the rewriter. |

At the top level, `log` sets the run log path, and `log_text: true` adds the before and after text to each log row.

## Checking it

Start a new session and ask the agent to change a file that a route matches. The agent's context shows the BEFORE and AFTER lines, and the file holds the AFTER text. The run log shows one row per write:

```sh
tail -n 3 ~/.local/state/write-time-routing/runs.jsonl
```

The extractor shows what a route would send without calling a rewriter when you run it on a file:

```sh
node ~/.write-time-routing/wtr/route.mjs extract README.md --extractor markdown
```

`WTR_DISABLE=1` turns the hook off for one session. The tests run the hook end to end with a fake rewriter, so no model is called:

```sh
node --test tests/*.test.mjs
```

---

[← Prev](extractors.md) (Extractors) | [Next →](codex.md) (Codex setup)
