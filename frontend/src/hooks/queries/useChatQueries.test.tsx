// @vitest-environment happy-dom

import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider, type InfiniteData } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaginatedChats, PaginatedMessages } from '@/types/api.types';
import type { Chat, Message } from '@/types/chat.types';
import { queryKeys } from './queryKeys';
import {
  refreshMessages,
  useSettleChatMutation,
  useInfiniteMessagesQuery,
  usePinChatMutation,
} from './useChatQueries';

const { setChatSettled, pinChat, getMessages } = vi.hoisted(() => ({
  getMessages: vi.fn(),
  setChatSettled: vi.fn<(chatId: string, settled: boolean) => Promise<Chat>>(),
  pinChat: vi.fn<(chatId: string) => Promise<Chat>>(),
}));
vi.mock('@/services/chatService', () => ({
  chatService: { setChatSettled, pinChat, unpinChat: vi.fn(), getMessages },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const HOUR = 60 * 60 * 1000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();

function chat(id: string, overrides: Partial<Chat> = {}): Chat {
  return {
    id,
    user_id: 'u1',
    title: id,
    workspace_id: 'ws1',
    sandbox_id: 's1',
    no_project: false,
    created_at: ago(100),
    updated_at: ago(1),
    pinned_at: null,
    settled_at: null,
    worktree_cwd: null,
    session_agent_kind: null,
    unread: false,
    last_model_id: null,
    last_thinking_mode: null,
    last_persona_name: null,
    profile_id: 'p1',
    provider: 'claude',
    ...overrides,
  };
}

function pages(items: Chat[]): InfiniteData<PaginatedChats> {
  return {
    pages: [{ items, page: 1, per_page: 25, total: items.length, pages: 1 }],
    pageParams: [1],
  };
}

const PINNED = [queryKeys.chats, 'infinite', 25, 'all', true];
const RECENTS = [queryKeys.chats, 'infinite', 25, 'all', false];
const WS1 = [queryKeys.chats, 'infinite', 25, 'ws1', false];
const WS2 = [queryKeys.chats, 'infinite', 25, 'ws2', false];

const ids = (client: QueryClient, key: unknown[]) =>
  client
    .getQueryData<InfiniteData<PaginatedChats>>(key)
    ?.pages.flatMap((page) => page.items.map((item) => item.id));

function setup() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const pinned = chat('pinned', { pinned_at: ago(5), updated_at: ago(5) });
  const c1 = chat('c1', { updated_at: ago(1) });
  const c2 = chat('c2', { updated_at: ago(2) });
  const c3 = chat('c3', { workspace_id: 'ws2', updated_at: ago(3) });
  client.setQueryData(PINNED, pages([pinned]));
  client.setQueryData(RECENTS, pages([c1, c2, c3]));
  client.setQueryData(WS1, pages([c1, c2]));
  client.setQueryData(WS2, pages([c3]));
  client.setQueryData(queryKeys.chat('c1'), c1);
  client.setQueryData(queryKeys.chatsRecent, pages([c1, c2, c3]).pages[0]);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const settle = renderHook(() => useSettleChatMutation(), { wrapper }).result;
  const pin = renderHook(() => usePinChatMutation(), { wrapper }).result;
  return { client, settle, pin, c1 };
}

const flush = () => act(async () => {});

beforeEach(() => {
  setChatSettled.mockReset();
  pinChat.mockReset();
});
afterEach(cleanup);

describe('useSettleChatMutation', () => {
  const settledAt = (client: QueryClient, id: string) =>
    client
      .getQueryData<InfiniteData<PaginatedChats>>(RECENTS)
      ?.pages[0].items.find((item) => item.id === id)?.settled_at;

  it('settles in place before the request resolves', async () => {
    const { client, settle, c1 } = setup();
    const request = deferred<Chat>();
    setChatSettled.mockReturnValue(request.promise);

    let done: Promise<Chat> | undefined;
    act(() => {
      done = settle.current.mutateAsync({ chatId: 'c2', settled: true });
    });
    await flush();

    // No activity: it keeps its place by age.
    expect(ids(client, RECENTS)).toEqual(['c1', 'c2', 'c3']);
    expect(settledAt(client, 'c2')).toBeTruthy();
    expect(client.getQueryState(RECENTS)?.isInvalidated).toBe(false);

    request.resolve({ ...c1, id: 'c2', settled_at: new Date().toISOString() });
    await act(async () => {
      await done;
    });
    expect(client.getQueryState(RECENTS)?.isInvalidated).toBe(true);
  });

  it('puts everything back when it fails', async () => {
    const { client, settle } = setup();
    const before = client.getQueryData(RECENTS);
    setChatSettled.mockRejectedValue(new Error('nope'));

    let error: unknown;
    await act(async () => {
      error = await settle.current
        .mutateAsync({ chatId: 'c1', settled: true })
        .catch((e: unknown) => e);
    });
    expect(error).toBeInstanceOf(Error);
    expect(client.getQueryData(RECENTS)).toEqual(before);
  });

  it('brings a thread back to the top, after the settling it undoes', async () => {
    const { client, settle, c1 } = setup();
    const settling = deferred<Chat>();
    const restoring = deferred<Chat>();
    setChatSettled.mockReturnValueOnce(settling.promise).mockReturnValueOnce(restoring.promise);

    let first: Promise<Chat> | undefined;
    let second: Promise<Chat> | undefined;
    act(() => {
      first = settle.current.mutateAsync({ chatId: 'c3', settled: true });
    });
    await flush();
    act(() => {
      second = settle.current.mutateAsync({ chatId: 'c3', settled: false });
    });
    await flush();
    expect(ids(client, RECENTS)).toEqual(['c3', 'c1', 'c2']);
    expect(setChatSettled).toHaveBeenCalledTimes(1);

    // The first response is stale by now: it must not settle the chat again.
    settling.resolve({ ...c1, id: 'c3', settled_at: new Date().toISOString() });
    await act(async () => {
      await first;
    });
    expect(settledAt(client, 'c3')).toBeNull();

    restoring.resolve({ ...c1, id: 'c3', settled_at: null });
    await act(async () => {
      await second;
    });
    expect(setChatSettled).toHaveBeenLastCalledWith('c3', false);
  });
});

describe('usePinChatMutation', () => {
  it('moves the chat to the pinned list at once', async () => {
    const { client, pin } = setup();
    pinChat.mockReturnValue(new Promise(() => {}));

    act(() => {
      void pin.current.mutateAsync({ chatId: 'c2', pinned: true });
    });
    await flush();

    expect(ids(client, PINNED)).toEqual(['c2', 'pinned']);
    expect(ids(client, RECENTS)).toEqual(['c1', 'c3']);
    expect(ids(client, WS1)).toEqual(['c1']);
  });
});

describe('refreshMessages', () => {
  const LIMIT = 20;
  let history: string[]; // newest first
  let queryClient: QueryClient;

  // The server's cursor pagination over `history`.
  const serve = (_chatId: string, { cursor }: { cursor?: string } = {}) => {
    const start = cursor ? history.indexOf(cursor) + 1 : 0;
    const items = history.slice(start, start + LIMIT).map((id) => ({ id }) as Message);
    const more = start + LIMIT < history.length;
    return Promise.resolve({
      items,
      has_more: more,
      next_cursor: more ? items[items.length - 1].id : null,
    } as PaginatedMessages);
  };
  const cached = () =>
    queryClient
      .getQueryData<InfiniteData<PaginatedMessages>>(queryKeys.messages('c1'))
      ?.pages.flatMap((page) => page.items.map((message) => message.id));

  async function openChat(pageCount: number) {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const hook = renderHook(() => useInfiniteMessagesQuery('c1'), { wrapper });
    await act(async () => {
      await vi.waitFor(() => expect(hook.result.current.data).toBeDefined());
    });
    for (let i = 1; i < pageCount; i++) {
      await act(async () => void (await hook.result.current.fetchNextPage()));
    }
    getMessages.mockClear();
    return hook;
  }

  beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    history = Array.from({ length: 100 }, (_, i) => `m${100 - i}`);
    getMessages.mockImplementation(serve);
  });
  afterEach(cleanup);

  it('fetches only the newest page, without losing messages between pages', async () => {
    const hook = await openChat(4);
    history = ['a51', 'u51', ...history];
    await act(() => refreshMessages(queryClient, 'c1'));
    expect(getMessages).toHaveBeenCalledTimes(1);
    expect(cached()).toEqual(history.slice(0, 82));

    await act(async () => void (await hook.result.current.fetchNextPage()));
    expect(cached()).toEqual(history);
  });

  it('reloads everything when the newest page no longer overlaps', async () => {
    await openChat(2);
    history = [...Array.from({ length: 30 }, (_, i) => `n${30 - i}`), ...history];
    await act(() => refreshMessages(queryClient, 'c1'));
    expect(cached()).toEqual(history.slice(0, 40));
  });

  it('replaces the client’s own copies of sent messages', async () => {
    await openChat(2);
    queryClient.setQueryData<InfiniteData<PaginatedMessages>>(queryKeys.messages('c1'), (old) => ({
      ...old!,
      pages: old!.pages.map((page, i) =>
        i === 0 ? { ...page, items: [{ id: 'local' } as Message, ...page.items] } : page,
      ),
    }));
    history = ['a51', 'u51', ...history];
    await act(() => refreshMessages(queryClient, 'c1'));
    expect(cached()).toEqual(history.slice(0, 42));
  });
});
