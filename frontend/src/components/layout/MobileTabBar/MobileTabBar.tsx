import { MessageSquare, type LucideIcon } from 'lucide-react';
import { useUIStore } from '@/store/uiStore';
import { useSettingsQuery } from '@/hooks/queries/useSettingsQueries';
import { VIEW_ICONS } from '@/utils/views';
import type { ViewType } from '@/types/ui.types';
import styles from './MobileTabBar.module.scss';

const TABS: { view: ViewType; label: string; icon: LucideIcon }[] = [
  { view: 'agent', label: 'Chat', icon: MessageSquare },
  { view: 'diff', label: 'Changes', icon: VIEW_ICONS.diff },
  { view: 'terminal', label: 'Terminal', icon: VIEW_ICONS.terminal },
  { view: 'browser', label: 'Browser', icon: VIEW_ICONS.browser },
];

// Phones show one workspace view at a time; this bar switches between them
// (the desktop title bar's view buttons) within thumb reach, and always offers
// the way back to the chat. Hidden while the on-screen keyboard is up.
export function MobileTabBar() {
  const view = useUIStore((s) => s.view);
  // Hidden when the server runs no box browsers; shown until settings load.
  const browserAvailable = useSettingsQuery().data?.browser_available !== false;
  // A subagent or an artifact is part of its chat.
  const active = view === 'subagent' || view === 'artifact' ? 'agent' : view;

  return (
    <nav className={styles.bar} aria-label="Views">
      {TABS.map(({ view: tab, label, icon: Icon }) => {
        if (tab === 'browser' && !browserAvailable) return null;
        const isActive = active === tab;
        return (
          <button
            key={tab}
            type="button"
            className={styles.tab}
            aria-current={isActive ? 'page' : undefined}
            onClick={() => useUIStore.getState().showView(tab)}
          >
            <span className={styles.indicator} aria-hidden>
              <Icon className={styles.icon} strokeWidth={isActive ? 2.25 : 1.75} />
            </span>
            <span className={styles.label}>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
