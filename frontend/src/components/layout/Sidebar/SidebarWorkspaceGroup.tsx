import type { MouseEvent, ReactNode } from 'react';
import clsx from 'clsx';
import { ChevronRight, MoreHorizontal, Plus, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/primitives/Button/Button';
import { useUIStore } from '@/store/uiStore';
import { isCoarsePointer } from '@/utils/device';
import { SANDBOXED_SELECTION } from '@/utils/sandboxedThread';
import { useRowContextMenu } from './useRowContextMenu';
import { folderColorClass, folderIcon } from './folderAppearance';
import type { FolderDragProps } from './useFolderDrag';
import styles from './SidebarWorkspaceGroup.module.scss';

interface SidebarWorkspaceGroupProps {
  workspaceId: string;
  name: string;
  // Folder presets (folderAppearance.ts); absent is the plain folder.
  icon?: string | null;
  color?: string | null;
  // Threads without a project: new threads start without one too, and the
  // scratch workspace has no project menu.
  noProject?: boolean;
  // All sandboxed threads: new threads start sandboxed, and there's no
  // project menu (each thread's box goes away with it).
  sandboxed?: boolean;
  onNewThread: (e: MouseEvent, workspaceId: string | null) => void;
  onOpenMenu: (e: MouseEvent<HTMLButtonElement>, workspaceId: string) => void;
  // Right-click / long-press on the header.
  onMenuAt?: (point: { x: number; y: number }, workspaceId: string) => void;
  // Reordering by dragging the header (useFolderDrag).
  drag?: FolderDragProps;
  children: ReactNode;
}

// A workspace folder in the threads list: collapsible, with new-thread and
// workspace-menu actions on hover. Rows inside drop their workspace subtitle.
export function SidebarWorkspaceGroup({
  workspaceId,
  name,
  icon,
  color,
  noProject = false,
  sandboxed = false,
  onNewThread,
  onOpenMenu,
  onMenuAt,
  drag: dragProps,
  children,
}: SidebarWorkspaceGroupProps) {
  const collapseKey = `workspace:${workspaceId}`;
  const collapsed = useUIStore((state) => state.sidebarCollapsed.includes(collapseKey));
  const FolderIcon = sandboxed ? ShieldCheck : folderIcon(icon);
  const hasMenu = !noProject && !sandboxed;
  // A finger's press-and-hold is the options menu and its drag is the list
  // scrolling, so touch screens reorder from the menu instead (Move up/down).
  const drag = isCoarsePointer() ? undefined : dragProps;
  const contextMenu = useRowContextMenu(
    onMenuAt && hasMenu ? (point) => onMenuAt(point, workspaceId) : undefined,
  );

  return (
    <div
      className={clsx(
        styles.group,
        drag?.dragging && styles['group--dragging'],
        drag?.dropPlacement && styles[`group--drop-${drag.dropPlacement}`],
      )}
      onDragOver={drag?.onDragOver}
      onDragLeave={drag?.onDragLeave}
      onDrop={drag?.onDrop}
    >
      <div
        className={styles.header}
        {...contextMenu}
        draggable={!!drag}
        onDragStart={drag?.onDragStart}
        onDragEnd={drag?.onDragEnd}
      >
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={!collapsed}
          onClick={() => useUIStore.getState().toggleSidebarCollapsed(collapseKey)}
        >
          <span className={styles['icon-slot']}>
            <FolderIcon
              className={clsx(styles.icon, styles['icon--folder'], folderColorClass(color))}
            />
            <ChevronRight
              className={clsx(
                styles.icon,
                styles['icon--chevron'],
                !collapsed && styles['icon--expanded'],
              )}
            />
          </span>
          <span className={styles.name}>{name}</span>
          <ChevronRight
            aria-hidden
            className={clsx(styles['touch-chevron'], !collapsed && styles['icon--expanded'])}
          />
        </button>
        <div className={styles.actions}>
          <Button
            variant="unstyled"
            type="button"
            data-row-action
            onClick={(e) =>
              onNewThread(e, sandboxed ? SANDBOXED_SELECTION : noProject ? null : workspaceId)
            }
            className={styles.action}
            aria-label={
              sandboxed
                ? 'New sandboxed thread'
                : noProject
                  ? 'New thread without a project'
                  : `New thread in ${name}`
            }
          >
            <Plus className={styles['action-icon']} />
          </Button>
          {hasMenu && (
            <Button
              variant="unstyled"
              type="button"
              data-ws-dropdown-trigger
              data-row-action
              onClick={(e) => onOpenMenu(e, workspaceId)}
              className={styles.action}
              aria-label={`${name} project options`}
            >
              <MoreHorizontal className={styles['action-icon']} />
            </Button>
          )}
        </div>
      </div>
      {!collapsed && <div className={styles.body}>{children}</div>}
    </div>
  );
}
