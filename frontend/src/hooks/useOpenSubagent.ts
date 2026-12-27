import { useUIStore } from '@/store/uiStore';

// The subagent on screen in this chat, if any.
export const useOpenSubagentId = (chatId: string): string | undefined =>
  useUIStore((s) => (s.view === 'subagent' ? s.subagentByChat[chatId] : undefined));
