import { useEffect, useMemo, useCallback, useRef } from 'react';
import { useMatch, useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { useSidebarChatLists } from '@/hooks/queries/useSidebarChatLists';
import { NO_PROJECT, useUIStore } from '@/store/uiStore';
import { useStreamStore } from '@/store/streamStore';
import { useBlockedChatIds } from '@/hooks/useBlockedChatIds';
import { useWorkingChatIds } from '@/hooks/useWorkingChatIds';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useChatQuery } from '@/hooks/queries/useChatQueries';
import { useScratchWorkspaceQuery, useWorkspacesList } from '@/hooks/queries/useWorkspaceQueries';
import { ProjectMenu } from './ProjectMenu';
import { SettledThreads } from './SettledThreads';
import { SidebarOverlays } from './SidebarOverlays';
import { type ChatRowProps } from './SidebarChatRow';
import { SidebarTop } from './SidebarTop';
import { ThreadCard } from './ThreadCard';
import { ThreadGroupHeader } from './ThreadGroupHeader';
import { SETTLE_AFTER_MS } from './threadGroups';
import { useSidebarChatActions } from './useSidebarChatActions';
import { useSidebarWorkspaceActions } from './useSidebarWorkspaceActions';
import { useThreadGroups, useWorkStartTimes } from './useThreadGroups';
import styles from './ThreadsPanel.module.scss';

const WORKING_KEY = 'working';

// The sidebar's threads: what needs the user on top, agents at work below it,
// and everything done with folded away at the bottom.
// Selection comes from the route; the open chat record is read from the same
// query cache the page uses, so this adds no requests.
export function ThreadsPanel({ hidden = false }: { hidden?: boolean }) {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const isHome = useMatch('/') !== null;
  const selectedChatId = useMatch('/chat/:chatId')?.params.chatId ?? null;
  const workspaces = useWorkspacesList();
  const { data: selectedChat } = useChatQuery(selectedChatId ?? undefined);
  const selectedChatWorkspaceId = selectedChat?.workspace_id;
  // Chats whose stream finished successfully since last viewed: "Done".
  const completedChatIds = useStreamStore((state) => state.completedChatIds);
  const streamingChatIdSet = useWorkingChatIds();
  // Chats with a pending plan/permission request or agent question form — the
  // agent is blocked on the user.
  const blockedChatIdSet = useBlockedChatIds();
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // A picked project that is gone shows all of them again.
  const pickedProject = useUIStore((state) => state.projectFilter);
  const project =
    pickedProject === NO_PROJECT || workspaces.some((ws) => ws.id === pickedProject)
      ? pickedProject
      : null;
  // Threads without a project live in a hidden workspace of their own.
  const { data: scratchWorkspace } = useScratchWorkspaceQuery(project === NO_PROJECT);
  const projectId = project === NO_PROJECT ? scratchWorkspace?.id : (project ?? undefined);
  const isProjectKnown = project === null || projectId !== undefined;

  const {
    pinnedChats,
    recentChats,
    workspaceBadgeById,
    recentTotal,
    isLoadingChats,
    hasMore,
    isFetchingMore,
    loadMoreFailed,
    loadMore,
  } = useSidebarChatLists(workspaces, { workspaceId: projectId, enabled: isProjectKnown });

  const chatActions = useSidebarChatActions({
    selectedChatId,
    isMobile,
    navigate,
    scrollContainerRef,
  });
  const workspaceActions = useSidebarWorkspaceActions({
    selectedChatId,
    selectedChatWorkspaceId,
    isMobile,
    navigate,
    scrollContainerRef,
  });

  const loadedChats = useMemo(() => [...pinnedChats, ...recentChats], [pinnedChats, recentChats]);
  const threads = useThreadGroups({
    loaded: loadedChats,
    isLoading: isLoadingChats || !isProjectKnown,
    workspaceId: projectId,
    blocked: blockedChatIdSet,
    working: streamingChatIdSet,
    completed: completedChatIds,
  });
  const startTimes = useWorkStartTimes();
  const settledOpen = useUIStore((state) => state.settledOpen);
  const workingOpen = useUIStore((state) => !state.sidebarCollapsed.includes(WORKING_KEY));

  // Anything recent enough to be in the inbox has to be loaded to show there.
  const oldestLoaded = recentChats[recentChats.length - 1]?.updated_at;
  useEffect(() => {
    // After a failure it's up to the Load more button, or this would never stop.
    if (!hasMore || isFetchingMore || loadMoreFailed || !oldestLoaded) return;
    if (Date.now() - Date.parse(oldestLoaded) < SETTLE_AFTER_MS) loadMore();
  }, [hasMore, isFetchingMore, loadMoreFailed, oldestLoaded, loadMore]);

  // The server knows how many more there are.
  const settledCount = threads.settled.length + (hasMore ? recentTotal - recentChats.length : 0);
  const hasSettled = threads.settled.length > 0 || hasMore;

  // Opening a chat (or watching it finish while open) counts as seeing the
  // completion — clear its Done badge.
  useEffect(() => {
    if (selectedChatId && completedChatIds.has(selectedChatId)) {
      useStreamStore.getState().clearCompleted(selectedChatId);
    }
  }, [selectedChatId, completedChatIds]);

  const handleNewChat = useCallback(() => {
    // In the project being looked at, else wherever the page picks.
    navigate(
      '/',
      project ? { state: { workspaceId: project === NO_PROJECT ? null : project } } : undefined,
    );
    if (isMobile) {
      useUIStore.getState().setSidebarOpen(false);
    }
  }, [navigate, isMobile, project]);

  const handlePickProject = (next: string | null) => {
    useUIStore.getState().setProjectFilter(next);
    // On the new-thread page the composer follows along.
    if (next && isHome)
      navigate('/', { state: { workspaceId: next === NO_PROJECT ? null : next } });
  };

  const handleOpenSearch = useCallback(() => {
    useUIStore.getState().setCommandMenuOpen(true);
    // Close the drawer on mobile so the destination isn't hidden behind it after picking a result
    if (isMobile) {
      useUIStore.getState().setSidebarOpen(false);
    }
  }, [isMobile]);

  const rowProps: ChatRowProps = {
    selectedChatId,
    dropdownChatId: chatActions.dropdown?.chat.id ?? null,
    streamingChatIdSet,
    blockedChatIdSet,
    completedChatIdSet: completedChatIds,
    workspaceBadgeById,
    onChatSelect: chatActions.handleChatSelect,
    onDropdownClick: chatActions.handleDropdownClick,
    onChatMenuAt: chatActions.handleChatMenuAt,
    onSettle: chatActions.handleSettleChat,
  };

  return (
    <div ref={scrollContainerRef} className={styles.panel} hidden={hidden}>
      <SidebarTop
        onNewChat={handleNewChat}
        onOpenSearch={handleOpenSearch}
        projectMenu={
          <ProjectMenu
            workspaces={workspaces}
            selected={project}
            onSelect={handlePickProject}
            onOpenOptions={workspaceActions.handleOpenOptions}
          />
        }
      />

      <div className={styles.lists}>
        <section aria-label="Threads" className={styles.inbox}>
          {threads.inbox.map((chat) => (
            <ThreadCard key={chat.id} chat={chat} rowProps={rowProps} />
          ))}
          {threads.inbox.length === 0 && !isLoadingChats && (
            <p className={styles.empty}>
              {hasSettled || threads.working.length > 0 ? 'Nothing needs you' : 'No threads yet'}
            </p>
          )}
        </section>

        {threads.working.length > 0 && (
          <section aria-label="Working threads" className={styles.working}>
            <ThreadGroupHeader
              title="Working"
              count={String(threads.working.length)}
              isOpen={workingOpen}
              onToggle={() => useUIStore.getState().toggleSidebarCollapsed(WORKING_KEY)}
            />
            {workingOpen && (
              <div className={styles['working-list']}>
                {threads.working.map((chat) => (
                  <ThreadCard
                    key={chat.id}
                    chat={chat}
                    rowProps={rowProps}
                    startedAt={startTimes.get(chat.id)}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {hasSettled && (
          <section
            aria-label="Settled threads"
            className={clsx(styles.settled, settledOpen && styles['settled--open'])}
          >
            <ThreadGroupHeader
              title="Settled"
              count={String(settledCount)}
              isOpen={settledOpen}
              onToggle={() => useUIStore.getState().setSettledOpen(!settledOpen)}
            />
            {settledOpen && (
              <div className={styles['settled-list']}>
                <SettledThreads
                  chats={threads.settled}
                  rowProps={rowProps}
                  hasMore={hasMore}
                  isFetchingMore={isFetchingMore}
                  onLoadMore={loadMore}
                />
              </div>
            )}
          </section>
        )}
      </div>

      <SidebarOverlays chat={chatActions} workspace={workspaceActions} workspaces={workspaces} />
    </div>
  );
}
