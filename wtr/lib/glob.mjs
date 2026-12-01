// Minimal glob matching with no dependencies.
//
//   **      any number of path segments (including none)
//   *       anything except "/"
//   ?       one character except "/"
//   {a,b}   alternation
//
// A pattern with no "/" matches the file's basename anywhere (gitignore style), so "README.md"
// matches every README.md. Any other pattern is matched against the path relative to the project
// root, or against the absolute path when it starts with "/" or "~/".
import os from 'node:os';
import path from 'node:path';

const cache = new Map();

export function globToRegExp(glob) {
  if (cache.has(glob)) return cache.get(glob);
  let re = '';
  let i = 0;
  let braces = 0;
  while (i < glob.length) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        // "**/" matches zero or more whole segments; a trailing "**" matches the rest.
        if (glob[i + 2] === '/') { re += '(?:[^/]*/)*'; i += 3; continue; }
        re += '.*'; i += 2; continue;
      }
      re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') { re += '(?:'; braces++; }
    else if (c === '}' && braces) { re += ')'; braces--; }
    else if (c === ',' && braces) re += '|';
    else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
    i++;
  }
  const out = new RegExp(`^${re}$`);
  cache.set(glob, out);
  return out;
}

function expandHome(p) {
  return p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p;
}

export function matchesGlob(absPath, root, glob) {
  const abs = absPath.split(path.sep).join('/');
  if (!glob.includes('/')) return globToRegExp(glob).test(path.posix.basename(abs));
  if (glob.startsWith('/') || glob.startsWith('~/')) {
    return globToRegExp(expandHome(glob).split(path.sep).join('/')).test(abs);
  }
  const rel = path.relative(root, absPath).split(path.sep).join('/');
  if (rel.startsWith('../')) return false;
  return globToRegExp(glob.replace(/^\.\//, '')).test(rel);
}

export function matchesAny(absPath, root, globs) {
  return (globs || []).some((g) => matchesGlob(absPath, root, g));
}
