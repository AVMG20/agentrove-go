import type { LucideIcon } from 'lucide-react';
import { AppWindow, Bot, BotMessageSquare, FileDiff, Globe, Terminal } from 'lucide-react';
import type { ViewType } from '@/types/ui.types';

export const VIEW_LABELS: Record<ViewType, string> = {
  agent: 'Chat',
  diff: 'Changes',
  terminal: 'Terminal',
  browser: 'Browser',
  subagent: 'Subagent',
  artifact: 'Artifact',
};

// Shared so a view's glyph is the same everywhere.
export const VIEW_ICONS: Record<ViewType, LucideIcon> = {
  agent: Bot,
  diff: FileDiff,
  terminal: Terminal,
  browser: Globe,
  subagent: BotMessageSquare,
  artifact: AppWindow,
};
