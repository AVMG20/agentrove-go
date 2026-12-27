import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ThemeState, UIState, UIActions, ViewActions, ViewState } from '@/types/ui.types';
import type { DiffMode } from '@/types/sandbox.types';
import { isMobileViewport } from '@/hooks/useIsMobile';
import { clearTerminalStorage } from '@/utils/terminal';
import type { MenuMode } from '@/components/ui/command-menu/commandRegistry';
import { THEME_CYCLE, normalizeTheme } from '@/utils/theme';

export const MIN_SIDEBAR_WIDTH = 220;
export const MAX_SIDEBAR_WIDTH = 560;
export const DEFAULT_SIDEBAR_WIDTH = 300;

export const clampSidebarWidth = (width: number): number =>
  Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, Math.round(width)));

// The file shown in the read-only viewer, opened from a chat link, a tool call
// or the changes view.
interface OpenFile {
  path: string;
  sandboxId: string;
  line?: number;
}

// Text picked in the conversation, quoted above the next message.
export interface ComposerSelection {
  text: string;
}

type UIStoreState = ThemeState &
  Pick<UIState, 'sidebarOpen' | 'sidebarWidth'> &
  Pick<UIActions, 'setSidebarOpen' | 'setSidebarWidth'> &
  ViewState &
  ViewActions & {
    // The sidebar's Settled list, closed until asked for — persisted.
    // Whose threads the sidebar shows: a project's id, NO_PROJECT, or null for all.
    projectFilter: string | null;
    setProjectFilter: (project: string | null) => void;
    settledOpen: boolean;
    setSettledOpen: (open: boolean) => void;
    // Keys of collapsed sidebar sections — persisted.
    sidebarCollapsed: string[];
    toggleSidebarCollapsed: (key: string) => void;
    commandMenuOpen: boolean;
    setCommandMenuOpen: (open: boolean) => void;
    // Mode-switch commands set this; CommandMenu consumes it on next open.
    pendingMenuMode: MenuMode | null;
    setPendingMenuMode: (mode: MenuMode | null) => void;
    sessionPanelOpen: boolean;
    setSessionPanelOpen: (open: boolean) => void;
    // Phone-only bottom sheet with the same panel; session-only, not persisted.
    sessionSheetOpen: boolean;
    setSessionSheetOpen: (open: boolean) => void;
    createPRDialogOpen: boolean;
    setCreatePRDialogOpen: (open: boolean) => void;
    createBranchDialogOpen: boolean;
    setCreateBranchDialogOpen: (open: boolean) => void;
    createCommitDialogOpen: boolean;
    setCreateCommitDialogOpen: (open: boolean) => void;
    openedFile: OpenFile | null;
    openFile: (file: OpenFile) => void;
    closeFile: () => void;
    // Diff tab to select when that chat's diff view next renders.
    pendingDiffMode: { chatId: string; mode: DiffMode } | null;
    pendingChatMessage: { chatId: string; message: string } | null;
    setPendingChatMessage: (payload: { chatId: string; message: string } | null) => void;
    // Selection chips for a chat's input; serialized into the prompt at send.
    composerSelectionsByChat: Record<string, ComposerSelection[]>;
    addComposerSelection: (chatId: string, selection: ComposerSelection) => void;
    removeComposerSelection: (chatId: string, index: number) => void;
    clearComposerSelections: (chatId: string) => void;
    // Subagent each chat's subagent view is on; session-only.
    subagentByChat: Record<string, string>;
    // Shows the subagent in place of the chat, or goes back when it's showing.
    toggleSubagent: (chatId: string, subagentId: string) => void;
    // Artifact each chat's artifact view is on; persisted so a reload reopens
    // the same one. Missing = the chat's most recently updated.
    artifactByChat: Record<string, string>;
    // Shows the artifact in place of the chat (null: whichever it showed last),
    // or goes back when it's showing.
    toggleArtifact: (chatId: string, artifactId: string | null) => void;
    // Newest artifact updated_at the user has had on screen, per chat; drives the
    // title bar dot. Session-only: absent means not looked at yet this session.
    artifactSeenByChat: Record<string, string>;
    markArtifactsSeen: (chatId: string, updatedAt: string) => void;
    toggleSessionPanel: () => void;
    // Landing workspace sandbox for git shortcuts before a chat exists.
    workspaceSandboxId: string | null;
    setWorkspaceSandboxId: (sandboxId: string | null) => void;
  };

const getInitialSidebarState = (): boolean => {
  if (typeof window === 'undefined') return false;
  return !isMobileViewport();
};

// `projectFilter` for the threads that have no project.
export const NO_PROJECT = 'none';

// What an older version saved that no longer exists: the panes a chat could be
// split into with their layouts, and the sidebar's filters and grouping.
const RETIRED_KEYS = [
  'secondaryChatId',
  'splitChatIds',
  'openTabs',
  'visibleLayout',
  'currentWorkspaceChatId',
  'paneSizes',
  'sidebarFilters',
];

export function migrateUIState(persisted: unknown): unknown {
  if (!persisted || typeof persisted !== 'object') return persisted;
  return Object.fromEntries(
    Object.entries(persisted).filter(([key]) => !RETIRED_KEYS.includes(key)),
  );
}

export const useUIStore = create<UIStoreState>()(
  persist(
    (set, get) => ({
      theme: 'dark',
      toggleTheme: () =>
        set((state) => {
          const i = THEME_CYCLE.indexOf(state.theme);
          return { theme: THEME_CYCLE[(i + 1) % THEME_CYCLE.length] };
        }),
      setTheme: (theme) => set({ theme }),
      sidebarOpen: getInitialSidebarState(),
      setSidebarOpen: (isOpen) => set({ sidebarOpen: isOpen }),
      sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
      setSidebarWidth: (width) => {
        const next = clampSidebarWidth(width);
        if (next === get().sidebarWidth) return;
        set({ sidebarWidth: next });
      },
      projectFilter: null,
      setProjectFilter: (project) => set({ projectFilter: project }),
      settledOpen: false,
      setSettledOpen: (open) => set({ settledOpen: open }),
      sidebarCollapsed: [],
      toggleSidebarCollapsed: (key) => {
        const current = get().sidebarCollapsed;
        set({
          sidebarCollapsed: current.includes(key)
            ? current.filter((k) => k !== key)
            : [...current, key],
        });
      },

      commandMenuOpen: false,
      setCommandMenuOpen: (open) => set({ commandMenuOpen: open }),
      pendingMenuMode: null,
      setPendingMenuMode: (mode) => set({ pendingMenuMode: mode }),
      sessionPanelOpen: getInitialSidebarState(),
      setSessionPanelOpen: (open) => set({ sessionPanelOpen: open }),
      toggleSessionPanel: () => set((state) => ({ sessionPanelOpen: !state.sessionPanelOpen })),
      sessionSheetOpen: false,
      setSessionSheetOpen: (open) => set({ sessionSheetOpen: open }),
      createPRDialogOpen: false,
      setCreatePRDialogOpen: (open) => set({ createPRDialogOpen: open }),
      createBranchDialogOpen: false,
      setCreateBranchDialogOpen: (open) => set({ createBranchDialogOpen: open }),
      createCommitDialogOpen: false,
      setCreateCommitDialogOpen: (open) => set({ createCommitDialogOpen: open }),

      pendingChatMessage: null,
      setPendingChatMessage: (payload) => set({ pendingChatMessage: payload }),

      composerSelectionsByChat: {},
      addComposerSelection: (chatId, selection) =>
        set((state) => ({
          composerSelectionsByChat: {
            ...state.composerSelectionsByChat,
            [chatId]: [...(state.composerSelectionsByChat[chatId] ?? []), selection],
          },
        })),
      removeComposerSelection: (chatId, index) =>
        set((state) => ({
          composerSelectionsByChat: {
            ...state.composerSelectionsByChat,
            [chatId]: (state.composerSelectionsByChat[chatId] ?? []).filter((_, i) => i !== index),
          },
        })),
      clearComposerSelections: (chatId) =>
        set((state) => ({
          composerSelectionsByChat: { ...state.composerSelectionsByChat, [chatId]: [] },
        })),

      workspaceSandboxId: null,
      setWorkspaceSandboxId: (sandboxId) => set({ workspaceSandboxId: sandboxId }),

      subagentByChat: {},
      toggleSubagent: (chatId, subagentId) => {
        const state = get();
        if (state.view === 'subagent' && state.subagentByChat[chatId] === subagentId) {
          state.showView('agent');
          return;
        }
        set({ subagentByChat: { ...state.subagentByChat, [chatId]: subagentId } });
        state.showView('subagent');
      },

      artifactByChat: {},
      artifactSeenByChat: {},
      markArtifactsSeen: (chatId, updatedAt) => {
        const seen = get().artifactSeenByChat[chatId];
        if (seen !== undefined && seen >= updatedAt) return;
        set((state) => ({
          artifactSeenByChat: { ...state.artifactSeenByChat, [chatId]: updatedAt },
        }));
      },
      toggleArtifact: (chatId, artifactId) => {
        const state = get();
        const isShown =
          state.view === 'artifact' &&
          (artifactId === null || state.artifactByChat[chatId] === artifactId);
        if (isShown) {
          state.showView('agent');
          return;
        }
        if (artifactId) set({ artifactByChat: { ...state.artifactByChat, [chatId]: artifactId } });
        state.showView('artifact');
      },

      openedFile: null,
      openFile: (file) => set({ openedFile: file }),
      closeFile: () => set({ openedFile: null }),
      pendingDiffMode: null,

      view: 'agent',
      viewChatId: null,
      viewByChat: {},

      showView: (view) =>
        set((state) => ({
          view,
          viewByChat: state.viewChatId
            ? { ...state.viewByChat, [state.viewChatId]: view }
            : state.viewByChat,
        })),

      toggleView: (view, toggle) => {
        const state = get();
        state.showView(toggle && state.view === view ? 'agent' : view);
      },

      enterChat: (chatId) => {
        const state = get();
        if (state.viewChatId === chatId) return;
        set({ viewChatId: chatId, view: (chatId && state.viewByChat[chatId]) || 'agent' });
      },

      cleanupChat: (chatId) => {
        const state = get();
        const viewByChat = { ...state.viewByChat };
        delete viewByChat[chatId];
        const artifactByChat = { ...state.artifactByChat };
        delete artifactByChat[chatId];
        set({ viewByChat, artifactByChat });
        clearTerminalStorage(chatId);
      },

      cleanupAllChats: () => {
        set({ view: 'agent', viewChatId: null, viewByChat: {}, artifactByChat: {} });
        clearTerminalStorage();
      },
    }),
    {
      name: 'ui-storage',
      partialize: (state) => ({
        theme: state.theme,
        sidebarOpen: state.sidebarOpen,
        sidebarWidth: state.sidebarWidth,
        sessionPanelOpen: state.sessionPanelOpen,
        projectFilter: state.projectFilter,
        settledOpen: state.settledOpen,
        sidebarCollapsed: state.sidebarCollapsed,
        // So a reload stays on the view it was on. The subagent view's pick
        // isn't kept, so that one goes back to the chat.
        view: state.view === 'subagent' ? 'agent' : state.view,
        viewChatId: state.viewChatId,
        artifactByChat: state.artifactByChat,
      }),
      version: 2,
      migrate: migrateUIState,
      // Removed palette themes (dim, nord, ...) normalize to System.
      merge: (persisted, current) => {
        const stored = persisted as Partial<UIStoreState> | undefined;
        return {
          ...current,
          ...stored,
          theme: stored?.theme === undefined ? current.theme : normalizeTheme(stored.theme),
        };
      },
    },
  ),
);
