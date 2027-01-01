// @vitest-environment jsdom

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { artifactService } from '@/services/artifactService';
import type { ArtifactView } from '@/types/artifact.types';
import { ArtifactFrame } from './ArtifactFrame';

vi.mock('@/services/artifactService', () => ({
  artifactService: {
    getContentUrl: () => 'about:blank',
    getState: vi.fn(),
    setState: vi.fn(),
    reportErrors: vi.fn(),
  },
}));

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

const view = (over: Partial<ArtifactView> = {}): ArtifactView => ({
  id: A,
  chat_id: null,
  title: 'Page',
  is_public: true,
  version: 1,
  pinned_at: null,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  is_owner: false,
  content_path: '/content',
  ...over,
});

const frameOf = (root: HTMLElement) => root.querySelector('iframe')!;

const send = (source: Window | null, data: unknown, origin = 'null') =>
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { source, origin, data }));
  });

const save = (root: HTMLElement, key: string, value: unknown) =>
  send(frameOf(root).contentWindow, { agentrove: 'state:set', key, value });

// What Kit.store gets back when the page loads.
async function load(root: HTMLElement) {
  const target = frameOf(root).contentWindow!;
  const post = vi.spyOn(target, 'postMessage').mockImplementation(() => {});
  send(target, { agentrove: 'state:load' });
  await vi.waitFor(() => expect(post).toHaveBeenCalled());
  const { state, persistent } = post.mock.calls[0][0] as {
    state: Record<string, unknown>;
    persistent: boolean;
  };
  post.mockRestore();
  return { state, persistent };
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(artifactService.getState).mockResolvedValue({ from: 'server' });
  vi.mocked(artifactService.setState).mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('ArtifactFrame for a visitor', () => {
  it('brings state back after a remount', async () => {
    const first = render(<ArtifactFrame view={view()} />);
    save(first.container, 'done', true);
    first.unmount();

    const second = render(<ArtifactFrame view={view()} />);
    expect(await load(second.container)).toEqual({ state: { done: true }, persistent: true });
    expect(artifactService.getState).not.toHaveBeenCalled();
    expect(artifactService.setState).not.toHaveBeenCalled();
  });

  it('keeps state when a new version reloads the page', async () => {
    const { container, rerender } = render(<ArtifactFrame view={view()} />);
    const before = frameOf(container);
    save(container, 'done', true);
    rerender(<ArtifactFrame view={view({ version: 2 })} />);

    expect(frameOf(container)).not.toBe(before);
    expect((await load(container)).state).toEqual({ done: true });
  });

  it("doesn't see another artifact's state, whatever the page sends", async () => {
    const a = render(<ArtifactFrame view={view()} />);
    save(a.container, 'secret', 1);
    a.unmount();

    const b = render(<ArtifactFrame view={view({ id: B })} />);
    send(frameOf(b.container).contentWindow, {
      agentrove: 'state:set',
      artifactId: A,
      id: A,
      key: 'k',
      value: 2,
    });
    expect((await load(b.container)).state).toEqual({ k: 2 });
    expect(localStorage.getItem(`artifact-state:${A}:k`)).toBeNull();
  });

  it('ignores messages from other windows and from real origins', () => {
    const { container } = render(<ArtifactFrame view={view()} />);
    const data = { agentrove: 'state:set', key: 'k', value: 1 };
    send(window, data);
    send(frameOf(container).contentWindow, data, 'https://evil.example');

    expect(localStorage.length).toBe(0);
  });

  it('reports state as not persistent when storage is blocked', async () => {
    const { container } = render(<ArtifactFrame view={view()} />);
    const blocked = () => {
      throw new DOMException('blocked', 'SecurityError');
    };
    vi.stubGlobal('localStorage', {
      get length() {
        return blocked();
      },
      getItem: blocked,
      setItem: blocked,
      removeItem: blocked,
    });
    save(container, 'k', 1);

    expect(await load(container)).toEqual({ state: {}, persistent: false });
  });
});

describe('ArtifactFrame for the owner', () => {
  it('loads and saves on the server only', async () => {
    localStorage.setItem(`artifact-state:${A}:local`, '1');
    const { container } = render(<ArtifactFrame view={view({ is_owner: true })} />);
    expect(await load(container)).toEqual({ state: { from: 'server' }, persistent: true });

    vi.useFakeTimers();
    save(container, 'k', 1);
    save(container, 'k', 2);
    expect(artifactService.setState).not.toHaveBeenCalled();
    vi.advanceTimersByTime(400);
    expect(vi.mocked(artifactService.setState).mock.calls).toEqual([[A, 'k', 2]]);
    expect(localStorage.getItem(`artifact-state:${A}:k`)).toBeNull();
  });

  it('reloads the page when the viewer stops being the owner', () => {
    const { container, rerender } = render(<ArtifactFrame view={view({ is_owner: true })} />);
    const before = frameOf(container);
    rerender(<ArtifactFrame view={view({ is_owner: false })} />);

    expect(frameOf(container)).not.toBe(before);
  });
});

it('keeps the page in an opaque origin', () => {
  const { container } = render(<ArtifactFrame view={view()} />);
  expect(frameOf(container).getAttribute('sandbox')).not.toContain('allow-same-origin');
});
