import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { queryKeys } from '@/hooks/queries/queryKeys';
import { useNow } from '@/hooks/useNow';
import { chatService } from '@/services/chatService';
import { useBackgroundTasksStore } from '@/store/backgroundTasksStore';
import { useStreamStore } from '@/store/streamStore';
import type { Chat } from '@/types/chat.types';
import { groupThreads, type ThreadGroups } from './threadGroups';

// When each chat's work began: its turn, else its oldest background task.
export function useWorkStartTimes(): ReadonlyMap<string, number> {
  const activeStreamMetadata = useStreamStore((state) => state.activeStreamMetadata);
  const tasksByChat = useBackgroundTasksStore((state) => state.tasksByChat);
  return useMemo(() => {
    const map = new Map<string, number>();
    for (const [chatId, tasks] of Object.entries(tasksByChat)) {
      if (tasks.length > 0) map.set(chatId, Math.min(...tasks.map((t) => t.started_at * 1000)));
    }
    for (const meta of activeStreamMetadata) map.set(meta.chatId, meta.startTime);
    return map;
  }, [activeStreamMetadata, tasksByChat]);
}

// The sidebar's threads by what they ask of the user. Threads that are working
// or waiting but past the loaded pages are fetched on their own.
export function useThreadGroups({
  loaded,
  isLoading,
  workspaceId,
  blocked,
  working,
  completed,
}: {
  loaded: Chat[];
  isLoading: boolean;
  // Only this project's threads; the loaded ones already are.
  workspaceId?: string;
  blocked: ReadonlySet<string>;
  working: ReadonlySet<string>;
  completed: ReadonlySet<string>;
}): ThreadGroups {
  const missingIds = useMemo(() => {
    if (isLoading) return [];
    const have = new Set(loaded.map((chat) => chat.id));
    return [...new Set([...blocked, ...working])].filter((id) => !have.has(id)).sort();
  }, [loaded, isLoading, blocked, working]);
  const missing = useQueries({
    queries: missingIds.map((id) => ({
      queryKey: queryKeys.chat(id),
      queryFn: () => chatService.getChat(id),
    })),
    combine: (results) => results.flatMap((result) => result.data ?? []),
  });
  // Threads settle as time passes; hours don't need a finer clock.
  const now = useNow(10 * 60_000);
  return useMemo(() => {
    const others = missing.filter((chat) => !workspaceId || chat.workspace_id === workspaceId);
    return groupThreads([...loaded, ...others], { blocked, working, completed, now });
  }, [loaded, missing, workspaceId, blocked, working, completed, now]);
}
