import { useMemo } from 'react';
import clsx from 'clsx';
import type { Chat } from '@/types/chat.types';
import type { WorkspaceBadge } from '@/hooks/queries/useSidebarChatLists';
import type { SidebarFilters } from '@/store/sidebarFilters';
import styles from './SidebarProjectChips.module.scss';

interface SidebarProjectChipsProps {
  chats: Chat[];
  workspaceBadgeById: Map<string, WorkspaceBadge>;
  filters: SidebarFilters;
  onChange: (filters: SidebarFilters) => void;
}

// One-tap project filter above the thread list: the projects of the loaded
// threads, most recently used first. The same filter as the filter menu's.
export function SidebarProjectChips({
  chats,
  workspaceBadgeById,
  filters,
  onChange,
}: SidebarProjectChipsProps) {
  const projects = useMemo(() => {
    const seen = new Map<string, string>();
    for (const chat of [...chats].sort((a, b) => b.updated_at.localeCompare(a.updated_at))) {
      if (chat.no_project || seen.has(chat.workspace_id)) continue;
      const badge = workspaceBadgeById.get(chat.workspace_id);
      if (badge) seen.set(chat.workspace_id, badge.name);
    }
    const active = filters.workspaceId;
    if (active && !seen.has(active)) {
      const badge = workspaceBadgeById.get(active);
      if (badge) seen.set(active, badge.name);
    }
    return Array.from(seen, ([id, name]) => ({ id, name }));
  }, [chats, workspaceBadgeById, filters.workspaceId]);

  if (projects.length < 2) return null;

  const select = (workspaceId: string | null) => {
    if (workspaceId !== filters.workspaceId) onChange({ ...filters, workspaceId });
  };

  return (
    <div className={styles.chips} role="toolbar" aria-label="Filter by project">
      <button
        type="button"
        className={clsx(styles.chip, !filters.workspaceId && styles['chip--on'])}
        aria-pressed={!filters.workspaceId}
        onClick={() => select(null)}
      >
        All
      </button>
      {projects.map(({ id, name }) => (
        <button
          key={id}
          type="button"
          className={clsx(styles.chip, filters.workspaceId === id && styles['chip--on'])}
          aria-pressed={filters.workspaceId === id}
          onClick={() => select(filters.workspaceId === id ? null : id)}
          title={name}
        >
          {name}
        </button>
      ))}
    </div>
  );
}
