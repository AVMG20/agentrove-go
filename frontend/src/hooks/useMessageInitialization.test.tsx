// @vitest-environment happy-dom

import { renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Message } from '@/types/chat.types';

import { useStreamStore } from '@/store/streamStore';
import { streamCursor } from '@/utils/streamCursor';
import { useMessageInitialization } from './useMessageInitialization';

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: 'm1',
    chat_id: 'c1',
    content_text: 'hi',
    content_render: null,
    last_seq: 5,
    active_stream_id: null,
    stream_status: 'completed',
    role: 'assistant',
    attachments: [],
    created_at: '2026-01-01T00:00:00Z',
    model_id: 'model-1',
    duration_ms: null,
    checkpoint_id: null,
    ...overrides,
  } as Message;
}

function makeParams(overrides: Record<string, unknown> = {}) {
  return {
    fetchedMessages: [] as Message[],
    chatId: 'c1',
    selectedModelId: 'model-1',
    initialPromptFromRoute: null,
    initialPromptSent: false,
    wasAborted: false,
    attachedFiles: [] as File[],
    isLoading: false,
    isStreaming: false,
    setMessages: vi.fn(),
    setInitialPrompt: vi.fn(),
    ...overrides,
  } as Parameters<typeof useMessageInitialization>[0];
}

beforeEach(() => {
  vi.clearAllMocks();
  streamCursor.set('c1', 0);
  useStreamStore.setState(useStreamStore.getInitialState(), true);
});

describe('useMessageInitialization', () => {
  it('normalizes fetched messages and seeds local state', () => {
    const params = makeParams({
      fetchedMessages: [makeMessage({ role: 'assistant' })],
    });
    renderHook(() => useMessageInitialization(params));

    expect(params.setMessages).toHaveBeenCalledTimes(1);
    const seeded = (params.setMessages as ReturnType<typeof vi.fn>).mock.calls[0][0] as Message[];
    expect(seeded[0].id).toBe('m1');
    // is_bot is derived from role, not trusted from the payload.
    expect(seeded[0].is_bot).toBe(true);
  });

  it('keeps the failure reason the turn footer shows', () => {
    const params = makeParams({
      fetchedMessages: [makeMessage({ stream_status: 'failed', stream_error: 'Overloaded' })],
    });
    renderHook(() => useMessageInitialization(params));

    const seeded = (params.setMessages as ReturnType<typeof vi.fn>).mock.calls[0][0] as Message[];
    expect(seeded[0].stream_error).toBe('Overloaded');
  });

  it('starts the stream cursor at the highest last_seq', () => {
    const params = makeParams({
      fetchedMessages: [
        makeMessage({ id: 'a', last_seq: 3 }),
        makeMessage({ id: 'b', last_seq: 8 }),
      ],
    });
    renderHook(() => useMessageInitialization(params));
    expect(streamCursor.get('c1')).toBe(8);
  });

  it('leaves the cursor of a live stream alone', () => {
    streamCursor.set('c1', 4);
    useStreamStore.getState().addStream({
      id: 's1',
      chatId: 'c1',
      messageId: 'a',
      startTime: 0,
      isActive: true,
    });
    // The server's copy got ahead of a stalled feed.
    const params = makeParams({ fetchedMessages: [makeMessage({ id: 'a', last_seq: 9 })] });
    renderHook(() => useMessageInitialization(params));
    expect(streamCursor.get('c1')).toBe(4);
  });

  it('does not touch state while messages are still loading', () => {
    const params = makeParams({ fetchedMessages: [makeMessage()], isLoading: true });
    renderHook(() => useMessageInitialization(params));
    expect(params.setMessages).not.toHaveBeenCalled();
    expect(streamCursor.get('c1')).toBe(0);
  });

  it('does not re-seed after an abort', () => {
    const params = makeParams({ fetchedMessages: [makeMessage()], wasAborted: true });
    renderHook(() => useMessageInitialization(params));
    expect(params.setMessages).not.toHaveBeenCalled();
  });

  it('injects a synthetic user message for the initial-prompt flow', () => {
    const params = makeParams({
      fetchedMessages: [],
      initialPromptFromRoute: 'draft an email',
      initialPromptSent: false,
    });
    renderHook(() => useMessageInitialization(params));

    const seeded = (params.setMessages as ReturnType<typeof vi.fn>).mock.calls[0][0] as Message[];
    expect(seeded).toHaveLength(1);
    expect(seeded[0].role).toBe('user');
    expect(seeded[0].content_text).toBe('draft an email');
    expect(params.setInitialPrompt).toHaveBeenCalledWith('draft an email');
  });

  it('skips the initial-prompt injection until a model is selected', () => {
    const params = makeParams({
      fetchedMessages: [],
      initialPromptFromRoute: 'draft an email',
      selectedModelId: null,
    });
    renderHook(() => useMessageInitialization(params));
    expect(params.setMessages).not.toHaveBeenCalled();
    expect(params.setInitialPrompt).not.toHaveBeenCalled();
  });

  it('does not re-inject once the initial prompt was already sent', () => {
    const params = makeParams({
      fetchedMessages: [],
      initialPromptFromRoute: 'draft an email',
      initialPromptSent: true,
    });
    renderHook(() => useMessageInitialization(params));
    expect(params.setMessages).not.toHaveBeenCalled();
  });

  it('stops reprocessing the same chat while a stream is live', () => {
    const params = makeParams({ fetchedMessages: [makeMessage()] });
    const { rerender } = renderHook((p) => useMessageInitialization(p), { initialProps: params });
    expect(params.setMessages).toHaveBeenCalledTimes(1);

    // Same chat, now streaming with a changed payload — must not clobber live state.
    const streamingParams = makeParams({
      fetchedMessages: [makeMessage({ id: 'm2' })],
      isStreaming: true,
      setMessages: params.setMessages,
    });
    rerender(streamingParams);
    expect(params.setMessages).toHaveBeenCalledTimes(1);
  });
});
