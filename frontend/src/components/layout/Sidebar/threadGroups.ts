import type { Chat } from '@/types/chat.types';

// A thread nobody touched for this long settles on its own.
export const SETTLE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

export interface ThreadGroups {
  // Waiting for an answer, just finished, or still in play.
  inbox: Chat[];
  // An agent is at work; nothing to do for the user.
  working: Chat[];
  // Done with: settled by hand, or left alone for SETTLE_AFTER_MS.
  settled: Chat[];
}

export function isSettled(chat: Chat, now: number): boolean {
  if (chat.pinned_at) return false;
  return !!chat.settled_at || now - Date.parse(chat.updated_at) > SETTLE_AFTER_MS;
}

const stamp = (value: string | null) => (value ? Date.parse(value) : 0);

// Every thread is in exactly one group. The inbox puts what waits for an
// answer first, then pinned threads, then the latest activity.
export function groupThreads(
  chats: Chat[],
  state: {
    blocked: ReadonlySet<string>;
    working: ReadonlySet<string>;
    completed: ReadonlySet<string>;
    now: number;
  },
): ThreadGroups {
  const groups: ThreadGroups = { inbox: [], working: [], settled: [] };
  for (const chat of chats) {
    if (state.blocked.has(chat.id)) groups.inbox.push(chat);
    else if (state.working.has(chat.id)) groups.working.push(chat);
    else if (state.completed.has(chat.id) || !isSettled(chat, state.now)) groups.inbox.push(chat);
    else groups.settled.push(chat);
  }
  const blocked = (chat: Chat) => Number(state.blocked.has(chat.id));
  groups.inbox.sort(
    (a, b) =>
      blocked(b) - blocked(a) ||
      stamp(b.pinned_at) - stamp(a.pinned_at) ||
      stamp(b.updated_at) - stamp(a.updated_at),
  );
  return groups;
}
