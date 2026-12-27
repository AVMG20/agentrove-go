// @vitest-environment happy-dom

import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useCommitAndPush } from './useCommitAndPush';

const h = vi.hoisted(() => ({ finish: () => {}, gitPush: vi.fn() }));
vi.mock('@/services/sandboxService', () => ({ sandboxService: { gitPush: h.gitPush } }));

afterEach(cleanup);

it('stays running after its button unmounts, and starts only once', async () => {
  h.gitPush.mockImplementation(
    () => new Promise((resolve) => (h.finish = () => resolve({ success: true }))),
  );
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const work = { uncommitted: false, unpushed: 1, hasRemote: true };
  const first = renderHook(() => useCommitAndPush('sb', undefined), { wrapper });
  act(() => first.result.current.run(work));
  first.unmount();

  const again = renderHook(() => useCommitAndPush('sb', undefined), { wrapper });
  const other = renderHook(() => useCommitAndPush('sb', '/worktree'), { wrapper });
  expect(again.result.current.isRunning).toBe(true);
  expect(other.result.current.isRunning).toBe(false);
  act(() => again.result.current.run(work));
  await waitFor(() => expect(h.gitPush).toHaveBeenCalledTimes(1));

  act(() => h.finish());
  await waitFor(() => expect(again.result.current.isRunning).toBe(false));
});
