import { useCallback } from 'react';
import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { MAX_DIFF_LENGTH } from '@/config/constants';
import { invalidateGitState } from '@/hooks/queries/useSandboxQueries';
import { queryKeys } from '@/hooks/queries/queryKeys';
import { githubService } from '@/services/githubService';
import { sandboxService } from '@/services/sandboxService';

// What a checkout still has to do to be on its remote.
export interface PendingGitWork {
  uncommitted: boolean;
  unpushed: number;
  hasRemote: boolean;
}

export function pendingGitLabel({ uncommitted, unpushed, hasRemote }: PendingGitWork) {
  if (uncommitted) return hasRemote ? 'Commit & push' : 'Commit';
  if (unpushed > 0) return unpushed === 1 ? 'Push 1 commit' : `Push ${unpushed} commits`;
  return null;
}

const commitKey = (sandboxId: string, cwd: string | undefined) => [
  'commit-and-push',
  sandboxId,
  cwd ?? '',
];

const failed = (message: string | null | undefined, fallback: string): never => {
  throw new Error(message || fallback);
};

// One click from open changes to the remote: writes a commit message from the
// diff, commits everything and pushes. Stops at the first step that fails. One
// at a time per checkout, wherever it was started and whatever closed since.
export function useCommitAndPush(sandboxId: string, cwd: string | undefined) {
  const queryClient = useQueryClient();
  const mutationKey = commitKey(sandboxId, cwd);
  const isRunning = useIsMutating({ mutationKey, exact: true }) > 0;

  const { mutate } = useMutation({
    mutationKey,
    mutationFn: async (work: PendingGitWork) => {
      const id = toast.loading(work.uncommitted ? 'Writing a commit message…' : 'Pushing…');
      try {
        let message: string | null = null;
        if (work.uncommitted) {
          const { diff, error } = await sandboxService.getGitDiff(sandboxId, 'all', false, cwd);
          if (!diff) failed(error, 'There is nothing to commit');
          ({ message } = await githubService.generateCommitMessage({
            diff: diff.slice(0, MAX_DIFF_LENGTH),
          }));
          toast.loading('Committing…', { id });
          const commit = await sandboxService.gitCommit(sandboxId, message, cwd);
          if (!commit.success) failed(commit.error, 'The commit failed');
        }
        if (work.hasRemote) {
          toast.loading('Pushing…', { id });
          const push = await sandboxService.gitPush(sandboxId, cwd);
          if (!push.success) failed(push.error, 'The push failed');
        }
        const title = message?.split('\n')[0];
        const done = work.hasRemote ? 'Pushed' : 'Committed';
        toast.success(title ? `${done}: ${title}` : done, { id });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Commit and push failed', { id });
      } finally {
        void invalidateGitState(queryClient, sandboxId);
        void queryClient.invalidateQueries({
          queryKey: queryKeys.sandbox.gitBranchesAll(sandboxId),
        });
      }
    },
  });
  const run = useCallback(
    (work: PendingGitWork) => {
      if (queryClient.isMutating({ mutationKey: commitKey(sandboxId, cwd), exact: true }) === 0) {
        mutate(work);
      }
    },
    [queryClient, mutate, sandboxId, cwd],
  );

  return { run, isRunning };
}
