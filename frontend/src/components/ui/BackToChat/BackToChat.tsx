import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/primitives/Button/Button';
import { useUIStore } from '@/store/uiStore';
import styles from './BackToChat.module.scss';

// Leads from a view that took the chat's place back to it.
export function BackToChat() {
  return (
    <Button
      variant="unstyled"
      type="button"
      className={styles.back}
      onClick={() => useUIStore.getState().showView('agent')}
      aria-label="Back to chat"
      title="Back to chat · Esc"
    >
      <ArrowLeft className={styles.icon} />
      <span className={styles.label}>Back</span>
    </Button>
  );
}
