import { describe, it, expect } from 'vitest';
import { formatComposerSelections } from './composerSelections';

describe('formatComposerSelections', () => {
  it('returns the bare message when there are no selections', () => {
    expect(formatComposerSelections([], 'hello')).toBe('hello');
  });

  it('quotes a selection in a fenced block above the message', () => {
    expect(formatComposerSelections([{ text: 'the deploy failed' }], 'summarize')).toBe(
      'Selected from our conversation:\n```\nthe deploy failed\n```\n\nsummarize',
    );
  });

  it('widens the fence past any backtick run in the text', () => {
    const result = formatComposerSelections([{ text: 'use ```js\ncode\n``` here' }], '');
    expect(result).toBe('Selected from our conversation:\n````\nuse ```js\ncode\n``` here\n````');
  });

  it('joins several selections in order', () => {
    const result = formatComposerSelections([{ text: 'one' }, { text: 'two' }], 'q');
    expect(result.indexOf('one')).toBeLessThan(result.indexOf('two'));
    expect(result.endsWith('\n\nq')).toBe(true);
  });
});
