import { memo, type Ref } from 'react';
import { ArrowUpToLine, Check, Edit2, Folder, Trash2, Pin, PinOff, Sparkles } from 'lucide-react';
import type { Chat } from '@/types/chat.types';
import { stripMarkdownTitle } from '@/utils/format';
import { formatRelativeTime } from '@/utils/date';
import { isSettled } from './threadGroups';
import { SidebarMenu, SidebarMenuItem } from './SidebarMenu';

interface ChatDropdownProps {
  ref?: Ref<HTMLDivElement>;
  chat: Chat;
  position: { top: number; left: number };
  onRename: (chat: Chat) => void;
  onRegenerateTitle: (chat: Chat) => void;
  onDelete: (chatId: string) => void;
  onTogglePin: (chat: Chat) => void;
  onSettle: (chat: Chat, settled: boolean) => void;
  // The project's own menu, for threads that have one.
  onOpenProjectMenu?: (workspaceId: string) => void;
  onClose?: () => void;
}

export const ChatDropdown = memo(function ChatDropdown({
  ref,
  chat,
  position,
  onRename,
  onRegenerateTitle,
  onDelete,
  onTogglePin,
  onSettle,
  onOpenProjectMenu,
  onClose,
}: ChatDropdownProps) {
  const isPinned = !!chat.pinned_at;
  const settled = isSettled(chat, Date.now());

  return (
    <SidebarMenu
      ref={ref}
      position={position}
      onClose={onClose}
      title={stripMarkdownTitle(chat.title)}
      subtitle={`Updated ${formatRelativeTime(chat.updated_at)}`}
    >
      {!isPinned && (
        <SidebarMenuItem
          icon={settled ? ArrowUpToLine : Check}
          onClick={() => onSettle(chat, !settled)}
        >
          {settled ? 'Bring back' : 'Settle'}
        </SidebarMenuItem>
      )}
      <SidebarMenuItem icon={isPinned ? PinOff : Pin} onClick={() => onTogglePin(chat)}>
        {isPinned ? 'Unpin' : 'Pin'}
      </SidebarMenuItem>
      <SidebarMenuItem icon={Edit2} onClick={() => onRename(chat)}>
        Rename
      </SidebarMenuItem>
      <SidebarMenuItem icon={Sparkles} onClick={() => onRegenerateTitle(chat)}>
        Regenerate title
      </SidebarMenuItem>
      {onOpenProjectMenu && !chat.no_project && (
        <SidebarMenuItem icon={Folder} onClick={() => onOpenProjectMenu(chat.workspace_id)}>
          Project options
        </SidebarMenuItem>
      )}
      <SidebarMenuItem icon={Trash2} onClick={() => onDelete(chat.id)} danger>
        Delete
      </SidebarMenuItem>
    </SidebarMenu>
  );
});
