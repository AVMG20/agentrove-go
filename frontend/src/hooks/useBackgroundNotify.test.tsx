// @vitest-environment happy-dom

import { renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NotifyOptions } from '@/utils/notifications';

const h = vi.hoisted(() => ({
  navigate: vi.fn(),
  fetchNotificationsEnabled: vi.fn(async () => true),
  bumpAppBadge: vi.fn(async () => {}),
}));

// Partial mock: matchPath stays real so the live-route read is exercised.
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => h.navigate,
}));
vi.mock('@/hooks/queries/useSettingsQueries', () => ({
  fetchNotificationsEnabled: h.fetchNotificationsEnabled,
}));
vi.mock('@/utils/notifications', () => ({ bumpAppBadge: h.bumpAppBadge }));

import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useBackgroundNotify } from './useBackgroundNotify';

const testQueryClient = new QueryClient();
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={testQueryClient}>{children}</QueryClientProvider>
);

const notify = vi.fn<(options: NotifyOptions) => Promise<boolean>>(async () => true);

// The notify handoff sits behind the async settings gate.
async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function setRoute(path: string) {
  window.history.replaceState({}, '', path);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  setRoute('/');
  h.fetchNotificationsEnabled.mockResolvedValue(true);
  notify.mockResolvedValue(true);
});

describe('useBackgroundNotify', () => {
  it('suppresses while the target chat is open in a focused window', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    setRoute('/chat/chat-1');
    const { result } = renderHook(() => useBackgroundNotify(), { wrapper });

    result.current('chat-1', notify);
    await flush();
    expect(notify).not.toHaveBeenCalled();
  });

  it('notifies when the window is unfocused', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    setRoute('/chat/chat-1');
    const { result } = renderHook(() => useBackgroundNotify(), { wrapper });

    result.current('chat-1', notify);
    await flush();
    expect(notify).toHaveBeenCalledWith({ onClick: expect.any(Function) });
  });

  it("notifies for a chat that isn't the open one", async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    setRoute('/chat/chat-1');
    const { result } = renderHook(() => useBackgroundNotify(), { wrapper });

    result.current('background-chat-1', notify);
    await flush();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('does not notify when notifications are disabled in settings', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    h.fetchNotificationsEnabled.mockResolvedValue(false);
    const { result } = renderHook(() => useBackgroundNotify(), { wrapper });

    result.current('chat-1', notify);
    await flush();
    expect(notify).not.toHaveBeenCalled();
  });

  it('routes clicks to the chat and badges the delivered notification', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const { result } = renderHook(() => useBackgroundNotify(), { wrapper });

    result.current('chat-2', notify);
    await flush();
    expect(h.bumpAppBadge).toHaveBeenCalledTimes(1);

    notify.mock.calls[0][0].onClick?.();
    expect(h.navigate).toHaveBeenCalledWith('/chat/chat-2');
  });

  it('does not badge when the user returns to the app mid-delivery', async () => {
    // Unfocused at the gate, focused again by the time delivery resolves.
    vi.spyOn(document, 'hasFocus').mockReturnValueOnce(false).mockReturnValue(true);
    setRoute('/chat/chat-1');
    const { result } = renderHook(() => useBackgroundNotify(), { wrapper });

    result.current('chat-1', notify);
    await flush();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(h.bumpAppBadge).not.toHaveBeenCalled();
  });

  it('does not badge a notification the OS never showed', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    notify.mockResolvedValue(false);
    const { result } = renderHook(() => useBackgroundNotify(), { wrapper });

    result.current('chat-2', notify);
    await flush();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(h.bumpAppBadge).not.toHaveBeenCalled();
  });

  it('reads the live route even from closures that outlived their page', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    setRoute('/chat/chat-1');
    const { result, unmount } = renderHook(() => useBackgroundNotify(), { wrapper });
    const staleNotifyBackground = result.current;
    unmount();

    // Page gone, user navigated on to another chat.
    setRoute('/chat/chat-2');
    staleNotifyBackground('chat-1', notify);
    await flush();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('still suppresses from an outlived closure when the target is on screen', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    setRoute('/chat/chat-1');
    const { result, unmount } = renderHook(() => useBackgroundNotify(), { wrapper });
    const staleNotifyBackground = result.current;
    unmount();

    setRoute('/chat/chat-2');
    staleNotifyBackground('chat-2', notify);
    await flush();
    expect(notify).not.toHaveBeenCalled();
  });
});
