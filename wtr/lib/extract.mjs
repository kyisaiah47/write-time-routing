// Extractors find the prose strings in a piece of text and return their exact spans.
//
// A candidate is { start, end, text, mode, raw? }:
//   start, end  character offsets of the span in the text that will be replaced
//   text        the decoded string the rewriter sees (entities decoded, whitespace collapsed)
//   mode        how a rewrite is encoded back into the span (see encode())
//
// Built-in extractors: markdown, html, code (JS/TS/JSX string literals and JSX text), text
// (blank-line separated paragraphs). "auto" picks one by file extension.
//
// A custom extractor is a .mjs module that exports
//   candidates(text, { filePath, minWords, isProse }) -> candidate[]
// and optionally
//   encode(candidate, after) -> string | null      (null means "cannot encode, keep original")
// See examples/extractors/.
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const norm = (t) => String(t).replace(/\s+/g, ' ').trim();

// ---- prose test ----------------------------------------------------------------------------
const PLAIN = /^[("'“‘]?[A-Za-z][A-Za-z'’-]*[)"'”’.,;:!?]*$/;

export function makeIsProse(minWords = 6) {
  return function isProse(text) {
    const t = norm(text);
    if (!t || /^https?:\/\/\S+$/.test(t)) return false;
    if (/=>|\)\s*;|^\s*[{[]|\bfunction\b|\bconst\b|\breturn\b/.test(t)) return false;
    const words = t.split(' ');
    if (words.length < minWords) return false;
    const plain = words.filter((w) => PLAIN.test(w)).length;
    return plain / words.length >= 0.6;
  };
}

// ---- entities ------------------------------------------------------------------------------
const ENT = { '&apos;': "'", '&#39;': "'", '&quot;': '"', '&amp;': '&', '&rsquo;': '’', '&lsquo;': '‘', '&ldquo;': '“', '&rdquo;': '”', '&nbsp;': ' ' };
const decodeEnt = (s) => s.replace(/&(apos|#39|quot|amp|rsquo|lsquo|ldquo|rdquo|nbsp);/g, (m) => ENT[m]);

// ---- markdown, mdx, plain-text docs ----------------------------------------------------------
// Paragraphs, headings, list items and blockquote lines. Skips fenced code, indented code, tables,
// HTML lines, link reference definitions, rules and MDX import/export lines.
export function markdownCandidates(text, { isProse }) {
  const out = [];
  let off = 0;
  let fence = false;
  let para = null;
  const flush = () => {
    if (para && isProse(para.text)) out.push(para);
    para = null;
  };
  for (const line of text.split('\n')) {
    const start = off;
    off += line.length + 1;
    if (/^\s*(```|~~~)/.test(line)) { flush(); fence = !fence; continue; }
    if (fence) continue;
    if (!line.trim() || /^\s*(import|export)\s/.test(line) || /^\s*[<|]/.test(line) || /^( {4}|\t)/.test(line)
      || /^\s*\[[^\]]+\]:\s/.test(line) || /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { flush(); continue; }
    const m = line.match(/^(\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|>\s*)?)(.*?)(\s*)$/);
    const marker = m[1];
    const body = m[2];
    if (marker.trim()) {
      flush();
      if (isProse(body)) out.push({ start: start + marker.length, end: start + marker.length + body.length, text: body, mode: 'md' });
      continue;
    }
    if (para) { para.end = start + marker.length + body.length; para.text += ' ' + body.trim(); }
    else para = { start: start + marker.length, end: start + marker.length + body.length, text: body.trim(), mode: 'md' };
  }
  flush();
  return out.map((c) => ({ ...c, text: norm(c.text) }));
}

// ---- html -----------------------------------------------------------------------------------
// Text nodes outside <script>, <style> and comments. Text containing template braces is skipped.
export function htmlCandidates(text, { isProse }) {
  const out = [];
  const masked = text
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, (m) => ' '.repeat(m.length))
    .replace(/<!--[\s\S]*?-->/g, (m) => ' '.repeat(m.length));
  for (const m of masked.matchAll(/>([^<>]+)</g)) {
    const raw = m[1];
    const lead = raw.length - raw.trimStart().length;
    const core = raw.trim();
    const decoded = norm(decodeEnt(core));
    if (core && !/[{}]/.test(core) && isProse(decoded)) {
      const start = m.index + 1 + lead;
      out.push({ start, end: start + core.length, text: decoded, mode: 'html', raw: core });
    }
  }
  return out;
}

// ---- plain text -----------------------------------------------------------------------------
export function textCandidates(text, { isProse }) {
  const out = [];
  for (const m of text.matchAll(/[^\n]+(?:\n(?!\s*\n)[^\n]+)*/g)) {
    const raw = m[0];
    const lead = raw.length - raw.trimStart().length;
    const core = raw.trim();
    if (isProse(core)) out.push({ start: m.index + lead, end: m.index + lead + core.length, text: norm(core), mode: 'text' });
  }
  return out;
}

// ---- code (JS / TS / JSX / TSX) ----------------------------------------------------------------
// Attribute values and call arguments that are never prose.
const SKIP_ATTRS = new Set(['className', 'class', 'href', 'src', 'id', 'key', 'style', 'type', 'rel', 'target',
  'role', 'name', 'as', 'variant', 'size', 'lang', 'd', 'viewBox', 'fill', 'stroke', 'xmlns', 'path', 'to']);
const SKIP_CALLS = new Set(['require', 'import', 'cn', 'clsx', 'cva', 'twMerge', 'classNames', 'fetch',
  'querySelector', 'querySelectorAll', 'getElementById', 'join', 'resolve', 'env', 'getItem', 'setItem',
  'addEventListener', 'removeEventListener', 'match', 'test', 'replace', 'split', 'RegExp']);

// TypeScript gives an exact AST (and JSX text). It is optional: the hook looks for it in
// WTR_TYPESCRIPT, then in the project, then beside this repo, and falls back to a tokenizer that
// finds string literals only.
let tsCache;
export function loadTypeScript(projectDir) {
  if (tsCache !== undefined) return tsCache;
  const tries = [process.env.WTR_TYPESCRIPT, projectDir && path.join(projectDir, 'package.json'),
    path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'package.json')].filter(Boolean);
  tsCache = null;
  for (const t of tries) {
    try {
      tsCache = t.endsWith('package.json') ? createRequire(t)('typescript') : createRequire(import.meta.url)(t);
      break;
    } catch {}
  }
  return tsCache;
}
export function _resetTypeScript(value) { tsCache = value; }

function codeCandidatesTs(ts, filePath, text, isProse) {
  const ext = path.extname(filePath).toLowerCase();
  const kind = { '.tsx': ts.ScriptKind.TSX, '.jsx': ts.ScriptKind.JSX, '.js': ts.ScriptKind.JSX,
    '.mjs': ts.ScriptKind.JS, '.cjs': ts.ScriptKind.JS, '.ts': ts.ScriptKind.TS }[ext] ?? ts.ScriptKind.TSX;
  const sf = ts.createSourceFile(filePath || 'x.tsx', text, ts.ScriptTarget.Latest, true, kind);
  const out = [];
  const calleeName = (call) => {
    const e = call.expression;
    if (ts.isPropertyAccessExpression(e)) {
      if (ts.isIdentifier(e.expression) && e.expression.text === 'console') return 'console';
      return e.name.text;
    }
    return ts.isIdentifier(e) ? e.text : (e.kind === ts.SyntaxKind.ImportKeyword ? 'import' : '');
  };
  const skippedAttr = (attr) => {
    const n = attr.name.getText(sf);
    return SKIP_ATTRS.has(n) || n.startsWith('data-');
  };
  const skippedLiteral = (node) => {
    const p = node.parent;
    if (!p) return true;
    if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isExternalModuleReference(p) || ts.isLiteralTypeNode(p)) return true;
    if (ts.isPropertyAssignment(p) && p.name === node) return true;
    if (ts.isElementAccessExpression(p) && p.argumentExpression === node) return true;
    if (ts.isCaseClause(p)) return true;
    if (ts.isBinaryExpression(p) && /^(===|!==|==|!=)$/.test(p.operatorToken.getText(sf))) return true;
    if (ts.isJsxAttribute(p) && skippedAttr(p)) return true;
    if (ts.isJsxExpression(p) && p.parent && ts.isJsxAttribute(p.parent) && skippedAttr(p.parent)) return true;
    for (let a = p; a; a = a.parent) {
      if (ts.isCallExpression(a) || ts.isNewExpression(a)) {
        const c = calleeName(a);
        if (c === 'console' || SKIP_CALLS.has(c)) return true;
        break;
      }
      if (ts.isBlock(a) || ts.isSourceFile(a) || ts.isJsxElement(a)) break;
    }
    return false;
  };
  const visit = (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (!skippedLiteral(node) && isProse(node.text)) {
        const start = node.getStart(sf);
        const quote = text[start];
        out.push({ start: start + 1, end: node.end - 1, text: norm(node.text), mode: quote === '`' ? 'tpl' : `str${quote}` });
      }
    } else if (ts.isJsxText(node) && !node.containsOnlyTriviaWhiteSpaces) {
      // Only a text-only element: text mixed with tags cannot be substituted cleanly.
      const kids = node.parent && node.parent.children ? [...node.parent.children] : [node];
      const textOnly = kids.every((k) => ts.isJsxText(k));
      const raw = text.slice(node.pos, node.end);
      const lead = raw.length - raw.trimStart().length;
      const trail = raw.length - raw.trimEnd().length;
      const core = raw.trim();
      if (textOnly && core && isProse(decodeEnt(core))) {
        out.push({ start: node.pos + lead, end: node.end - trail, text: norm(decodeEnt(core)), mode: 'jsx', raw: core });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

// Fallback without TypeScript: a small scanner that skips comments and finds string literals.
// Template literals with ${} are skipped. Literals on import/require lines, in skipped attributes
// and in skipped calls are left alone.
function codeCandidatesScan(text, isProse) {
  const out = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') { i = text.indexOf('\n', i); if (i < 0) break; continue; }
    if (c === '/' && text[i + 1] === '*') { i = text.indexOf('*/', i + 2); if (i < 0) break; i += 2; continue; }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      let hasSub = false;
      while (j < n && text[j] !== c) {
        if (text[j] === '\\') j++;
        else if (c !== '`' && text[j] === '\n') break;
        else if (c === '`' && text[j] === '$' && text[j + 1] === '{') hasSub = true;
        j++;
      }
      if (j >= n || text[j] !== c) { i = j + 1; continue; }
      const body = text.slice(i + 1, j);
      const lineStart = text.lastIndexOf('\n', i) + 1;
      const before = text.slice(lineStart, i);
      const skip = hasSub
        || /^\s*(import|export)\b/.test(before) || /\brequire\s*\(\s*$/.test(before)
        || new RegExp(`(?:^|[\\s{(,])(?:${[...SKIP_ATTRS].join('|')}|data-[\\w-]+)\\s*=\\s*\\{?\\s*$`).test(before)
        || new RegExp(`(?:\\b(?:${[...SKIP_CALLS].join('|')})|console\\.\\w+)\\s*\\(\\s*$`).test(before)
        || /(===|!==|==|!=)\s*$/.test(before) || /^\s*case\s*$/.test(before)
        || /^\s*:/.test(text.slice(j + 1, j + 3)); // an object key
      const decoded = body.replace(/\\(.)/g, (_, ch) => ({ n: '\n', t: '\t' }[ch] ?? ch));
      if (!skip && isProse(decoded)) {
        out.push({ start: i + 1, end: j, text: norm(decoded), mode: c === '`' ? 'tpl' : `str${c}` });
      }
      i = j + 1;
      continue;
    }
    i++;
  }
  return out;
}

export function codeCandidates(text, { filePath, isProse, projectDir }) {
  const ts = loadTypeScript(projectDir);
  return ts ? codeCandidatesTs(ts, filePath || 'x.tsx', text, isProse) : codeCandidatesScan(text, isProse);
}

// ---- encoding a rewrite back into its span ---------------------------------------------------
export function encode(c, after) {
  if (c.mode === 'tpl') return after.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
  if (c.mode && c.mode.startsWith('str')) {
    const q = c.mode.slice(3);
    return after.replace(/\\/g, '\\\\').replace(new RegExp(q, 'g'), `\\${q}`).replace(/\n/g, '\\n');
  }
  if (c.mode === 'jsx') {
    if (/[<>{}]/.test(after)) return null;
    // React lint rejects a bare ' or " in JSX text, so escape them unless the original had them.
    let s = after;
    if (!c.raw.includes("'")) s = s.replace(/'/g, '&apos;');
    if (!c.raw.includes('"')) s = s.replace(/"/g, '&quot;');
    return s;
  }
  if (c.mode === 'html') {
    if (/[<>]/.test(after)) return null;
    return after.replace(/&(?![a-z#0-9]+;)/gi, '&amp;');
  }
  // A markdown block or a paragraph is replaced in place; a rewrite that adds line breaks could
  // change its structure, so it is kept out.
  if (c.mode === 'md' || c.mode === 'text') return /\n/.test(after) ? null : after;
  return after;
}

// ---- resolution -----------------------------------------------------------------------------
const BY_EXT = { '.md': 'markdown', '.mdx': 'markdown', '.markdown': 'markdown', '.html': 'html', '.htm': 'html',
  '.js': 'code', '.jsx': 'code', '.ts': 'code', '.tsx': 'code', '.mjs': 'code', '.cjs': 'code', '.txt': 'text' };

const BUILTIN = {
  markdown: { candidates: markdownCandidates },
  html: { candidates: htmlCandidates },
  code: { candidates: codeCandidates },
  text: { candidates: textCandidates },
};

// Returns { candidates(text, opts), encode(c, after) } for a route.
export async function resolveExtractor(name, filePath, modulePath) {
  if (name === 'auto') name = BY_EXT[path.extname(filePath).toLowerCase()] || 'text';
  if (BUILTIN[name]) return { name, candidates: BUILTIN[name].candidates, encode };
  const mod = await import(pathToFileURL(modulePath).href);
  if (typeof mod.candidates !== 'function') throw new Error(`extractor ${modulePath} does not export candidates()`);
  return { name: path.basename(modulePath), candidates: mod.candidates, encode: mod.encode || encode };
}
