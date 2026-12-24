import { memo, useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { Archive, Zap } from 'lucide-react';
import { Spinner } from '@/components/ui/primitives/Spinner/Spinner';
import { ChatStatusDot } from '@/components/ui/ChatStatusDot/ChatStatusDot';
import { chatStatusTone, CHAT_STATUS_LABEL } from '@/utils/message';
import { FloatingTooltip } from '@/components/ui/FloatingTooltip/FloatingTooltip';
import { ProviderIcon } from '@/components/ui/icons/ProviderIcon';
import { useChatAgentKind } from '@/hooks/useChatAgentKind';
import { stripMarkdownTitle } from '@/utils/format';
import { getRelativeTime } from '@/utils/date';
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
  // The second line and time of a row in the Active section.
  activity?: ReactNode;
  timestamp?: string;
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
  activity,
  timestamp,
}: SidebarChatItemProps) {
  // Keep the active chat visible when navigation lands on an off-screen row
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isActive) rowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [isActive]);
  // The open chat is being read — no unread signal for it
  const isUnread = !isActive && chat.unread;
  const agentKind = useChatAgentKind(chat.id, chat.session_agent_kind, chat.provider);
  const isAutomationRun = !!chat.automation_id;
  const status = chatStatusTone({
    blocked: isChatBlocked,
    streaming: isChatStreaming,
    completed: isChatCompleted,
    unread: isUnread,
  });
  // One mark in front of the title, the most pressing thing first. Most threads
  // are idle ones on Claude and have none, so a mark stands out.
  const mark =
    status === 'running' ? (
      <Spinner size="xs" className={styles.spinner} />
    ) : status ? (
      <ChatStatusDot tone={status} />
    ) : isAutomationRun ? (
      <Zap aria-hidden className={styles.icon} />
    ) : agentKind && agentKind !== 'claude' ? (
      <ProviderIcon provider={agentKind} className={styles.icon} />
    ) : null;
  const markLabel = [status && CHAT_STATUS_LABEL[status], isAutomationRun && 'Automation run']
    .filter(Boolean)
    .join(' · ');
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
      onRowClick={handleSelect}
      leading={
        <FloatingTooltip content={markLabel} className={styles.mark}>
          {mark}
          {/* The activity line already says it. */}
          {markLabel && !activity && <span className="sr-only">{markLabel}</span>}
        </FloatingTooltip>
      }
      title={
        // Tooltip on title only — icon has its own status tooltip.
        <FloatingTooltip
          content={
            onOpenInSplit && canOpenInSplit
              ? `${chat.title} (Shift-click to open in split)`
              : chat.title
          }
          className={styles.title}
        >
          <SidebarRowTitle
            label={stripMarkdownTitle(chat.title)}
            isEmphasized={isActive || isUnread}
            isCurrent={isSelected}
            onClick={handleSelect}
          />
        </FloatingTooltip>
      }
      subtitle={activity}
      tag={
        !activity &&
        workspaceBadge && <span className={styles.workspace}>{workspaceBadge.name}</span>
      }
      timestamp={timestamp ?? getRelativeTime(chat.updated_at)}
      dropdownLabel="Chat options"
      onDropdownClick={(e) => onDropdownClick(e, chat)}
      onContextMenu={onMenuAt && ((point) => onMenuAt(point, chat))}
      hoverAction={
        onArchive && { icon: Archive, label: 'Archive thread', onClick: () => onArchive(chat) }
      }
    />
  );
});
