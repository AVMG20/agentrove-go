import clsx from 'clsx';
import { useChatQuery } from '@/hooks/queries/useChatQueries';
import { useNow } from '@/hooks/useNow';
import { useBackgroundTasksStore } from '@/store/backgroundTasksStore';
import { useStreamStore } from '@/store/streamStore';
import type { Chat } from '@/types/chat.types';
import { formatElapsed } from '@/utils/backgroundTasks';
import type { TrackedSession } from './activeSessions';
import { SidebarChatRow, type ChatRowProps } from './SidebarChatRow';
import { SidebarSection } from './SidebarSection';
import styles from './ActiveThreads.module.scss';

interface ActiveThreadsProps {
  sessions: TrackedSession[];
  chatsById: ReadonlyMap<string, Chat>;
  rowProps: ChatRowProps;
}

// What needs you, what is running and what just finished, on top of the thread
// list. A thread shows here instead of under its project until it's done and seen.
export function ActiveThreads({ sessions, chatsById, rowProps }: ActiveThreadsProps) {
  return (
    <SidebarSection sectionKey="active" title="Active">
      <ul aria-label="Active threads">
        {sessions.map((session) => (
          <ActiveThread
            key={session.chatId}
            session={session}
            listedChat={chatsById.get(session.chatId)}
            rowProps={rowProps}
          />
        ))}
      </ul>
    </SidebarSection>
  );
}

function ActiveThread({
  session: { chatId, startedAt, endedAt },
  listedChat,
  rowProps,
}: {
  session: TrackedSession;
  listedChat: Chat | undefined;
  rowProps: ChatRowProps;
}) {
  // Chats past the loaded sidebar pages are fetched on their own.
  const { data: fetchedChat } = useChatQuery(chatId, { enabled: !listedChat });
  const chat = listedChat ?? fetchedChat;
  const now = useNow(1000);
  const lastToolTitle = useStreamStore((state) => state.lastToolTitleByChatId.get(chatId));
  const boxStarting = useStreamStore((state) => state.boxStartingChatIds.has(chatId));
  const backgroundTitle = useBackgroundTasksStore((state) => state.tasksByChat[chatId]?.[0]?.title);
  if (!chat) return null;

  const projectName = rowProps.workspaceBadgeById.get(chat.workspace_id)?.name;
  const isDone = endedAt !== null;
  const isBlocked = !isDone && rowProps.blockedChatIdSet.has(chatId);
  const activity = isDone
    ? 'Done'
    : isBlocked
      ? 'Waiting for you'
      : boxStarting
        ? 'Starting box'
        : (lastToolTitle ?? backgroundTitle ?? 'Thinking');
  return (
    <li>
      <SidebarChatRow
        chat={chat}
        rowProps={rowProps}
        activity={
          <span
            className={clsx(
              styles.activity,
              isDone && styles['activity--done'],
              isBlocked && styles['activity--blocked'],
            )}
          >
            {activity}
            {projectName && <span className={styles.project}> · {projectName}</span>}
          </span>
        }
        timestamp={formatElapsed((endedAt ?? now) - startedAt)}
      />
    </li>
  );
}
