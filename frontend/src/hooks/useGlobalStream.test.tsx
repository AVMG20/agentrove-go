// @vitest-environment happy-dom

import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStreamStore } from '@/store/streamStore';

const { getActiveStreams, checkChatStatus } = vi.hoisted(() => ({
  getActiveStreams: vi.fn(),
  checkChatStatus: vi.fn(),
}));
vi.mock('@/services/chatService', () => ({ chatService: { getActiveStreams, checkChatStatus } }));
vi.mock('@/utils/logger', () => ({ logger: { error: vi.fn() } }));

import { useGlobalStream } from './useGlobalStream';

const running = (...ids: string[]) => ids.map((chat_id) => ({ chat_id, message_id: 'm' }));
const indicated = () => useStreamStore.getState().activeStreamMetadata.map((m) => m.chatId);
const done = () => [...useStreamStore.getState().completedChatIds];

let visibility: DocumentVisibilityState = 'visible';

describe('useGlobalStream', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    useStreamStore.setState(useStreamStore.getInitialState(), true);
    for (const chatId of ['a', 'b', 'c']) {
      useStreamStore.getState().addStreamMetadata({ chatId, messageId: 'm', startTime: 0 });
    }
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('asks once for all background turns and marks the finished ones done', async () => {
    getActiveStreams.mockResolvedValue(running('a', 'c'));
    const { unmount } = renderHook(() => useGlobalStream());
    await vi.advanceTimersByTimeAsync(600);
    expect(getActiveStreams).toHaveBeenCalledTimes(1);
    expect(checkChatStatus).not.toHaveBeenCalled();
    expect(indicated()).toEqual(['a', 'c']);
    expect(done()).toEqual(['b']);
    unmount();
  });

  it('keeps the indicators when the check fails', async () => {
    getActiveStreams.mockRejectedValue(new Error('offline'));
    const { unmount } = renderHook(() => useGlobalStream());
    await vi.advanceTimersByTimeAsync(600);
    expect(indicated()).toEqual(['a', 'b', 'c']);
    unmount();
  });

  it('pauses while the page is hidden and checks as it comes back', async () => {
    getActiveStreams.mockResolvedValue(running('a', 'b', 'c'));
    visibility = 'hidden';
    const { unmount } = renderHook(() => useGlobalStream());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getActiveStreams).not.toHaveBeenCalled();
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(getActiveStreams).toHaveBeenCalledTimes(1);
    unmount();
  });
});
