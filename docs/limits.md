[← Back to README](../README.md)

# Limits

Write-time routing sends text from one model to another when the write occurs. It rewrites text but does not enforce security.

## What it does not see

- It sees only writes that pass through the host's file tools: `Write`, `Edit` and `MultiEdit` in Claude Code, and `apply_patch` in Codex. A shell command that writes a file, such as `echo`, `sed` or a script, bypasses routing.
- It sees only prose that an extractor finds. It does not route text mixed with markup inside one JSX element, template literals with substitutions, strings shorter than `min_words`, or formats with no extractor.
- Without the `typescript` package, the `code` extractor finds only string literals. It does not route JSX text.

## What it can get wrong

- The fact lock checks tokens lexically. It checks that each number, URL, code span, path, identifier and name survives. It cannot detect a meaning change that keeps those tokens. It can also preserve text that a person would reject.
- The rewriter can produce text you would not choose. Route instructions and context files shape the result, but they do not guarantee it.
- The rewriter receives no surrounding layout. A heading, a button label and a paragraph each arrive as a single string.

## What it costs

- Every matching write waits for the rewriter. A slow model slows each docs edit. Set `timeout_seconds` to the delay you can accept, and set the host's hook timeout higher than `timeout_seconds` multiplied by `retries + 1`.
- Every batch makes one model call. Routes with narrow `match` globs and a sensible `min_words` reduce the number of calls.

## Why it fails open

The hook rewrites text, so a failure should not stop the agent's work. A missing rewriter, a crash, a timeout or a bad config lets the original write through, and the agent is told. The hook therefore cannot promise that it rewrote every matching write. Check `runs.jsonl` for errors.

When a rule must hold, such as "this file may never change without approval", use a guard that fails closed, such as Permission Slips. ([permission-slips](https://github.com/kyisaiah47/permission-slips))

## Codex

On Codex, a rewrite needs `permissionDecision: "allow"`. The Codex docs do not specify how this combines with other hooks or with the approval policy. Use `"codex": {"mode": "report"}` if that matters to you. ([Codex setup](codex.md))

---

[← Prev](codex.md) (Codex setup)
