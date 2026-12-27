export interface TerminalSize {
  cols: number;
  rows: number;
}

export interface FileMetadata {
  path: string;
  type: string;
  is_binary?: boolean;
}

export interface FileContent {
  path: string;
  content: string;
  type: string;
  is_binary: boolean;
  // Not valid UTF-8: content has replacement characters.
  lossy?: boolean;
  // Changes with the content.
  version?: string;
}

// `all` = uncommitted changes (worktree + index vs HEAD); shown as "Uncommitted".
export type DiffMode = 'all' | 'branch';

export interface GitDiffData {
  diff: string;
  has_changes: boolean;
  is_git_repo: boolean;
  error?: string;
}

export interface GitDiffTotals {
  additions: number;
  deletions: number;
  files_changed: number;
}

export interface GitDiffStatsData {
  uncommitted: GitDiffTotals;
  branch: GitDiffTotals;
  is_git_repo: boolean;
  head_sha: string | null;
  // '' on a detached HEAD.
  current_branch: string;
  has_remote: boolean;
  // Commits no remote branch has yet.
  unpushed: number;
}

// A checkout with work that isn't on its remote: a project, or a thread's
// worktree in one.
export interface OpenChanges {
  workspace_id: string;
  sandbox_id: string;
  name: string;
  cwd: string | null;
  // The worktree's thread, else the project's latest one.
  chat_id: string | null;
  branch: string;
  has_remote: boolean;
  unpushed: number;
  uncommitted: GitDiffTotals;
}

export interface GitFetchBaseData {
  fetched: boolean;
}

export interface GitBranchesData {
  branches: string[];
  current_branch: string;
  is_git_repo: boolean;
}

export interface GitCheckoutData {
  success: boolean;
  current_branch: string;
  error?: string;
}

export interface GitCommitResult {
  success: boolean;
  output: string;
  error?: string;
}

export interface GitPushPullResult {
  success: boolean;
  output: string;
  error?: string;
}

export interface GitCreateBranchResult {
  success: boolean;
  current_branch: string;
  error?: string;
}

export interface GitRemoteUrlData {
  owner: string;
  repo: string;
  remote_url: string;
}
