// Unit tests for the pieces the hook is built from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesGlob, globToRegExp } from '../wtr/lib/glob.mjs';
import { factTokens, missingFacts } from '../wtr/lib/facts.mjs';
import { markdownCandidates, htmlCandidates, textCandidates, codeCandidates, makeIsProse, encode, _resetTypeScript, loadTypeScript } from '../wtr/lib/extract.mjs';
import { slotsFor, applySlots } from '../wtr/lib/slots.mjs';
import { parseResponse } from '../wtr/lib/rewriter.mjs';
import { validate } from '../wtr/lib/config.mjs';

const isProse = makeIsProse(6);
const S = 'This sentence is long enough to count as prose here.';

test('globs: basename patterns, relative patterns, ** and braces', () => {
  const root = '/p';
  assert.ok(matchesGlob('/p/a/b/README.md', root, 'README.md'));
  assert.ok(matchesGlob('/p/docs/x.md', root, 'docs/**/*.md'));
  assert.ok(matchesGlob('/p/docs/a/b/x.md', root, 'docs/**/*.md'));
  assert.ok(!matchesGlob('/p/src/docs/x.md', root, 'docs/**/*.md'));
  assert.ok(matchesGlob('/p/src/App.tsx', root, 'src/**/*.{tsx,jsx}'));
  assert.ok(!matchesGlob('/p/src/App.ts', root, 'src/**/*.{tsx,jsx}'));
  assert.ok(matchesGlob('/p/x/node_modules/y/z.md', root, '**/node_modules/**'));
  assert.ok(!matchesGlob('/elsewhere/docs/x.md', root, 'docs/*.md'));
  assert.ok(matchesGlob('/abs/site/index.html', root, '/abs/**/*.html'));
  assert.equal(globToRegExp('a?.md').test('ab.md'), true);
});

test('fact tokens: numbers, urls, code spans, paths, names', () => {
  const t = factTokens('Run `npm test` in src/app.ts, then visit https://example.com/x. It takes 30 seconds and Codex reads it.');
  for (const x of ['npm test', 'src/app.ts', 'https://example.com/x', '30', 'Codex']) assert.ok(t.includes(x), x);
  assert.ok(!t.includes('It'));
  assert.deepEqual(missingFacts('Wait 3 minutes.', 'Wait three minutes.'), []);
  assert.deepEqual(missingFacts('Wait 30 minutes on Linux.', 'Wait a while.'), ['30', 'Linux']);
});

test('markdown: paragraphs, headings and list items; not fences, tables or html', () => {
  const md = `# ${S}\n\n${S}\ncontinued on a second line.\n\n- ${S}\n\n\`\`\`\n${S}\n\`\`\`\n\n| ${S} |\n\n<div>${S}</div>\n\n    ${S}\n`;
  const c = markdownCandidates(md, { isProse });
  assert.equal(c.length, 3);
  assert.equal(c[1].text, `${S} continued on a second line.`);
  for (const x of c) assert.equal(md.slice(x.start, x.end).replace(/\s+/g, ' '), x.text);
});

test('html and text extractors return exact spans', () => {
  const h = `<p>\n  ${S}\n</p><style>.a{}</style>`;
  const [c] = htmlCandidates(h, { isProse });
  assert.equal(h.slice(c.start, c.end), S);
  const t = `${S}\n\n${S}`;
  assert.equal(textCandidates(t, { isProse }).length, 2);
});

test('code: the fallback scanner finds literals and skips imports, keys, classNames and comments', () => {
  _resetTypeScript(null);
  const src = [
    `import a from "${S}";`,
    `// "${S}"`,
    `const m = { "${S}": 1, title: "${S}" };`,
    `const el = <div className="${S}">x</div>;`,
    `console.log("${S}");`,
    `const t = \`${S} \${x}\`;`,
    `const ok = '${S.replace('This', "It's")}'.trim();`.replace("It's", "It\\'s"),
  ].join('\n');
  const c = codeCandidates(src, { filePath: 'a.tsx', isProse });
  assert.equal(c.length, 2, JSON.stringify(c));
  assert.equal(c[0].text, S);
  assert.match(c[1].text, /^It's/);
  _resetTypeScript(undefined);
});

test('code: with TypeScript available, JSX text is found too', (t) => {
  _resetTypeScript(undefined);
  const ts = loadTypeScript(process.env.WTR_TS_PROJECT);
  if (!ts) { t.skip('typescript not installed; set WTR_TYPESCRIPT to run this'); return; }
  const src = `export const A = () => <p className="x">\n  ${S}\n</p>;`;
  const c = codeCandidates(src, { filePath: 'a.tsx', isProse });
  assert.equal(c.length, 1);
  assert.equal(c[0].mode, 'jsx');
  assert.equal(src.slice(c[0].start, c[0].end), S);
});

test('encode keeps each format valid', () => {
  assert.equal(encode({ mode: 'str"' }, 'Say "hi"'), 'Say \\"hi\\"');
  assert.equal(encode({ mode: "str'" }, "It's"), "It\\'s");
  assert.equal(encode({ mode: 'tpl' }, 'a `b` ${c}'), 'a \\`b\\` \\${c}');
  assert.equal(encode({ mode: 'jsx', raw: 'x' }, "It's {x}"), null);
  assert.equal(encode({ mode: 'jsx', raw: 'x' }, "It's"), 'It&apos;s');
  assert.equal(encode({ mode: 'html' }, 'A & B'), 'A &amp; B');
  assert.equal(encode({ mode: 'md' }, 'two\nlines'), null);
});

test('slots: Write, Edit, MultiEdit and apply_patch round-trip', () => {
  const w = slotsFor('Write', { file_path: 'a.md', content: 'x' }, '/p');
  assert.equal(w[0].filePath, '/p/a.md');
  const e = slotsFor('MultiEdit', { file_path: '/q/a.md', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd' }] }, '/p');
  e[1].newText = 'D';
  assert.equal(applySlots('MultiEdit', { file_path: '/q/a.md', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd' }] }, e).edits[1].new_string, 'D');
  const cmd = '*** Begin Patch\n*** Update File: a.md\n@@\n-old line\n+new one\n+new two\n context\n+third\n*** Delete File: b.md\n*** End Patch';
  const p = slotsFor('apply_patch', { command: cmd }, '/p');
  assert.equal(p.length, 2);
  assert.equal(p[0].text, 'new one\nnew two');
  assert.equal(p[0].old, 'old line\ncontext');
  p[0].newText = 'merged';
  p[1].newText = 'THIRD';
  assert.equal(applySlots('apply_patch', { command: cmd }, p).command,
    '*** Begin Patch\n*** Update File: a.md\n@@\n-old line\n+merged\n context\n+THIRD\n*** Delete File: b.md\n*** End Patch');
});

test('rewriter responses: object, bare array, fenced JSON', () => {
  assert.deepEqual(parseResponse('{"items":[{"id":"1","after":"x"}]}'), [{ id: '1', after: 'x', why: '' }]);
  assert.deepEqual(parseResponse('[{"id":2,"after":"y","why":"z"}]'), [{ id: '2', after: 'y', why: 'z' }]);
  assert.deepEqual(parseResponse('Here:\n```json\n{"items":[{"id":"1","after":"x"}]}\n```'), [{ id: '1', after: 'x', why: '' }]);
  assert.throws(() => parseResponse('nope'), /no JSON/);
});

test('config validation names the problem', () => {
  assert.throws(() => validate({}), /routes/);
  assert.throws(() => validate({ routes: [{ name: 'r', match: [] }] }), /match/);
  assert.throws(() => validate({ routes: [{ name: 'r', match: ['*.md'] }] }), /rewriter\.command/);
  assert.throws(() => validate({ routes: [{ name: 'r', match: ['*.md'], extractor: 'yaml', rewriter: { command: ['x'] } }] }), /extractor/);
  const ok = validate({ rewriter: { command: ['x'] }, routes: [{ match: ['*.md'] }] });
  assert.equal(ok.routes[0].rewriter.timeout_seconds, 240);
  assert.equal(ok.routes[0].fact_lock, true);
  assert.equal(ok.routes[0].min_words, 6);
});
