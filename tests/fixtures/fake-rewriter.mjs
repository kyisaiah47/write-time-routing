#!/usr/bin/env node
// A rewriter for tests. It never calls a model. FAKE_MODE picks the behaviour:
//   suffix      append " (rewritten)" to every string (default)
//   upper       upper-case the first word
//   drop-fact   delete every number (the fact lock must catch it); fixes it on retry
//   drop-always delete every number, also on retry
//   unchanged   return every string as it came
//   sleep       sleep longer than any test timeout
//   crash       exit 1
//   garbage     print text with no JSON
// Every request is appended to FAKE_LOG when set, so tests can see what was sent.
import { appendFileSync, readFileSync } from 'node:fs';

const req = JSON.parse(readFileSync(0, 'utf8'));
if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify(req) + '\n');
const mode = process.env.FAKE_MODE || 'suffix';

if (mode === 'crash') { process.stderr.write('boom\n'); process.exit(1); }
if (mode === 'garbage') { process.stdout.write('I could not do that.'); process.exit(0); }
if (mode === 'sleep') { setTimeout(() => {}, 60_000); }
else {
  const items = req.items.map((it) => {
    let after = it.text;
    if (mode === 'suffix') after = `${it.text} (rewritten)`;
    if (mode === 'upper') after = it.text.replace(/^\S+/, (w) => w.toUpperCase());
    if (mode === 'drop-fact') after = it.problems ? `${it.text} (fixed)` : it.text.replace(/\d+/g, 'some');
    if (mode === 'drop-always') after = it.text.replace(/\d+/g, 'some');
    return { id: it.id, after, why: mode };
  });
  process.stdout.write(JSON.stringify({ items }));
}
