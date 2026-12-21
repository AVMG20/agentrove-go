// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useUIStore } from '@/store/uiStore';
import { ChatTitle } from './ChatTitle';

const { mutateAsync, mobile } = vi.hoisted(() => ({
  mutateAsync: vi.fn(() => Promise.resolve()),
  mobile: { value: true },
}));

vi.mock('@/hooks/queries/useChatQueries', () => ({
  useChatQuery: (chatId: string | undefined) => ({
    data: chatId
      ? { id: chatId, title: '**Fix** the login bug', sandboxed: chatId === 'sb' }
      : undefined,
  }),
  useUpdateChatMutation: () => ({ mutateAsync }),
}));
vi.mock('@/hooks/useBlockedChatIds', () => ({ useBlockedChatIds: () => new Set(['c1']) }));
vi.mock('@/hooks/useWorkingChatIds', () => ({ useWorkingChatIds: () => new Set<string>() }));
vi.mock('@/hooks/useIsMobile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useIsMobile')>()),
  useIsMobile: () => mobile.value,
}));

afterEach(() => {
  cleanup();
  useUIStore.setState({ sessionSheetOpen: false });
  mutateAsync.mockClear();
  mobile.value = true;
});

describe('ChatTitle', () => {
  it('shows the thread title and status and opens the session sheet on phones', () => {
    render(
      <MemoryRouter initialEntries={['/chat/c1']}>
        <ChatTitle />
      </MemoryRouter>,
    );
    const button = screen.getByRole('button', { name: /Fix the login bug · Needs you/ });
    expect(button.textContent).toContain('Fix the login bug');
    fireEvent.click(button);
    expect(useUIStore.getState().sessionSheetOpen).toBe(true);
  });

  it('marks a sandboxed thread', () => {
    mobile.value = false;
    const { unmount } = render(
      <MemoryRouter initialEntries={['/chat/c1']}>
        <ChatTitle />
      </MemoryRouter>,
    );
    expect(screen.queryByText('Sandboxed')).toBeNull();
    unmount();
    render(
      <MemoryRouter initialEntries={['/chat/sb']}>
        <ChatTitle />
      </MemoryRouter>,
    );
    expect(screen.getByText('Sandboxed')).toBeTruthy();
  });

  it('renames in place on double click on desktop', () => {
    mobile.value = false;
    render(
      <MemoryRouter initialEntries={['/chat/c1']}>
        <ChatTitle />
      </MemoryRouter>,
    );
    fireEvent.doubleClick(screen.getByRole('heading'));
    const input = screen.getByLabelText('Thread title') as HTMLInputElement;
    expect(input.value).toBe('Fix the login bug');

    // Escape cancels without saving.
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByLabelText('Thread title')).toBeNull();
    expect(mutateAsync).not.toHaveBeenCalled();

    fireEvent.doubleClick(screen.getByRole('heading'));
    const again = screen.getByLabelText('Thread title');
    fireEvent.change(again, { target: { value: '  Login fix ' } });
    fireEvent.blur(again);
    expect(mutateAsync).toHaveBeenCalledWith({ chatId: 'c1', updateData: { title: 'Login fix' } });
  });
});
