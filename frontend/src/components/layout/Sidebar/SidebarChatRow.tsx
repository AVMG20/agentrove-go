import type { Chat } from '@/types/chat.types';
import type { WorkspaceBadge } from '@/hooks/queries/useSidebarChatLists';
import { SidebarChatItem } from './SidebarChatItem';

// Bundle row handlers/state so every thread list forwards one object.
export interface ChatRowProps {
  selectedChatId: string | null;
  dropdownChatId: string | null;
  streamingChatIdSet: Set<string>;
  blockedChatIdSet: Set<string>;
  completedChatIdSet: Set<string>;
  workspaceBadgeById: Map<string, WorkspaceBadge>;
  onChatSelect: (chatId: string) => void;
  onDropdownClick: (e: React.MouseEvent<HTMLButtonElement>, chat: Chat) => void;
  // Right-click / long-press on a row.
  onChatMenuAt: (point: { x: number; y: number }, chat: Chat) => void;
  onSettle: (chat: Chat, settled: boolean) => void;
}

interface SidebarChatRowProps {
  chat: Chat;
  rowProps: ChatRowProps;
}

// A settled thread, on one line.
export function SidebarChatRow({ chat, rowProps }: SidebarChatRowProps) {
  const {
    selectedChatId,
    dropdownChatId,
    streamingChatIdSet,
    blockedChatIdSet,
    completedChatIdSet,
    workspaceBadgeById,
    onChatSelect,
    onDropdownClick,
    onChatMenuAt,
    onSettle,
  } = rowProps;

  return (
    <SidebarChatItem
      chat={chat}
      isSelected={chat.id === selectedChatId}
      isDropdownOpen={dropdownChatId === chat.id}
      isChatStreaming={streamingChatIdSet.has(chat.id)}
      isChatBlocked={blockedChatIdSet.has(chat.id)}
      isChatCompleted={completedChatIdSet.has(chat.id)}
      workspaceBadge={workspaceBadgeById.get(chat.workspace_id)}
      onSelect={onChatSelect}
      onDropdownClick={onDropdownClick}
      onMenuAt={onChatMenuAt}
      onBringBack={(settled) => onSettle(settled, false)}
    />
  );
}
