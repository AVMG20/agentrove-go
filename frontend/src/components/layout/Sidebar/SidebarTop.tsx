import type { ReactNode } from 'react';
import { Search, SquarePen } from 'lucide-react';
import { Button } from '@/components/ui/primitives/Button/Button';
import { FloatingTooltip } from '@/components/ui/FloatingTooltip/FloatingTooltip';
import {
  COMMAND_MENU_SHORTCUT_LABEL,
  commandShortcutLabel,
} from '@/components/ui/command-menu/commandRegistry';
import styles from './SidebarTop.module.scss';

interface SidebarTopProps {
  onNewChat: () => void;
  onOpenSearch: () => void;
  // The project button, between the two.
  projectMenu: ReactNode;
}

const NEW_THREAD_SHORTCUT = commandShortcutLabel('new-thread');

// Search, the project picker and a new thread, in one line.
export function SidebarTop({ onNewChat, onOpenSearch, projectMenu }: SidebarTopProps) {
  return (
    <nav className={styles.top} aria-label="Primary">
      <Button onClick={onOpenSearch} variant="unstyled" className={styles.search}>
        <Search className={styles.icon} />
        <span className={styles.label}>Search</span>
        <kbd className={styles.kbd}>{COMMAND_MENU_SHORTCUT_LABEL}</kbd>
      </Button>
      {projectMenu}
      <FloatingTooltip
        content={NEW_THREAD_SHORTCUT ? `New thread · ${NEW_THREAD_SHORTCUT}` : 'New thread'}
      >
        <Button
          onClick={onNewChat}
          variant="unstyled"
          className={styles['new-thread']}
          aria-label="New thread"
        >
          <SquarePen className={styles.icon} />
        </Button>
      </FloatingTooltip>
    </nav>
  );
}
