import { memo } from 'react';
import { TextQuote, X } from 'lucide-react';
import { Button } from '@/components/ui/primitives/Button/Button';
import { FloatingTooltip } from '@/components/ui/FloatingTooltip/FloatingTooltip';
import type { ComposerSelection } from '@/store/uiStore';
import styles from './SelectionAttachments.module.scss';

interface SelectionAttachmentsProps {
  selections: ComposerSelection[];
  onRemove: (index: number) => void;
}

export const SelectionAttachments = memo(function SelectionAttachments({
  selections,
  onRemove,
}: SelectionAttachmentsProps) {
  if (selections.length === 0) return null;

  return (
    <div className={styles['selection-attachments']}>
      {selections.map((selection, index) => (
        // The same text can be added twice, so the index keys them apart.
        <FloatingTooltip key={index} content={selection.text} className={styles.chip}>
          <TextQuote className={styles.icon} />
          <span className={styles.label}>{selection.text}</span>
          <Button
            type="button"
            variant="unstyled"
            onClick={() => onRemove(index)}
            className={styles.remove}
            aria-label="Remove selection"
          >
            <X className={styles['remove-icon']} />
          </Button>
        </FloatingTooltip>
      ))}
    </div>
  );
});
