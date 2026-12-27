import clsx from 'clsx';
import { ChevronDown } from 'lucide-react';
import styles from './ThreadGroupHeader.module.scss';

interface ThreadGroupHeaderProps {
  title: string;
  count?: string;
  isOpen: boolean;
  onToggle: () => void;
}

export function ThreadGroupHeader({ title, count, isOpen, onToggle }: ThreadGroupHeaderProps) {
  return (
    <button type="button" className={styles.header} aria-expanded={isOpen} onClick={onToggle}>
      <span className={styles.title}>{title}</span>
      {count && <span className={styles.count}>{count}</span>}
      <ChevronDown
        aria-hidden
        className={clsx(styles.chevron, !isOpen && styles['chevron--closed'])}
      />
    </button>
  );
}
