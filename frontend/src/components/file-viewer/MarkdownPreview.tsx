import { MarkDown } from '@/components/ui/markdown/MarkDown';
import type { PreviewProps } from './previews';
import styles from './Preview.module.scss';

export function MarkdownPreview({ content }: PreviewProps) {
  return (
    <div className={styles.document}>
      <MarkDown content={content} />
    </div>
  );
}
