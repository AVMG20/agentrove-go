import type { DragEvent, FormEvent, ReactNode, Ref } from 'react';
import clsx from 'clsx';
import { stateClasses } from '@/config/stateClasses';
import styles from './ComposerField.module.scss';

interface ComposerFieldProps {
  ref?: Ref<HTMLFormElement>;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  textarea: ReactNode;
  actions: ReactNode;
  // Start of the action row, opposite the send button.
  leadingActions?: ReactNode;
  attachments?: ReactNode;
  // Pinned to the field's top-right corner.
  corner?: ReactNode;
  // The row under the field.
  footer?: ReactNode;
  isDragging?: boolean;
  dragHandlers?: Record<string, (e: DragEvent<HTMLElement>) => void>;
}

export function ComposerField({
  ref,
  onSubmit,
  textarea,
  actions,
  leadingActions,
  attachments,
  corner,
  footer,
  isDragging = false,
  dragHandlers,
}: ComposerFieldProps) {
  return (
    <form ref={ref} onSubmit={onSubmit} className={styles.composer}>
      <div {...dragHandlers} className={clsx(styles.field, isDragging && stateClasses.DRAGGING)}>
        {corner && <div className={styles.corner}>{corner}</div>}
        {attachments}
        <div className={clsx(styles['textarea-wrap'], corner && styles['textarea-wrap--corner'])}>
          {textarea}
        </div>
        <div className={styles.actions}>
          {leadingActions && <div className={styles['actions-leading']}>{leadingActions}</div>}
          <div className={styles['actions-trailing']}>{actions}</div>
        </div>
      </div>
      {footer}
    </form>
  );
}
