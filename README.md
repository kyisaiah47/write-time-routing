<div align="center">

<img src="assets/banner.png" width="100%" alt="write-time-routing: Route your agent's new prose to another model as it writes">

[![Works with Claude Code · Codex](https://img.shields.io/badge/works%20with-Claude%20Code%20%C2%B7%20Codex-111111)](#quickstart)
[![License: source-available](https://img.shields.io/badge/license-source--available-lightgrey)](LICENSE)

</div>

> **write-time routing** *noun*
> Write-time routing is a hook that catches each file write, sends its new text to another model, and puts that model's version into the write before it lands. You configure it once instead of repeating the request in prompts that the model can ignore.
>
> *The rule runs in the write, not in the prompt.*

The repo uses the same structure as its sibling pattern, Permission Slips: an essay with working code beside it. ([permission-slips](https://github.com/kyisaiah47/permission-slips))

## The problem

You may want one model to write project text, such as docs prose, interface copy or API descriptions, while another model writes the code.

Adding "let the other model write the copy" to a prompt or instructions file does not enforce the rule. The model treats it as context. A long task or confident plan can outweigh it, and the agent that skipped the rule also decides whether it followed the rule.

A second pass or CI job rewrites the text after it lands. The session has already continued with the old wording, and someone must remember to run the pass.

**How can you make sure the model you chose writes a particular kind of text every time without relying on the writer to remember?**

## How it works

One hook runs before every file write. It checks the target file against your routes. When a route matches, it extracts only the new prose strings, sends them to the route's rewriter in one batch, checks that no fact was dropped, and puts each result back into the tool input at its original span. The write then proceeds through the normal permission flow.

![Three panels. 1: The robot writes on a white page at its desk. 2: The page passes through a grey arch, where a grey hand with a pen rewrites it, and exits green. 3: The green page lands in the file drawer, and the robot gives a thumbs-up.](assets/how-it-works.png)

```mermaid
sequenceDiagram
    participant Agent as Agent (writer)
    participant Hook as route.mjs<br/>(PreToolUse)
    participant Rewriter as Rewriter<br/>(any command)
    participant File

    Agent->>Hook: Edit README.md (old_string, new_string)
    Hook->>Hook: route matches README.md?<br/>extract new prose only
    Hook->>Rewriter: {"items":[{"id","text"}]} on stdin
    Rewriter-->>Hook: {"items":[{"id","after"}]}
    Hook->>Hook: fact lock, then splice at each span
    Hook-->>Agent: updatedInput + BEFORE/AFTER in context
    Agent->>File: the write lands with the rewritten text<br/>(normal permission flow)
```

## The four rules

The pattern has four rules. Each rule has a page with its reasoning and enforcing code.

1. [Caught at the write](docs/01-caught-at-the-write.md). Routing happens in the tool call, only for files that match a route.
2. [Only new words travel](docs/02-only-new-words-travel.md). Only prose that the write adds is sent to the rewriter.
3. [Spliced, never approved](docs/03-spliced-never-approved.md). Each rewrite goes back at its exact span, and the hook never approves the write.
4. [Facts locked, failures open](docs/04-facts-locked-failures-open.md). A rewrite may not drop a fact, and any failure lets the original write through.

## Quickstart

Copy the hook to a stable path. It requires Node 18 or later and has no dependencies.

```sh
git clone <this repo> write-time-routing
mkdir -p ~/.write-time-routing ~/.config/write-time-routing
cp -R write-time-routing/wtr write-time-routing/rewriters write-time-routing/examples ~/.write-time-routing/
cp write-time-routing/examples/config.example.json ~/.config/write-time-routing/config.json
```

Add the hook to Claude Code in `~/.claude/settings.json`. For Codex, use the Codex setup page. ([Claude Code](docs/claude-code.md), [Codex](docs/codex.md))

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Write|Edit|MultiEdit",
        "hooks": [ { "type": "command", "command": "node ~/.write-time-routing/wtr/route.mjs hook", "timeout": 300 } ] }
    ]
  }
}
```

Write a route. This route sends new prose in any README or docs page to Codex:

```jsonc
// ~/.config/write-time-routing/config.json  (or .write-time-routing.json in a project)
{
  "routes": [
    {
      "name": "docs prose",
      "match": ["README.md", "docs/**/*.md"],
      "extractor": "markdown",
      "instructions": "Plain, direct sentences. One fact per sentence.",
      "context_files": ["README.md"],
      "rewriter": { "command": ["node", "~/.write-time-routing/rewriters/llm-cli.mjs", "--preset", "codex"], "timeout_seconds": 240 }
    }
  ]
}
```

Ask the agent to change the README. The write lands with the rewriter's text, and the agent sees one line for each change:

```text
write-time-routing (docs prose): 1 of 1 new string(s) in /work/app/README.md were rewritten before the write landed.
- BEFORE: This tool is a thing that basically takes your new text and sends it over to another model.
  AFTER:  This tool sends your new text to another model.
The file now holds the AFTER text, not yours. Match the AFTER text in any later edit.
```

Swap the preset for `claude`, `ollama`, or `-- <any CLI>` to route to another model. A rewriter reads JSON on stdin and prints JSON on stdout. ([rewriters](docs/rewriters.md))

## What you can route

The hook covers any text that a second model should own. Each item defines one route.

- The route sends docs prose in `README.md` and `docs/**/*.md` to Codex with your style notes.
- The route sends interface strings in `src/**/*.tsx` to a model you trust for product copy and keeps button labels short.
- The route sends API descriptions in `openapi/**/*.yaml` to a local model through a custom extractor. ([extractors](docs/extractors.md))
- The route sends email templates in `emails/**/*.html` to a model with your voice guide as context.
- The route sends error messages in `src/**/errors.ts` to a model instructed to state what happened and what to do next.
- The route sends translations in `locales/**/*.json` to a translation model through a custom extractor.

The fuller example config is in `examples/config.example.json`.

## What it isn't

- **A prompt instruction.** The instruction asks the writer to hand off the text. The hook performs the hand-off in the tool call, whether the writer remembers or not.
- **A linter.** A linter reports a problem after the text exists. The hook changes the text before the write lands, so the file never contains the first draft.
- **A CI rewrite pass.** A CI pass runs after the session has continued building on the old text. The hook runs inside the session and tells the agent what changed.
- **A model router for the whole session.** The hook sends only prose inside matching writes to the rewriter. The agent continues writing the code.

## Limits

This hook rewrites text. It is not a guard, and it fails open by design. The full list is on its own page. ([limits](docs/limits.md))

- The hook only sees writes through Write, Edit, MultiEdit or apply_patch. A shell command that writes a file bypasses the route.
- Extractors use heuristics. They do not route prose mixed with markup in one element, template literals with substitutions or strings under `min_words`.
- Every matching write waits for the rewriter.
- The fact lock checks whether tokens survive, not whether meaning survives.

When a rule must hold, pair this hook with a guard such as Permission Slips. ([permission-slips](https://github.com/kyisaiah47/permission-slips))

## Prior art and thanks

This repo draws on the hook systems in Claude Code and Codex. Those systems let a hook rewrite a tool call before it runs. It also draws on Permission Slips, which showed that an agent rule belongs in a hook outside the model. ([permission-slips](https://github.com/kyisaiah47/permission-slips))

## License

Copyright 2026 Isaiah Kim. The skills license in LICENSE permits you to install, use and privately adapt it. See LICENSE. [LICENSE](LICENSE) · [PRIVACY.md](PRIVACY.md)
