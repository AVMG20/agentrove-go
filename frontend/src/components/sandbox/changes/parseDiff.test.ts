import { describe, expect, it } from 'vitest';
import { parseDiff } from './parseDiff';

const patch = (...lines: string[]) => `${lines.join('\n')}\n`;

describe('parseDiff', () => {
  it('numbers and counts the lines of a modified file', () => {
    const [file] = parseDiff(
      patch(
        'diff --git a/src/a.ts b/src/a.ts',
        'index 111..222 100644',
        '--- a/src/a.ts',
        '+++ b/src/a.ts',
        '@@ -10,3 +10,4 @@ function run() {',
        ' keep',
        '-old',
        '+new',
        '+extra',
        ' end',
      ),
    );
    expect(file).toMatchObject({
      path: 'src/a.ts',
      status: 'modified',
      binary: false,
      additions: 2,
      deletions: 1,
    });
    expect(file.hunks[0].section).toBe('function run() {');
    expect(file.hunks[0].lines.map((l) => [l.type, l.oldNumber, l.newNumber, l.text])).toEqual([
      ['context', 10, 10, 'keep'],
      ['del', 11, null, 'old'],
      ['add', null, 11, 'new'],
      ['add', null, 12, 'extra'],
      ['context', 12, 13, 'end'],
    ]);
  });

  it('reads added, deleted, renamed and binary files', () => {
    const files = parseDiff(
      patch(
        'diff --git a/new.txt b/new.txt',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/new.txt',
        '@@ -0,0 +1 @@',
        '+hi',
        '\\ No newline at end of file',
        'diff --git a/gone.txt b/gone.txt',
        'deleted file mode 100644',
        '--- a/gone.txt',
        '+++ /dev/null',
        '@@ -1 +0,0 @@',
        '-bye',
        'diff --git a/one.ts b/two.ts',
        'similarity index 100%',
        'rename from one.ts',
        'rename to two.ts',
        'diff --git a/img/my logo.png b/img/my logo.png',
        'index 1..2 100644',
        'Binary files a/img/my logo.png and b/img/my logo.png differ',
      ),
    );
    expect(files.map((f) => [f.path, f.status, f.binary, f.oldPath])).toEqual([
      ['gone.txt', 'deleted', false, undefined],
      ['new.txt', 'added', false, undefined],
      ['two.ts', 'renamed', false, 'one.ts'],
      ['img/my logo.png', 'modified', true, undefined],
    ]);
    expect(files[1].hunks[0].lines).toHaveLength(1);
  });

  it('does not take a removed "-- comment" for a file header', () => {
    const [file] = parseDiff(
      patch(
        'diff --git a/q.sql b/q.sql',
        '--- a/q.sql',
        '+++ b/q.sql',
        '@@ -1,2 +1,2 @@',
        '--- old note',
        '+++ new note',
        ' select 1;',
      ),
    );
    expect(file.path).toBe('q.sql');
    expect(file.hunks[0].lines.map((l) => l.text)).toEqual([
      '-- old note',
      '++ new note',
      'select 1;',
    ]);
  });

  it('decodes quoted paths', () => {
    const [file] = parseDiff(
      patch(
        'diff --git "a/caf\\303\\251 \\"x\\".md" "b/caf\\303\\251 \\"x\\".md"',
        'new file mode 100644',
      ),
    );
    expect(file.path).toBe('café "x".md');
  });

  it('marks the changed words of lines edited in place', () => {
    const lines = (del: string, add: string) =>
      parseDiff(
        patch('diff --git a/a b/a', '--- a/a', '+++ b/a', '@@ -1 +1 @@', `-${del}`, `+${add}`),
      )[0].hunks[0].lines;

    const [del, add] = lines('const total = 10;', 'const total = 250;');
    expect(del.text.slice(...del.changed!)).toBe('1');
    expect(add.text.slice(...add.changed!)).toBe('25');
    // Nothing in common: the whole line changed, so no marks.
    expect(lines('return b', 'continue').every((l) => !l.changed)).toBe(true);
  });
});
