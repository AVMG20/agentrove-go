import { Suspense, useEffect, type ReactNode } from 'react';
import clsx from 'clsx';
import { CommandMenu } from '@/components/ui/command-menu/CommandMenu';
import { SessionSheet } from '@/components/chat/session-panel/SessionSheet';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useUIStore } from '@/store/uiStore';
import type { Chat } from '@/types/chat.types';
import { lazyNamed } from '@/utils/lazyNamed';
import { WorkspaceViews } from './WorkspaceViews';
import styles from './WorkspaceSurface.module.scss';

const CreateBranchDialog = lazyNamed(
  () => import('@/components/chat/github/CreateBranchDialog'),
  'CreateBranchDialog',
);
const CreateCommitDialog = lazyNamed(
  () => import('@/components/chat/github/CreateCommitDialog'),
  'CreateCommitDialog',
);
const CreatePRDialog = lazyNamed(
  () => import('@/components/chat/github/CreatePRDialog'),
  'CreatePRDialog',
);

interface WorkspaceSurfaceProps {
  chatId: string;
  chat: Chat | undefined;
  sessionPanel: ReactNode;
  children: ReactNode;
}

// A thread's page: the view on screen with the session panel beside it.
export function WorkspaceSurface({ chatId, chat, sessionPanel, children }: WorkspaceSurfaceProps) {
  const sessionPanelOpen = useUIStore((s) => s.sessionPanelOpen);
  const sessionSheetOpen = useUIStore((s) => s.sessionSheetOpen);
  const createCommitDialogOpen = useUIStore((s) => s.createCommitDialogOpen);
  const createPRDialogOpen = useUIStore((s) => s.createPRDialogOpen);
  const createBranchDialogOpen = useUIStore((s) => s.createBranchDialogOpen);
  const isMobile = useIsMobile();
  const showPanel = sessionPanelOpen && !isMobile;
  // The surface remounts per chat; don't carry an open sheet into the next one.
  useEffect(() => () => useUIStore.getState().setSessionSheetOpen(false), []);

  return (
    <div className={clsx(styles.root, showPanel && styles['root--with-panel'])}>
      <div className={styles.surface}>
        <WorkspaceViews
          chatId={chatId}
          sandboxId={chat?.sandbox_id}
          worktreeCwd={chat?.worktree_cwd ?? undefined}
          terminalScope={chatId}
        >
          {children}
        </WorkspaceViews>
      </div>
      {showPanel && sessionPanel}
      {isMobile && sessionPanel && (
        <SessionSheet
          isOpen={sessionSheetOpen}
          onClose={() => useUIStore.getState().setSessionSheetOpen(false)}
        >
          {sessionPanel}
        </SessionSheet>
      )}
      <CommandMenu />
      {createCommitDialogOpen && (
        <Suspense fallback={null}>
          <CreateCommitDialog
            onClose={() => useUIStore.getState().setCreateCommitDialogOpen(false)}
          />
        </Suspense>
      )}
      {createPRDialogOpen && (
        <Suspense fallback={null}>
          <CreatePRDialog onClose={() => useUIStore.getState().setCreatePRDialogOpen(false)} />
        </Suspense>
      )}
      {createBranchDialogOpen && (
        <Suspense fallback={null}>
          <CreateBranchDialog
            onClose={() => useUIStore.getState().setCreateBranchDialogOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
