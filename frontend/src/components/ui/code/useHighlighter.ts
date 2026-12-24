import { useState } from 'react';
import { useAsyncEffect } from '@/hooks/useAsyncEffect';

type Highlighter = typeof import('./highlighter');

let loaded: Highlighter | null = null;

// The highlighter, once its chunk is in; null until then (and if it never
// arrives), when callers show plain text.
export function useHighlighter(): Highlighter | null {
  const [highlighter, setHighlighter] = useState(loaded);
  useAsyncEffect(async (cancelled) => {
    if (loaded) return;
    loaded = await import('./highlighter');
    if (!cancelled()) setHighlighter(loaded);
  }, []);
  return highlighter;
}
