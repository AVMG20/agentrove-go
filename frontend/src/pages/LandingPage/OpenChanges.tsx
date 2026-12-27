import { useNavigate } from 'react-router-dom';
import { GitBranch } from 'lucide-react';
import { Button } from '@/components/ui/primitives/Button/Button';
import { DiffTotals } from '@/components/git/DiffTotals';
import { ProjectMark } from '@/components/layout/Sidebar/ProjectMark';
import { useOpenChangesQuery } from '@/hooks/queries/useSandboxQueries';
import { useWorkspacesList } from '@/hooks/queries/useWorkspaceQueries';
import { pendingGitLabel, useCommitAndPush } from '@/hooks/useCommitAndPush';
import { useWorkingChatIds } from '@/hooks/useWorkingChatIds';
import type { OpenChanges as Checkout } from '@/types/sandbox.types';
import type { Workspace } from '@/types/workspace.types';
import styles from './OpenChanges.module.scss';

function CheckoutRow({
  checkout,
  workspace,
  isWorking,
}: {
  checkout: Checkout;
  workspace: Workspace | undefined;
  isWorking: boolean;
}) {
  const navigate = useNavigate();
  const { run, isRunning } = useCommitAndPush(checkout.sandbox_id, checkout.cwd ?? undefined);
  const { uncommitted, unpushed } = checkout;
  const work = {
    uncommitted: uncommitted.files_changed > 0,
    unpushed,
    hasRemote: checkout.has_remote,
  };
  return (
    <li className={styles.row}>
      <Button
        variant="unstyled"
        className={styles.open}
        onClick={() =>
          checkout.chat_id
            ? navigate(`/chat/${checkout.chat_id}`)
            : navigate('/', { state: { workspaceId: checkout.workspace_id } })
        }
      >
        <ProjectMark name={checkout.name} icon={workspace?.icon} color={workspace?.color} />
        <span className={styles.name}>{checkout.name}</span>
        {checkout.branch && (
          <span className={styles.branch} title={checkout.branch}>
            <GitBranch aria-hidden className={styles['branch-icon']} />
            <span className={styles['branch-name']}>{checkout.branch}</span>
          </span>
        )}
        <span className={styles.pending}>
          {work.uncommitted && <DiffTotals totals={uncommitted} />}
          {unpushed > 0 && (
            <span>
              {unpushed} {unpushed === 1 ? 'commit' : 'commits'}
            </span>
          )}
        </span>
      </Button>
      <Button
        variant="secondary"
        size="sm"
        className={styles.action}
        disabled={isRunning || isWorking}
        title={isWorking ? 'An agent is working here' : undefined}
        onClick={() => run(work)}
      >
        {isRunning ? 'Working…' : pendingGitLabel(work)}
      </Button>
    </li>
  );
}

// Work that isn't on a remote yet, in any project: what's still open.
export function OpenChanges() {
  const { data: checkouts = [] } = useOpenChangesQuery();
  const workspaces = useWorkspacesList();
  const workingChatIds = useWorkingChatIds();
  if (checkouts.length === 0) return null;
  return (
    <section className={styles.changes} aria-labelledby="open-changes">
      <h2 id="open-changes" className={styles.heading}>
        Not pushed yet
      </h2>
      <ul className={styles.list}>
        {checkouts.map((checkout) => (
          <CheckoutRow
            key={`${checkout.workspace_id}:${checkout.cwd ?? ''}`}
            checkout={checkout}
            workspace={workspaces.find((w) => w.id === checkout.workspace_id)}
            isWorking={!!checkout.chat_id && workingChatIds.has(checkout.chat_id)}
          />
        ))}
      </ul>
    </section>
  );
}
