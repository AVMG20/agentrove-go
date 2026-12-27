import { memo, useEffect, useRef } from 'react';
import clsx from 'clsx';
import { Check, MoreHorizontal, Pin, Zap } from 'lucide-react';
import { Button } from '@/components/ui/primitives/Button/Button';
import { Spinner } from '@/components/ui/primitives/Spinner/Spinner';
import { ProviderIcon } from '@/components/ui/icons/ProviderIcon';
import { useModelMap } from '@/hooks/queries/useModelQueries';
import { useChatAgentKind } from '@/hooks/useChatAgentKind';
import { useNow } from '@/hooks/useNow';
import { useBackgroundTasksStore } from '@/store/backgroundTasksStore';
import { useStreamStore } from '@/store/streamStore';
import type { Chat } from '@/types/chat.types';
import { formatElapsed } from '@/utils/backgroundTasks';
import { getRelativeTime } from '@/utils/date';
import { stripMarkdownTitle } from '@/utils/format';
import { stateClasses } from '@/config/stateClasses';
import { ProjectMark } from './ProjectMark';
import type { ChatRowProps } from './SidebarChatRow';
import { useRowContextMenu } from './useRowContextMenu';
import styles from './ThreadCard.module.scss';

interface ThreadCardProps {
  chat: Chat;
  rowProps: ChatRowProps;
  // When its work began; absent for a thread that isn't working.
  startedAt?: number;
}

// How long the agent has been at it, on its own so only it ticks.
function Elapsed({ since }: { since: number }) {
  const now = useNow(1000);
  return <>{formatElapsed(now - since)}</>;
}

// What the agent is doing right now.
function WorkingActivity({ chatId }: { chatId: string }) {
  const lastToolTitle = useStreamStore((state) => state.lastToolTitleByChatId.get(chatId));
  const boxStarting = useStreamStore((state) => state.boxStartingChatIds.has(chatId));
  const backgroundTitle = useBackgroundTasksStore((state) => state.tasksByChat[chatId]?.[0]?.title);
  return <>{boxStarting ? 'Starting box' : (lastToolTitle ?? backgroundTitle ?? 'Thinking')}</>;
}

function ModelLine({ chat }: { chat: Chat }) {
  const model = useModelMap().get(chat.last_model_id ?? '')?.name;
  const agentKind = useChatAgentKind(chat.id, chat.session_agent_kind, chat.provider);
  return (
    <>
      <ProviderIcon provider={agentKind ?? chat.provider} className={styles['meta-icon']} />
      <span className={styles['meta-text']}>{model ?? 'New thread'}</span>
      {chat.automation_id && <Zap aria-label="Automation run" className={styles['meta-icon']} />}
    </>
  );
}

// A thread in the inbox or at work: its project and state, its title, and
// what it runs on or is doing.
export const ThreadCard = memo(function ThreadCard({ chat, rowProps, startedAt }: ThreadCardProps) {
  const { dropdownChatId, blockedChatIdSet, completedChatIdSet } = rowProps;
  const isActive = chat.id === rowProps.selectedChatId;
  const isBlocked = blockedChatIdSet.has(chat.id);
  const isDone = !isBlocked && startedAt === undefined && completedChatIdSet.has(chat.id);
  const isUnread = !isActive && !isDone && startedAt === undefined && chat.unread;
  const project = rowProps.workspaceBadgeById.get(chat.workspace_id);
  // Not while an agent is at it or waits for an answer; a pin keeps it here.
  const canSettle = startedAt === undefined && !isBlocked && !chat.pinned_at;
  const contextMenu = useRowContextMenu((point) => rowProps.onChatMenuAt(point, chat));

  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isActive) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [isActive]);

  const open = () => rowProps.onChatSelect(chat.id);

  const age = getRelativeTime(chat.updated_at);
  return (
    <div
      ref={ref}
      {...contextMenu}
      onClick={(e) => {
        // Keyboard users open it with the title button.
        if (!(e.target as HTMLElement).closest('button')) open();
      }}
      className={clsx(
        styles.card,
        isActive && stateClasses.ACTIVE,
        dropdownChatId === chat.id && styles['card--menu-open'],
      )}
    >
      <div className={styles.top}>
        {project ? (
          <>
            <ProjectMark {...project} />
            <span className={styles.project}>{project.name}</span>
          </>
        ) : (
          <span className={styles.project}>No project</span>
        )}
        {chat.pinned_at && <Pin aria-label="Pinned" className={styles.pin} />}
        <span
          className={clsx(
            styles.state,
            isBlocked && styles['state--blocked'],
            isDone && styles['state--done'],
            startedAt !== undefined && styles['state--working'],
            canSettle && styles['state--swapped'],
          )}
        >
          {isBlocked ? (
            'Needs you'
          ) : startedAt !== undefined ? (
            <>
              <Spinner size="xs" />
              <Elapsed since={startedAt} />
            </>
          ) : isDone ? (
            `Done ${age}`
          ) : (
            age
          )}
        </span>
        {/* Takes the state's place on hover; on touch it sits by the options. */}
        {canSettle && (
          <Button
            variant="unstyled"
            data-row-action
            onClick={() => rowProps.onSettle(chat, true)}
            className={styles.settle}
            aria-label="Settle thread"
            title="Settle: done with this for now"
          >
            <Check />
            <span className={styles['settle-label']}>Settle</span>
          </Button>
        )}
      </div>
      <Button
        variant="unstyled"
        onClick={open}
        aria-current={isActive ? 'page' : undefined}
        title={chat.title}
        className={clsx(styles.title, (isActive || isUnread || isDone) && styles['title--strong'])}
      >
        {isUnread && <span className={styles.unread} role="img" aria-label="Unread" />}
        <span className={styles['title-text']}>{stripMarkdownTitle(chat.title)}</span>
      </Button>
      <div className={styles.meta}>
        {startedAt !== undefined && !isBlocked ? (
          <span className={styles['meta-text']}>
            <WorkingActivity chatId={chat.id} />
          </span>
        ) : (
          <ModelLine chat={chat} />
        )}
      </div>

      {/* Touch only: a mouse has right-click for this. */}
      <Button
        variant="unstyled"
        data-row-action
        onClick={(e) => rowProps.onDropdownClick(e, chat)}
        onMouseDown={(e) => e.stopPropagation()}
        className={styles.options}
        aria-label="Thread options"
      >
        <MoreHorizontal />
      </Button>
    </div>
  );
});
