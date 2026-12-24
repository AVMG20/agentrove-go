import { useEffect, useRef } from 'react';
import { logger } from '@/utils/logger';
import { useStreamStore } from '@/store/streamStore';
import { chatService } from '@/services/chatService';
import { subscribePageResume } from '@/utils/pageResume';

interface UseGlobalStreamOptions {
  enabled?: boolean;
  onPruneComplete?: () => void;
}

const STREAM_PRUNE_INTERVAL_MS = 5000;

// Interval reconcile: background turns (post-stream actions) register metadata without an EventSource,
// so removeStream never fires for them — prune settled orphans so indicators clear.
export function useGlobalStream(options?: UseGlobalStreamOptions) {
  const hasPrunedRef = useRef(false);
  const enabled = options?.enabled ?? true;
  const onPruneComplete = options?.onPruneComplete;

  useEffect(() => {
    if (!enabled) return;

    const pruneStaleStreams = async () => {
      // Nobody sees the indicators; the page-resume check catches up.
      if (document.visibilityState === 'hidden') return;
      const store = useStreamStore.getState();
      // Only orphans — pruning a live EventSource would tear down a foreground stream.
      const orphans = store.activeStreamMetadata.filter(
        (meta) => !store.getStreamByChat(meta.chatId),
      );
      if (orphans.length === 0) return;

      let running: Set<string>;
      try {
        // One request however many turns run.
        const streams = await chatService.getActiveStreams();
        running = new Set(streams.map((stream) => stream.chat_id));
      } catch (error) {
        // No evidence either way: keep them and ask again.
        logger.error('Stream prune check failed', 'useGlobalStream', error);
        return;
      }

      for (const { chatId } of orphans) {
        // Re-check: a stream may have attached while the request was in flight.
        if (running.has(chatId) || useStreamStore.getState().getStreamByChat(chatId)) continue;
        useStreamStore.getState().removeStreamMetadata(chatId);
        // Orphans have no complete envelope, so settling here earns the Done badge.
        useStreamStore.getState().markCompleted(chatId);
      }

      if (!hasPrunedRef.current) {
        hasPrunedRef.current = true;
        onPruneComplete?.();
      }
    };

    const initialTimeout = setTimeout(pruneStaleStreams, 500);
    const intervalId = setInterval(pruneStaleStreams, STREAM_PRUNE_INTERVAL_MS);
    const unsubscribeResume = subscribePageResume(() => void pruneStaleStreams());

    return () => {
      clearTimeout(initialTimeout);
      clearInterval(intervalId);
      unsubscribeResume();
    };
  }, [enabled, onPruneComplete]);
}
