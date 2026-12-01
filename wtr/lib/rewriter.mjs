// Runs the configured rewriter: any command that reads one JSON request on stdin and prints one
// JSON response on stdout.
//
// Request:
//   { "version": 1, "route": "docs prose", "files": ["/abs/README.md"],
//     "instructions": "...", "context": "...", "fact_lock": true,
//     "items": [ { "id": "0:0", "text": "..." }, ... ] }
// On a retry, items also carry "previous_attempt" and "problems" (what the lock rejected).
//
// Response (either form):
//   { "items": [ { "id": "0:0", "after": "...", "why": "..." }, ... ] }
//   [ { "id": "0:0", "after": "..." }, ... ]
// An item that is missing from the response keeps its original text.
import { spawn } from 'node:child_process';
import { resolveFrom } from './config.mjs';

// Parts of the command that look like relative paths resolve against the config's directory.
export function resolveCommand(command, dir) {
  return command.map((part, i) => (/^(\.{1,2}\/|~\/)/.test(part) ? resolveFrom(dir, part) : part));
}

export function runRewriter(rewriter, request, { dir, signal } = {}) {
  const [bin, ...args] = resolveCommand(rewriter.command, dir || process.cwd());
  const timeoutMs = Math.round((rewriter.timeout_seconds ?? 240) * 1000);
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...(rewriter.env || {}) }, signal });
    let out = '';
    let err = '';
    let done = false;
    const finish = (fn, v) => { if (!done) { done = true; clearTimeout(timer); fn(v); } };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(reject, new Error(`rewriter did not answer within ${timeoutMs / 1000}s`));
    }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => finish(reject, new Error(`rewriter could not start (${bin}): ${e.message}`)));
    child.on('close', (code) => {
      if (code !== 0) return finish(reject, new Error(`rewriter exited ${code}: ${err.trim().slice(-300) || 'no stderr'}`));
      try { finish(resolve, parseResponse(out)); } catch (e) { finish(reject, e); }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(request));
  });
}

export function parseResponse(stdout) {
  const s = String(stdout).trim();
  let data;
  try { data = JSON.parse(s); } catch {
    // Tolerate a model that wraps its JSON in prose or a code fence.
    const m = s.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (!m) throw new Error(`rewriter printed no JSON: ${s.slice(0, 200)}`);
    data = JSON.parse(m[0]);
  }
  const items = Array.isArray(data) ? data : data.items;
  if (!Array.isArray(items)) throw new Error('rewriter JSON has no "items" array');
  return items.filter((r) => r && r.id != null).map((r) => ({ id: String(r.id), after: r.after == null ? null : String(r.after), why: r.why ? String(r.why) : '' }));
}
