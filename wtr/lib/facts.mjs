// The fact lock. Every number, URL, code span, code-like token and proper noun in the original
// string must survive the rewrite. The hook checks this itself, after the rewriter answers, so the
// lock holds whatever model or command does the rewriting.

// Capitalised words that are ordinary sentence openers, not names.
const STOP_CAPS = new Set(['A', 'An', 'The', 'It', 'Its', 'Each', 'Every', 'If', 'When', 'Only', 'One',
  'This', 'That', 'These', 'Those', 'Then', 'You', 'Your', 'We', 'Our', 'No', 'Not', 'Nothing', 'In', 'On',
  'At', 'For', 'To', 'With', 'After', 'Before', 'Here', 'There', 'All', 'Any', 'Some', 'What', 'Who', 'How',
  'Why', 'Where', 'I', 'But', 'And', 'Or', 'So', 'Use', 'Run', 'See', 'Most', 'Many', 'They', 'Their']);

export function factTokens(text) {
  const t = String(text);
  const out = new Set();
  for (const m of t.matchAll(/https?:\/\/\S+/g)) out.add(m[0].replace(/[.,;:)]+$/, ''));
  for (const m of t.matchAll(/`[^`]+`/g)) out.add(m[0].slice(1, -1));
  const bare = t.replace(/https?:\/\/\S+/g, ' ').replace(/`[^`]+`/g, ' ');
  for (const m of bare.matchAll(/\$?\d[\d,.]*%?/g)) out.add(m[0].replace(/[.,]+$/, ''));
  // Mixed letter-digit ids (hashes, version tags) count whole, not just their digits.
  for (const m of bare.matchAll(/\b(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{5,}\b/gi)) {
    if (/\d[a-z]|[a-z]\d/i.test(m[0])) out.add(m[0]);
  }
  // Paths, file names, dotted identifiers, emails, handles.
  for (const m of bare.matchAll(/\b[A-Za-z][\w-]*[._/@][\w./@-]*\w\b/g)) out.add(m[0]);
  // camelCase identifiers.
  for (const m of bare.matchAll(/\b[a-z]+[A-Z]\w*\b/g)) out.add(m[0]);
  // Proper nouns: capitalised words that are not just starting a sentence.
  for (const m of bare.matchAll(/\b[A-Z][a-zA-Z0-9]+\b/g)) {
    const lead = bare.slice(0, m.index).trimEnd();
    const sentenceStart = !lead || /[.!?:;]$/.test(lead);
    const innerCaps = /[A-Z0-9]/.test(m[0].slice(1));
    if (!STOP_CAPS.has(m[0]) && (!sentenceStart || innerCaps)) out.add(m[0]);
  }
  return [...out];
}

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

function present(token, after) {
  if (after.includes(token)) return true;
  // "3" may become "three" and back.
  const n = Number(token);
  if (Number.isInteger(n) && n >= 0 && n < NUMBER_WORDS.length) return new RegExp(`\\b${NUMBER_WORDS[n]}\\b`, 'i').test(after);
  const w = NUMBER_WORDS.indexOf(token.toLowerCase());
  return w >= 0 && after.includes(String(w));
}

export function missingFacts(before, after) {
  return factTokens(before).filter((tok) => !present(tok, String(after)));
}
