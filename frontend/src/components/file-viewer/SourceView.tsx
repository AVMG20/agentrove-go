import { useLayoutEffect, useMemo, useRef } from 'react';
import { escapeHtml } from '@/components/ui/code/codeHtml';
import { useHighlighter } from '@/components/ui/code/useHighlighter';
import styles from './SourceView.module.scss';

interface SourceViewProps {
  content: string;
  path: string;
  // Scrolled to and lit up.
  line?: number;
}

// Two blocks side by side, line numbers and code, rather than an element per
// line: a file of 20,000 lines still opens at once.
export function SourceView({ content, path, line }: SourceViewProps) {
  const highlighter = useHighlighter();
  const html = useMemo(
    () => highlighter?.highlightFile(content, path) ?? escapeHtml(content),
    [highlighter, content, path],
  );
  const numbers = useMemo(() => {
    const count = content.replace(/\n$/, '').split('\n').length;
    return Array.from({ length: count }, (_, i) => i + 1).join('\n');
  }, [content]);

  const targetRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    targetRef.current?.scrollIntoView({ block: 'center' });
  }, [line, content]);

  return (
    <div className={styles.source}>
      {line !== undefined && (
        <div
          ref={targetRef}
          className={styles.target}
          style={{ '--line': line } as React.CSSProperties}
          aria-hidden
        />
      )}
      <pre className={styles.numbers} aria-hidden>
        {numbers}
      </pre>
      <pre className={styles.code}>
        <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
    </div>
  );
}
