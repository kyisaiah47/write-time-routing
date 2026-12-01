// Config lookup and validation.
//
// Lookup order (first that exists wins):
//   1. WTR_CONFIG
//   2. .write-time-routing.json in the session's working directory
//   3. ~/.config/write-time-routing/config.json
//
// No config means the hook does nothing. A config that cannot be read is reported to the session
// and the write proceeds unchanged: this hook rewrites text, it is not a guard, so it fails open.
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const BUILTIN_EXTRACTORS = ['auto', 'markdown', 'html', 'code', 'text'];

export function expandHome(p) {
  if (typeof p !== 'string') return p;
  if (p === '~') return os.homedir();
  return p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p;
}

export function stateDir() {
  return expandHome(process.env.WTR_STATE || path.join(os.homedir(), '.local', 'state', 'write-time-routing'));
}

export function configPath(cwd) {
  if (process.env.WTR_CONFIG) return expandHome(process.env.WTR_CONFIG);
  const project = path.join(cwd || process.cwd(), '.write-time-routing.json');
  if (existsSync(project)) return project;
  return path.join(os.homedir(), '.config', 'write-time-routing', 'config.json');
}

const ROUTE_DEFAULTS = {
  exclude: [],
  extractor: 'auto',
  min_words: 6,
  fact_lock: true,
  retries: 1,
  instructions: '',
  context_files: [],
  context_chars: 40000,
};

export function validate(cfg, file = 'config') {
  if (!cfg || typeof cfg !== 'object' || !Array.isArray(cfg.routes)) {
    throw new Error(`${file}: expected an object with a "routes" array`);
  }
  const routes = cfg.routes.map((r, i) => {
    const name = r.name || `route ${i + 1}`;
    if (!Array.isArray(r.match) || !r.match.length) throw new Error(`${name}: "match" must be a non-empty array of globs`);
    const rw = r.rewriter || cfg.rewriter;
    if (!rw || !Array.isArray(rw.command) || !rw.command.length) {
      throw new Error(`${name}: "rewriter.command" must be an argv array, e.g. ["node", "rewriters/llm-cli.mjs", "--preset", "codex"]`);
    }
    const route = { ...ROUTE_DEFAULTS, ...r, name, rewriter: { timeout_seconds: 240, ...rw } };
    if (!BUILTIN_EXTRACTORS.includes(route.extractor) && !/\.(mjs|js|cjs)$/.test(route.extractor)) {
      throw new Error(`${name}: extractor must be one of ${BUILTIN_EXTRACTORS.join(', ')} or a path to a .mjs module`);
    }
    return route;
  });
  return { log: cfg.log, log_text: Boolean(cfg.log_text), codex: { mode: 'rewrite', ...(cfg.codex || {}) }, routes };
}

export function loadConfig(cwd) {
  const file = configPath(cwd);
  if (!existsSync(file)) return { cfg: null, file };
  const cfg = validate(JSON.parse(readFileSync(file, 'utf8')), file);
  cfg.dir = path.dirname(file);
  return { cfg, file };
}

// Paths in a config (rewriter command parts, extractor modules, context files) may be relative.
// They resolve against the config file's own directory, so a project config can ship its own
// rewriter beside it.
export function resolveFrom(dir, p) {
  const e = expandHome(p);
  return path.isAbsolute(e) ? e : path.resolve(dir, e);
}
