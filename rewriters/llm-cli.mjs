#!/usr/bin/env node
// A rewriter for write-time-routing that hands the batch to a model CLI.
//
//   llm-cli.mjs --preset codex  [--model M]
//   llm-cli.mjs --preset claude [--model M]
//   llm-cli.mjs --preset ollama  --model llama3.1
//   llm-cli.mjs -- <argv...>        any CLI that reads a prompt on stdin and prints the answer
//
// Reads the write-time-routing request on stdin, builds one prompt, runs the CLI with the prompt
// on stdin, finds the JSON in its answer and prints {"items": [...]} on stdout. It applies no
// fact lock of its own: the hook checks every result after this script returns.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const get = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };

function buildPrompt(req) {
  const retry = req.items.some((it) => it.problems);
  return [
    'You rewrite short pieces of text that another model wrote into a file. Rewrite each string so it reads clearly to the person who will read the file.',
    '',
    'Rules:',
    '- Keep every fact in the original string: every number, name, step, limit and condition. Change wording only.',
    '- Add no fact that is not in the original string or the context.',
    '- Keep code identifiers, commands, file names, URLs and numbers byte-exact. Keep backtick code spans as backtick code spans.',
    '- Match the original role: a heading stays a heading, a button label stays short, a question stays a question.',
    '- Keep each string on one line. If a string is already good, return it unchanged.',
    retry ? '- Some items carry "previous_attempt" and "problems": your last rewrite dropped those facts. Fix them.' : '',
    req.instructions ? `\nProject instructions:\n${req.instructions}` : '',
    '',
    'Return ONLY JSON: {"items":[{"id":"...","after":"...","why":"<one short sentence, empty if unchanged>"}]}',
    req.context ? `\n=== CONTEXT (facts; never copy its sentences wholesale) ===\n${req.context}` : '',
    '\n=== STRINGS ===',
    JSON.stringify(req.items, null, 1),
  ].filter((l) => l !== '').join('\n');
}

function presetArgv(preset, model, outFile) {
  if (preset === 'codex') {
    return ['codex', 'exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only',
      ...(model ? ['--model', model] : []), '--output-last-message', outFile, '-'];
  }
  if (preset === 'claude') return ['claude', '-p', '--output-format', 'text', ...(model ? ['--model', model] : [])];
  if (preset === 'ollama') return ['ollama', 'run', model || 'llama3.1'];
  throw new Error(`unknown preset ${preset}; use codex, claude, ollama or -- <argv...>`);
}

function run(argv, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0], argv.slice(1), { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${argv[0]} exited ${code}: ${err.trim().slice(-300)}`))));
    child.stdin.end(input);
  });
}

function extractItems(answer) {
  const m = String(answer).match(/\{[\s\S]*\}/);
  if (!m) throw new Error(`model answer has no JSON: ${String(answer).slice(0, 200)}`);
  const data = JSON.parse(m[0]);
  if (!Array.isArray(data.items)) throw new Error('model JSON has no "items" array');
  return data.items;
}

async function main() {
  const req = JSON.parse(readFileSync(0, 'utf8'));
  const dash = args.indexOf('--');
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'wtr-'));
  const outFile = path.join(tmp, 'answer.txt');
  try {
    const preset = get('--preset');
    const argv = dash >= 0 ? args.slice(dash + 1) : presetArgv(preset, get('--model'), outFile);
    const stdout = await run(argv, buildPrompt(req));
    let answer = stdout;
    if (preset === 'codex' && dash < 0) { try { answer = readFileSync(outFile, 'utf8'); } catch {} }
    process.stdout.write(JSON.stringify({ items: extractItems(answer) }));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((e) => { process.stderr.write(String(e?.message || e) + '\n'); process.exit(1); });
