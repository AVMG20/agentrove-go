import type { ComponentType } from 'react';
import type { Chat } from './chat.types';
import type { ToolAggregate } from './tools.types';

export type ToolComponent = ComponentType<{ tool: ToolAggregate; chatId?: string }>;

export type Theme = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

type MentionType = 'file' | 'chat';

export interface MentionItem {
  type: MentionType;
  name: string;
  path: string;
  description?: string;
}

export interface ThemeState {
  theme: Theme;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
}

export interface ModelSelectionState {
  modelByChat: Record<string, string>;
  favoriteModelIds: string[];
  selectModel: (chatId: string, modelId: string) => void;
  clearNewChatModels: () => void;
  toggleFavoriteModel: (modelId: string) => void;
}

// What the workspace shows, one at a time; every view but the chat leads back
// to it. subagent: one subagent's prompt, steps and result. artifact: a
// published artifact (the /artifacts page, inline).
export type ViewType = 'agent' | 'diff' | 'terminal' | 'browser' | 'subagent' | 'artifact';

export interface ViewState {
  view: ViewType;
  // The chat `view` belongs to; null on the new-thread page.
  viewChatId: string | null;
  // The view each chat was left on, for coming back to it.
  viewByChat: Record<string, ViewType>;
}

export interface ViewActions {
  showView: (view: ViewType) => void;
  // Shows the view, or with `toggle` goes back to the chat when it's showing.
  toggleView: (view: ViewType, toggle: boolean) => void;
  // A page's chat (null: the new-thread page) comes on screen.
  enterChat: (chatId: string | null) => void;
  // Drop deleted chat's view/terminal state so localStorage doesn't grow forever.
  cleanupChat: (chatId: string) => void;
  cleanupAllChats: () => void;
}

export interface UIState {
  currentChat: Chat | null;
  // One-shot per chat; cleared after first send. PENDING_NEW_CHAT_KEY holds pre-create attaches.
  attachedFilesByChat: Record<string, File[]>;
  sidebarOpen: boolean;
  sidebarWidth: number;
}

export interface UIActions {
  setAttachedFilesForChat: (chatId: string, files: File[]) => void;
  clearAttachedFilesForChat: (chatId: string) => void;
  promoteAttachedFiles: (fromChatId: string, toChatId: string) => void;
  setCurrentChat: (chat: Chat | null) => void;
  setSidebarOpen: (isOpen: boolean) => void;
  setSidebarWidth: (width: number) => void;
}

// Prefixed with __ to guarantee no collision with real chat ids (UUIDs).
export const PENDING_NEW_CHAT_KEY = '__pending_new__';

export interface SlashCommand {
  value: string;
  label: string;
  description?: string;
}
