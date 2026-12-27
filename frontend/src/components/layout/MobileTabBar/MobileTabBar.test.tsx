// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useUIStore } from '@/store/uiStore';
import { MobileTabBar } from './MobileTabBar';

let browserAvailable: boolean | undefined = true;
vi.mock('@/hooks/queries/useSettingsQueries', () => ({
  useSettingsQuery: () => ({
    data: browserAvailable === undefined ? undefined : { browser_available: browserAvailable },
  }),
}));

afterEach(() => {
  cleanup();
  browserAvailable = true;
  vi.restoreAllMocks();
  act(() => useUIStore.setState({ view: 'agent' }));
});

const tab = (name: string) => screen.getByRole('button', { name });

describe('MobileTabBar', () => {
  it('marks the view on screen, the chat by default', () => {
    render(<MobileTabBar />);
    expect(tab('Chat').getAttribute('aria-current')).toBe('page');
    expect(tab('Changes').getAttribute('aria-current')).toBeNull();

    act(() => useUIStore.setState({ view: 'terminal' }));
    expect(tab('Terminal').getAttribute('aria-current')).toBe('page');
    expect(tab('Chat').getAttribute('aria-current')).toBeNull();
  });

  it('switches views, and a tap on the current one stays on it', () => {
    render(<MobileTabBar />);
    fireEvent.click(tab('Terminal'));
    fireEvent.click(tab('Terminal'));
    expect(useUIStore.getState().view).toBe('terminal');
    fireEvent.click(tab('Chat'));
    expect(useUIStore.getState().view).toBe('agent');
  });

  it('keeps Chat lit in a subagent, and leads back from it', () => {
    useUIStore.setState({ view: 'subagent' });
    render(<MobileTabBar />);
    expect(tab('Chat').getAttribute('aria-current')).toBe('page');
    fireEvent.click(tab('Chat'));
    expect(useUIStore.getState().view).toBe('agent');
  });

  it('leaves out the browser when the server runs no box browsers', () => {
    browserAvailable = false;
    render(<MobileTabBar />);
    expect(screen.queryByRole('button', { name: 'Browser' })).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(3);
  });
});
