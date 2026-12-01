[← Back to README](../README.md)

# 3. Spliced, never approved

*Each rewrite returns to its exact span, and the hook never approves the write.*

![The image has three panels. Panel 1 shows a grey hand fitting a thin green strip into the gap in a white page. Panel 2 shows a rubber stamp lying unused next to the grey arch under a red X while the robot carries the page to the ordinary turnstile. Panel 3 shows the robot reading a small note card with one grey line and one green line that show the before and after.](../assets/rule-3.png)

A hook that rewrites a write can change the write. If it replaced the whole file, it could undo the agent's code changes. If it approved the write, it could let through something that another guard or the user would have stopped. If the agent did not know the text had changed, its next edit would fail to match the file.

## The rule

Each rewrite replaces exactly the span the extractor found, and nothing else in the tool input changes. The hook works from the last span to the first, so earlier offsets stay valid. Each format gets its own encoding:

- The hook re-escapes string literals for their quote character and template literals for backticks and `${`.
- The hook writes `&apos;` and `&quot;` in JSX text where the original had none. It does not apply a rewrite that adds `<`, `>`, `{` or `}`.
- The hook writes `&amp;` in HTML text. It does not apply a rewrite that adds a tag.
- The hook keeps a markdown block on one line.

The hook does not apply a rewrite that cannot be encoded, and the original string stays.

```js
for (const c of [...slot.cands].sort((a, b) => b.start - a.start)) {
  const enc = slot.extractor.encode(c, r.after);
  if (enc == null) { summary.kept++; continue; }
  text = text.slice(0, c.start) + enc + text.slice(c.end);
}
```

## No permission decision

The hook returns `hookSpecificOutput.updatedInput` and sets no `permissionDecision` in Claude Code. Claude Code then runs the updated call through the normal permission flow: your allow and deny rules, your other hooks and any approval prompt. The routing hook cannot approve a write that another guard would block.

```json
{"hookSpecificOutput": {"hookEventName": "PreToolUse",
  "updatedInput": {"file_path": "/work/app/README.md", "old_string": "...", "new_string": "..."},
  "additionalContext": "write-time-routing (docs prose): 1 of 1 new string(s) ..."}}
```

Codex accepts `updatedInput` only together with `permissionDecision: "allow"`, so on Codex the hook returns both. Set `"codex": {"mode": "report"}` to keep the hook from returning `allow`; it then lists the suggested rewrites and leaves the patch alone. ([Codex setup](codex.md))

## The agent is told

`additionalContext` lists every change as a BEFORE and AFTER pair. The agent learns that the file holds the rewritten text, so its next `Edit` matches the file instead of failing on text that is no longer there.

```text
write-time-routing (docs prose): 2 of 3 new string(s) in /work/app/README.md were rewritten before the write landed.
- BEFORE: ...
  AFTER:  ...
The file now holds the AFTER text, not yours. Match the AFTER text in any later edit.
```

---

[← Prev](02-only-new-words-travel.md) (2. Only new words travel) | [Next →](04-facts-locked-failures-open.md) (4. Facts locked, failures open)
