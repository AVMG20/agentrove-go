import { useEffect, useState } from 'react';
import { base64ToUint8Array } from '@/utils/base64';
import type { PreviewProps } from './previews';
import styles from './Preview.module.scss';

export function PdfPreview({ content, path }: PreviewProps) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const bytes = base64ToUint8Array(content) as Uint8Array<ArrayBuffer>;
    const objectUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [content]);
  if (!url) return null;
  return <iframe src={url} className={styles.page} title={path} />;
}
