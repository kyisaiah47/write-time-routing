// An example custom extractor: the values of `description:` and `summary:` keys in a YAML file
// (an OpenAPI spec, a package manifest, a CI workflow). Point a route at it with
//   "extractor": "./examples/extractors/yaml-description.mjs"
//
// An extractor exports candidates(text, { filePath, minWords, isProse }) and returns spans:
//   { start, end, text, mode }
// start/end are offsets into `text`; the hook replaces exactly that span with the rewrite.
// encode() is optional; this one keeps quoting valid.

const KEY = /^(\s*(?:description|summary):[ \t]*)(["']?)(.*?)\2[ \t]*$/;

export function candidates(text, { isProse }) {
  const out = [];
  let off = 0;
  for (const line of text.split('\n')) {
    const m = line.match(KEY);
    if (m && m[3] && !/^[|>]/.test(m[3]) && isProse(m[3])) {
      const start = off + m[1].length + m[2].length;
      out.push({ start, end: start + m[3].length, text: m[3], mode: m[2] ? `yaml${m[2]}` : 'yaml' });
    }
    off += line.length + 1;
  }
  return out;
}

export function encode(c, after) {
  if (/\n/.test(after)) return null;
  if (c.mode === 'yaml"') return after.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  if (c.mode === "yaml'") return after.replace(/'/g, "''");
  // Unquoted YAML: a colon followed by a space or a leading special character would change the
  // meaning, so such a rewrite is not applied.
  if (/: |^[-?:,[\]{}#&*!|>'"%@`]| #/.test(after)) return null;
  return after;
}
