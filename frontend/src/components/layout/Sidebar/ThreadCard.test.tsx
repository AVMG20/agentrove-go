// @vitest-environment happy-dom

import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useStreamStore } from '@/store/streamStore';
import type { Chat } from '@/types/chat.types';
import type { ChatRowProps } from './SidebarChatRow';
import { ThreadCard } from './ThreadCard';

vi.mock('@/hooks/queries/useModelQueries', () => ({ useModelMap: () => new Map() }));

const chat = {
  id: 'a',
  title: 'Polynux split',
  workspace_id: 'ws',
  updated_at: new Date(Date.now() - 5 * 60_000).toISOString(),
  pinned_at: null,
  session_agent_kind: 'claude',
  last_model_id: null,
  provider: 'claude',
  unread: false,
} as Chat;

const none = new Set<string>();
const rowProps = (over: Partial<ChatRowProps> = {}): ChatRowProps => ({
  selectedChatId: null,
  dropdownChatId: null,
  streamingChatIdSet: none,
  blockedChatIdSet: none,
  completedChatIdSet: none,
  workspaceBadgeById: new Map([['ws', { name: 'nuxt-polymarket' }]]),
  onChatSelect: vi.fn(),
  onDropdownClick: vi.fn(),
  onChatMenuAt: vi.fn(),
  onSettle: vi.fn(),
  ...over,
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {children}
  </QueryClientProvider>
);

afterEach(() => {
  cleanup();
  useStreamStore.setState({ lastToolTitleByChatId: new Map() });
});

describe('ThreadCard', () => {
  it('says what a working thread is doing and for how long', () => {
    useStreamStore.setState({ lastToolTitleByChatId: new Map([['a', 'Run the tests']]) });
    render(<ThreadCard chat={chat} rowProps={rowProps()} startedAt={Date.now() - 65_000} />, {
      wrapper,
    });
    expect(screen.getByText('nuxt-polymarket')).toBeTruthy();
    expect(screen.getByText('NP')).toBeTruthy();
    expect(screen.getByText('Run the tests')).toBeTruthy();
    expect(screen.getByText('1m 05s')).toBeTruthy();
    // It can't be settled while an agent is at it.
    expect(screen.queryByLabelText('Settle thread')).toBeNull();
  });

  it('puts waiting for an answer before the running clock', () => {
    const props = rowProps({ blockedChatIdSet: new Set(['a']) });
    render(<ThreadCard chat={chat} rowProps={props} startedAt={Date.now()} />, { wrapper });
    expect(screen.getByText('Needs you')).toBeTruthy();
    expect(screen.queryByText('0s')).toBeNull();
  });

  it('shows a finished thread as done, opens it and settles it', () => {
    const props = rowProps({ completedChatIdSet: new Set(['a']) });
    render(<ThreadCard chat={chat} rowProps={props} />, { wrapper });
    expect(screen.getByText('Done 5m')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Settle thread'));
    expect(props.onSettle).toHaveBeenCalledWith(chat, true);
    expect(props.onChatSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Polynux split'));
    expect(props.onChatSelect).toHaveBeenCalledWith('a');
  });

  it('keeps a pinned thread from being settled, with its options a tap or right-click away', () => {
    const pinned = { ...chat, pinned_at: chat.updated_at } as Chat;
    const props = rowProps();
    render(<ThreadCard chat={pinned} rowProps={props} />, { wrapper });
    expect(screen.queryByLabelText('Settle thread')).toBeNull();
    fireEvent.click(screen.getByLabelText('Thread options'));
    expect(props.onDropdownClick).toHaveBeenCalledWith(expect.anything(), pinned);
    fireEvent.contextMenu(screen.getByText('Polynux split'), { clientX: 10, clientY: 20 });
    expect(props.onChatMenuAt).toHaveBeenCalledWith({ x: 10, y: 20 }, pinned);
    expect(props.onChatSelect).not.toHaveBeenCalled();
  });
});
