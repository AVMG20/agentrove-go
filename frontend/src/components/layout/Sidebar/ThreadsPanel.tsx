import { useEffect, useMemo, useCallback, useRef } from 'react';
import { useMatch, useNavigate } from 'react-router-dom';
import type { Chat } from '@/types/chat.types';
import { useSidebarChatLists } from '@/hooks/queries/useSidebarChatLists';
import { useUIStore } from '@/store/uiStore';
import { useStreamStore } from '@/store/streamStore';
import { useBlockedChatIds } from '@/hooks/useBlockedChatIds';
import { useWorkingChatIds } from '@/hooks/useWorkingChatIds';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useChatQuery } from '@/hooks/queries/useChatQueries';
import { useWorkspacesList, useWorkspacesQuery } from '@/hooks/queries/useWorkspaceQueries';
import {
  useSettingsQuery,
  useUpdateSidebarFolderOrderMutation,
} from '@/hooks/queries/useSettingsQueries';
import toast from 'react-hot-toast';
import { ActiveThreads } from './ActiveThreads';
import { SidebarActions } from './SidebarActions';
import { SidebarChatList } from './SidebarChatList';
import { SidebarProjectChips } from './SidebarProjectChips';
import { SidebarOverlays } from './SidebarOverlays';
import { type ChatRowProps } from './SidebarChatRow';
import { buildRecentChatSections, moveFolder, type FolderDropPlacement } from './sidebarGrouping';
import { useActiveSessions } from './useActiveSessions';
import { useSidebarChatActions } from './useSidebarChatActions';
import { useSidebarWorkspaceActions } from './useSidebarWorkspaceActions';
import { countActiveSidebarFilters, dropMissingWorkspaceFilter } from '@/store/sidebarFilters';
import styles from './ThreadsPanel.module.scss';

// The sidebar's thread browser: primary actions and the chat list.
// Selection comes from the route; the open chat record is read from
// the same query cache the page uses, so this adds no requests.
export function ThreadsPanel({ hidden = false }: { hidden?: boolean }) {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const selectedChatId = useMatch('/chat/:chatId')?.params.chatId ?? null;
  const workspaces = useWorkspacesList();
  const { data: selectedChat } = useChatQuery(selectedChatId ?? undefined);
  const selectedChatWorkspaceId = selectedChat?.workspace_id;
  // Chats whose stream finished successfully since last viewed — drives the "Done" badge
  const completedChatIds = useStreamStore((state) => state.completedChatIds);
  const splitChatIds = useUIStore((state) => state.splitChatIds);
  const streamingChatIdSet = useWorkingChatIds();
  // Chats with a pending plan/permission request or agent question form — the
  // agent is blocked on the user.
  const blockedChatIdSet = useBlockedChatIds();
  // Filters apply client-side over loaded pages. Lives in the persisted uiStore
  // so reloads keep the narrowed view.
  const filters = useUIStore((state) => state.sidebarFilters);
  const { isSuccess: workspacesLoaded } = useWorkspacesQuery();
  useEffect(() => {
    if (!workspacesLoaded) return;
    const next = dropMissingWorkspaceFilter(
      filters,
      workspaces.map((w) => w.id),
    );
    if (next !== filters) useUIStore.getState().setSidebarFilters(next);
  }, [workspacesLoaded, workspaces, filters]);

  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const {
    pinnedChats,
    recentChats,
    workspaceBadgeById,
    isLoadingChats,
    hasMore,
    isFetchingMore,
    loadMore,
  } = useSidebarChatLists(workspaces);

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

  const hasAnyContent = pinnedChats.length > 0 || recentChats.length > 0;
  const allChats = useMemo(() => [...recentChats, ...pinnedChats], [pinnedChats, recentChats]);
  const chatsById = useMemo(() => new Map(allChats.map((chat) => [chat.id, chat])), [allChats]);

  const groupBy = filters.groupBy;
  const activeSessions = useActiveSessions(streamingChatIdSet, completedChatIds);
  // Sorting or filtering by status already says which threads are active.
  const showActive = groupBy !== 'status' && filters.statuses.length === 0;
  const activeIds = useMemo(
    () => new Set(showActive ? activeSessions.map((session) => session.chatId) : []),
    [showActive, activeSessions],
  );

  const hasActiveFilters = countActiveSidebarFilters(filters) > 0;
  // Status filters OR together (any selected badge state matches); workspace ANDs with them.
  const chatMatchesFilters = useCallback(
    (chat: Chat) => {
      if (activeIds.has(chat.id)) return false;
      if (filters.workspaceId && chat.workspace_id !== filters.workspaceId) return false;
      if (filters.statuses.length === 0) return true;
      return (
        (filters.statuses.includes('unread') && chat.unread) ||
        (filters.statuses.includes('running') && streamingChatIdSet.has(chat.id)) ||
        (filters.statuses.includes('done') && completedChatIds.has(chat.id)) ||
        (filters.statuses.includes('needs-you') && blockedChatIdSet.has(chat.id))
      );
    },
    [filters, activeIds, streamingChatIdSet, completedChatIds, blockedChatIdSet],
  );
  const visiblePinnedChats = useMemo(
    () => pinnedChats.filter(chatMatchesFilters),
    [pinnedChats, chatMatchesFilters],
  );
  const visibleRecentChats = useMemo(
    () => recentChats.filter(chatMatchesFilters),
    [recentChats, chatMatchesFilters],
  );
  const hasVisibleContent = visiblePinnedChats.length > 0 || visibleRecentChats.length > 0;

  // Saved with the user's settings, so every tab and device shares it.
  const folderOrder = useSettingsQuery().data?.sidebar_folder_order;
  const updateFolderOrder = useUpdateSidebarFolderOrderMutation();

  const recentChatSections = useMemo(
    () =>
      buildRecentChatSections({
        groupBy,
        visibleRecentChats,
        workspaceBadgeById,
        blockedChatIdSet,
        streamingChatIdSet,
        completedChatIds,
        folderOrder,
      }),
    [
      groupBy,
      visibleRecentChats,
      workspaceBadgeById,
      blockedChatIdSet,
      streamingChatIdSet,
      completedChatIds,
      folderOrder,
    ],
  );

  const handleMoveFolder = (key: string, targetKey: string, placement: FolderDropPlacement) => {
    // Every known project goes in with the folders on screen, so the first drop
    // already places folders that only show up later (Load more, filters).
    const currentKeys = [
      ...recentChatSections.map((section) => section.key),
      ...workspaces.map((workspace) => workspace.id),
    ];
    const next = moveFolder(folderOrder, currentKeys, key, targetKey, placement);
    if (!next) return;
    updateFolderOrder.mutate(next, {
      onError: () => toast.error('Failed to save the folder order'),
    });
  };

  // Opening a chat (or watching it finish while open) counts as seeing the
  // completion — clear its Done badge. Covers every open path since both ids
  // are route/layout-derived, not sidebar-click-derived.
  useEffect(() => {
    const store = useStreamStore.getState();
    if (selectedChatId && completedChatIds.has(selectedChatId)) {
      store.clearCompleted(selectedChatId);
    }
    for (const splitChatId of splitChatIds) {
      if (completedChatIds.has(splitChatId)) store.clearCompleted(splitChatId);
    }
  }, [selectedChatId, splitChatIds, completedChatIds]);

  const handleNewChat = useCallback(() => {
    navigate('/');
    if (isMobile) {
      useUIStore.getState().setSidebarOpen(false);
    }
  }, [navigate, isMobile]);

  const handleOpenSearch = useCallback(() => {
    useUIStore.getState().setCommandMenuOpen(true);
    // Close the drawer on mobile so the destination isn't hidden behind it after picking a result
    if (isMobile) {
      useUIStore.getState().setSidebarOpen(false);
    }
  }, [isMobile]);

  const rowProps: ChatRowProps = {
    selectedChatId,
    splitChatIds,
    dropdownChatId: chatActions.dropdown?.chat.id ?? null,
    streamingChatIdSet,
    blockedChatIdSet,
    completedChatIdSet: completedChatIds,
    workspaceBadgeById,
    onChatSelect: chatActions.handleChatSelect,
    onOpenInSplit: chatActions.showSplitAffordance ? chatActions.handleOpenInSplit : undefined,
    canOpenChatInSplit: chatActions.canOpenChatInSplit,
    onDropdownClick: chatActions.handleDropdownClick,
    onChatMenuAt: chatActions.handleChatMenuAt,
    onArchive: chatActions.handleArchiveChat,
    onOpenWorkspaceMenu: workspaceActions.handleWorkspaceContextMenu,
    onWorkspaceMenuAt: workspaceActions.handleWorkspaceMenuAt,
  };

  return (
    <div className={styles.panel} hidden={hidden}>
      <SidebarActions onNewChat={handleNewChat} onOpenSearch={handleOpenSearch} />

      <SidebarProjectChips
        chats={allChats}
        workspaceBadgeById={workspaceBadgeById}
        filters={filters}
        onChange={(next) => useUIStore.getState().setSidebarFilters(next)}
      />

      <SidebarChatList
        scrollContainerRef={scrollContainerRef}
        isLoadingChats={isLoadingChats}
        hasAnyContent={hasAnyContent}
        visiblePinnedChats={visiblePinnedChats}
        visibleRecentChats={visibleRecentChats}
        isFilteredEmpty={hasActiveFilters && !hasVisibleContent}
        activeThreads={
          activeIds.size > 0 && (
            <ActiveThreads sessions={activeSessions} chatsById={chatsById} rowProps={rowProps} />
          )
        }
        recentChatSections={recentChatSections}
        rowProps={rowProps}
        filters={filters}
        onChangeFilters={(next) => useUIStore.getState().setSidebarFilters(next)}
        workspaceBadgeById={workspaceBadgeById}
        hasMore={hasMore}
        isFetchingMore={isFetchingMore}
        onLoadMore={loadMore}
        onNewWorkspaceThread={workspaceActions.handleNewWorkspaceThread}
        onMoveFolder={handleMoveFolder}
      />

      <SidebarOverlays
        chat={chatActions}
        workspace={workspaceActions}
        workspaces={workspaces}
        folderKeys={groupBy === 'workspace' ? recentChatSections.map((section) => section.key) : []}
        onMoveFolder={handleMoveFolder}
      />
    </div>
  );
}
