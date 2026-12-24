import { logger } from '@/utils/logger';
import { PAGE_RESUME_IDLE_MS, isOffline, subscribePageResume } from '@/utils/pageResume';

const REOPEN_DELAY_MS = 15_000;
// A half-open socket (a network change, a proxy timeout) fires no error; the
// server pings every 15s, so silence past 3 pings means the feed is dead.
const STALL_CHECK_INTERVAL_MS = 15_000;
const STALL_TIMEOUT_MS = 45_000;

// Chat lifecycle SSE: EventSource retries transients but treats HTTP errors
// (e.g. expired query-param token) as fatal CLOSED — reopen via createSource.
// No server-side replay, so successful open after any failure calls onResync.
export function subscribeChatEventsFeed(options: {
  createSource: () => Promise<EventSource>;
  onChatEvent: (event: MessageEvent) => void;
  onResync: () => void;
  logContext: string;
}): () => void {
  const { createSource, onChatEvent, onResync, logContext } = options;
  let source: EventSource | undefined;
  let cancelled = false;
  let retryTimer: number | undefined;
  let needsResync = false;
  // createSource() in flight — a resume must not race it with a second socket.
  let opening = false;
  let lastActivityAt = Date.now();

  const scheduleReopen = () => {
    if (cancelled) return;
    retryTimer = window.setTimeout(openFeed, REOPEN_DELAY_MS);
  };

  const openFeed = () => {
    opening = true;
    createSource()
      .then((eventSource) => {
        opening = false;
        if (cancelled) {
          eventSource.close();
          return;
        }
        source = eventSource;
        lastActivityAt = Date.now();
        // Custom event names hit the generic EventTarget overload, which takes Event.
        source.addEventListener('chat_event', (event: Event) => {
          lastActivityAt = Date.now();
          onChatEvent(event as MessageEvent);
        });
        source.addEventListener('ping', () => {
          lastActivityAt = Date.now();
        });
        source.onopen = () => {
          lastActivityAt = Date.now();
          if (needsResync) {
            needsResync = false;
            onResync();
          }
        };
        source.onerror = () => {
          // Gaps include transient drops retried natively (never hit CLOSED).
          needsResync = true;
          if (source?.readyState !== EventSource.CLOSED) return;
          scheduleReopen();
        };
      })
      .catch((error: unknown) => {
        opening = false;
        logger.error('Chat events stream failed to open', logContext, error);
        needsResync = true;
        scheduleReopen();
      });
  };

  const replaceFeed = () => {
    window.clearTimeout(retryTimer);
    retryTimer = undefined;
    source?.close();
    source = undefined;
    needsResync = true;
    openFeed();
  };

  // Half-open after sleep, the socket looks OPEN — after a long away replace it
  // outright; resync covers missed events.
  const unsubscribeResume = subscribePageResume(({ idleMs }) => {
    if (cancelled || opening || isOffline()) return;
    const open = source?.readyState === EventSource.OPEN;
    if (open && idleMs < PAGE_RESUME_IDLE_MS) return;
    replaceFeed();
  });

  // Only an open feed: one that is connecting or closed is already retrying.
  const stallTimer = window.setInterval(() => {
    if (opening || isOffline() || source?.readyState !== EventSource.OPEN) return;
    if (Date.now() - lastActivityAt > STALL_TIMEOUT_MS) replaceFeed();
  }, STALL_CHECK_INTERVAL_MS);

  openFeed();

  return () => {
    cancelled = true;
    unsubscribeResume();
    window.clearTimeout(retryTimer);
    window.clearInterval(stallTimer);
    source?.close();
  };
}
