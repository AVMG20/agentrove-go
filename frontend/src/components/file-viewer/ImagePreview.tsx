import { useMemo } from 'react';
import type { PreviewProps } from './previews';
import styles from './Preview.module.scss';

const MIME_TYPES: Record<string, string> = {
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};

function imageUrl(content: string, path: string): string {
  const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  // SVG is text, every other format comes as base64.
  if (extension === 'svg') return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(content)}`;
  return `data:${MIME_TYPES[extension] ?? 'image/jpeg'};base64,${content}`;
}

export function ImagePreview({ content, path }: PreviewProps) {
  const url = useMemo(() => imageUrl(content, path), [content, path]);
  return (
    <div className={styles.image}>
      <img src={url} alt={path} />
    </div>
  );
}
