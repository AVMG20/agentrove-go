// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest';
import {
  useUIStore,
  clampSidebarWidth,
  MIN_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  DEFAULT_SIDEBAR_WIDTH,
  migrateUIState,
} from './uiStore';
import { THEME_CYCLE } from '@/utils/theme';

const state = () => useUIStore.getState();

beforeEach(() => {
  localStorage.clear();
  useUIStore.setState({
    theme: 'dark',
    sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
    view: 'agent',
    viewChatId: null,
    viewByChat: {},
    subagentByChat: {},
    artifactByChat: {},
    openedFile: null,
    composerSelectionsByChat: {},
    sessionPanelOpen: true,
  });
});

describe('clampSidebarWidth', () => {
  it('clamps below the minimum and above the maximum', () => {
    expect(clampSidebarWidth(0)).toBe(MIN_SIDEBAR_WIDTH);
    expect(clampSidebarWidth(9999)).toBe(MAX_SIDEBAR_WIDTH);
  });

  it('rounds fractional widths within range', () => {
    expect(clampSidebarWidth(300.6)).toBe(301);
  });
});

describe('setSidebarWidth', () => {
  it('stores the clamped width', () => {
    state().setSidebarWidth(10_000);
    expect(state().sidebarWidth).toBe(MAX_SIDEBAR_WIDTH);
  });

  it('is a no-op (stable reference) when the clamped width is unchanged', () => {
    state().setSidebarWidth(MAX_SIDEBAR_WIDTH);
    const before = state();
    // A larger value clamps back to the same MAX — the guard must skip the set.
    state().setSidebarWidth(MAX_SIDEBAR_WIDTH + 50);
    expect(useUIStore.getState()).toBe(before);
  });
});

describe('theme', () => {
  it('cycles to the next theme and wraps around', () => {
    useUIStore.setState({ theme: THEME_CYCLE[THEME_CYCLE.length - 1] });
    state().toggleTheme();
    expect(state().theme).toBe(THEME_CYCLE[0]);
  });

  it('setTheme jumps directly to a theme', () => {
    state().setTheme('system');
    expect(state().theme).toBe('system');
  });

  it('rehydrates a removed palette theme as system', async () => {
    localStorage.setItem('ui-storage', JSON.stringify({ state: { theme: 'nord' }, version: 1 }));
    await useUIStore.persist.rehydrate();
    expect(state().theme).toBe('system');
  });

  it('keeps a supported persisted theme on rehydrate', async () => {
    localStorage.setItem('ui-storage', JSON.stringify({ state: { theme: 'light' }, version: 1 }));
    await useUIStore.persist.rehydrate();
    expect(state().theme).toBe('light');
  });
});

describe('composer selections', () => {
  const chatSel = (text: string) => ({ text });

  it('appends selections per chat, keeping order', () => {
    state().addComposerSelection('c1', chatSel('a'));
    state().addComposerSelection('c1', chatSel('b'));
    expect(state().composerSelectionsByChat.c1.map((s) => s.text)).toEqual(['a', 'b']);
  });

  it('removes a selection by index', () => {
    state().addComposerSelection('c1', chatSel('a'));
    state().addComposerSelection('c1', chatSel('b'));
    state().removeComposerSelection('c1', 0);
    expect(state().composerSelectionsByChat.c1).toEqual([chatSel('b')]);
  });

  it('clears a chat bucket to an empty array', () => {
    state().addComposerSelection('c1', chatSel('a'));
    state().clearComposerSelections('c1');
    expect(state().composerSelectionsByChat.c1).toEqual([]);
  });

  it('keeps selections isolated per chat', () => {
    state().addComposerSelection('c1', chatSel('a'));
    state().addComposerSelection('c2', chatSel('z'));
    expect(state().composerSelectionsByChat.c1).toEqual([chatSel('a')]);
    expect(state().composerSelectionsByChat.c2).toEqual([chatSel('z')]);
  });
});

describe('views', () => {
  it('starts on the chat and comes back to the view a chat was left on', () => {
    state().enterChat('c1');
    expect(state().view).toBe('agent');
    state().showView('diff');
    state().enterChat('c2');
    expect(state().view).toBe('agent');
    state().enterChat('c1');
    expect(state().view).toBe('diff');
  });

  it('starts every new thread on its own page', () => {
    state().enterChat('c1');
    state().showView('terminal');
    state().enterChat(null);
    expect(state().view).toBe('agent');
    state().showView('terminal');
    state().enterChat('c1');
    state().enterChat(null);
    expect(state().view).toBe('agent');
  });

  it('toggles back to the chat', () => {
    state().toggleView('browser', true);
    expect(state().view).toBe('browser');
    state().toggleView('terminal', true);
    expect(state().view).toBe('terminal');
    state().toggleView('terminal', false);
    expect(state().view).toBe('terminal');
    state().toggleView('terminal', true);
    expect(state().view).toBe('agent');
  });
});

describe('toggleSubagent', () => {
  it('shows a subagent in place of the chat and leads back on a second click', () => {
    state().toggleSubagent('c1', 'a1');
    expect(state().view).toBe('subagent');
    state().toggleSubagent('c1', 'a2');
    expect([state().view, state().subagentByChat.c1]).toEqual(['subagent', 'a2']);
    state().toggleSubagent('c1', 'a2');
    expect(state().view).toBe('agent');
  });
});

describe('toggleArtifact', () => {
  it('switches artifacts in place, and leads back from the one showing', () => {
    state().toggleArtifact('c1', 'x');
    state().toggleArtifact('c1', 'y');
    expect([state().view, state().artifactByChat.c1]).toEqual(['artifact', 'y']);
    state().toggleArtifact('c1', 'y');
    expect(state().view).toBe('agent');
  });

  it('keeps the last pick when toggled without one', () => {
    state().toggleArtifact('c1', 'x');
    state().toggleArtifact('c1', null);
    expect(state().view).toBe('agent');
    state().toggleArtifact('c1', null);
    expect([state().view, state().artifactByChat.c1]).toEqual(['artifact', 'x']);
  });
});

describe('cleanup', () => {
  it('forgets a deleted chat, and with all of them everything', () => {
    state().enterChat('c1');
    state().toggleArtifact('c1', 'x');
    state().enterChat('c2');
    state().toggleArtifact('c2', 'y');
    state().cleanupChat('c1');
    expect(state().viewByChat).toEqual({ c2: 'artifact' });
    expect(state().artifactByChat).toEqual({ c2: 'y' });
    state().cleanupAllChats();
    expect(state().viewByChat).toEqual({});
    expect(state().view).toBe('agent');
  });
});

describe('state saved by an older version', () => {
  it('drops the pane layout and filters and keeps the rest', async () => {
    localStorage.setItem(
      'ui-storage',
      JSON.stringify({
        state: {
          theme: 'light',
          sidebarWidth: 280,
          sidebarFilters: { statuses: [], workspaceId: 'ws', groupBy: 'date' },
          splitChatIds: ['c2'],
          openTabs: ['agent:primary', 'editor'],
          visibleLayout: [['agent:primary', 'agent:split-1']],
          currentWorkspaceChatId: 'c1',
          paneSizes: { a: [1] },
          artifactByChat: { c1: 'x' },
        },
        version: 1,
      }),
    );
    await useUIStore.persist.rehydrate();
    expect(state()).toMatchObject({
      theme: 'light',
      sidebarWidth: 280,
      artifactByChat: { c1: 'x' },
      view: 'agent',
    });
    expect(state()).not.toHaveProperty('splitChatIds');
    expect(state()).not.toHaveProperty('sidebarFilters');
  });

  it('leaves junk alone', () => {
    expect(migrateUIState(null)).toBeNull();
    expect(migrateUIState({ secondaryChatId: 'c2', theme: 'dark' })).toEqual({ theme: 'dark' });
  });
});
