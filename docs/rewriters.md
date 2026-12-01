[← Back to README](../README.md)

# Rewriters

A rewriter is any command that reads one JSON request on stdin and prints one JSON response on stdout. It can be a model CLI, a script that calls a local model, or a plain program with no model at all.

## The request

```json
{
  "version": 1,
  "route": "docs prose",
  "files": ["/work/app/README.md"],
  "instructions": "Plain, direct sentences. One fact per sentence.",
  "context": "--- README.md ---\n...",
  "fact_lock": true,
  "session_id": "6f1c...",
  "items": [
    { "id": "0:0", "text": "This tool is a thing that basically takes your new text and sends it over to another model." }
  ]
}
```

A retry from the fact lock adds `previous_attempt` and `problems` to each item:

```json
{ "id": "0:0", "text": "Wait 240 seconds.", "previous_attempt": "Wait a few minutes.", "problems": ["dropped \"240\""] }
```

`context` holds the route's `context_files`, read from the project and cut to `context_chars` characters (40000 by default).

## The response

Either form works:

```json
{ "items": [ { "id": "0:0", "after": "This tool sends your new text to another model.", "why": "Removed filler." } ] }
```

```json
[ { "id": "0:0", "after": "This tool sends your new text to another model." } ]
```

An item missing from the response keeps its original text. Returning the original text unchanged is also fine. If the model wraps its JSON in prose or a code fence, the hook finds the JSON inside.

## The bundled adapter

`rewriters/llm-cli.mjs` turns a request into one prompt, runs a model CLI with the prompt on stdin, and prints the model's items. It applies no fact lock of its own, because the hook checks every result.

| Command | Runs |
|---|---|
| `llm-cli.mjs --preset codex [--model M]` | `codex exec` in a read-only, ephemeral session |
| `llm-cli.mjs --preset claude [--model M]` | `claude -p` |
| `llm-cli.mjs --preset ollama --model llama3.1` | a local model through Ollama |
| `llm-cli.mjs -- <argv...>` | any CLI that reads a prompt on stdin and prints the answer |

Route instructions are added to the adapter's prompt. Put house style, banned words or a reading level there.

## Writing your own

A rewriter can fit in a few lines:

```js
#!/usr/bin/env node
import { readFileSync } from 'node:fs';
const req = JSON.parse(readFileSync(0, 'utf8'));
const items = req.items.map((it) => ({ id: it.id, after: myRewrite(it.text, req.instructions, req.context) }));
process.stdout.write(JSON.stringify({ items }));
```

```jsonc
"rewriter": { "command": ["node", "./my-rewriter.mjs"], "timeout_seconds": 60, "env": { "MY_MODEL": "small" } }
```

Paths in `command` that start with `./`, `../` or `~/` resolve against the config file's folder, so a project can keep its rewriter next to `.write-time-routing.json`. `env` adds variables to the rewriter's environment.

Set the hook timeout in your host higher than `timeout_seconds` multiplied by `retries + 1`, so a retry has time to finish.

---

[← Prev](04-facts-locked-failures-open.md) (4. Facts locked, failures open) | [Next →](extractors.md) (Extractors)
