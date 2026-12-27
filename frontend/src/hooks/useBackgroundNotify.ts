import { useCallback } from 'react';
import { matchPath, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { fetchNotificationsEnabled } from '@/hooks/queries/useSettingsQueries';
import { logger } from '@/utils/logger';
import { bumpAppBadge, type NotifyOptions } from '@/utils/notifications';

// Stays quiet only about the chat that is open in a focused window.
export function useBackgroundNotify(): (
  targetChatId: string | undefined,
  notify: (options: NotifyOptions) => Promise<boolean>,
) => void {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  return useCallback(
    (targetChatId: string | undefined, notify: (options: NotifyOptions) => Promise<boolean>) => {
      // Read live: stored stream callbacks can invoke this closure long after
      // the page that created it unmounted, freezing anything captured at render.
      const routeChatId = matchPath('/chat/:chatId', window.location.pathname)?.params.chatId;
      if (routeChatId && routeChatId === targetChatId && document.hasFocus()) return;

      void (async () => {
        if (!(await fetchNotificationsEnabled(queryClient))) return;
        const delivered = await notify({
          onClick: targetChatId ? () => navigate(`/chat/${targetChatId}`) : undefined,
        });
        // Focus is re-read: the user can return during the awaits above, after
        // useAppBadge's clear already ran on a zero count.
        if (delivered && !document.hasFocus()) await bumpAppBadge();
      })().catch((error) => logger.warn('Background notify failed', 'notifications', error));
    },
    [navigate, queryClient],
  );
}
