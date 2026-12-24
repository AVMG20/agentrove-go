import { useId, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { BaseModal } from '@/components/ui/shared/BaseModal/BaseModal';
import { Button } from '@/components/ui/primitives/Button/Button';
import styles from './ConfirmDialog.module.scss';

interface ConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
}

export function ConfirmDialog({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
}: ConfirmDialogProps) {
  const titleId = useId();
  if (!isOpen) return null;

  return (
    <BaseModal
      isOpen={isOpen}
      onClose={onClose}
      size="sm"
      zIndex="modalHighest"
      ariaLabelledBy={titleId}
    >
      <div className={styles.body}>
        <div className={styles.row}>
          <div className={styles['icon-badge']}>
            <AlertTriangle className={styles.icon} />
          </div>
          <div className={styles.text}>
            <h2 id={titleId} className={styles.title}>
              {title}
            </h2>
            <div className={styles.message}>{message}</div>
          </div>
        </div>
      </div>
      <div className={styles.footer}>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {cancelLabel}
        </Button>
        <Button
          type="button"
          variant="destructive"
          size="sm"
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          {confirmLabel}
        </Button>
      </div>
    </BaseModal>
  );
}
