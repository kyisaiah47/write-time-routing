// End-to-end tests: each one runs wtr/route.mjs as a hook process with a hook event on stdin and
// a fake rewriter (tests/fixtures/fake-rewriter.mjs). No model is called.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROUTE = path.join(ROOT, 'wtr', 'route.mjs');
const FAKE = path.join(ROOT, 'tests', 'fixtures', 'fake-rewriter.mjs');

let tmp, proj, state, cfgFile, fakeLog;

function writeConfig(routes, extra = {}) {
  const cfg = {
    routes: routes.map((r) => ({ rewriter: { command: ['node', FAKE], timeout_seconds: 10 }, ...r })),
    ...extra,
  };
  writeFileSync(cfgFile, JSON.stringify(cfg));
}

const DOCS = { name: 'docs', match: ['README.md', 'docs/**/*.md'], extractor: 'markdown' };

function hook(event, { mode = 'suffix', host, env = {} } = {}) {
  const args = [ROUTE, 'hook', ...(host ? ['--host', host] : [])];
  const p = spawnSync('node', args, {
    input: JSON.stringify({ session_id: 's1', cwd: proj, hook_event_name: 'PreToolUse', ...event }),
    encoding: 'utf8',
    env: { ...process.env, WTR_CONFIG: cfgFile, WTR_STATE: state, FAKE_MODE: mode, FAKE_LOG: fakeLog, ...env },
  });
  assert.equal(p.status, 0, p.stderr);
  return p.stdout.trim() ? JSON.parse(p.stdout) : null;
}

const sent = () => (existsSync(fakeLog) ? readFileSync(fakeLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const sentTexts = () => sent().flatMap((r) => r.items.map((i) => i.text));

const P1 = 'This tool rewrites every new paragraph before the file is saved to disk.';
const P2 = 'A second paragraph explains how the rewriter is configured for each route.';

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'wtr-test-'));
  proj = path.join(tmp, 'proj');
  state = path.join(tmp, 'state');
  mkdirSync(proj, { recursive: true });
  cfgFile = path.join(tmp, 'config.json');
  fakeLog = path.join(tmp, 'fake.jsonl');
  writeConfig([DOCS]);
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

test('a Write to a matching file is rewritten through updatedInput, with no permission decision', () => {
  const content = `# Example project for testing the hook\n\n${P1}\n\n\`\`\`sh\necho this code block has many words but is code\n\`\`\`\n\nShort line.\n`;
  const out = hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'README.md'), content } });
  const hso = out.hookSpecificOutput;
  assert.equal(hso.hookEventName, 'PreToolUse');
  assert.equal(hso.permissionDecision, undefined);
  assert.equal(hso.updatedInput.file_path, path.join(proj, 'README.md'));
  assert.ok(hso.updatedInput.content.includes(`${P1} (rewritten)`));
  assert.ok(hso.updatedInput.content.includes('# Example project for testing the hook (rewritten)'));
  assert.ok(hso.updatedInput.content.includes('echo this code block has many words but is code\n'), 'code fence untouched');
  assert.ok(hso.updatedInput.content.includes('Short line.\n'), 'short strings untouched');
  assert.match(hso.additionalContext, /BEFORE: This tool rewrites/);
  assert.match(hso.additionalContext, /AFTER: {2}This tool rewrites .* \(rewritten\)/);
  assert.match(out.systemMessage, /rewrote 2 string/);
});

test('a file that matches no route passes untouched and the rewriter is never called', () => {
  const out = hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'notes.md'), content: P1 } });
  assert.equal(out, null);
  assert.equal(sent().length, 0);
});

test('exclude globs win over match globs', () => {
  writeConfig([{ ...DOCS, match: ['**/*.md'], exclude: ['**/drafts/**'] }]);
  const out = hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'docs/drafts/a.md'), content: P1 } });
  assert.equal(out, null);
});

test('non-write tools are ignored', () => {
  assert.equal(hook({ tool_name: 'Bash', tool_input: { command: `echo "${P1}" > README.md` } }), null);
  assert.equal(hook({ tool_name: 'Read', tool_input: { file_path: path.join(proj, 'README.md') } }), null);
});

test('an Edit sends only prose that is new: not in old_string and not on disk', () => {
  const file = path.join(proj, 'README.md');
  writeFileSync(file, `# Title\n\n${P1}\n`);
  const out = hook({ tool_name: 'Edit', tool_input: { file_path: file, old_string: `${P1}\n`, new_string: `${P1}\n\n${P2}\n` } });
  assert.deepEqual(sentTexts(), [P2]);
  assert.equal(out.hookSpecificOutput.updatedInput.old_string, `${P1}\n`);
  assert.equal(out.hookSpecificOutput.updatedInput.new_string, `${P1}\n\n${P2} (rewritten)\n`);
});

test('a Write that re-saves text already on disk sends nothing', () => {
  const file = path.join(proj, 'README.md');
  writeFileSync(file, `${P1}\n`);
  const out = hook({ tool_name: 'Write', tool_input: { file_path: file, content: `${P1}\n` } });
  assert.equal(out, null);
  assert.equal(sent().length, 0);
});

test('MultiEdit rewrites each edit at its own span', () => {
  const file = path.join(proj, 'README.md');
  writeFileSync(file, 'A\n\nB\n');
  const out = hook({ tool_name: 'MultiEdit', tool_input: { file_path: file, edits: [
    { old_string: 'A', new_string: P1 }, { old_string: 'B', new_string: P2 }] } });
  const edits = out.hookSpecificOutput.updatedInput.edits;
  assert.equal(edits[0].new_string, `${P1} (rewritten)`);
  assert.equal(edits[1].new_string, `${P2} (rewritten)`);
  assert.equal(edits[0].old_string, 'A');
  assert.equal(sent().length, 1, 'one batch for the whole call');
});

test('text the rewriter already returned is not sent back again', () => {
  const file = path.join(proj, 'README.md');
  hook({ tool_name: 'Write', tool_input: { file_path: file, content: `${P1}\n` } });
  const out = hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'docs', 'copy.md'), content: `${P1} (rewritten)\n` } });
  assert.equal(out, null);
  assert.equal(sent().length, 1);
});

test('fact lock: a rewrite that drops a number is retried with the problem list', () => {
  const s = 'The worker waits 240 seconds before it gives up on the rewriter.';
  const out = hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'README.md'), content: s } }, { mode: 'drop-fact' });
  assert.equal(out.hookSpecificOutput.updatedInput.content, `${s} (fixed)`);
  const reqs = sent();
  assert.equal(reqs.length, 2);
  assert.deepEqual(reqs[1].items[0].problems, ['dropped "240"']);
  assert.equal(reqs[1].items[0].previous_attempt, s.replace('240', 'some'));
});

test('fact lock: a rewrite that keeps dropping a fact leaves the original text', () => {
  const s = 'The worker waits 240 seconds before it gives up on the rewriter.';
  const out = hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'README.md'), content: s } }, { mode: 'drop-always' });
  assert.equal(out.hookSpecificOutput.updatedInput, undefined);
  assert.match(out.hookSpecificOutput.additionalContext, /changed none\. 1 kept as written/);
});

test('fact lock off: the rewrite is accepted as returned', () => {
  writeConfig([{ ...DOCS, fact_lock: false }]);
  const s = 'The worker waits 240 seconds before it gives up on the rewriter.';
  const out = hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'README.md'), content: s } }, { mode: 'drop-always' });
  assert.equal(out.hookSpecificOutput.updatedInput.content, s.replace('240', 'some'));
  assert.equal(sent().length, 1);
});

for (const [mode, pattern] of [['crash', /rewriter exited 1: boom/], ['garbage', /printed no JSON/]]) {
  test(`fails open when the rewriter ${mode === 'crash' ? 'crashes' : 'prints no JSON'}`, () => {
    const out = hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'README.md'), content: P1 } }, { mode });
    assert.equal(out.hookSpecificOutput.updatedInput, undefined);
    assert.equal(out.hookSpecificOutput.permissionDecision, undefined);
    assert.match(out.hookSpecificOutput.additionalContext, pattern);
    assert.match(out.hookSpecificOutput.additionalContext, /write proceeds with your text/);
  });
}

test('fails open on a timeout', () => {
  writeConfig([{ ...DOCS, rewriter: { command: ['node', FAKE], timeout_seconds: 0.5 } }]);
  const t0 = Date.now();
  const out = hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'README.md'), content: P1 } }, { mode: 'sleep' });
  assert.ok(Date.now() - t0 < 8000);
  assert.equal(out.hookSpecificOutput.updatedInput, undefined);
  assert.match(out.hookSpecificOutput.additionalContext, /did not answer within 0\.5s/);
});

test('fails open when the rewriter command does not exist', () => {
  writeConfig([{ ...DOCS, rewriter: { command: ['/no/such/rewriter'] } }]);
  const out = hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'README.md'), content: P1 } });
  assert.equal(out.hookSpecificOutput.updatedInput, undefined);
  assert.match(out.hookSpecificOutput.additionalContext, /could not start/);
});

test('a broken config is reported and the write proceeds; a missing config does nothing', () => {
  writeFileSync(cfgFile, '{ not json');
  const out = hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'README.md'), content: P1 } });
  assert.equal(out.hookSpecificOutput.updatedInput, undefined);
  assert.match(out.hookSpecificOutput.additionalContext, /config could not be read/);
  rmSync(cfgFile);
  assert.equal(hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'README.md'), content: P1 } }), null);
});

test('a project config is found in the working directory', () => {
  writeFileSync(path.join(proj, '.write-time-routing.json'), JSON.stringify({ routes: [{ ...DOCS, rewriter: { command: ['node', FAKE] } }] }));
  const out = hook({ tool_name: 'Write', tool_input: { file_path: 'README.md', content: P1 } }, { env: { WTR_CONFIG: '' } });
  assert.equal(out.hookSpecificOutput.updatedInput.content, `${P1} (rewritten)`);
  assert.equal(out.hookSpecificOutput.updatedInput.file_path, 'README.md', 'other fields kept as sent');
});

test('relative rewriter paths resolve against the config directory', () => {
  writeFileSync(path.join(tmp, 'rw.mjs'), readFileSync(FAKE, 'utf8'));
  writeConfig([{ ...DOCS, rewriter: { command: ['node', './rw.mjs'] } }]);
  const out = hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'README.md'), content: P1 } });
  assert.equal(out.hookSpecificOutput.updatedInput.content, `${P1} (rewritten)`);
});

test('the rewriter request carries route, files, instructions, context and the fact-lock flag', () => {
  writeFileSync(path.join(proj, 'FACTS.md'), 'The product ships on Tuesdays.');
  writeConfig([{ ...DOCS, instructions: 'Be plain.', context_files: ['FACTS.md'] }]);
  hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'README.md'), content: P1 } });
  const [req] = sent();
  assert.equal(req.version, 1);
  assert.equal(req.route, 'docs');
  assert.deepEqual(req.files, [path.join(proj, 'README.md')]);
  assert.equal(req.instructions, 'Be plain.');
  assert.match(req.context, /ships on Tuesdays/);
  assert.equal(req.fact_lock, true);
  assert.deepEqual(req.items, [{ id: '0:0', text: P1 }]);
});

test('every run is logged, without text unless log_text is set', () => {
  hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'README.md'), content: P1 } });
  const rows = readFileSync(path.join(state, 'runs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].route, 'docs');
  assert.equal(rows[0].sent, 1);
  assert.equal(rows[0].changed, 1);
  assert.equal(rows[0].error, null);
  assert.equal(rows[0].rewrites, undefined);
});

test('WTR_DISABLE=1 turns the hook off', () => {
  const out = hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'README.md'), content: P1 } }, { env: { WTR_DISABLE: '1' } });
  assert.equal(out, null);
});

test('a crash inside the hook never blocks the write', () => {
  const p = spawnSync('node', [ROUTE, 'hook'], { input: '{ broken', encoding: 'utf8', env: { ...process.env, WTR_CONFIG: cfgFile, WTR_STATE: state } });
  assert.equal(p.status, 0);
  assert.equal(p.stdout, '');
});

// ---- Codex ----------------------------------------------------------------------------------
const patch = (body) => `*** Begin Patch\n${body}\n*** End Patch`;

test('Codex apply_patch: added lines are rewritten, prefixes kept, and allow is set as Codex requires', () => {
  const file = path.join(proj, 'README.md');
  writeFileSync(file, `# Title\n\n${P1}\n`);
  const cmd = patch(`*** Update File: README.md\n@@\n ${P1}\n+\n+${P2}`);
  const out = hook({ tool_name: 'apply_patch', tool_input: { command: cmd } }, { host: 'codex' });
  const hso = out.hookSpecificOutput;
  assert.equal(hso.permissionDecision, 'allow');
  assert.equal(hso.updatedInput.command, patch(`*** Update File: README.md\n@@\n ${P1}\n+\n+${P2} (rewritten)`));
  assert.equal(out.systemMessage, undefined);
  assert.deepEqual(sentTexts(), [P2]);
});

test('Codex apply_patch: Add File and multiple files, each matched against the routes', () => {
  const cmd = patch(`*** Add File: docs/new.md\n+# A heading that is long enough to count\n+\n+${P1}\n*** Add File: src/notes.md\n+${P2}`);
  const out = hook({ tool_name: 'apply_patch', tool_input: { command: cmd } }, { host: 'codex' });
  const updated = out.hookSpecificOutput.updatedInput.command;
  assert.ok(updated.includes(`+${P1} (rewritten)`));
  assert.ok(updated.includes('+# A heading that is long enough to count (rewritten)'));
  assert.ok(updated.includes(`*** Add File: src/notes.md\n+${P2}\n`), 'unmatched file untouched');
});

test('Codex report mode leaves the write alone and lists the rewrites', () => {
  writeConfig([DOCS], { codex: { mode: 'report' } });
  const out = hook({ tool_name: 'apply_patch', tool_input: { command: patch(`*** Add File: README.md\n+${P1}`) } }, { host: 'codex' });
  assert.equal(out.hookSpecificOutput.updatedInput, undefined);
  assert.equal(out.hookSpecificOutput.permissionDecision, undefined);
  assert.match(out.hookSpecificOutput.additionalContext, /Apply the AFTER strings/);
});

// ---- other extractors through the hook -----------------------------------------------------------
test('code extractor: string literals are rewritten with valid escaping; attributes and imports are not', () => {
  writeConfig([{ name: 'ui', match: ['src/**/*.tsx'], extractor: 'code' }]);
  const content = [
    "import x from 'some module with a long name that is not prose';",
    'export function Hero() {',
    '  return <p className="text-lg font-bold mx-auto px-4 py-2 rounded">{"It\'s the fastest way to ship a page today."}</p>;',
    '}',
  ].join('\n');
  const out = hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'src/Hero.tsx'), content } });
  const c = out.hookSpecificOutput.updatedInput.content;
  assert.ok(c.includes('{"It\'s the fastest way to ship a page today. (rewritten)"}'));
  assert.ok(c.includes('className="text-lg font-bold mx-auto px-4 py-2 rounded"'));
  assert.ok(c.includes("'some module with a long name that is not prose'"));
});

test('html extractor: text nodes are rewritten, scripts are not', () => {
  writeConfig([{ name: 'site', match: ['public/*.html'], extractor: 'html' }]);
  const content = `<html><body><h1>Route every new paragraph to a second model first</h1><script>var s = "this script string has many words in it";</script></body></html>`;
  const out = hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'public/index.html'), content } });
  const c = out.hookSpecificOutput.updatedInput.content;
  assert.ok(c.includes('<h1>Route every new paragraph to a second model first (rewritten)</h1>'));
  assert.ok(c.includes('"this script string has many words in it"'));
});

test('custom extractor module: YAML descriptions', () => {
  writeConfig([{ name: 'api', match: ['**/*.yaml'], extractor: path.join(ROOT, 'examples/extractors/yaml-description.mjs') }]);
  const content = 'paths:\n  /items:\n    get:\n      summary: "Returns every item that the caller is allowed to see"\n      operationId: listItems\n';
  const out = hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'openapi/api.yaml'), content } }, { mode: 'upper' });
  assert.ok(out.hookSpecificOutput.updatedInput.content.includes('summary: "RETURNS every item that the caller is allowed to see"'));
});

test('min_words is configurable per route', () => {
  writeConfig([{ ...DOCS, min_words: 3 }]);
  const out = hook({ tool_name: 'Write', tool_input: { file_path: path.join(proj, 'README.md'), content: 'Three words here.' } });
  assert.equal(out.hookSpecificOutput.updatedInput.content, 'Three words here. (rewritten)');
});
