// Slots: the text fields in a tool call that carry new content, and how to put rewritten text
// back. Each slot is
//   { filePath, field, text, old, mode }
// where `text` is the new content, `old` is what it replaces (empty for a new file), and `mode`
// says how candidates are found:
//   'whole'     the slot is the whole file (Write, apply_patch Add File)
//   'edit'      old -> text replacement inside the file on disk (Edit, MultiEdit)
//   'fragment'  added lines of a patch hunk, extracted on their own
//
// Supported tool calls:
//   Claude Code  Write {file_path, content}
//                Edit {file_path, old_string, new_string}
//                MultiEdit {file_path, edits: [{old_string, new_string}]}
//   Codex        apply_patch {command: "*** Begin Patch ... *** End Patch"}
import path from 'node:path';

export const PATCH_RE = /^\s*\*\*\* Begin Patch\b/;

export function isPatchCall(tool, ti) {
  return typeof ti?.command === 'string' && PATCH_RE.test(ti.command) && /^(apply_patch|Edit|Write)$/.test(tool);
}

function absolute(p, cwd) {
  return path.normalize(path.isAbsolute(p) ? p : path.join(cwd || process.cwd(), p));
}

export function slotsFor(tool, ti, cwd) {
  ti = ti || {};
  if (isPatchCall(tool, ti)) return patchSlots(ti.command, cwd);
  const file = ti.file_path ? absolute(String(ti.file_path).replace(/^~(?=\/)/, process.env.HOME || '~'), cwd) : '';
  if (!file) return [];
  if (tool === 'Write') return [{ filePath: file, field: ['content'], text: String(ti.content ?? ''), old: '', mode: 'whole' }];
  if (tool === 'Edit') return [{ filePath: file, field: ['new_string'], text: String(ti.new_string ?? ''), old: String(ti.old_string ?? ''), mode: 'edit' }];
  if (tool === 'MultiEdit') {
    return (ti.edits || []).map((e, i) => ({ filePath: file, field: ['edits', i, 'new_string'], text: String(e.new_string ?? ''), old: String(e.old_string ?? ''), mode: 'edit' }));
  }
  return [];
}

// ---- apply_patch ----------------------------------------------------------------------------
// Each run of consecutive "+" lines in an Update File hunk is one slot. Its `old` is every "-" and
// context line in the same file section, so text that only moved is not treated as new.
function patchSlots(patch, cwd) {
  const lines = patch.split('\n');
  const slots = [];
  let file = null;
  let adding = false;
  let sectionOld = [];
  let sectionSlots = [];
  let block = null;
  const closeBlock = () => { if (block) { sectionSlots.push(block); block = null; } };
  const closeSection = () => {
    closeBlock();
    for (const s of sectionSlots) { s.old = sectionOld.join('\n'); slots.push(s); }
    sectionSlots = []; sectionOld = []; file = null;
  };
  lines.forEach((line, i) => {
    let m;
    if ((m = line.match(/^\*\*\* (Add|Update|Delete) File: (.+?)\s*$/))) {
      closeSection();
      file = m[1] === 'Delete' ? null : absolute(m[2], cwd);
      adding = m[1] === 'Add';
      return;
    }
    if (/^\*\*\* (Move to:|End Patch|End of File)/.test(line) || /^\*\*\* Begin Patch/.test(line)) {
      if (/^\*\*\* End Patch/.test(line)) closeSection(); else closeBlock();
      return;
    }
    if (!file) return;
    if (line.startsWith('+')) {
      if (!block) block = { filePath: file, field: ['command'], lineStart: i, lineEnd: i, lines: [], mode: adding ? 'whole' : 'fragment' };
      block.lines.push(line.slice(1));
      block.lineEnd = i;
      return;
    }
    closeBlock();
    if (line.startsWith('-') || line.startsWith(' ')) sectionOld.push(line.slice(1));
  });
  closeSection();
  return slots.map((s) => ({ ...s, text: s.lines.join('\n') }));
}

// Writes each slot's new text back into a copy of the tool input. Slots without `newText`
// are left as they were.
export function applySlots(tool, ti, slots) {
  const updated = JSON.parse(JSON.stringify(ti));
  if (isPatchCall(tool, ti)) {
    const lines = ti.command.split('\n');
    // Later blocks first, so earlier line numbers stay valid.
    for (const s of [...slots].sort((a, b) => b.lineStart - a.lineStart)) {
      if (s.newText == null) continue;
      const repl = s.newText.split('\n').map((l) => '+' + l);
      lines.splice(s.lineStart, s.lineEnd - s.lineStart + 1, ...repl);
    }
    updated.command = lines.join('\n');
    return updated;
  }
  for (const s of slots) {
    if (s.newText == null) continue;
    let tgt = updated;
    for (const k of s.field.slice(0, -1)) tgt = tgt[k];
    tgt[s.field[s.field.length - 1]] = s.newText;
  }
  return updated;
}
