import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Chat } from '@/types/chat.types';
import { buildRecentChatSections, moveFolder, sortByFolderOrder } from './sidebarGrouping';

const NOW = new Date(2026, 6, 12, 12);

function chat(id: string, updatedAt: Date, over: Partial<Chat> = {}): Chat {
  return {
    id,
    user_id: 'user',
    title: id,
    workspace_id: 'workspace',
    sandbox_id: 'sandbox',
    no_project: false,
    sandboxed: false,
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

function groupByDate(chats: Chat[]) {
  return buildRecentChatSections({
    groupBy: 'date',
    visibleRecentChats: chats,
    workspaceBadgeById: new Map(),
    blockedChatIdSet: new Set(),
    streamingChatIdSet: new Set(),
    completedChatIds: new Set(),
  });
}

describe('buildRecentChatSections date grouping', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => vi.useRealTimers());

  it('groups chats by local calendar day across the today and yesterday boundary', () => {
    const sections = groupByDate([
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
    const sections = groupByDate([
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

const DAY = new Date(2026, 6, 12, 12);

describe('buildRecentChatSections workspace grouping', () => {
  it('groups by workspace in most-recent order, resolving badge names', () => {
    const sections = buildRecentChatSections({
      groupBy: 'workspace',
      visibleRecentChats: [
        chat('a', DAY, { workspace_id: 'ws-1' }),
        chat('b', DAY, { workspace_id: 'ws-2' }),
        chat('c', DAY, { workspace_id: 'ws-1' }),
      ],
      workspaceBadgeById: new Map([
        ['ws-1', { name: 'Alpha' }],
        ['ws-2', { name: 'Beta' }],
      ]),
      blockedChatIdSet: new Set(),
      streamingChatIdSet: new Set(),
      completedChatIds: new Set(),
    });

    expect(sections.map(({ label, chats }) => [label, chats.map(({ id }) => id)])).toEqual([
      ['Alpha', ['a', 'c']],
      ['Beta', ['b']],
    ]);
  });

  it('falls back to "Unknown project" while the badge is unresolved', () => {
    const sections = buildRecentChatSections({
      groupBy: 'workspace',
      visibleRecentChats: [chat('a', DAY, { workspace_id: 'ws-x' })],
      workspaceBadgeById: new Map(),
      blockedChatIdSet: new Set(),
      streamingChatIdSet: new Set(),
      completedChatIds: new Set(),
    });
    expect(sections.map(({ label }) => label)).toEqual(['Unknown project']);
  });

  it('labels threads without a project "No project"', () => {
    const sections = buildRecentChatSections({
      groupBy: 'workspace',
      visibleRecentChats: [chat('a', DAY, { workspace_id: 'scratch', no_project: true })],
      workspaceBadgeById: new Map(),
      blockedChatIdSet: new Set(),
      streamingChatIdSet: new Set(),
      completedChatIds: new Set(),
    });
    expect(sections.map(({ label }) => label)).toEqual(['No project']);
  });

  it('puts every sandboxed thread in one "Sandboxed" folder', () => {
    const sections = buildRecentChatSections({
      groupBy: 'workspace',
      visibleRecentChats: [
        chat('s1', DAY, { workspace_id: 'box-1', sandboxed: true }),
        chat('a', DAY, { workspace_id: 'ws-a' }),
        chat('s2', DAY, { workspace_id: 'box-2', sandboxed: true }),
      ],
      workspaceBadgeById: new Map([['ws-a', { name: 'A' }]]),
      blockedChatIdSet: new Set(),
      streamingChatIdSet: new Set(),
      completedChatIds: new Set(),
    });
    expect(sections.map(({ label, chats }) => [label, chats.map(({ id }) => id)])).toEqual([
      ['Sandboxed', ['s1', 's2']],
      ['A', ['a']],
    ]);
  });

  it('follows the saved folder order, new folders first by recency, threads by recency', () => {
    const sections = buildRecentChatSections({
      groupBy: 'workspace',
      visibleRecentChats: [
        chat('a1', DAY, { workspace_id: 'ws-a' }),
        chat('new', DAY, { workspace_id: 'ws-new' }),
        chat('s', DAY, { workspace_id: 'scratch', no_project: true }),
        chat('b', DAY, { workspace_id: 'ws-b' }),
        chat('a2', DAY, { workspace_id: 'ws-a' }),
      ],
      workspaceBadgeById: new Map(),
      blockedChatIdSet: new Set(),
      streamingChatIdSet: new Set(),
      completedChatIds: new Set(),
      // ws-gone has no threads loaded; it only keeps its place.
      folderOrder: ['ws-b', 'ws-gone', 'scratch', 'ws-a'],
    });

    expect(sections.map(({ key, chats }) => [key, chats.map(({ id }) => id)])).toEqual([
      ['ws-new', ['new']],
      ['ws-b', ['b']],
      ['scratch', ['s']],
      ['ws-a', ['a1', 'a2']],
    ]);
  });
});

describe('sortByFolderOrder', () => {
  const key = (k: string) => k;

  it('keeps the incoming order without a saved order', () => {
    expect(sortByFolderOrder(['c', 'a', 'b'], key, null)).toEqual(['c', 'a', 'b']);
    expect(sortByFolderOrder(['c', 'a', 'b'], key, [])).toEqual(['c', 'a', 'b']);
  });

  it('puts unknown folders first in incoming order, then the saved order', () => {
    expect(sortByFolderOrder(['a', 'x', 'b', 'y', 'c'], key, ['c', 'a', 'b'])).toEqual([
      'x',
      'y',
      'c',
      'a',
      'b',
    ]);
  });
});

describe('moveFolder', () => {
  it('saves the on-screen order with the dragged folder moved on the first drop', () => {
    // On screen a, b, c (recency); d is a project with no loaded threads.
    expect(moveFolder(null, ['a', 'b', 'c', 'a', 'b', 'c', 'd'], 'c', 'a', 'before')).toEqual([
      'c',
      'a',
      'b',
      'd',
    ]);
    expect(moveFolder(undefined, ['a', 'b', 'c'], 'a', 'c', 'after')).toEqual(['b', 'c', 'a']);
  });

  it('keeps folders that are off screen in place', () => {
    // h is saved between a and b but filtered out; new folder n shows first.
    expect(moveFolder(['a', 'h', 'b'], ['n', 'a', 'b'], 'b', 'a', 'before')).toEqual([
      'n',
      'b',
      'a',
      'h',
    ]);
  });

  it('returns null when the drop moves nothing', () => {
    expect(moveFolder(['a', 'b'], ['a', 'b'], 'a', 'a', 'after')).toBeNull();
    expect(moveFolder(['a', 'b'], ['a', 'b'], 'a', 'b', 'before')).toBeNull();
    expect(moveFolder(['a', 'b'], ['a', 'b'], 'b', 'a', 'after')).toBeNull();
    expect(moveFolder(['a'], ['a'], 'a', 'missing', 'after')).toBeNull();
  });
});

describe('buildRecentChatSections status grouping', () => {
  it('assigns each chat to its highest-precedence status group and orders by urgency', () => {
    const sections = buildRecentChatSections({
      groupBy: 'status',
      visibleRecentChats: [
        chat('plain', DAY),
        chat('unread', DAY, { unread: true }),
        chat('done', DAY),
        chat('running', DAY),
        chat('blocked', DAY),
        // blocked wins over streaming/completed/unread precedence
        chat('blocked-and-streaming', DAY, { unread: true }),
      ],
      workspaceBadgeById: new Map(),
      blockedChatIdSet: new Set(['blocked', 'blocked-and-streaming']),
      streamingChatIdSet: new Set(['running', 'blocked-and-streaming']),
      completedChatIds: new Set(['done']),
    });

    expect(sections.map(({ label, chats }) => [label, chats.map(({ id }) => id)])).toEqual([
      ['Needs you', ['blocked', 'blocked-and-streaming']],
      ['Running', ['running']],
      ['Done', ['done']],
      ['Unread', ['unread']],
      ['Other', ['plain']],
    ]);
  });

  it('omits status groups that have no chats', () => {
    const sections = buildRecentChatSections({
      groupBy: 'status',
      visibleRecentChats: [chat('only', DAY, { unread: true })],
      workspaceBadgeById: new Map(),
      blockedChatIdSet: new Set(),
      streamingChatIdSet: new Set(),
      completedChatIds: new Set(),
    });
    expect(sections.map(({ label }) => label)).toEqual(['Unread']);
  });
});

describe('buildRecentChatSections ungrouped', () => {
  it('returns a single headerless section preserving order', () => {
    const chats = [chat('a', DAY), chat('b', DAY)];
    const sections = buildRecentChatSections({
      groupBy: 'none',
      visibleRecentChats: chats,
      workspaceBadgeById: new Map(),
      blockedChatIdSet: new Set(),
      streamingChatIdSet: new Set(),
      completedChatIds: new Set(),
    });
    expect(sections).toHaveLength(1);
    expect(sections[0].label).toBeNull();
    expect(sections[0].chats.map(({ id }) => id)).toEqual(['a', 'b']);
  });
});
