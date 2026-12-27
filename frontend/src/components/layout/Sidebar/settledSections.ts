import type { Chat } from '@/types/chat.types';

export interface SettledSection {
  key: string;
  label: string;
  chats: Chat[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

// Today, Yesterday, This week (the 7 days before) and Last week, then one
// group per month, so a long history reads as a few headers, not one per day.
function recencyBucket(date: Date, today: Date): { key: string; label: string } {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  // Rounded: a DST change makes a calendar day 23 or 25 hours long.
  const daysAgo = Math.round((today.getTime() - day.getTime()) / DAY_MS);
  if (daysAgo <= 0) return { key: 'today', label: 'Today' };
  if (daysAgo === 1) return { key: 'yesterday', label: 'Yesterday' };
  if (daysAgo < 7) return { key: 'this-week', label: 'This week' };
  if (daysAgo < 14) return { key: 'last-week', label: 'Last week' };
  const label = new Intl.DateTimeFormat(undefined, {
    month: 'long',
    year: day.getFullYear() !== today.getFullYear() ? 'numeric' : undefined,
  }).format(day);
  return { key: `${day.getFullYear()}-${day.getMonth()}`, label };
}

// Splits threads, latest activity first, under headers saying when that was.
export function settledSections(chats: Chat[], now: Date = new Date()): SettledSection[] {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const sections = new Map<string, SettledSection>();
  for (const chat of chats) {
    const { key, label } = recencyBucket(new Date(chat.updated_at), today);
    const section = sections.get(key);
    if (section) section.chats.push(chat);
    else sections.set(key, { key, label, chats: [chat] });
  }
  return [...sections.values()];
}
