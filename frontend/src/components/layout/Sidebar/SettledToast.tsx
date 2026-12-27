import toast from 'react-hot-toast';
import { Button } from '@/components/ui/primitives/Button/Button';
import styles from './SettledToast.module.scss';

// One slip of the thumb settles a thread, so it takes one tap to undo.
export function showSettledToast(onUndo: () => void) {
  toast(
    (t) => (
      <span className={styles.toast}>
        Thread settled
        <Button
          variant="unstyled"
          className={styles.undo}
          onClick={() => {
            toast.dismiss(t.id);
            onUndo();
          }}
        >
          Undo
        </Button>
      </span>
    ),
    // Settling several in a row replaces it instead of stacking.
    { id: 'thread-settled' },
  );
}
