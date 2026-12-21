// @vitest-environment happy-dom

import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MarkDown } from './MarkDown';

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

const { getBlob } = vi.hoisted(() => ({ getBlob: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiClient: { getBlob } }));

describe('MarkDown export links', () => {
  afterEach(cleanup);

  it('downloads an export through the API client instead of navigating', async () => {
    getBlob.mockResolvedValue(new Blob(['# t']));
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const { getByText } = render(
      <MarkDown content="[t.md](/api/v1/chat/chats/c1/exports/20261221-101500.md)" />,
    );
    fireEvent.click(getByText('t.md'));
    await waitFor(() =>
      expect(getBlob).toHaveBeenCalledWith('/chat/chats/c1/exports/20261221-101500.md'),
    );
  });
});
