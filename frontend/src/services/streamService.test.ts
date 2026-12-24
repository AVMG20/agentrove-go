// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StreamEnvelope } from '@/types/stream.types';

vi.mock('@/lib/api', () => ({
  apiClient: {
    getValidToken: () => Promise.resolve('token'),
    getBaseUrl: () => 'http://api.test',
  },
}));
vi.mock('@/utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));

class FakeEventSource {
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: FakeEventSource[] = [];

  readyState = FakeEventSource.OPEN;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, (event: unknown) => void>();

  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.set(type, listener);
  }
  close() {
    this.readyState = FakeEventSource.CLOSED;
  }
  send(seq: number, text: string) {
    const envelope: StreamEnvelope = {
      chatId: 'chat-1',
      messageId: 'msg-1',
      streamId: 'stream-1',
      seq,
      kind: 'assistant_text',
      payload: { text },
    };
    this.listeners.get('stream')?.({ data: JSON.stringify(envelope) });
  }
  cursors(): Record<string, number> {
    return JSON.parse(new URL(this.url).searchParams.get('cursors') ?? '{}');
  }
}

const latest = () => FakeEventSource.instances[FakeEventSource.instances.length - 1];

// A fresh module graph is a freshly loaded tab.
async function openTab() {
  vi.resetModules();
  const { streamService } = await import('@/services/streamService');
  const received: string[] = [];
  const onError = vi.fn();
  const replay = async (afterSeq: number) => {
    await streamService.replayStream({
      chatId: 'chat-1',
      messageId: 'msg-1',
      afterSeq,
      onEnvelope: (envelope) => received.push(String(envelope.payload.text)),
      onError,
    });
    await vi.advanceTimersByTimeAsync(0);
  };
  return { replay, received, onError };
}

describe('stream replay', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('delivers events again that follow the message it restarts from', async () => {
    const tab = await openTab();
    await tab.replay(0);
    for (let seq = 1; seq <= 5; seq++) latest().send(seq, `a${seq}`);

    // The connection is lost for good; the server's copy of the message, which
    // the chat now shows, is older than what had been streamed.
    for (let i = 0; i <= 5; i++) {
      latest().onerror?.();
      await vi.advanceTimersByTimeAsync(20_000);
    }
    expect(tab.onError).toHaveBeenCalledTimes(1);
    tab.received.length = 0;

    await tab.replay(2);
    expect(latest().cursors()).toEqual({ 'chat-1': 2 });
    for (let seq = 3; seq <= 6; seq++) latest().send(seq, `b${seq}`);
    expect(tab.received).toEqual(['b3', 'b4', 'b5', 'b6']);
  });

  it('drops events it already has', async () => {
    const tab = await openTab();
    await tab.replay(0);
    for (const seq of [1, 2, 2, 1, 3]) latest().send(seq, `a${seq}`);
    expect(tab.received).toEqual(['a1', 'a2', 'a3']);
  });

  it('resumes from its own position, not another tab’s', async () => {
    const behind = await openTab();
    await behind.replay(0);
    const source = latest();
    source.send(1, 'one');

    const ahead = await openTab();
    await ahead.replay(0);
    for (let seq = 1; seq <= 40; seq++) latest().send(seq, `x${seq}`);

    source.onerror?.();
    await vi.advanceTimersByTimeAsync(1_000);
    const reopened = FakeEventSource.instances.filter((s) => s.cursors()['chat-1'] > 0);
    expect(reopened.map((s) => s.cursors())).toEqual([{ 'chat-1': 1 }]);
  });
});
