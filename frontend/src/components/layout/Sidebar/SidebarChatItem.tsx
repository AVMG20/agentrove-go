import { memo, useEffect, useRef, type MouseEvent } from 'react';
import { Archive, Zap } from 'lucide-react';
import { AsciiSpinner } from '@/components/ui/AsciiSpinner/AsciiSpinner';
import { ChatStatusDot } from '@/components/ui/ChatStatusDot/ChatStatusDot';
import { chatStatusTone, CHAT_STATUS_LABEL } from '@/utils/message';
import { FloatingTooltip } from '@/components/ui/FloatingTooltip/FloatingTooltip';
import clsx from 'clsx';
import { stripMarkdownTitle } from '@/utils/format';
import type { Chat } from '@/types/chat.types';
import type { WorkspaceBadge } from '@/hooks/queries/useSidebarChatLists';
import { SidebarRow, SidebarRowTitle } from './SidebarRow';
import styles from './SidebarChatItem.module.scss';

interface SidebarChatItemProps {
  chat: Chat;
  isSelected: boolean;
  isActive?: boolean;
  isDropdownOpen: boolean;
  isChatStreaming: boolean;
  isChatBlocked: boolean;
  isChatCompleted: boolean;
  workspaceBadge?: WorkspaceBadge;
  onSelect: (chatId: string) => void;
  onOpenInSplit?: (chatId: string) => void;
  canOpenInSplit?: boolean;
  onDropdownClick: (e: React.MouseEvent<HTMLButtonElement>, chat: Chat) => void;
  onMenuAt?: (point: { x: number; y: number }, chat: Chat) => void;
  onArchive?: (chat: Chat) => void;
}

export const SidebarChatItem = memo(function SidebarChatItem({
  chat,
  isSelected,
  isActive = isSelected,
  isDropdownOpen,
  isChatStreaming,
  isChatBlocked,
  isChatCompleted,
  workspaceBadge,
  onSelect,
  onOpenInSplit,
  canOpenInSplit = false,
  onDropdownClick,
  onMenuAt,
  onArchive,
}: SidebarChatItemProps) {
  // Keep the active chat visible when navigation lands on an off-screen row
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isActive) rowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [isActive]);
  // The open chat is being read — no unread signal for it
  const isUnread = !isActive && chat.unread;
  const isAutomationRun = !!chat.automation_id;
  // A bolt marks automation runs; other rows rest on a quiet dot, so only
  // threads that need a look stand out.
  const anchorIcon = isAutomationRun ? (
    <Zap aria-hidden className={clsx(styles['provider-icon'], styles['automation-icon'])} />
  ) : null;
  // Persistent status on the leading icon (visible even on hover), mirroring the
  // sidebar precedence. Running swaps the icon for the accent spinner so live
  // threads stand out; every other status is a dot on the icon.
  const status = chatStatusTone({
    blocked: isChatBlocked,
    streaming: isChatStreaming,
    completed: isChatCompleted,
    unread: isUnread,
  });
  const isRunning = status === 'running';
  const statusLabel = status ? CHAT_STATUS_LABEL[status] : null;
  const statusSlot = isRunning ? (
    <span className={styles['status-slot']}>
      <AsciiSpinner className={styles['running-spinner']} />
    </span>
  ) : (
    // The status dot sits on the icon corner (or centers when there's no
    // provider icon to anchor it).
    <span className={styles['status-slot']}>
      {anchorIcon}
      {status ? (
        <ChatStatusDot
          tone={status}
          // Corner-overlay only when there's an icon to anchor to; otherwise
          // the dot centers in the reserved box.
          className={clsx(anchorIcon && styles['status-corner'])}
          ringClassName={styles['status-ring']}
        />
      ) : (
        !anchorIcon && <span aria-hidden className={styles['idle-dot']} />
      )}
    </span>
  );
  const restingTooltip = [statusLabel, isAutomationRun && 'Started by an automation']
    .filter(Boolean)
    .join(' · ');
  const restingIcon = restingTooltip ? (
    // Wordless dot carries status; the word lives in a tooltip
    <FloatingTooltip content={restingTooltip} className={styles['status-tooltip']}>
      {statusSlot}
    </FloatingTooltip>
  ) : (
    statusSlot
  );
  const handleSelect = (e: MouseEvent<HTMLElement>) => {
    if (e.shiftKey && onOpenInSplit && canOpenInSplit && !isActive) {
      e.preventDefault();
      onOpenInSplit(chat.id);
      return;
    }
    onSelect(chat.id);
  };
  return (
    <SidebarRow
      ref={rowRef}
      isActive={isActive}
      isRevealed={isDropdownOpen}
      isWorking={isRunning}
      onRowClick={handleSelect}
      leading={restingIcon}
      title={
        // Tooltip on title only — icon has its own status tooltip.
        <FloatingTooltip
          content={
            onOpenInSplit && canOpenInSplit
              ? `${chat.title} (Shift-click to open in split)`
              : chat.title
          }
          className={styles['title-tooltip']}
        >
          <SidebarRowTitle
            label={stripMarkdownTitle(chat.title)}
            isEmphasized={isActive || isUnread}
            isCurrent={isSelected}
            isWorking={isChatStreaming}
            onClick={handleSelect}
          />
        </FloatingTooltip>
      }
      trailing={
        workspaceBadge && <span className={styles['workspace-tag']}>{workspaceBadge.name}</span>
      }
      dropdownLabel="Chat options"
      onDropdownClick={(e) => onDropdownClick(e, chat)}
      onContextMenu={onMenuAt && ((point) => onMenuAt(point, chat))}
      hoverAction={
        onArchive && { icon: Archive, label: 'Archive thread', onClick: () => onArchive(chat) }
      }
    />
  );
});
