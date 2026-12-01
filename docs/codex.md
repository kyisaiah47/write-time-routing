[← Back to README](../README.md)

# Codex setup

Codex sends the same hook JSON as Claude Code, so one script works for both. Codex writes files with `apply_patch`. The hook reads the patch, routes added lines from each matching file, and returns the rewritten patch.

## Install

Copy the files as you do for Claude Code:

```sh
git clone <this repo> write-time-routing
mkdir -p ~/.write-time-routing ~/.config/write-time-routing
cp -R write-time-routing/wtr write-time-routing/rewriters write-time-routing/examples ~/.write-time-routing/
cp write-time-routing/examples/config.example.json ~/.config/write-time-routing/config.json
```

Merge `examples/codex/hooks.json` into `~/.codex/hooks.json` or a trusted project's `.codex/hooks.json`. Keep your existing hooks. Codex asks you to review and trust new hooks before they run.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "apply_patch",
        "hooks": [ { "type": "command", "command": "node ~/.write-time-routing/wtr/route.mjs hook --host codex", "timeout": 300, "statusMessage": "Routing new prose to the rewriter..." } ]
      }
    ]
  }
}
```

The `--host codex` flag changes how the hook answers. The next section explains the change.

## How the answer differs

Codex accepts `updatedInput` from a `PreToolUse` hook only when the same answer sets `permissionDecision: "allow"`. For `apply_patch`, the updated input must carry the whole patch as a string `command` field. The hook therefore returns `allow` with the rewritten patch on Codex:

```json
{"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "allow",
  "updatedInput": {"command": "*** Begin Patch\n*** Update File: README.md\n@@\n+...\n*** End Patch"},
  "additionalContext": "write-time-routing (docs prose): 1 of 1 new string(s) ..."}}
```

On Claude Code the hook never sets a permission decision. The Codex docs do not say whether `allow` from this hook skips other checks, or how it combines with a `deny` from another hook. Codex also starts matching hooks at the same time. If you do not want this hook to return `allow`, set report mode:

```jsonc
{ "codex": { "mode": "report" }, "routes": [ ... ] }
```

In report mode, the patch remains unchanged. `additionalContext` lists each suggested rewrite for the agent to apply in a follow-up edit.

## Patches

The hook matches each `*** Add File` and `*** Update File` section against the routes independently. One patch can touch files on different routes or on none. In an update, each run of added lines is one piece of new text. Removed lines and context lines from the same file count as old text. A line that only moved is not sent. The hook ignores deleted files. The `+` prefix remains on every line of the rewritten patch.

---

[← Prev](claude-code.md) (Claude Code setup) | [Next →](limits.md) (Limits)
