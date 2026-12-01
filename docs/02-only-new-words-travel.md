[← Back to README](../README.md)

# 2. Only new words travel

*The hook sends only prose added by the write.*

![Three panels. 1: The robot writes one new grey line at the bottom of a white page. 2: A grey hand with scissors cuts off only that new line as a thin strip. 3: The strip alone passes through the grey arch and exits green, while the rest of the page stays on the desk still white.](../assets/rule-2.png)

A route that sends the whole file on every write sends approved text again, rewrites it, and slows small edits. It also sends the rewriter its own output when the agent copies a rewritten line elsewhere, which can change the text on each pass.

## The rule

The extractor finds prose strings in the new text and returns each string with its exact span. The hook then drops every string that is not new:

- The hook drops a string already in the text the write replaces (`old_string`, or the removed and context lines of a patch hunk).
- The hook drops a string already in the file on disk.
- The hook drops a string returned by the rewriter in an earlier run and recorded by hash in `routed.jsonl`.

The route sends the remaining strings to the rewriter in one batch.

```js
slot.cands = cands.filter((c) => {
  const n = norm(c.text);
  return n && !oldNorm.includes(n) && !diskNorm.includes(n) && !routed.has(n);
});
```

## Prose, not code

A string counts as prose when it has at least `min_words` words (6 by default) and most of those words are plain words. The extractor leaves URLs, code fragments and short labels alone. Each route can set its own `min_words`.

The file type determines which extractor the hook uses:

- `markdown` reads paragraphs, headings, list items and blockquote lines. It skips code fences, indented code, tables, HTML lines and link definitions.
- `html` reads text nodes. It skips scripts, styles, comments and text with template braces.
- `code` reads string literals and JSX text in JS and TS files. It skips imports, object keys, comparisons, `className` and similar attributes, console calls and class-name helpers.
- `text` reads paragraphs separated by blank lines.
- A path to a `.mjs` module loads your own extractor. ([extractors](extractors.md))

## Edits retain file context

For an `Edit`, the hook applies the edit to the file on disk and runs the extractor on the whole result. It keeps only spans inside the new text and maps them back onto `new_string`. A fragment such as a closing tag followed by a new element still parses as part of the file.

```js
const at = disk && slot.old ? disk.indexOf(slot.old) : -1;
if (at >= 0) {
  const full = disk.slice(0, at) + slot.text + disk.slice(at + slot.old.length);
  return run(full)
    .filter((c) => c.start >= at && c.end <= at + slot.text.length)
    .map((c) => ({ ...c, start: c.start - at, end: c.end - at }));
}
```

`routed.jsonl` stores a SHA-256 hash for each returned string, not the text itself.

---

[← Prev](01-caught-at-the-write.md) (1. Caught at the write) | [Next →](03-spliced-never-approved.md) (3. Spliced, never approved)
