import { useMemo } from 'react';
import { imageDataUrl } from '@/utils/fileTypes';
import type { PreviewProps } from './previews';
import styles from './Preview.module.scss';

export function ImagePreview({ content, path }: PreviewProps) {
  const url = useMemo(() => imageDataUrl(content, path), [content, path]);
  return (
    <div className={styles.image}>
      <img src={url} alt={path} />
    </div>
  );
}
