[← Back to README](../README.md)

# Extractors

An extractor finds prose strings in text and returns the exact span of each one. The hook replaces only those spans.

## Built-in extractors

| Name | Reads | Skips |
|---|---|---|
| `markdown` | paragraphs, headings, list items, blockquote lines | code fences, indented code, tables, HTML lines, link definitions, rules, MDX import and export lines |
| `html` | text nodes | scripts, styles, comments, text with template braces |
| `code` | JS and TS string literals, JSX text | imports, object keys, comparisons, case labels, `className` and similar attributes, console calls, class-name helpers |
| `text` | paragraphs separated by blank lines | nothing |
| `auto` | The extractor picks one of the above by file extension | |

The `code` extractor uses the TypeScript compiler API when it finds the `typescript` package. It looks in `WTR_TYPESCRIPT`, then in the project, then next to the hook. Without TypeScript, it uses a scanner that finds only string literals, and it does not route JSX text.

Check what an extractor finds in a file before you write a route:

```sh
node ~/.write-time-routing/wtr/route.mjs extract src/pages/Pricing.tsx --extractor code
```

## Writing your own

A custom extractor is a `.mjs` module. It exports `candidates()`, which returns spans, and it can also export `encode()`, which turns a rewrite into valid text for the span.

```js
// candidates(text, { filePath, minWords, isProse }) -> [{ start, end, text, mode }]
export function candidates(text, { isProse }) {
  const out = [];
  for (const m of text.matchAll(/^(\s*description:[ \t]*")(.*)"$/gm)) {
    const start = m.index + m[1].length;
    if (isProse(m[2])) out.push({ start, end: start + m[2].length, text: m[2], mode: 'yaml"' });
  }
  return out;
}

// encode(candidate, after) -> string, or null to keep the original
export function encode(c, after) {
  return /\n/.test(after) ? null : after.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}
```

```jsonc
{ "name": "api descriptions", "match": ["openapi/**/*.yaml"], "extractor": "./extractors/yaml-description.mjs", "rewriter": { "command": ["..."] } }
```

`start` and `end` are offsets into `text`. `text` is what the rewriter sees. `mode` is passed back to `encode()`. `isProse` applies the route's `min_words`. The full example reads `description:` and `summary:` values in quoted and unquoted YAML, and it is in `examples/extractors/yaml-description.mjs`.

---

[← Prev](rewriters.md) (Rewriters) | [Next →](claude-code.md) (Claude Code setup)
