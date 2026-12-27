import { memo, useEffect, useState, type ReactNode } from 'react';
import {
  AppWindow,
  Check,
  CloudUpload,
  CornerLeftUp,
  ExternalLink,
  FileDiff,
  Folder,
  GitBranch,
  GitPullRequest,
  Pencil,
} from 'lucide-react';
import clsx from 'clsx';
import { Button } from '@/components/ui/primitives/Button/Button';
import { FloatingTooltip } from '@/components/ui/FloatingTooltip/FloatingTooltip';
import { Spinner } from '@/components/ui/primitives/Spinner/Spinner';
import { DiffTotals } from '@/components/git/DiffTotals';
import { ProjectMark } from '@/components/layout/Sidebar/ProjectMark';
import { pendingGitLabel, useCommitAndPush } from '@/hooks/useCommitAndPush';
import { useIsChatWorking } from '@/hooks/useWorkingChatIds';
import { ProviderIcon } from '@/components/ui/icons/ProviderIcon';
import { useChatArtifactsQuery } from '@/hooks/queries/useArtifactQueries';
import { useChatSubagentsQuery } from '@/hooks/queries/useSubagentQueries';
import { useOpenSubagentId } from '@/hooks/useOpenSubagent';
import { useOpenArtifactId } from '@/hooks/useOpenArtifact';
import { useSecondTick } from '@/hooks/useSecondTick';
import { SubagentRow } from '@/components/chat/subagents/SubagentRow';
import { useModelMap } from '@/hooks/queries/useModelQueries';
import {
  useGitBranchesQuery,
  useGitDiffStatsQuery,
  useGitFetchBaseMutation,
} from '@/hooks/queries/useSandboxQueries';
import { useBranchPullRequests } from '@/hooks/queries/useGitHubQueries';
import { useBoxQuery } from '@/hooks/queries/useWorkspaceQueries';
import { useChatAgentKind } from '@/hooks/useChatAgentKind';
import { useChatSessionState } from '@/hooks/useChatSessionContext';
import { useUIStore } from '@/store/uiStore';
import type { Chat } from '@/types/chat.types';
import type { DiffMode, GitDiffTotals } from '@/types/sandbox.types';
import type { Workspace } from '@/types/workspace.types';
import { getRelativeTime } from '@/utils/date';
import { getContextUsageDisplay } from '@/utils/contextUsage';
import { openExternalUrl } from '@/utils/openExternal';
import { projectPath, tildePath } from '@/utils/box';
import styles from './SessionPanel.module.scss';

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={styles.section}>
      <header className={styles['section-header']}>
        <h3 className={styles['section-title']}>{title}</h3>
        {action}
      </header>
      {children}
    </section>
  );
}

function Row({ icon, children, hint }: { icon: ReactNode; children: ReactNode; hint?: string }) {
  return (
    <div className={styles.row}>
      <span className={styles['row-icon']}>{icon}</span>
      {hint ? (
        <FloatingTooltip content={hint} className={styles['row-text']}>
          {children}
        </FloatingTooltip>
      ) : (
        <span className={styles['row-text']}>{children}</span>
      )}
    </div>
  );
}

function ModelRow({
  chatId,
  sessionAgentKind,
  provider,
}: {
  chatId: string;
  sessionAgentKind: Chat['session_agent_kind'];
  provider: Chat['provider'];
}) {
  const { selectedModelId } = useChatSessionState();
  const modelMap = useModelMap();
  const agentKind = useChatAgentKind(chatId, sessionAgentKind, provider);
  const model = modelMap.get(selectedModelId);
  if (!selectedModelId) return null;
  return (
    <Row icon={agentKind ? <ProviderIcon provider={agentKind} className={styles.glyph} /> : null}>
      {model?.name ?? selectedModelId}
    </Row>
  );
}

// Where the thread runs: its project's folder (or worktree) and its model.
function PlaceSection({ chat, workspace }: { chat: Chat; workspace: Workspace | undefined }) {
  const path = workspace ? projectPath(workspace, chat.worktree_cwd) : undefined;
  return (
    <section className={styles.section}>
      {workspace && (
        <Row
          icon={
            chat.no_project ? (
              <Folder className={styles.glyph} />
            ) : (
              <ProjectMark
                name={workspace.name}
                icon={workspace.icon}
                color={workspace.color}
                className={styles.mark}
              />
            )
          }
          hint={path}
        >
          {workspace.name}
          {path && <span className={styles.secondary}>{` · ${tildePath(path)}`}</span>}
        </Row>
      )}
      <ModelRow
        chatId={chat.id}
        sessionAgentKind={chat.session_agent_kind}
        provider={chat.provider}
      />
    </section>
  );
}

function ContextSection({ chat }: { chat: Chat }) {
  const { contextUsage } = useChatSessionState();
  if (!contextUsage) return null;
  const { percentage, tone, label, tooltip } = getContextUsageDisplay(contextUsage);
  return (
    <section className={clsx(styles.section, styles.context)}>
      <span>Context</span>
      <div
        className={styles['context-track']}
        role="progressbar"
        aria-label={`Context used in ${chat.title}`}
        aria-valuenow={Math.round(percentage)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={clsx(styles['context-fill'], styles[`context-fill--${tone}`])}
          style={{ width: `${percentage}%` }}
        />
      </div>
      <FloatingTooltip content={tooltip} className={styles['context-value']}>
        {label}
      </FloatingTooltip>
    </section>
  );
}

// Only shown once the agent has published something from this chat. A row
// shows the artifact in place of the chat (again: goes back); a modified click, like
// any link, opens the standalone page.
function ArtifactsSection({ chatId }: { chatId: string }) {
  const { data: published } = useChatArtifactsQuery(chatId);
  const openId = useOpenArtifactId(chatId);
  if (!published || published.length === 0) return null;
  return (
    <Section title="Artifacts">
      {published.map((artifact) => (
        <a
          key={artifact.id}
          href={`/artifacts/${artifact.id}`}
          className={clsx(
            styles['thread-row'],
            artifact.id === openId && styles['thread-row--selected'],
          )}
          aria-current={artifact.id === openId || undefined}
          onClick={(e) => {
            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            useUIStore.getState().setSessionSheetOpen(false);
            useUIStore.getState().toggleArtifact(chatId, artifact.id);
          }}
        >
          <span className={styles['row-icon']}>
            <AppWindow className={styles.glyph} />
          </span>
          <span className={styles['row-text']}>{artifact.title}</span>
          <span className={styles.timestamp}>{getRelativeTime(artifact.updated_at)}</span>
        </a>
      ))}
    </Section>
  );
}

// Rows past this fold behind "Show N more"; a busy thread can run dozens.
const SUBAGENTS_SHOWN = 5;

// The thread's subagents, those at work first. A row shows the subagent in
// place of the chat; the one on screen leads back.
function SubagentsSection({ chatId }: { chatId: string }) {
  const { data: subagents = [] } = useChatSubagentsQuery(chatId);
  const openId = useOpenSubagentId(chatId);
  const modelMap = useModelMap();
  const [showAll, setShowAll] = useState(false);
  const running = subagents.filter((s) => s.status === 'running').length;
  const now = useSecondTick(running > 0);
  if (subagents.length === 0) return null;
  const ordered = [...subagents].sort(
    (a, b) => Number(b.status === 'running') - Number(a.status === 'running'),
  );
  const shown = showAll ? ordered : ordered.slice(0, SUBAGENTS_SHOWN);
  const hidden = ordered.length - shown.length;
  return (
    <Section
      title="Subagents"
      action={running > 0 && <span className={styles.count}>{running} running</span>}
    >
      {openId && (
        <Button
          variant="unstyled"
          type="button"
          className={styles['thread-row']}
          onClick={() => {
            useUIStore.getState().setSessionSheetOpen(false);
            useUIStore.getState().showView('agent');
          }}
        >
          <span className={styles['row-icon']}>
            <CornerLeftUp className={styles.glyph} />
          </span>
          <span className={styles['row-text']}>Main thread</span>
        </Button>
      )}
      {shown.map((subagent) => (
        <SubagentRow
          key={subagent.id}
          subagent={subagent}
          model={subagent.model && (modelMap.get(subagent.model)?.name ?? subagent.model)}
          now={now}
          selected={subagent.id === openId}
          onSelect={() => {
            useUIStore.getState().setSessionSheetOpen(false);
            useUIStore.getState().toggleSubagent(chatId, subagent.id);
          }}
        />
      ))}
      {ordered.length > SUBAGENTS_SHOWN && (
        <Button
          data-keep-open
          variant="unstyled"
          type="button"
          className={styles['more-button']}
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? 'Show less' : `Show ${hidden} more`}
        </Button>
      )}
    </Section>
  );
}

function openDiff(chatId: string, mode: DiffMode) {
  useUIStore.setState({ pendingDiffMode: { chatId, mode } });
  useUIStore.getState().setSessionSheetOpen(false);
  useUIStore.getState().showView('diff');
}

function ChangesRow({
  label,
  totals,
  onOpen,
}: {
  label: string;
  totals: GitDiffTotals;
  onOpen: () => void;
}) {
  return (
    <Button
      variant="unstyled"
      type="button"
      className={styles['thread-row']}
      onClick={onOpen}
      aria-label={`Open ${label.toLowerCase()} changes`}
    >
      <span className={styles['row-icon']}>
        <FileDiff className={styles.glyph} />
      </span>
      <span className={styles['row-text']}>
        Changes <span className={styles.secondary}>{label}</span>
      </span>
      <DiffTotals totals={totals} />
    </Button>
  );
}

// The branch, what of it isn't on the remote yet and one button to put it there.
function GitSection({
  chatId,
  sandboxId,
  worktreeCwd,
  branch,
}: {
  chatId: string;
  sandboxId: string;
  worktreeCwd: string | undefined;
  branch: string;
}) {
  const { data: stats } = useGitDiffStatsQuery(sandboxId, worktreeCwd);
  const { mutate: fetchBase } = useGitFetchBaseMutation();
  const { run, isRunning } = useCommitAndPush(sandboxId, worktreeCwd);
  const isWorking = useIsChatWorking(chatId);
  // Fetching runs git in the box; just looking at a chat shouldn't wake a
  // stopped one, so wait until it runs anyway (the next turn).
  const { data: box } = useBoxQuery();
  const canFetch = box?.state === 'running';
  useEffect(() => {
    if (canFetch) fetchBase({ sandboxId, cwd: worktreeCwd });
  }, [fetchBase, sandboxId, worktreeCwd, canFetch]);
  const { openPR, mergedPR } = useBranchPullRequests(sandboxId, worktreeCwd, branch);

  const hasUncommitted = !!stats && stats.uncommitted.files_changed > 0;
  const work = {
    uncommitted: hasUncommitted,
    unpushed: stats?.unpushed ?? 0,
    hasRemote: !!stats?.has_remote,
  };
  const actionLabel = pendingGitLabel(work);
  const mergedAtHead = mergedPR && mergedPR.head.sha === stats?.head_sha ? mergedPR : undefined;
  const linkedPR = openPR ?? mergedAtHead;
  const hasBranchChanges = !!stats && stats.branch.files_changed > 0;
  return (
    <section className={styles.section}>
      <Row icon={<GitBranch className={styles.glyph} />} hint={branch}>
        {branch}
      </Row>
      {actionLabel && (
        <div className={styles.commit}>
          <Button
            variant="unstyled"
            type="button"
            className={styles['commit-main']}
            disabled={isRunning || isWorking}
            title={isWorking ? 'The agent is still working' : undefined}
            onClick={() => run(work)}
          >
            <span className={styles['row-icon']}>
              {isRunning ? <Spinner size="xs" /> : <CloudUpload className={styles.glyph} />}
            </span>
            {isRunning ? 'Working…' : actionLabel}
          </Button>
          {hasUncommitted && (
            <FloatingTooltip content="Write the commit message yourself">
              <Button
                variant="unstyled"
                type="button"
                className={styles['commit-more']}
                aria-label="Write the commit message yourself"
                onClick={() => useUIStore.getState().setCreateCommitDialogOpen(true)}
              >
                <Pencil className={styles.glyph} />
              </Button>
            </FloatingTooltip>
          )}
        </div>
      )}
      {hasUncommitted && (
        <ChangesRow
          label="Uncommitted"
          totals={stats.uncommitted}
          onOpen={() => openDiff(chatId, 'all')}
        />
      )}
      {hasBranchChanges && (
        <ChangesRow
          label="On this branch"
          totals={stats.branch}
          onOpen={() => openDiff(chatId, 'branch')}
        />
      )}
      {stats && !actionLabel && (
        <Row icon={<Check className={styles.glyph} />}>
          <span className={styles.secondary}>
            {stats.has_remote ? 'Everything is pushed' : 'Everything is committed'}
          </span>
        </Row>
      )}
      {linkedPR ? (
        <Button
          variant="unstyled"
          type="button"
          className={styles['thread-row']}
          onClick={() => openExternalUrl(linkedPR.html_url)}
        >
          <span className={styles['row-icon']}>
            <GitPullRequest className={styles.glyph} />
          </span>
          <span className={styles['row-text']}>
            Pull request #{linkedPR.number}
            {!openPR && <span className={styles.secondary}> · Merged</span>}
          </span>
          <ExternalLink className={styles['external-icon']} />
        </Button>
      ) : (
        hasBranchChanges &&
        stats.has_remote && (
          <Button
            variant="unstyled"
            type="button"
            className={styles['thread-row']}
            onClick={() => useUIStore.getState().setCreatePRDialogOpen(true)}
          >
            <span className={styles['row-icon']}>
              <GitPullRequest className={styles.glyph} />
            </span>
            <span className={styles['row-text']}>Create a pull request</span>
          </Button>
        )
      )}
    </section>
  );
}

interface SessionPanelProps {
  chat: Chat;
  workspace: Workspace | undefined;
}

// Holds the panel's place while the chat loads, so the chat doesn't shift
// sideways when the panel fills in.
export function SessionPanelPlaceholder() {
  return (
    <aside
      className={clsx(styles.panel, styles['panel--loading'])}
      aria-label="Session details"
      aria-busy
    />
  );
}

export const SessionPanel = memo(function SessionPanel({ chat, workspace }: SessionPanelProps) {
  const worktreeCwd = chat.worktree_cwd ?? undefined;
  const { data: branches } = useGitBranchesQuery(chat.sandbox_id, true, worktreeCwd);
  const branch = branches?.is_git_repo ? branches.current_branch : null;
  return (
    <aside className={styles.panel} aria-label="Session details">
      <PlaceSection chat={chat} workspace={workspace} />
      {branch && (
        <GitSection
          chatId={chat.id}
          sandboxId={chat.sandbox_id}
          worktreeCwd={worktreeCwd}
          branch={branch}
        />
      )}
      <SubagentsSection chatId={chat.id} />
      <ArtifactsSection chatId={chat.id} />
      <ContextSection chat={chat} />
    </aside>
  );
});
