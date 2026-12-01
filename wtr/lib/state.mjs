// Run log and the "already routed" set.
//
// runs.jsonl     one row per hook run: file, route, counts, seconds, error. Text is logged only
//                when the config sets "log_text": true.
// routed.jsonl   a hash of every string the rewriter returned. When the session writes the
//                rewriter's own output again (a later Edit that matches the file, or a copy into
//                another file), it is not sent back.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { expandHome, stateDir } from './config.mjs';
import { norm } from './extract.mjs';

export const textKey = (t) => createHash('sha256').update(norm(t)).digest('hex');

const routedFile = () => path.join(stateDir(), 'routed.jsonl');

export function routedSet() {
  const s = new Set();
  try {
    for (const line of readFileSync(routedFile(), 'utf8').split('\n')) {
      if (!line) continue;
      try { s.add(JSON.parse(line).k); } catch {}
    }
  } catch {}
  return s;
}

export function recordRouted(texts) {
  if (!texts.length) return;
  try {
    mkdirSync(stateDir(), { recursive: true });
    appendFileSync(routedFile(), texts.map((t) => JSON.stringify({ k: textKey(t) })).join('\n') + '\n');
  } catch {}
}

export function logRun(cfg, row) {
  try {
    const file = cfg?.log ? expandHome(cfg.log) : path.join(stateDir(), 'runs.jsonl');
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, JSON.stringify(row) + '\n');
  } catch {}
}
