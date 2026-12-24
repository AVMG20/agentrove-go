import { useMemo } from 'react';
import DOMPurify from 'dompurify';
import type { PreviewProps } from './previews';
import styles from './Preview.module.scss';

export function HtmlPreview({ content, path }: PreviewProps) {
  const sanitized = useMemo(
    () =>
      DOMPurify.sanitize(content, {
        WHOLE_DOCUMENT: true,
        ADD_TAGS: ['style', 'link'],
        ADD_ATTR: ['target', 'rel'],
      }),
    [content],
  );
  return (
    // Fully sandboxed: agent-written HTML gets an opaque origin (no access to the
    // app's localStorage/cookies) and no scripts, so this is a static render.
    <iframe
      srcDoc={sanitized}
      className={styles.page}
      title={path}
      sandbox=""
      referrerPolicy="no-referrer"
    />
  );
}
