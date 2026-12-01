[← Back to README](../README.md)

# 1. Caught at the write

*Routing happens in the tool call, only for files that match a route.*

![Three panels. 1: The robot pushes a tall white page into the slot on top of the grey arch. 2: The page exits the arch green. 3: A small white card does not fit the slot, follows a curved arrow around the arch, and drops into the file drawer still white.](../assets/rule-1.png)

An instruction in a prompt or instructions file tells the writer to send some text to another model. The writer can forget the instruction, override it with a plan, or decide it does not apply this time. A hook does not depend on any of that. The host runs it before the tool call, with the call's own input, every time.

## The rule

The hook runs as a `PreToolUse` hook on file writes. It reads the target path from the tool input and checks it against the routes in your config. The first route whose `match` globs match, and whose `exclude` globs do not, handles the write. A file that matches no route passes untouched, and the rewriter is never called.

```json
"PreToolUse": [
  { "matcher": "Write|Edit|MultiEdit",
    "hooks": [ { "type": "command", "command": "node ~/.write-time-routing/wtr/route.mjs hook", "timeout": 300 } ] }
]
```

```jsonc
{
  "routes": [
    { "name": "docs prose", "match": ["README.md", "docs/**/*.md"], "exclude": ["CHANGELOG.md"], "extractor": "markdown",
      "rewriter": { "command": ["node", "~/.write-time-routing/rewriters/llm-cli.mjs", "--preset", "codex"] } }
  ]
}
```

## Which writes it sees

The hook reads the tool calls that carry file content.

- In Claude Code, it reads `Write` (the `content` field), `Edit` (`new_string`) and `MultiEdit` (each edit's `new_string`).
- In Codex, it reads `apply_patch`, where the patch arrives as one string in `command`. Each run of added lines in a hunk is read on its own, and each file in the patch is matched against the routes separately.

Every other tool call, including shell commands, passes through without being read.

```js
export function slotsFor(tool, ti, cwd) {
  if (isPatchCall(tool, ti)) return patchSlots(ti.command, cwd);
  const file = ti.file_path ? absolute(String(ti.file_path).replace(/^~(?=\/)/, process.env.HOME || '~'), cwd) : '';
  if (!file) return [];
  if (tool === 'Write') return [{ filePath: file, field: ['content'], text: String(ti.content ?? ''), old: '', mode: 'whole' }];
  if (tool === 'Edit') return [{ filePath: file, field: ['new_string'], text: String(ti.new_string ?? ''), old: String(ti.old_string ?? ''), mode: 'edit' }];
  if (tool === 'MultiEdit') {
    return (ti.edits || []).map((e, i) => ({ filePath: file, field: ['edits', i, 'new_string'], text: String(e.new_string ?? ''), old: String(e.old_string ?? ''), mode: 'edit' }));
  }
  return [];
}
```

## Matching

Globs follow a small, predictable set of rules.

- A glob with no slash matches the file name anywhere, so `README.md` matches every README in the project.
- Any other glob matches the path relative to the session's working directory, so `docs/**/*.md` matches only under the top-level `docs` folder.
- A glob that starts with `/` or `~/` matches the absolute path.
- `**` matches any number of folders, `*` matches within one folder, and `{a,b}` matches either option.

The hook does nothing when no config exists. Installing it changes nothing until you write a route.

---

[Next →](02-only-new-words-travel.md) (2. Only new words travel)
