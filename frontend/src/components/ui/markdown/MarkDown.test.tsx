// @vitest-environment happy-dom

import type { ComponentProps } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatContext } from '@/contexts/ChatContextDefinition';
import { sandboxService } from '@/services/sandboxService';
import { useLightboxStore } from '@/store/lightboxStore';

import { MarkDown } from './MarkDown';

vi.mock('@/services/sandboxService', () => ({ sandboxService: { getFileContent: vi.fn() } }));

describe('MarkDown math', () => {
  afterEach(cleanup);

  it('renders plain text without loading KaTeX', () => {
    const { container } = render(<MarkDown content="costs $5 and $10" />);
    expect(container.textContent).toContain('costs $5 and $10');
    expect(container.querySelector('.katex')).toBeNull();
  });

  it('lazy-loads KaTeX and renders display math once it arrives', async () => {
    const { container } = render(<MarkDown content={'$$x^2$$'} />);
    await waitFor(() => expect(container.querySelector('.katex')).not.toBeNull());
  });
});

describe('MarkDown box images', () => {
  const getFileContent = vi.mocked(sandboxService.getFileContent);
  const chat = {
    sandboxId: 'box',
    worktreeCwd: undefined,
    fileStructure: [],
  } as unknown as NonNullable<ComponentProps<typeof ChatContext>['value']>;
  const show = (content: string, value = chat) =>
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ChatContext value={value}>
          <MarkDown content={content} />
        </ChatContext>
      </QueryClientProvider>,
    );
  const found = () =>
    getFileContent.mockImplementation((_, path) =>
      Promise.resolve({ path, content: 'QQ==', type: 'file', is_binary: true, version: '1' }),
    );

  afterEach(() => {
    cleanup();
    getFileContent.mockReset();
    useLightboxStore.getState().close();
  });

  it.each(['/tmp/a.png', '`/tmp/a.png`', '![](/tmp/a.png)', '[shot](file:///tmp/a.png)'])(
    'shows the image for %s and opens it in the lightbox',
    async (content) => {
      found();
      const { container } = show(content);
      const image = await screen.findByAltText('a.png');
      expect(getFileContent).toHaveBeenCalledWith('box', '/tmp/a.png');
      expect(container.textContent).not.toContain('/tmp/a.png');
      fireEvent.click(image);
      expect(useLightboxStore.getState().index).toBe(0);
    },
  );

  it('keeps a sentence and shows the images it names below it, once each', async () => {
    found();
    const { container } = show(
      'Saved `/tmp/a.png` and /tmp/b.png.\n\n- again /tmp/a.png\n- new **/tmp/c.png**',
    );
    await screen.findByAltText('c.png');
    expect(screen.getAllByRole('img').map((img) => img.getAttribute('alt'))).toEqual([
      'a.png',
      'b.png',
      'c.png',
    ]);
    expect(container.querySelector('p')?.textContent).toBe('Saved /tmp/a.png and /tmp/b.png.');
    expect(container.querySelector('li:last-child img')).not.toBeNull();
  });

  it('leaves code blocks alone', () => {
    show('```\ncp /tmp/a.png .\n```');
    expect(getFileContent).not.toHaveBeenCalled();
  });

  it('reads relative paths from the chat worktree', async () => {
    found();
    show('![](docs/a.png)', { ...chat, worktreeCwd: '.worktrees/x' });
    await screen.findByAltText('a.png');
    expect(getFileContent).toHaveBeenCalledWith('box', '.worktrees/x/docs/a.png');
  });

  it('shows the path when the file is gone', async () => {
    getFileContent.mockRejectedValue(new Error('gone'));
    const { container } = show('/tmp/a.png');
    await waitFor(() => expect(getFileContent).toHaveBeenCalled());
    expect(container.textContent).toBe('/tmp/a.png');
    expect(screen.queryByRole('img')).toBeNull();
  });
});
