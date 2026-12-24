import { useEffect, useMemo, useState } from 'react';
import { useBackgroundTasksStore } from '@/store/backgroundTasksStore';
import { useStreamStore } from '@/store/streamStore';
import { orderSessions, reconcileSessions, type TrackedSession } from './activeSessions';

// The threads that are running, or finished and not opened since.
export function useActiveSessions(
  workingChatIds: Set<string>,
  completedChatIds: Set<string>,
): TrackedSession[] {
  const activeStreamMetadata = useStreamStore((state) => state.activeStreamMetadata);
  const tasksByChat = useBackgroundTasksStore((state) => state.tasksByChat);
  // When each chat's work began: its turn, else its oldest background task.
  const startTimeByChat = useMemo(() => {
    const map = new Map<string, number>();
    for (const [chatId, tasks] of Object.entries(tasksByChat)) {
      if (tasks.length > 0) map.set(chatId, Math.min(...tasks.map((t) => t.started_at * 1000)));
    }
    for (const meta of activeStreamMetadata) map.set(meta.chatId, meta.startTime);
    return map;
  }, [activeStreamMetadata, tasksByChat]);

  const [sessions, setSessions] = useState<TrackedSession[]>([]);
  useEffect(() => {
    setSessions((prev) =>
      reconcileSessions(prev, workingChatIds, completedChatIds, startTimeByChat, Date.now()),
    );
  }, [workingChatIds, completedChatIds, startTimeByChat]);

  return useMemo(() => orderSessions(sessions), [sessions]);
}
