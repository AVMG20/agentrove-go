// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { queryKeys } from '@/hooks/queries/queryKeys';
import { artifactService } from '@/services/artifactService';
import type { ArtifactView } from '@/types/artifact.types';
import { ArtifactPage } from './ArtifactPage';

vi.mock('@/services/artifactService', () => ({
  artifactService: {
    getArtifactView: vi.fn(),
    getContentUrl: (view: ArtifactView) => `about:blank#v${view.version}`,
    getShareUrl: () => '',
  },
}));

const view = (version: number): ArtifactView => ({
  id: 'a1',
  chat_id: null,
  title: 'Page',
  is_public: true,
  version,
  pinned_at: null,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  is_owner: false,
  content_path: '/content',
});

function open(client = new QueryClient()) {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/artifacts/a1']}>
        <Routes>
          <Route path="/artifacts/:artifactId" element={<ArtifactPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

const serve = (version: number) =>
  vi.mocked(artifactService.getArtifactView).mockResolvedValue(view(version));

afterEach(cleanup);

it('offers a new version instead of reloading the page', async () => {
  serve(1);
  const client = open();
  const frame = await screen.findByTitle('Page');
  expect(screen.queryByText('New version available')).toBeNull();

  serve(2);
  await act(() => client.refetchQueries({ queryKey: queryKeys.artifactView('a1') }));
  expect(await screen.findByText('New version available')).toBeTruthy();
  expect(screen.getByTitle('Page')).toBe(frame);
  expect(frame.getAttribute('src')).toBe('about:blank#v1');

  fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
  await waitFor(() => expect(screen.getByTitle('Page').getAttribute('src')).toBe('about:blank#v2'));
  expect(screen.queryByText('New version available')).toBeNull();
});

it("doesn't announce the version it opens with as new", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 300_000 } } });
  client.setQueryData(queryKeys.artifactView('a1'), view(1));
  serve(2);
  open(client);

  expect((await screen.findByTitle('Page')).getAttribute('src')).toBe('about:blank#v2');
  expect(screen.queryByText('New version available')).toBeNull();
});
