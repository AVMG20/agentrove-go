import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronsDownUp,
  ChevronsUpDown,
  FileDiff,
  FolderX,
  GitCommitHorizontal,
  GitPullRequest,
  RefreshCw,
  Undo2,
  type LucideIcon,
} from 'lucide-react';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import { useChatQuery } from '@/hooks/queries/useChatQueries';
import {
  useGitDiffQuery,
  useGitRestoreAllMutation,
  useGitRestoreFileMutation,
} from '@/hooks/queries/useSandboxQueries';
import { useChatContext } from '@/hooks/useChatContext';
import { useUIStore } from '@/store/uiStore';
import type { DiffMode, GitCommitResult } from '@/types/sandbox.types';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog/ConfirmDialog';
import { FloatingTooltip } from '@/components/ui/FloatingTooltip/FloatingTooltip';
import { Button } from '@/components/ui/primitives/Button/Button';
import { SegmentedControl } from '@/components/ui/primitives/SegmentedControl/SegmentedControl';
import { EmptyState } from '@/components/ui/shared/EmptyState/EmptyState';
import { viewLoadingFallback } from '@/components/ui/shared/ViewLoadingFallback/ViewLoadingFallback';
import { ChangedFile } from './ChangedFile';
import { parseDiff, type DiffFile } from './parseDiff';
import styles from './ChangesView.module.scss';

const MODES: { value: DiffMode; label: string }[] = [
  { value: 'all', label: 'Uncommitted' },
  { value: 'branch', label: 'Branch' },
];

// A change this small opens with its diffs showing; past it, the list of files
// comes first.
const OPEN_ALL_MAX_LINES = 300;

const changedLines = (file: DiffFile) => file.additions + file.deletions;

interface ChangesViewProps {
  // Binds sandbox, worktree and pendingDiffMode to this pane's chat.
  chatId: string | undefined;
  // The home page has no chat yet: the picked project's sandbox.
  sandboxId?: string;
  // Background tiles stay mounted; coming back to one refreshes it.
  isVisible: boolean;
}

export const ChangesView = memo(function ChangesView({
  chatId,
  sandboxId: projectSandboxId,
  isVisible,
}: ChangesViewProps) {
  const { data: chat, isPending: isChatPending } = useChatQuery(chatId);
  const sandboxId = chat?.sandbox_id ?? projectSandboxId;
  if (!sandboxId) {
    if (chatId && isChatPending) return viewLoadingFallback;
    return chatId ? (
      <EmptyState
        icon={FolderX}
        title="No project"
        description="This thread runs without a project, so it has no changes to show."
      />
    ) : (
      <EmptyState icon={FileDiff} title="Open a thread to see its changes" />
    );
  }
  return (
    <Changes
      // Which files are open means nothing for another sandbox or worktree.
      key={`${sandboxId}:${chat?.worktree_cwd ?? ''}`}
      chatId={chatId}
      sandboxId={sandboxId}
      cwd={chat?.worktree_cwd ?? undefined}
      isVisible={isVisible}
    />
  );
});

interface ChangesProps {
  chatId: string | undefined;
  sandboxId: string;
  cwd: string | undefined;
  isVisible: boolean;
}

function Changes({ chatId, sandboxId, cwd, isVisible }: ChangesProps) {
  const [mode, setMode] = useState<DiffMode>('all');
  // The session panel opens this view on one of the two.
  const pendingMode = useUIStore((s) => s.pendingDiffMode);
  useEffect(() => {
    if (!pendingMode || pendingMode.chatId !== chatId) return;
    setMode(pendingMode.mode);
    useUIStore.setState({ pendingDiffMode: null });
  }, [pendingMode, chatId]);

  const { data, isFetching, isError, isPlaceholderData, refetch } = useGitDiffQuery(
    sandboxId,
    mode,
    false,
    cwd,
  );
  const wasVisibleRef = useRef(isVisible);
  useEffect(() => {
    if (isVisible && !wasVisibleRef.current) void refetch();
    wasVisibleRef.current = isVisible;
  }, [isVisible, refetch]);

  const files = useMemo(() => parseDiff(data?.diff ?? ''), [data?.diff]);
  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  const opensAll = additions + deletions <= OPEN_ALL_MAX_LINES;
  // Files opened or closed by hand, by path.
  const [picked, setPicked] = useState<Map<string, boolean>>(new Map());
  const isOpen = (file: DiffFile) => picked.get(file.path) ?? opensAll;
  const allOpen = files.every(isOpen);
  const toggleAll = () => setPicked(new Map(files.map((file) => [file.path, !allOpen])));

  // Restoring puts files back to HEAD, which only matches the uncommitted list.
  // Placeholder rows are still the other list's.
  const canDiscard = mode === 'all' && !isPlaceholderData;
  const [discarding, setDiscarding] = useState<DiffFile | 'all' | null>(null);
  const restoreFile = useGitRestoreFileMutation();
  const restoreAll = useGitRestoreAllMutation();
  const discard = async () => {
    if (!discarding) return;
    try {
      const result: GitCommitResult =
        discarding === 'all'
          ? await restoreAll.mutateAsync({ sandboxId, cwd })
          : await restoreFile.mutateAsync({
              sandboxId,
              filePath: discarding.path,
              oldPath: discarding.oldPath,
              cwd,
            });
      if (!result.success) throw new Error(result.error);
      toast.success(discarding === 'all' ? 'All changes discarded' : 'Changes discarded');
    } catch (error) {
      toast.error((error instanceof Error && error.message) || 'Failed to discard changes');
    }
  };

  // The commit and PR dialogs belong to the page's own chat, not a split pane's.
  const pageChatId = useChatContext().chatId;
  const canCommit = chatId !== undefined && chatId === pageChatId && files.length > 0;

  const renderContent = () => {
    if (!data && isFetching) return viewLoadingFallback;
    if (isError) {
      return (
        <EmptyState icon={AlertCircle} title="Couldn't load the changes">
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            Retry
          </Button>
        </EmptyState>
      );
    }
    if (!data?.is_git_repo) {
      return (
        <EmptyState
          icon={FileDiff}
          title="Not a git repository"
          description="Changes show up here once the project uses git."
        />
      );
    }
    if (data.error) return <EmptyState icon={AlertCircle} title={data.error} />;
    if (files.length === 0) {
      return (
        <EmptyState
          icon={FileDiff}
          title={mode === 'all' ? 'No uncommitted changes' : 'Nothing on this branch yet'}
          description={
            mode === 'all'
              ? 'Everything is committed.'
              : 'Commits that are not on the base branch show up here.'
          }
        />
      );
    }
    return (
      <ul className={styles.files} aria-label="Changed files">
        {files.map((file) => (
          <ChangedFile
            key={file.path}
            file={file}
            isOpen={isOpen(file)}
            onToggle={() => setPicked(new Map(picked).set(file.path, !isOpen(file)))}
            onView={
              file.status === 'deleted'
                ? undefined
                : () =>
                    useUIStore.getState().openFile({
                      path: cwd ? `${cwd}/${file.path}` : file.path,
                      sandboxId,
                    })
            }
            onDiscard={canDiscard ? () => setDiscarding(file) : undefined}
          />
        ))}
      </ul>
    );
  };

  return (
    <section className={styles.changes} aria-label="Changes">
      <header className={styles.header}>
        <SegmentedControl options={MODES} value={mode} onChange={setMode} size="sm" />
        {files.length > 0 && (
          <p className={styles.totals}>
            <span className={styles.count}>
              {files.length} {files.length === 1 ? 'file' : 'files'}
            </span>
            <span className={styles.additions}>+{additions}</span>
            <span className={styles.deletions}>−{deletions}</span>
          </p>
        )}
        <div className={styles.actions}>
          {files.length > 1 && (
            <IconAction
              icon={allOpen ? ChevronsDownUp : ChevronsUpDown}
              label={allOpen ? 'Collapse all' : 'Expand all'}
              onClick={toggleAll}
            />
          )}
          {canDiscard && files.length > 0 && (
            <IconAction icon={Undo2} label="Discard all" onClick={() => setDiscarding('all')} />
          )}
          <IconAction
            icon={RefreshCw}
            label="Refresh"
            onClick={() => void refetch()}
            spinning={isFetching}
          />
          {canCommit && (
            <Button
              variant="secondary"
              size="sm"
              className={styles.commit}
              onClick={() => {
                const ui = useUIStore.getState();
                if (mode === 'all') ui.setCreateCommitDialogOpen(true);
                else ui.setCreatePRDialogOpen(true);
              }}
            >
              {mode === 'all' ? <GitCommitHorizontal /> : <GitPullRequest />}
              {mode === 'all' ? 'Commit' : 'Create PR'}
            </Button>
          )}
        </div>
      </header>
      <div className={clsx(styles.body, isPlaceholderData && styles['body--stale'])}>
        {renderContent()}
      </div>
      <ConfirmDialog
        isOpen={discarding !== null}
        onClose={() => setDiscarding(null)}
        onConfirm={() => void discard()}
        title={discarding === 'all' ? 'Discard all changes?' : 'Discard changes?'}
        message={
          discarding === 'all'
            ? `${files.length} changed ${files.length === 1 ? 'file goes' : 'files go'} back to the last commit, and new files are deleted. This can't be undone.`
            : discarding?.status === 'added'
              ? `${discarding.path} is new and will be deleted. This can't be undone.`
              : `${discarding?.path} goes back to the last commit, losing ${discarding ? changedLines(discarding) : 0} changed lines. This can't be undone.`
        }
        confirmLabel={discarding === 'all' ? 'Discard all' : 'Discard'}
      />
    </section>
  );
}

function IconAction({
  icon: Icon,
  label,
  onClick,
  spinning = false,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  spinning?: boolean;
}) {
  return (
    <FloatingTooltip content={label}>
      <Button
        variant="ghost"
        size="icon"
        className={styles.action}
        onClick={onClick}
        aria-label={label}
      >
        <Icon className={clsx(spinning && styles.spinning)} />
      </Button>
    </FloatingTooltip>
  );
}
