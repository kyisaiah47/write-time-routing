#!/usr/bin/env node
// write-time-routing: a PreToolUse hook that routes new prose in a file write to another model
// and splices the result back into the tool input before the write lands.
//
//   route.mjs hook [--host claude|codex]   PreToolUse hook (reads the hook event on stdin)
//   route.mjs extract <file> [--extractor name] [--min-words N]
//                                         prints the candidates an extractor finds in a file
//
// What the hook does, in order:
//   1. Reads the tool call. Only file writes carry slots: Write, Edit, MultiEdit (Claude Code)
//      and apply_patch (Codex). Anything else passes untouched.
//   2. Matches each written file against the routes in the config. No matching route, no work.
//   3. Extracts the prose strings in the NEW text only: a string already in the replaced text, in
//      the file on disk, or returned by the rewriter earlier is not sent.
//   4. Sends the batch to the route's rewriter command as JSON on stdin.
//   5. Applies the fact lock: a rewrite that drops a number, URL, code span or name is retried
//      once with the list of what it dropped, then the original is kept.
//   6. Splices each accepted rewrite into the tool input at the exact span it came from and
//      returns hookSpecificOutput.updatedInput.
//
// It never sets permissionDecision on Claude Code: the tool then proceeds through the normal
// permission flow with the updated input, so this hook cannot pre-approve a write that another
// guard or the user would stop. Codex only accepts updatedInput together with
// permissionDecision "allow", so on Codex the rewrite is applied that way unless the config sets
// "codex": {"mode": "report"}.
//
// additionalContext lists every before and after, so the agent knows the file holds the
// rewritten text and its next Edit can match it.
//
// It fails open. A missing rewriter, a timeout, bad JSON or a crash lets the original write
// proceed and says so in additionalContext. Every run is logged.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { loadConfig, resolveFrom } from './lib/config.mjs';
import { matchesAny } from './lib/glob.mjs';
import { makeIsProse, norm, resolveExtractor } from './lib/extract.mjs';
import { missingFacts } from './lib/facts.mjs';
import { runRewriter } from './lib/rewriter.mjs';
import { applySlots, slotsFor } from './lib/slots.mjs';
import { logRun, recordRouted, routedSet, textKey } from './lib/state.mjs';

const TAG = 'write-time-routing';

function readDisk(file) {
  try { return existsSync(file) ? readFileSync(file, 'utf8') : ''; } catch { return ''; }
}

export function routeFor(cfg, file, root) {
  return cfg.routes.find((r) => matchesAny(file, root, r.match) && !matchesAny(file, root, r.exclude)) || null;
}

// Candidates in one slot, with spans relative to slot.text.
function slotCandidates(extractor, slot, disk, opts) {
  const run = (text) => extractor.candidates(text, { ...opts, filePath: slot.filePath });
  if (slot.mode === 'edit') {
    // Apply the edit to the file on disk and extract from the whole result, so a fragment such
    // as a closing tag followed by a new element still parses. Keep the spans that fall inside
    // the new text and map them back onto it.
    const at = disk && slot.old ? disk.indexOf(slot.old) : -1;
    if (at >= 0) {
      const full = disk.slice(0, at) + slot.text + disk.slice(at + slot.old.length);
      return run(full)
        .filter((c) => c.start >= at && c.end <= at + slot.text.length)
        .map((c) => ({ ...c, start: c.start - at, end: c.end - at }));
    }
  }
  return run(slot.text);
}

function readContext(route, root) {
  let ctx = '';
  for (const f of route.context_files || []) {
    const p = resolveFrom(root, f);
    try { ctx += `--- ${f} ---\n${readFileSync(p, 'utf8')}\n\n`; } catch {}
  }
  return ctx.slice(0, route.context_chars);
}

async function rewriteWithLock(route, items, base, dir) {
  const rows = await runRewriter(route.rewriter, { ...base, items }, { dir });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const results = items.map((it) => {
    const r = byId.get(it.id);
    return { id: it.id, before: it.text, after: r && r.after != null ? r.after : it.text, why: r?.why || '' };
  });
  if (!route.fact_lock) return results;
  for (let attempt = 0; attempt < route.retries; attempt++) {
    const retry = results.filter((r) => missingFacts(r.before, r.after).length);
    if (!retry.length) break;
    const again = await runRewriter(route.rewriter, {
      ...base,
      items: retry.map((r) => ({ id: r.id, text: r.before, previous_attempt: r.after,
        problems: missingFacts(r.before, r.after).map((t) => `dropped "${t}"`) })),
    }, { dir }).catch(() => []);
    const againById = new Map(again.map((r) => [r.id, r]));
    for (const r of retry) {
      const a = againById.get(r.id);
      if (a && a.after != null) { r.after = a.after; r.why = a.why || r.why; }
    }
  }
  for (const r of results) {
    const lost = missingFacts(r.before, r.after);
    if (lost.length) {
      r.kept = true;
      r.why = `kept original: the rewrite would drop ${lost.map((t) => `"${t}"`).join(', ')}`;
      r.after = r.before;
    }
  }
  return results;
}

// Runs one route over its slots. Mutates slot.newText; returns a summary.
async function runRoute(route, slots, { cfg, root, routed, event }) {
  const t0 = Date.now();
  const summary = { route: route.name, files: [...new Set(slots.map((s) => s.filePath))], candidates: 0, sent: 0,
    changed: 0, kept: 0, rewrites: [], error: null };
  try {
    const isProse = makeIsProse(route.min_words);
    const items = [];
    const disks = new Map();
    for (const [si, slot] of slots.entries()) {
      if (!disks.has(slot.filePath)) disks.set(slot.filePath, readDisk(slot.filePath));
      const disk = disks.get(slot.filePath);
      const extractor = await resolveExtractor(route.extractor, slot.filePath, resolveFrom(cfg.dir, route.extractor));
      slot.extractor = extractor;
      const cands = slotCandidates(extractor, slot, disk, { minWords: route.min_words, isProse, projectDir: root });
      summary.candidates += cands.length;
      const oldNorm = norm(slot.old);
      const diskNorm = norm(disk);
      slot.cands = cands.filter((c) => {
        const n = norm(c.text);
        return n && !oldNorm.includes(n) && !diskNorm.includes(n) && !routed.has(n);
      });
      slot.cands.forEach((c, ci) => { c.id = `${si}:${ci}`; items.push({ id: c.id, text: c.text }); });
    }
    summary.sent = items.length;
    if (!items.length) return summary;

    const base = { version: 1, route: route.name, files: summary.files, instructions: route.instructions,
      context: readContext(route, root), fact_lock: route.fact_lock, session_id: event.session_id || null };
    const results = await rewriteWithLock(route, items, base, cfg.dir);
    const byId = new Map(results.map((r) => [r.id, r]));
    recordRouted(results.map((r) => r.after));

    for (const slot of slots) {
      let text = slot.text;
      for (const c of [...slot.cands].sort((a, b) => b.start - a.start)) {
        const r = byId.get(c.id);
        if (!r) continue;
        if (r.kept) { summary.kept++; continue; }
        if (norm(r.after) === norm(r.before)) continue;
        const enc = slot.extractor.encode(c, r.after);
        if (enc == null) { summary.kept++; continue; }
        text = text.slice(0, c.start) + enc + text.slice(c.end);
        summary.changed++;
        summary.rewrites.push({ before: r.before, after: r.after, why: r.why });
      }
      if (text !== slot.text) slot.newText = text;
    }
    summary.rewrites.reverse();
  } catch (e) {
    summary.error = String(e?.message || e).slice(0, 400);
    for (const s of slots) delete s.newText;
  } finally {
    summary.seconds = Math.round((Date.now() - t0) / 100) / 10;
  }
  return summary;
}

export async function handle(event, { host = 'claude' } = {}) {
  if (process.env.WTR_DISABLE === '1') return null;
  const tool = event.tool_name || '';
  const ti = event.tool_input || {};
  const root = event.cwd || process.cwd();
  const slots = slotsFor(tool, ti, root);
  if (!slots.length) return null;

  let cfg;
  try {
    ({ cfg } = loadConfig(root));
  } catch (e) {
    return emit(host, null, `${TAG}: the config could not be read (${String(e.message).slice(0, 200)}). Nothing was rewritten; the write proceeds with your text.`, null);
  }
  if (!cfg) return null;

  const groups = new Map();
  for (const s of slots) {
    const r = routeFor(cfg, s.filePath, root);
    if (!r) continue;
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(s);
  }
  if (!groups.size) return null;

  const routed = routedSet();
  const routedNorm = { has: (n) => routed.has(textKey(n)) };
  const summaries = [];
  for (const [route, rs] of groups) {
    const s = await runRoute(route, rs, { cfg, root, routed: routedNorm, event });
    summaries.push(s);
    logRun(cfg, {
      ts: new Date().toISOString(), session: event.session_id || null, host, tool, route: s.route, files: s.files,
      candidates: s.candidates, sent: s.sent, changed: s.changed, kept: s.kept, seconds: s.seconds, error: s.error,
      ...(cfg.log_text ? { rewrites: s.rewrites } : {}),
    });
  }

  const changed = slots.some((s) => s.newText != null);
  const updated = changed ? applySlots(tool, ti, slots) : null;
  return report(host, cfg, summaries, updated);
}

function report(host, cfg, summaries, updated) {
  const lines = [];
  let anyChanged = 0;
  const errors = summaries.filter((s) => s.error);
  for (const s of summaries) {
    const where = s.files.join(', ');
    if (s.error) {
      lines.push(`${TAG} (${s.route}) did not rewrite ${where}: ${s.error}. The write proceeds with your text for this route.`);
      continue;
    }
    if (!s.sent) continue;
    if (!s.changed) {
      lines.push(`${TAG} (${s.route}): the rewriter checked ${s.sent} new string(s) in ${where} and changed none.` +
        (s.kept ? ` ${s.kept} kept as written by the fact lock or encoder.` : ''));
      continue;
    }
    anyChanged += s.changed;
    lines.push(`${TAG} (${s.route}): ${s.changed} of ${s.sent} new string(s) in ${where} were rewritten before the write landed.`);
    for (const r of s.rewrites) lines.push(`- BEFORE: ${r.before}\n  AFTER:  ${r.after}`);
  }
  if (!lines.length) return null;
  const reportOnly = host === 'codex' && cfg.codex.mode === 'report';
  if (anyChanged && updated) {
    lines.push(reportOnly
      ? 'The write proceeds with your text. Apply the AFTER strings with a follow-up edit.'
      : 'The file now holds the AFTER text, not yours. Match the AFTER text in any later edit.');
  }
  const system = errors.length
    ? `${TAG}: rewrite failed, the original text was written.`
    : anyChanged ? `${TAG}: rewrote ${anyChanged} string(s).` : null;
  return emit(host, reportOnly ? null : updated, lines.join('\n'), system);
}

function emit(host, updated, context, system) {
  const hso = { hookEventName: 'PreToolUse', additionalContext: context };
  if (updated) {
    hso.updatedInput = updated;
    // Codex rejects updatedInput without "allow". Claude Code gets no decision at all, so the
    // normal permission flow still runs on the updated input.
    if (host === 'codex') hso.permissionDecision = 'allow';
  }
  const out = { hookSpecificOutput: hso };
  if (system && host !== 'codex') out.systemMessage = system;
  return out;
}

// ---- CLI --------------------------------------------------------------------------------------
async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

async function cliExtract(args) {
  const file = path.resolve(args[0] || '');
  const get = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const name = get('--extractor', 'auto');
  const minWords = Number(get('--min-words', 6));
  const ex = await resolveExtractor(name, file, path.resolve(name));
  const text = readFileSync(file, 'utf8');
  const cands = ex.candidates(text, { filePath: file, minWords, isProse: makeIsProse(minWords), projectDir: process.cwd() });
  process.stdout.write(JSON.stringify({ extractor: ex.name, candidates: cands.map(({ start, end, text: t, mode }) => ({ start, end, mode, text: t })) }, null, 2) + '\n');
}

async function main() {
  const [cmd = 'hook', ...args] = process.argv.slice(2);
  if (cmd === 'extract') return cliExtract(args);
  if (cmd !== 'hook') {
    process.stderr.write('usage: route.mjs hook [--host claude|codex] | route.mjs extract <file> [--extractor name]\n');
    process.exitCode = 2;
    return;
  }
  const i = args.indexOf('--host');
  const host = i >= 0 ? args[i + 1] : (process.env.WTR_HOST || 'claude');
  let out = null;
  try {
    const raw = await readStdin();
    out = await handle(JSON.parse(raw || '{}'), { host });
  } catch (e) {
    // A crash here must never block the write.
    out = null;
  }
  if (out) process.stdout.write(JSON.stringify(out));
}

const invoked = (() => { try { return pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url; } catch { return false; } })();
if (invoked) main();
