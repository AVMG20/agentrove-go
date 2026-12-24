import type { MouseEvent, ReactNode, Ref } from 'react';
import clsx from 'clsx';
import { MoreHorizontal, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/primitives/Button/Button';
import { stateClasses } from '@/config/stateClasses';
import { useRowContextMenu } from './useRowContextMenu';
import styles from './SidebarRow.module.scss';

interface SidebarRowProps {
  ref?: Ref<HTMLDivElement>;
  isActive: boolean;
  // Keep the row actions visible (dropdown open); hover/focus reveal them via CSS.
  isRevealed: boolean;
  // Clicks anywhere on the row outside its buttons, so the whole row opens it.
  onRowClick?: (e: MouseEvent<HTMLDivElement>) => void;
  leading?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  // Right-aligned meta before the time (the thread's project).
  tag?: ReactNode;
  timestamp: string;
  dropdownLabel: string;
  onDropdownClick: (e: MouseEvent<HTMLButtonElement>) => void;
  // One-click action beside the options button, shown on hover (e.g. Archive).
  hoverAction?: { icon: LucideIcon; label: string; onClick: () => void };
  // Right-click / long-press: the same options, anchored at that point.
  onContextMenu?: (point: { x: number; y: number }) => void;
}

export function SidebarRow({
  ref,
  isActive,
  isRevealed,
  onRowClick,
  leading,
  title,
  subtitle,
  tag,
  timestamp,
  dropdownLabel,
  onDropdownClick,
  hoverAction,
  onContextMenu,
}: SidebarRowProps) {
  const contextMenu = useRowContextMenu(onContextMenu);
  return (
    // Keyboard users reach the same action through the title button.
    <div
      ref={ref}
      {...contextMenu}
      onClick={
        onRowClick &&
        ((e) => {
          if (!(e.target as HTMLElement).closest('button, a')) onRowClick(e);
        })
      }
      className={clsx(
        styles.row,
        isActive && stateClasses.ACTIVE,
        isRevealed && styles['row--revealed'],
        onRowClick && styles['row--clickable'],
      )}
    >
      {leading}
      <div className={styles.text}>
        {title}
        {subtitle}
      </div>
      {tag}
      <span className={styles.timestamp}>{timestamp}</span>

      {/* Laid over the end of the row on hover, so the title never reflows. */}
      <div className={styles.actions}>
        {hoverAction && (
          <Button
            data-row-action
            onClick={hoverAction.onClick}
            onMouseDown={(e) => e.stopPropagation()}
            variant="unstyled"
            className={clsx(styles.action, styles['action--hover'])}
            aria-label={hoverAction.label}
            title={hoverAction.label}
          >
            <hoverAction.icon />
          </Button>
        )}
        <Button
          data-row-action
          onClick={onDropdownClick}
          onMouseDown={(e) => e.stopPropagation()}
          variant="unstyled"
          className={styles.action}
          aria-label={dropdownLabel}
        >
          <MoreHorizontal />
        </Button>
      </div>
    </div>
  );
}

interface SidebarRowTitleProps {
  label: string;
  isEmphasized: boolean;
  isCurrent: boolean;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
}

export function SidebarRowTitle({ label, isEmphasized, isCurrent, onClick }: SidebarRowTitleProps) {
  return (
    <Button
      onClick={onClick}
      aria-current={isCurrent ? 'page' : undefined}
      variant="unstyled"
      className={styles['title-btn']}
    >
      <span className={clsx(styles['title-text'], isEmphasized && styles['title-text--emphasis'])}>
        {label}
      </span>
    </Button>
  );
}
