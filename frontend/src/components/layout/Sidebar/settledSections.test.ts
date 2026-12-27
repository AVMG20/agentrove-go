import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Chat } from '@/types/chat.types';
import { settledSections } from './settledSections';

const NOW = new Date(2026, 6, 12, 12);

function chat(id: string, updatedAt: Date, over: Partial<Chat> = {}): Chat {
  return {
    id,
    user_id: 'user',
    title: id,
    workspace_id: 'workspace',
    sandbox_id: 'sandbox',
    no_project: false,
    created_at: updatedAt.toISOString(),
    updated_at: updatedAt.toISOString(),
    pinned_at: null,
    worktree_cwd: null,
    session_agent_kind: null,
    unread: false,
    last_model_id: null,
    last_thinking_mode: null,
    last_persona_name: null,
    profile_id: 'builtin',
    provider: 'claude',
    ...over,
  };
}

describe('settledSections', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => vi.useRealTimers());

  it('groups chats by local calendar day across the today and yesterday boundary', () => {
    const sections = settledSections([
      chat('today-late', new Date(2026, 6, 12, 23, 59)),
      chat('today-early', new Date(2026, 6, 12, 0, 1)),
      chat('yesterday', new Date(2026, 6, 11, 23, 59)),
    ]);

    expect(sections.map(({ label, chats }) => [label, chats.map(({ id }) => id)])).toEqual([
      ['Today', ['today-late', 'today-early']],
      ['Yesterday', ['yesterday']],
    ]);
  });

  it('buckets the past two weeks, then groups by month in recency order', () => {
    const priorYear = new Date(2025, 11, 31, 12);
    const sections = settledSections([
      chat('two-days', new Date(2026, 6, 10, 18)),
      chat('six-days', new Date(2026, 6, 6, 9)),
      chat('seven-days', new Date(2026, 6, 5, 12)),
      chat('thirteen-days', new Date(2026, 5, 29, 12)),
      chat('june', new Date(2026, 5, 28, 12)),
      chat('june-older', new Date(2026, 5, 2, 12)),
      chat('prior-year', priorYear),
    ]);

    expect(sections.map(({ label, chats }) => [label, chats.map(({ id }) => id)])).toEqual([
      ['This week', ['two-days', 'six-days']],
      ['Last week', ['seven-days', 'thirteen-days']],
      [
        new Intl.DateTimeFormat(undefined, { month: 'long' }).format(new Date(2026, 5, 1)),
        ['june', 'june-older'],
      ],
      [
        new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(priorYear),
        ['prior-year'],
      ],
    ]);
  });
});
