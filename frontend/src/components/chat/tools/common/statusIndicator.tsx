import { JSX } from 'react';
import { X } from 'lucide-react';
import { Spinner } from '@/components/ui/primitives/Spinner/Spinner';
import type { ToolEventStatus } from '@/types/tools.types';
import styles from './statusIndicator.module.scss';

// Done is the normal case and gets no mark, so a failed step stands out.
export const statusIndicator: Record<ToolEventStatus, JSX.Element | null> = {
  completed: null,
  failed: <X className={styles.failed} aria-label="Failed" />,
  started: <Spinner size="xs" className={styles.running} />,
};
