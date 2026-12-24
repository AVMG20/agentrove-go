import { Zap } from 'lucide-react';
import type { Chat } from '@/types/chat.types';
import { useStreamStore } from '@/store/streamStore';
import { useBlockedChatIds } from '@/hooks/useBlockedChatIds';
import { useWorkingChatIds } from '@/hooks/useWorkingChatIds';
import { useModelMap } from '@/hooks/queries/useModelQueries';
import { formatRelativeTime } from '@/utils/date';
import { stripMarkdownTitle } from '@/utils/format';
import type { WorkspaceBadge } from '@/hooks/queries/useSidebarChatLists';
import { ChatStatusDot } from '@/components/ui/ChatStatusDot/ChatStatusDot';
import { ProviderIcon } from '@/components/ui/icons/ProviderIcon';
import { chatStatusTone, CHAT_STATUS_LABEL } from '@/utils/message';
import { Spinner } from '@/components/ui/primitives/Spinner/Spinner';
import { FloatingTooltip } from '@/components/ui/FloatingTooltip/FloatingTooltip';
import { Button } from '@/components/ui/primitives/Button/Button';
import styles from './RecentChats.module.scss';

const MAX_RECENT_CHATS = 4;

export interface RecentChatsProps {
  chats: Chat[];
  workspaceBadgeById: Map<string, WorkspaceBadge>;
  onChatSelect: (chatId: string) => void;
}

export function RecentChats({ chats, workspaceBadgeById, onChatSelect }: RecentChatsProps) {
  const lastToolTitleByChatId = useStreamStore((state) => state.lastToolTitleByChatId);
  const completedChatIds = useStreamStore((state) => state.completedChatIds);
  // Blocked on plan/permission approval or an agent question form.
  const blockedChatIds = useBlockedChatIds();
  // Recents only mount when authenticated.
  const modelMap = useModelMap();

  const streamingChatIds = useWorkingChatIds();

  const modelLabel = (chat: Chat) =>
    (chat.last_model_id && modelMap.get(chat.last_model_id)?.name) || chat.session_agent_kind;

  return (
    <div className={styles.recents}>
      <h2 className={styles.header}>Recent threads</h2>
      <div className={styles.list}>
        {chats.slice(0, MAX_RECENT_CHATS).map((chat) => {
          // Same tone order as sidebar/tabs; no open chat, so unread is never suppressed.
          const status = chatStatusTone({
            blocked: blockedChatIds.has(chat.id),
            streaming: streamingChatIds.has(chat.id),
            completed: completedChatIds.has(chat.id),
            unread: chat.unread,
          });
          // As in the sidebar: one mark, and none on an idle thread.
          const mark =
            status === 'running' ? (
              <Spinner size="xs" className={styles.spinner} />
            ) : status ? (
              <ChatStatusDot tone={status} />
            ) : chat.automation_id ? (
              <Zap aria-hidden className={styles.icon} />
            ) : (
              <ProviderIcon
                provider={chat.session_agent_kind ?? chat.provider}
                className={styles.icon}
              />
            );
          const workspaceBadge = workspaceBadgeById.get(chat.workspace_id);
          const model = modelLabel(chat);
          const baseTitle = stripMarkdownTitle(chat.title);
          const title =
            status === 'running' ? (lastToolTitleByChatId.get(chat.id) ?? baseTitle) : baseTitle;
          return (
            <Button
              key={chat.id}
              type="button"
              variant="unstyled"
              onClick={() => onChatSelect(chat.id)}
              className={styles.card}
            >
              <span className={styles.title}>{title}</span>
              <span className={styles.meta}>
                <FloatingTooltip
                  content={status ? CHAT_STATUS_LABEL[status] : ''}
                  className={styles.mark}
                >
                  {mark}
                </FloatingTooltip>
                {workspaceBadge && <span className={styles.project}>{workspaceBadge.name}</span>}
                {model && <span className={styles.model}>{model}</span>}
                <span className={styles.time}>{formatRelativeTime(chat.updated_at)}</span>
              </span>
            </Button>
          );
        })}
      </div>
    </div>
  );
}
