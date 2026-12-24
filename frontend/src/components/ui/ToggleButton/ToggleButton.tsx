import { PanelLeft, PanelLeftClose } from 'lucide-react';
import { Button } from '@/components/ui/primitives/Button/Button';
import { FloatingTooltip } from '@/components/ui/FloatingTooltip/FloatingTooltip';
import styles from './ToggleButton.module.scss';

interface ToggleButtonProps {
  isOpen: boolean;
  onClick: () => void;
  ariaLabel: string;
}

// Opens and closes the sidebar.
export function ToggleButton({ isOpen, onClick, ariaLabel }: ToggleButtonProps) {
  const Icon = isOpen ? PanelLeftClose : PanelLeft;
  return (
    <FloatingTooltip
      content={isOpen ? 'Close sidebar' : 'Open sidebar'}
      className={styles['toggle-button']}
    >
      <Button
        type="button"
        onClick={onClick}
        variant="ghost"
        size="icon"
        className={styles['icon-button']}
        aria-label={ariaLabel}
      >
        <Icon className={styles.icon} />
      </Button>
    </FloatingTooltip>
  );
}
