export type FileStatus = 'added' | 'modified' | 'deleted' | 'renamed';

export interface DiffLine {
  type: 'add' | 'del' | 'context';
  text: string;
  oldNumber: number | null;
  newNumber: number | null;
  // The characters that differ from the line it replaces, as [start, end).
  changed?: [number, number];
}

export interface DiffHunk {
  // What git prints after the @@: usually the enclosing function.
  section: string;
  newStart: number;
  lines: DiffLine[];
}

export interface DiffFile {
  path: string;
  // Only for renames.
  oldPath?: string;
  status: FileStatus;
  binary: boolean;
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

// Git quotes paths with special characters C-style, non-ASCII as octal bytes.
function unquotePath(raw: string): string {
  if (!raw.startsWith('"')) return raw;
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  const escapes: Record<string, string> = { n: '\n', t: '\t', r: '\r' };
  const body = raw.slice(1, raw.lastIndexOf('"'));
  for (const [token] of body.matchAll(/\\[0-7]{3}|\\.|[^\\]+/g)) {
    if (/^\\[0-7]{3}$/.test(token)) bytes.push(parseInt(token.slice(1), 8));
    else if (token.startsWith('\\')) bytes.push(...encoder.encode(escapes[token[1]] ?? token[1]));
    else bytes.push(...encoder.encode(token));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

// "a/src/x.ts" → "src/x.ts"; null for /dev/null. Git ends a path that has
// spaces with a tab.
function sidePath(raw: string): string | null {
  const path = unquotePath(raw.replace(/\t$/, ''));
  return path === '/dev/null' ? null : path.replace(/^[ab]\//, '');
}

// The path from "diff --git a/X b/X", for files without ---/+++ lines (binary,
// empty, mode only). Both sides are the same path there: renames name theirs.
function headerPath(line: string): string {
  const rest = line.slice('diff --git '.length);
  if (rest.startsWith('"')) return sidePath(rest.slice(rest.indexOf('" ') + 2)) ?? '';
  return rest.slice((rest.length + 1) / 2 + 2);
}

// Marks what changed within lines that were edited in place: a run of removed
// lines directly followed by as many added ones, compared pair by pair. Lines
// with next to nothing in common are left alone, marking them says nothing.
function markChangedText(lines: DiffLine[]): void {
  for (let i = 0; i < lines.length; ) {
    if (lines[i].type !== 'del') {
      i += 1;
      continue;
    }
    const start = i;
    while (lines[i]?.type === 'del') i += 1;
    const count = i - start;
    let added = 0;
    while (lines[i + added]?.type === 'add') added += 1;
    if (added === count) {
      for (let k = 0; k < count; k += 1) markPair(lines[start + k], lines[start + count + k]);
    }
    i += added;
  }
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

function markPair(del: DiffLine, add: DiffLine): void {
  const max = Math.min(del.text.length, add.text.length);
  let prefix = 0;
  while (prefix < max && del.text[prefix] === add.text[prefix]) prefix += 1;
  // Never cut an emoji in half.
  if (isHighSurrogate(add.text.charCodeAt(prefix - 1))) prefix -= 1;
  let suffix = 0;
  while (
    suffix < max - prefix &&
    del.text[del.text.length - 1 - suffix] === add.text[add.text.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  if (suffix > 0 && isHighSurrogate(add.text.charCodeAt(add.text.length - suffix - 1))) suffix -= 1;
  const shared = add.text.slice(0, prefix).trim().length + suffix;
  if (shared < Math.max(del.text.trim().length, add.text.trim().length) / 3) return;
  del.changed = [prefix, del.text.length - suffix];
  add.changed = [prefix, add.text.length - suffix];
}

// Files of one directory together, before the files of its subdirectories.
function comparePaths(a: DiffFile, b: DiffFile): number {
  const dirA = a.path.slice(0, a.path.lastIndexOf('/') + 1);
  const dirB = b.path.slice(0, b.path.lastIndexOf('/') + 1);
  if (dirA !== dirB) return dirA < dirB ? -1 : 1;
  return a.path < b.path ? -1 : 1;
}

// Reads `git diff` output into files, hunks and numbered lines.
export function parseDiff(patch: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | null = null;
  let hunk: DiffHunk | null = null;
  let oldNumber = 0;
  let newNumber = 0;
  // Lines the hunk header still promises. Counting them down keeps a removed
  // "-- comment" from reading as a "--- a/file" header.
  let oldLeft = 0;
  let newLeft = 0;

  for (const line of patch.split('\n')) {
    if (hunk && file && (oldLeft > 0 || newLeft > 0)) {
      const text = line.slice(1).replace(/\r$/, '');
      const marker = line[0];
      if (marker === '+') {
        hunk.lines.push({ type: 'add', text, oldNumber: null, newNumber: newNumber++ });
        file.additions += 1;
        newLeft -= 1;
      } else if (marker === '-') {
        hunk.lines.push({ type: 'del', text, oldNumber: oldNumber++, newNumber: null });
        file.deletions += 1;
        oldLeft -= 1;
      } else if (marker !== '\\') {
        hunk.lines.push({
          type: 'context',
          text,
          oldNumber: oldNumber++,
          newNumber: newNumber++,
        });
        oldLeft -= 1;
        newLeft -= 1;
      }
      continue;
    }

    if (line.startsWith('diff --git ')) {
      file = {
        path: headerPath(line),
        status: 'modified',
        binary: false,
        additions: 0,
        deletions: 0,
        hunks: [],
      };
      hunk = null;
      files.push(file);
      continue;
    }
    if (!file) continue;

    const match = HUNK.exec(line);
    if (match) {
      oldNumber = Number(match[1]);
      newNumber = Number(match[3]);
      oldLeft = Number(match[2] ?? 1);
      newLeft = Number(match[4] ?? 1);
      hunk = { section: match[5], newStart: newNumber, lines: [] };
      file.hunks.push(hunk);
    } else if (line.startsWith('--- ')) {
      file.path = sidePath(line.slice(4)) ?? file.path;
    } else if (line.startsWith('+++ ')) {
      file.path = sidePath(line.slice(4)) ?? file.path;
    } else if (line.startsWith('new file mode')) {
      file.status = 'added';
    } else if (line.startsWith('deleted file mode')) {
      file.status = 'deleted';
    } else if (line.startsWith('rename from ')) {
      file.status = 'renamed';
      file.oldPath = unquotePath(line.slice('rename from '.length));
    } else if (line.startsWith('rename to ')) {
      file.path = unquotePath(line.slice('rename to '.length));
    } else if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      file.binary = true;
    }
  }

  for (const { hunks } of files) hunks.forEach((h) => markChangedText(h.lines));
  return files.sort(comparePaths);
}
