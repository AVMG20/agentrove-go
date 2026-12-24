import { describe, expect, it } from 'vitest';
import { languageForPath, markRange, splitHtmlLines } from './codeHtml';

describe('splitHtmlLines', () => {
  it('reopens spans that run over a line break', () => {
    expect(splitHtmlLines('a<span class="c">/* x\ny */</span> b\n')).toEqual([
      'a<span class="c">/* x</span>',
      '<span class="c">y */</span> b',
      '',
    ]);
  });
});

describe('markRange', () => {
  it('marks by visible characters, inside the spans they sit in', () => {
    expect(markRange('if <span class="k">a &lt; b</span>', 5, 6)).toBe(
      'if <span class="k">a <mark>&lt;</mark> b</span>',
    );
    expect(markRange('ab<span class="k">cd</span>', 1, 3)).toBe(
      'a<mark>b</mark><span class="k"><mark>c</mark>d</span>',
    );
  });
});

describe('languageForPath', () => {
  it('uses the extension, or the name of files named after their language', () => {
    expect(languageForPath('src/App.TSX')).toBe('tsx');
    expect(languageForPath('sandbox/docker/Dockerfile')).toBe('dockerfile');
    expect(languageForPath('Makefile')).toBe('makefile');
  });
});
