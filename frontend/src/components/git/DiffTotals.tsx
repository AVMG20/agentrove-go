import type { GitDiffTotals } from '@/types/sandbox.types';
import styles from './DiffTotals.module.scss';

// "+981 −88" in the diff's colors; files without line changes by their number.
export function DiffTotals({ totals }: { totals: GitDiffTotals }) {
  if (totals.additions === 0 && totals.deletions === 0) {
    return (
      <span className={styles.totals}>
        {totals.files_changed} {totals.files_changed === 1 ? 'file' : 'files'}
      </span>
    );
  }
  return (
    <span className={styles.totals}>
      <span className={styles.added}>+{totals.additions}</span>
      <span className={styles.removed}>−{totals.deletions}</span>
    </span>
  );
}
