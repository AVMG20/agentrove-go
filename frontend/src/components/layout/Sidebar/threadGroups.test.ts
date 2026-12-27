import { describe, expect, it } from 'vitest';
import type { Chat } from '@/types/chat.types';
import { groupThreads, SETTLE_AFTER_MS } from './threadGroups';

const NOW = Date.parse('2026-12-27T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const HOUR = 60 * 60 * 1000;

const chat = (id: string, over: Partial<Chat> = {}) =>
  ({ id, updated_at: ago(HOUR), pinned_at: null, settled_at: null, ...over }) as Chat;

const group = (chats: Chat[], over: Partial<Parameters<typeof groupThreads>[1]> = {}) => {
  const none = new Set<string>();
  const groups = groupThreads(chats, {
    blocked: none,
    working: none,
    completed: none,
    now: NOW,
    ...over,
  });
  return {
    inbox: groups.inbox.map((c) => c.id),
    working: groups.working.map((c) => c.id),
    settled: groups.settled.map((c) => c.id),
  };
};

describe('groupThreads', () => {
  it('puts what waits for an answer first, even while its agent runs', () => {
    const groups = group(
      [chat('recent'), chat('asks', { updated_at: ago(5 * HOUR) }), chat('runs')],
      {
        blocked: new Set(['asks']),
        working: new Set(['asks', 'runs']),
      },
    );
    expect(groups).toEqual({ inbox: ['asks', 'recent'], working: ['runs'], settled: [] });
  });

  it('settles threads by hand or after three quiet days, but never pinned ones', () => {
    const old = ago(SETTLE_AFTER_MS + HOUR);
    const groups = group([
      chat('new'),
      chat('settled', { settled_at: ago(0) }),
      chat('old', { updated_at: old }),
      chat('pinned', { updated_at: old, settled_at: ago(0), pinned_at: old }),
    ]);
    expect(groups).toEqual({ inbox: ['pinned', 'new'], working: [], settled: ['settled', 'old'] });
  });

  it('brings a settled thread back while it works and when it finishes', () => {
    const chats = [chat('a', { settled_at: ago(0) })];
    expect(group(chats, { working: new Set(['a']) }).working).toEqual(['a']);
    expect(group(chats, { completed: new Set(['a']) }).inbox).toEqual(['a']);
  });
});
