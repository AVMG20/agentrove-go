import type { ComposerSelection } from '@/store/uiStore';

const BACKTICK_RUN = /`+/g;

export function formatComposerSelections(selections: ComposerSelection[], message: string): string {
  // Chips are UI-only; at send, selections become fenced blocks above the message.
  const blocks = selections.map(({ text }) => {
    // Fence longer than any run in the text so nested ``` can't close early.
    const longestRun =
      text.match(BACKTICK_RUN)?.reduce((max, run) => Math.max(max, run.length), 0) ?? 0;
    const fence = '`'.repeat(Math.max(3, longestRun + 1));
    return `Selected from our conversation:\n${fence}\n${text}\n${fence}`;
  });
  return [...blocks, message].filter(Boolean).join('\n\n');
}
