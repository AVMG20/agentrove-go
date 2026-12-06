// @vitest-environment happy-dom

import type { ReactNode } from 'react';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useModelStore } from '@/store/modelStore';
import type { Model } from '@/types/chat.types';
import { useModelSelection } from './useModelQueries';

const getModels = vi.fn<() => Promise<Model[]>>();
vi.mock('@/services/modelService', () => ({
  modelService: { getModels: () => getModels() },
}));

const model = (model_id: string, over: Partial<Model> = {}): Model => ({
  name: model_id,
  agent_kind: 'claude',
  context_window: null,
  thinking_modes: [],
  model_id,
  ...over,
});

const CATALOGUE = [
  model('claude-fable-5-2'),
  model('claude-sonnet-5-5'),
  model('claude-opus-5-5'),
  model('claude-haiku-5'),
  model('claude-sonnet-4-old', { legacy: true }),
];

function selectFor(initialModelId?: string | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useModelSelection({ chatId: 'c1', initialModelId }), { wrapper });
}

describe('useModelSelection default model', () => {
  beforeEach(() => {
    useModelStore.setState({ modelByChat: {} });
    getModels.mockReset();
    getModels.mockResolvedValue(CATALOGUE);
  });

  afterEach(() => {
    cleanup();
  });

  it('starts a chat with no stored model on Opus 5.5 even when it is not listed first', async () => {
    selectFor();
    await waitFor(() => expect(useModelStore.getState().modelByChat.c1).toBe('claude-opus-5-5'));
  });

  it('falls back to the first non-legacy model when Opus 5.5 is not listed', async () => {
    getModels.mockResolvedValue([model('claude-opus-5'), model('claude-haiku-5')]);
    selectFor();
    await waitFor(() => expect(useModelStore.getState().modelByChat.c1).toBe('claude-opus-5'));
  });

  it('keeps the first model of a non-Claude provider even when it lists Opus 5.5', async () => {
    getModels.mockResolvedValue([
      model('gemini-3.8-flash-high', { agent_kind: 'antigravity' }),
      model('claude-opus-5-5', { agent_kind: 'antigravity' }),
    ]);
    selectFor();
    await waitFor(() =>
      expect(useModelStore.getState().modelByChat.c1).toBe('gemini-3.8-flash-high'),
    );
  });

  it('prefers the initial model over the default when it is valid', async () => {
    selectFor('claude-haiku-5');
    await waitFor(() => expect(useModelStore.getState().modelByChat.c1).toBe('claude-haiku-5'));
  });
});
