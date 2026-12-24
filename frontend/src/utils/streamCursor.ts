// The last stream event this tab has applied per chat: where a (re)opened feed
// resumes, and what tells a repeated event from a new one. Kept in memory
// because it belongs to what this tab shows. Shared through localStorage, a tab
// that reconnected resumed from another tab's position and skipped the events
// in between. After a reload the loaded messages say where to resume.
const cursors = new Map<string, number>();

export const streamCursor = {
  get: (chatId: string): number => cursors.get(chatId) ?? 0,
  // Moves the cursor either way: a reload of the messages can put it back.
  set: (chatId: string, seq: number): void => {
    if (Number.isFinite(seq) && seq > 0) cursors.set(chatId, Math.floor(seq));
    else cursors.delete(chatId);
  },
  // Only ever forward.
  advance: (chatId: string, seq: number): void => {
    if (seq > streamCursor.get(chatId)) streamCursor.set(chatId, seq);
  },
};
