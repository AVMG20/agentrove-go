// @vitest-environment happy-dom

import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Chat } from '@/types/chat.types';
import { useStreamStore } from '@/store/streamStore';
import type { TrackedSession } from './activeSessions';
import { ActiveThreads } from './ActiveThreads';
import type { ChatRowProps } from './SidebarChatRow';

const chat = (id: string, title: string): Chat => ({
  id,
  user_id: 'u',
  title,
  workspace_id: 'ws',
  sandbox_id: 's',
  no_project: false,
  created_at: '2026-11-04T00:00:00Z',
  updated_at: '2026-11-04T00:00:00Z',
  pinned_at: null,
  worktree_cwd: null,
  session_agent_kind: 'claude',
  unread: false,
  last_model_id: null,
  last_thinking_mode: null,
  last_persona_name: null,
  profile_id: '',
  provider: 'claude',
});

const chatsById = new Map([
  ['a', chat('a', 'Polynux split')],
  ['b', chat('b', 'SERP migration')],
]);
const badges = new Map([['ws', { name: 'nuxtpolymarket' }]]);
const none = new Set<string>();

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {children}
  </QueryClientProvider>
);

const rowProps = (over: Partial<ChatRowProps> = {}): ChatRowProps => ({
  selectedChatId: null,
  splitChatIds: [],
  dropdownChatId: null,
  streamingChatIdSet: none,
  blockedChatIdSet: none,
  completedChatIdSet: none,
  workspaceBadgeById: badges,
  onChatSelect: vi.fn(),
  canOpenChatInSplit: () => false,
  onDropdownClick: vi.fn(),
  onChatMenuAt: vi.fn(),
  onArchive: vi.fn(),
  onOpenWorkspaceMenu: vi.fn(),
  onWorkspaceMenuAt: vi.fn(),
  ...over,
});

const session = (chatId: string, over: Partial<TrackedSession> = {}): TrackedSession => ({
  chatId,
  startedAt: Date.now() - 65_000,
  endedAt: null,
  ...over,
});

const row = (title: string) => within(screen.getByText(title).closest('li')!);

afterEach(() => {
  cleanup();
  useStreamStore.setState({ lastToolTitleByChatId: new Map() });
});

describe('ActiveThreads', () => {
  it('says what each thread is doing, where and for how long', () => {
    useStreamStore.setState({ lastToolTitleByChatId: new Map([['a', 'Run the tests']]) });
    render(
      <ActiveThreads
        sessions={[session('a'), session('b')]}
        chatsById={chatsById}
        rowProps={rowProps({ streamingChatIdSet: new Set(['a', 'b']) })}
      />,
      { wrapper },
    );
    expect(row('Polynux split').getByText('Run the tests')).toBeTruthy();
    expect(row('Polynux split').getByText(/nuxtpolymarket/)).toBeTruthy();
    expect(row('Polynux split').getByText('1m 05s')).toBeTruthy();
    expect(row('SERP migration').getByText('Thinking')).toBeTruthy();
  });

  it('puts a thread that waits for an answer before its last activity', () => {
    useStreamStore.setState({ lastToolTitleByChatId: new Map([['a', 'Run the tests']]) });
    render(
      <ActiveThreads
        sessions={[session('a')]}
        chatsById={chatsById}
        rowProps={rowProps({
          streamingChatIdSet: new Set(['a']),
          blockedChatIdSet: new Set(['a']),
        })}
      />,
      { wrapper },
    );
    expect(row('Polynux split').getByText('Waiting for you')).toBeTruthy();
    expect(screen.queryByText('Run the tests')).toBeNull();
  });

  it('shows a finished thread as done with its time stopped, and opens it', () => {
    const onChatSelect = vi.fn();
    const now = Date.now();
    render(
      <ActiveThreads
        sessions={[session('a', { startedAt: now - 500_000, endedAt: now - 460_000 })]}
        chatsById={chatsById}
        rowProps={rowProps({ completedChatIdSet: new Set(['a']), onChatSelect })}
      />,
      { wrapper },
    );
    expect(row('Polynux split').getByText('Done')).toBeTruthy();
    expect(row('Polynux split').getByText('40s')).toBeTruthy();
    fireEvent.click(screen.getByText('Polynux split'));
    expect(onChatSelect).toHaveBeenCalledWith('a');
  });
});
