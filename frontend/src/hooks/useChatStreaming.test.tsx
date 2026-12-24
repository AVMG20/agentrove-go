// @vitest-environment happy-dom

import type { ReactNode } from 'react';
import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatProvider } from '@/contexts/ChatContext';
import { useChatData } from '@/hooks/useChatData';
import { useChatStreaming } from '@/hooks/useChatStreaming';
import { useMessageInitialization } from '@/hooks/useMessageInitialization';
import { clearAllStreamState } from '@/hooks/stream/streamRegistry';
import { queryKeys } from '@/hooks/queries/queryKeys';
import { useStreamStore } from '@/store/streamStore';
import type { PaginatedMessages } from '@/types/api.types';
import type { Chat, Message } from '@/types/chat.types';
import type { StreamEnvelope } from '@/types/stream.types';

const { active } = vi.hoisted(() => ({ active: new Map<string, string>() }));

vi.mock('@/services/streamConnection', () => ({
  streamConnection: { configure: vi.fn(), requestReplay: vi.fn() },
}));
vi.mock('@/services/chatService', () => ({
  chatService: {
    checkChatStatus: (chatId: string) =>
      Promise.resolve({
        has_active_task: active.has(chatId),
        message_id: active.get(chatId),
        stream_id: 's',
        last_seq: 0,
      }),
    getMessages: () => new Promise(() => {}),
    getChat: () => new Promise(() => {}),
    markChatViewed: () => Promise.resolve(),
  },
}));
vi.mock('@/services/modelService', () => ({
  modelService: { getModels: () => Promise.resolve([]) },
}));

const message = (chatId: string, id: string, role: 'user' | 'assistant'): Message =>
  ({
    id,
    chat_id: chatId,
    role,
    content_text: '',
    content_render: { events: [] },
    last_seq: 0,
    active_stream_id: null,
    stream_status: role === 'user' ? 'completed' : 'in_progress',
    created_at: '2026-01-01T00:00:00Z',
    attachments: [],
    model_id: null,
  }) as unknown as Message;

const NO_FILES: File[] = [];
const noop = () => {};

let queryClient: QueryClient;
let shown: Message[] = [];
const renders = { page: 0, pane: 0 };

function Pane({ chatId, data }: { chatId: string; data: ReturnType<typeof useChatData> }) {
  renders.pane += 1;
  const { messages, setMessages, isLoading, isStreaming, wasAborted } = useChatStreaming({
    chatId,
    currentChat: data.currentChat,
    fetchedMessages: data.fetchedMessages,
    hasFetchedMessages: data.hasFetchedMessages,
    isInitialLoading: data.messagesQuery.isLoading,
    queryClient,
    selectedModelId: 'm',
    permissionMode: 'default',
    thinkingMode: 'medium',
    worktree: false,
    baseBranch: undefined,
  });
  useMessageInitialization({
    fetchedMessages: data.fetchedMessages,
    chatId,
    selectedModelId: 'm',
    initialPromptFromRoute: null,
    initialPromptSent: false,
    wasAborted,
    attachedFiles: NO_FILES,
    isLoading,
    isStreaming,
    setMessages,
    setInitialPrompt: noop,
  });
  shown = messages;
  return null;
}

// Like ChatPage: it reads the messages query and holds the whole workspace.
function Page({ chatId }: { chatId: string }) {
  renders.page += 1;
  return <Pane chatId={chatId} data={useChatData(chatId)} />;
}

const wrapper = ({ children }: { children: ReactNode }) => (
  <MemoryRouter>
    <QueryClientProvider client={queryClient}>
      <ChatProvider>{children}</ChatProvider>
    </QueryClientProvider>
  </MemoryRouter>
);

function send(chatId: string, seq: number, text: string) {
  const envelope: StreamEnvelope = {
    chatId,
    messageId: `${chatId}-a`,
    streamId: `${chatId}-s`,
    seq,
    kind: 'assistant_text',
    payload: { text },
  };
  useStreamStore.getState().getStreamByChat(chatId)?.callbacks?.onEnvelope?.(envelope);
}

const shownText = () => shown.find((m) => m.role === 'assistant')?.content_text;
const cachedText = (chatId: string) =>
  queryClient
    .getQueryData<{ pages: PaginatedMessages[] }>(queryKeys.messages(chatId))
    ?.pages[0].items.find((m) => m.role === 'assistant')?.content_text;
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('useChatStreaming', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    queryClient = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity, retry: false } },
    });
    active.clear();
    for (const chatId of ['c1', 'c2']) {
      active.set(chatId, `${chatId}-a`);
      queryClient.setQueryData(queryKeys.chat(chatId), { id: chatId } as Chat);
      queryClient.setQueryData(queryKeys.messages(chatId), {
        pages: [
          {
            items: [
              message(chatId, `${chatId}-a`, 'assistant'),
              message(chatId, `${chatId}-u`, 'user'),
            ],
            next_cursor: null,
            has_more: false,
          },
        ],
        pageParams: [undefined],
      });
    }
    useStreamStore.setState(useStreamStore.getInitialState(), true);
    clearAllStreamState();
  });
  afterEach(() => vi.useRealTimers());

  it('shows text as it streams without re-rendering the page every time', async () => {
    render(<Page chatId="c1" />, { wrapper });
    await advance(200);
    renders.page = 0;
    renders.pane = 0;
    for (let seq = 1; seq <= 500; seq++) {
      send('c1', seq, 'x');
      await advance(10);
    }
    await advance(50);
    expect(shownText()).toHaveLength(500);
    // 5 seconds: the pane follows at 20/s, the page once a second.
    expect(renders.page).toBeLessThanOrEqual(6);
    expect(renders.pane).toBeLessThanOrEqual(110);
  });

  it('leaves the whole text in the cache when the chat is left mid-turn', async () => {
    const { unmount } = render(<Page chatId="c1" />, { wrapper });
    await advance(200);
    send('c1', 1, 'half a sen');
    unmount();
    expect(cachedText('c1')).toBe('half a sen');
  });

  it('catches up with what arrived while another chat was open', async () => {
    const { rerender } = render(<Page chatId="c1" />, { wrapper });
    await advance(200);
    send('c1', 1, 'before, ');
    await advance(60);
    rerender(<Page chatId="c2" />);
    await advance(200);
    send('c1', 2, 'meanwhile');
    await advance(60);
    // Back within the cache interval, and the agent then goes quiet.
    rerender(<Page chatId="c1" />);
    await advance(60);
    expect(shownText()).toBe('before, meanwhile');
  });
});
