import { memo, useEffect, useRef } from 'react';
import { ArrowUpToLine, Zap } from 'lucide-react';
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
import { ProjectMark } from './ProjectMark';
import { SidebarRow, SidebarRowTitle } from './SidebarRow';
import styles from './SidebarChatItem.module.scss';

interface SidebarChatItemProps {
  chat: Chat;
  isSelected: boolean;
  isDropdownOpen: boolean;
  isChatStreaming: boolean;
  isChatBlocked: boolean;
  isChatCompleted: boolean;
  workspaceBadge?: WorkspaceBadge;
  onSelect: (chatId: string) => void;
  onDropdownClick: (e: React.MouseEvent<HTMLButtonElement>, chat: Chat) => void;
  onMenuAt?: (point: { x: number; y: number }, chat: Chat) => void;
  onBringBack: (chat: Chat) => void;
}

export const SidebarChatItem = memo(function SidebarChatItem({
  chat,
  isSelected,
  isDropdownOpen,
  isChatStreaming,
  isChatBlocked,
  isChatCompleted,
  workspaceBadge,
  onSelect,
  onDropdownClick,
  onMenuAt,
  onBringBack,
}: SidebarChatItemProps) {
  // Keep the active chat visible when navigation lands on an off-screen row
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isSelected) rowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [isSelected]);
  // The open chat is being read — no unread signal for it
  const isUnread = !isSelected && chat.unread;
  const agentKind = useChatAgentKind(chat.id, chat.session_agent_kind, chat.provider);
  const isAutomationRun = !!chat.automation_id;
  const status = chatStatusTone({
    blocked: isChatBlocked,
    streaming: isChatStreaming,
    completed: isChatCompleted,
    unread: isUnread,
  });
  // One mark in front of the title, the most pressing thing first; an idle
  // thread shows its project.
  const mark =
    status === 'running' ? (
      <Spinner size="xs" className={styles.spinner} />
    ) : status ? (
      <ChatStatusDot tone={status} />
    ) : isAutomationRun ? (
      <Zap aria-hidden className={styles.icon} />
    ) : agentKind && agentKind !== 'claude' ? (
      <ProviderIcon provider={agentKind} className={styles.icon} />
    ) : workspaceBadge ? (
      <ProjectMark {...workspaceBadge} />
    ) : null;
  const markLabel = [
    status && CHAT_STATUS_LABEL[status],
    isAutomationRun && 'Automation run',
    workspaceBadge?.name,
  ]
    .filter(Boolean)
    .join(' · ');
  const handleSelect = () => onSelect(chat.id);
  return (
    <SidebarRow
      ref={rowRef}
      isActive={isSelected}
      isRevealed={isDropdownOpen}
      onRowClick={handleSelect}
      leading={
        <FloatingTooltip content={markLabel} className={styles.mark}>
          {mark}
          {markLabel && <span className="sr-only">{markLabel}</span>}
        </FloatingTooltip>
      }
      title={
        // Tooltip on title only — icon has its own status tooltip.
        <FloatingTooltip content={chat.title} className={styles.title}>
          <SidebarRowTitle
            label={stripMarkdownTitle(chat.title)}
            isEmphasized={isSelected || isUnread}
            isCurrent={isSelected}
            onClick={handleSelect}
          />
        </FloatingTooltip>
      }
      timestamp={getRelativeTime(chat.updated_at)}
      dropdownLabel="Chat options"
      onDropdownClick={(e) => onDropdownClick(e, chat)}
      onContextMenu={onMenuAt && ((point) => onMenuAt(point, chat))}
      hoverAction={{
        icon: ArrowUpToLine,
        label: 'Bring back',
        onClick: () => onBringBack(chat),
      }}
    />
  );
});
