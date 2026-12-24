import { AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/primitives/Button/Button';
import type { PermissionOption } from '@/types/chat.types';
import styles from './ApprovalFooter.module.scss';

// The plain answer first, then the ones that also decide for later.
const PRIORITY: PermissionOption['kind'][] = [
  'allow_once',
  'allow_always',
  'reject_once',
  'reject_always',
];
const byPriority = (a: PermissionOption, b: PermissionOption) =>
  PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind);

interface PermissionApprovalButtonsProps {
  allowOptions: PermissionOption[];
  rejectOptions: PermissionOption[];
  onApprove: (optionId: string) => void;
  onReject: (optionId: string) => void;
  isLoading: boolean;
  error: string | null;
}

export function PermissionApprovalButtons({
  allowOptions,
  rejectOptions,
  onApprove,
  onReject,
  isLoading,
  error,
}: PermissionApprovalButtonsProps) {
  return (
    <div className={styles.footer}>
      {error && (
        <p className={styles.error}>
          <AlertCircle className={styles['error-icon']} />
          {error}
        </p>
      )}
      <div className={styles.options}>
        {[...allowOptions].sort(byPriority).map((option, index) => (
          <Button
            key={option.option_id}
            type="button"
            size="sm"
            variant={index === 0 ? 'primary' : 'secondary'}
            className={styles.option}
            onClick={() => onApprove(option.option_id)}
            disabled={isLoading}
          >
            {option.name}
          </Button>
        ))}
        {[...rejectOptions].sort(byPriority).map((option) => (
          <Button
            key={option.option_id}
            type="button"
            size="sm"
            variant="ghost"
            className={styles.option}
            onClick={() => onReject(option.option_id)}
            disabled={isLoading}
          >
            {option.name}
          </Button>
        ))}
      </div>
    </div>
  );
}
