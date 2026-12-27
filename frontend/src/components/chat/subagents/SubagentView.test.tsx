// @vitest-environment happy-dom

import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatProvider } from '@/contexts/ChatContext';
import { useUIStore } from '@/store/uiStore';
import type { Subagent, SubagentSteps } from '@/types/chat.types';
import { SubagentView } from './SubagentView';

const h = vi.hoisted(() => ({
  list: [] as Subagent[],
  detail: undefined as Subagent | undefined,
  steps: undefined as SubagentSteps | undefined,
}));
vi.mock('@/hooks/queries/useSubagentQueries', () => ({
  useChatSubagentsQuery: () => ({ data: h.list }),
  useSubagentQuery: () => ({ data: h.detail, isError: false }),
  useSubagentStepsQuery: () => ({ data: h.steps, isPending: false }),
}));
vi.mock('@/hooks/queries/useModelQueries', () => ({ useModelMap: () => new Map() }));
vi.mock('@/hooks/queries/useChatQueries', () => ({
  useMessageRenderQuery: () => ({ data: undefined }),
}));
vi.mock('@/hooks/useCheckpointRestore', () => ({ useCheckpointRestore: () => ({}) }));
vi.mock('@/components/chat/message-bubble/MessageActions', () => ({
  MessageActions: () => null,
}));
vi.mock('@/services/chatService', () => ({
  chatService: { stopBackgroundTask: () => new Promise<void>(() => {}) },
}));
vi.mock('@/components/ui/markdown/MarkDown', () => ({
  MarkDown: ({ content }: { content: string }) => <div>{content}</div>,
}));

const subagent = (over: Partial<Subagent> = {}): Subagent => ({
  id: 'a1',
  chat_id: 'c1',
  description: 'Build compose editor fixes',
  subagent_type: 'general-purpose',
  background: true,
  status: 'completed',
  tool_count: 1,
  last_activity: '',
  started_at: 1_800_000_000 - 90,
  finished_at: 1_800_000_000,
  ...over,
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <ChatProvider chatId="c1" fileStructure={[]}>
    {children}
  </ChatProvider>
);
const renderView = () => render(<SubagentView chatId="c1" isVisible />, { wrapper });

beforeEach(() => {
  useUIStore.setState({ view: 'subagent', viewChatId: 'c1', subagentByChat: { c1: 'a1' } });
  h.list = [subagent({ result: 'All four…' })];
  h.detail = subagent({
    prompt: 'Fix drag and drop in the compose window.',
    result: 'All four fixed, with tests',
    activity: [
      { kind: 'text', text: 'Looking at the drop handler', at: 1 },
      { kind: 'tool', id: 't1', name: 'Bash', title: 'Run the tests', at: 2 },
      { kind: 'text', text: 'All four fixed, with tests', at: 3 },
    ],
  });
  h.steps = {
    rev: 1,
    more: false,
    steps: [
      {
        id: 't1',
        parent_id: null,
        name: 'Bash',
        title: 'Run the tests',
        status: 'completed',
        input: { command: 'bun run test', description: 'Run the tests' },
        result: '1054 passed',
      },
    ],
  };
});

afterEach(cleanup);

describe('SubagentView', () => {
  it('reads like a thread: the prompt, the work unfolded with its details, the answer', async () => {
    renderView();
    expect(screen.getByText('Build compose editor fixes')).toBeTruthy();
    expect(screen.getByText('Fix drag and drop in the compose window.')).toBeTruthy();
    expect(screen.getByText('Looking at the drop handler')).toBeTruthy();
    // The whole answer, not the start of it the list has.
    expect(screen.getByText('All four fixed, with tests')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: /Run the tests/ }));
    expect(screen.getByText('1054 passed')).toBeTruthy();
    expect(screen.getByText('bun run test')).toBeTruthy();
  });

  it('leads back to the chat', () => {
    renderView();
    fireEvent.click(screen.getByRole('button', { name: 'Back to chat' }));
    expect(useUIStore.getState().view).toBe('agent');
  });

  it("doesn't carry a pending stop over to the next subagent", () => {
    const running = { status: 'running', finished_at: null } as const;
    h.list = [
      subagent({ ...running, task_id: 'task1' }),
      subagent({ ...running, id: 'a2', task_id: 'task2' }),
    ];
    renderView();
    const stop = () => screen.getByLabelText('Stop subagent') as HTMLButtonElement;
    fireEvent.click(stop());
    expect(stop().disabled).toBe(true);
    act(() => useUIStore.getState().toggleSubagent('c1', 'a2'));
    expect(stop().disabled).toBe(false);
  });
});
