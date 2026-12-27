import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import type { QueryClient, UseQueryOptions } from '@tanstack/react-query';
import { sandboxService } from '@/services/sandboxService';
import type {
  DiffMode,
  FileContent,
  FileMetadata,
  GitCommitResult,
  GitCreateBranchResult,
  GitDiffData,
  GitFetchBaseData,
} from '@/types/sandbox.types';
import { createMutation } from './createMutation';
import { queryKeys } from './queryKeys';

export const useFileContentQuery = (
  sandboxId: string | undefined,
  filePath: string | undefined,
  options?: Partial<UseQueryOptions<FileContent>>,
) => {
  return useQuery({
    queryKey: queryKeys.sandbox.fileContent(sandboxId, filePath),
    queryFn: () => sandboxService.getFileContent(sandboxId!, filePath!),
    enabled: !!sandboxId && !!filePath,
    ...options,
  });
};

export const useFilesMetadataQuery = (
  sandboxId: string | undefined,
  cwd?: string,
  options?: Partial<UseQueryOptions<FileMetadata[]>>,
) => {
  return useQuery({
    queryKey: queryKeys.sandbox.filesMetadata(sandboxId, cwd),
    queryFn: () => sandboxService.getSandboxFilesMetadata(sandboxId!, cwd),
    enabled: !!sandboxId,
    // Slow listing on reopen — keep across chat switches.
    gcTime: 1000 * 60 * 30,
    ...options,
  });
};

// The diff and its totals (gitDiffStats shares the key prefix).
export const invalidateGitState = (queryClient: QueryClient, sandboxId: string) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.sandbox.gitDiffAll(sandboxId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.openChanges }),
  ]);

export const useGitBranchesQuery = (
  sandboxId: string | undefined,
  enabled: boolean,
  cwd?: string,
) => {
  return useQuery({
    queryKey: queryKeys.sandbox.gitBranches(sandboxId, cwd),
    queryFn: () => sandboxService.getGitBranches(sandboxId!, cwd),
    enabled: !!sandboxId && enabled,
    // Out-of-band branch changes (terminal/external) — focus refetch, short stale.
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
};

export const useCheckoutBranchMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ sandboxId, branch, cwd }: { sandboxId: string; branch: string; cwd?: string }) =>
      sandboxService.checkoutGitBranch(sandboxId, branch, cwd),
    onSuccess: async (data, variables) => {
      if (!data.success) return;
      await Promise.all([
        // reset (not remove) so an open file viewer refetches the new branch's content.
        queryClient.resetQueries({
          queryKey: queryKeys.sandbox.fileContentAll(variables.sandboxId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.sandbox.gitBranchesAll(variables.sandboxId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.sandbox.filesMetadataAll(variables.sandboxId),
        }),
        invalidateGitState(queryClient, variables.sandboxId),
      ]);
    },
  });
};

export const useGitDiffQuery = (
  sandboxId: string | undefined,
  mode: DiffMode = 'all',
  fullContext: boolean = false,
  cwd?: string,
  options?: Partial<UseQueryOptions<GitDiffData>>,
) => {
  return useQuery({
    queryKey: queryKeys.sandbox.gitDiff(sandboxId, mode, fullContext, cwd),
    queryFn: () => sandboxService.getGitDiff(sandboxId!, mode, fullContext, cwd),
    enabled: !!sandboxId,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    ...options,
  });
};

// Line totals for the diff view's Uncommitted and Branch modes.
export const useGitDiffStatsQuery = (sandboxId: string | undefined, cwd?: string) => {
  return useQuery({
    queryKey: queryKeys.sandbox.gitDiffStats(sandboxId, cwd),
    queryFn: () => sandboxService.getGitDiffStats(sandboxId!, cwd),
    enabled: !!sandboxId,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
};

// Every checkout of the user with work not pushed yet. Turns end and pushes
// happen elsewhere too, so it's never trusted for long.
export const useOpenChangesQuery = () =>
  useQuery({
    queryKey: queryKeys.openChanges,
    queryFn: () => sandboxService.getOpenChanges(),
    staleTime: 10_000,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });

export const useGitFetchBaseMutation = createMutation<
  GitFetchBaseData,
  Error,
  { sandboxId: string; cwd?: string }
>(
  ({ sandboxId, cwd }) => sandboxService.fetchGitBase(sandboxId, cwd),
  async (queryClient, data, variables) => {
    if (data.fetched) {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.sandbox.gitDiffStats(variables.sandboxId, variables.cwd),
      });
    }
  },
);

export const useGitRemoteUrlQuery = (sandboxId: string, enabled: boolean, cwd?: string) => {
  return useQuery({
    queryKey: queryKeys.sandbox.gitRemoteUrl(sandboxId, cwd),
    queryFn: () => sandboxService.getGitRemoteUrl(sandboxId, cwd),
    enabled: !!sandboxId && enabled,
    staleTime: 300_000,
  });
};

export const useGitCommitMutation = createMutation<
  GitCommitResult,
  Error,
  { sandboxId: string; message: string; cwd?: string }
>(
  ({ sandboxId, message, cwd }) => sandboxService.gitCommit(sandboxId, message, cwd),
  async (queryClient, _data, variables) => {
    await invalidateGitState(queryClient, variables.sandboxId);
  },
);

// Diff paths are cwd-relative, file contents workspace-root-relative — invalidate all
// fileContent under this sandbox.
export const invalidateAfterGitRestore = (queryClient: QueryClient, sandboxId: string) =>
  Promise.all([
    invalidateGitState(queryClient, sandboxId),
    queryClient.invalidateQueries({ queryKey: queryKeys.sandbox.filesMetadataAll(sandboxId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.sandbox.fileContentAll(sandboxId) }),
  ]);

export const useGitRestoreFileMutation = createMutation<
  GitCommitResult,
  Error,
  { sandboxId: string; filePath: string; oldPath?: string; cwd?: string }
>(
  ({ sandboxId, filePath, oldPath, cwd }) =>
    sandboxService.gitRestoreFile(sandboxId, filePath, oldPath, cwd),
  async (queryClient, _data, variables) => {
    await invalidateAfterGitRestore(queryClient, variables.sandboxId);
  },
);

export const useGitRestoreAllMutation = createMutation<
  GitCommitResult,
  Error,
  { sandboxId: string; cwd?: string }
>(
  ({ sandboxId, cwd }) => sandboxService.gitRestoreAll(sandboxId, cwd),
  async (queryClient, _data, variables) => {
    await invalidateAfterGitRestore(queryClient, variables.sandboxId);
  },
);

export const useGitCreateBranchMutation = createMutation<
  GitCreateBranchResult,
  Error,
  { sandboxId: string; name: string; baseBranch?: string; cwd?: string }
>(
  ({ sandboxId, name, baseBranch, cwd }) =>
    sandboxService.gitCreateBranch(sandboxId, name, baseBranch, cwd),
  async (queryClient, _data, variables) => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: queryKeys.sandbox.gitBranchesAll(variables.sandboxId),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.sandbox.filesMetadataAll(variables.sandboxId),
      }),
      invalidateGitState(queryClient, variables.sandboxId),
    ]);
  },
);
