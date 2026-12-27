import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { viewLoadingFallback } from '@/components/ui/shared/ViewLoadingFallback/ViewLoadingFallback';
import { useCloseOnBack } from '@/hooks/useCloseOnBack';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useUIStore } from '@/store/uiStore';
import type { ViewType } from '@/types/ui.types';
import { lazyNamed } from '@/utils/lazyNamed';
import styles from './WorkspaceViews.module.scss';

// Each loaded on first open: most sessions only ever look at the chat.
const ChangesView = lazyNamed(
  () => import('@/components/sandbox/changes/ChangesView'),
  'ChangesView',
);
const TerminalContainer = lazyNamed(
  () => import('@/components/sandbox/terminal/Container/Container'),
  'Container',
);
const BrowserTab = lazyNamed(
  () => import('@/components/sandbox/browser/BrowserTab/BrowserTab'),
  'BrowserTab',
);
const SubagentView = lazyNamed(
  () => import('@/components/chat/subagents/SubagentView'),
  'SubagentView',
);
const ArtifactPane = lazyNamed(
  () => import('@/components/chat/artifacts/ArtifactPane'),
  'ArtifactPane',
);

// Views that are part of the conversation: Escape and the phone's back
// gesture lead back to it.
const DETAIL_VIEWS: ReadonlySet<ViewType> = new Set(['subagent', 'artifact']);

interface WorkspaceViewsProps {
  // The chat itself, or the new-thread page.
  children: ReactNode;
  chatId?: string;
  sandboxId?: string;
  worktreeCwd?: string;
  // Remembers the open terminals (chat id or project).
  terminalScope?: string;
}

// The workspace shows one view at a time. A view stays mounted once opened, so
// going back and forth keeps its scroll position, drafts and terminals.
export function WorkspaceViews({
  children,
  chatId,
  sandboxId,
  worktreeCwd,
  terminalScope,
}: WorkspaceViewsProps) {
  // The store catches up with the page right after its first render.
  const view = useUIStore((s) => (s.viewChatId === (chatId ?? null) ? s.view : 'agent'));
  const isMobile = useIsMobile();
  const [opened, setOpened] = useState<ReadonlySet<ViewType>>(() => new Set([view]));
  if (!opened.has(view)) setOpened(new Set([...opened, view]));

  const isDetail = DETAIL_VIEWS.has(view);
  const backToChat = () => useUIStore.getState().showView('agent');
  useCloseOnBack(isMobile && isDetail, backToChat);
  useEffect(() => {
    if (!isDetail) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      useUIStore.getState().showView('agent');
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isDetail]);

  const layer = (name: ViewType, content: (isVisible: boolean) => ReactNode) =>
    opened.has(name) && (
      <div key={name} className={styles.layer} hidden={view !== name}>
        <Suspense fallback={viewLoadingFallback}>{content(view === name)}</Suspense>
      </div>
    );

  return (
    <div className={styles.views}>
      <div className={styles.layer} hidden={view !== 'agent'}>
        {children}
      </div>
      {layer('diff', (isVisible) => (
        <ChangesView chatId={chatId} sandboxId={sandboxId} isVisible={isVisible} />
      ))}
      {layer('terminal', (isVisible) => (
        <TerminalContainer
          sandboxId={sandboxId}
          storageScope={terminalScope}
          // The shell starts in the worktree, where the agent works.
          worktreeCwd={worktreeCwd}
          isVisible={isVisible}
          panelKey="tile-terminal"
        />
      ))}
      {layer('browser', (isVisible) => (
        <BrowserTab sandboxId={sandboxId} isVisible={isVisible} />
      ))}
      {chatId &&
        layer('subagent', (isVisible) => <SubagentView chatId={chatId} isVisible={isVisible} />)}
      {chatId &&
        layer('artifact', (isVisible) => <ArtifactPane chatId={chatId} isVisible={isVisible} />)}
    </div>
  );
}
