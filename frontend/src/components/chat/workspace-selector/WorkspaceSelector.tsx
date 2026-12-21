import { useWorkspacesList } from '@/hooks/queries/useWorkspaceQueries';
import { WorkspacePicker } from './WorkspacePicker';
import { NewProject } from './NewProject';
import type { SandboxedRepo } from '@/utils/sandboxedThread';

interface WorkspaceSelectorProps {
  // null = no project; undefined = nothing picked yet.
  selectedWorkspaceId: string | null | undefined;
  onWorkspaceChange: (workspaceId: string | null) => void;
  sandboxedRepo?: SandboxedRepo;
  onSelectSandboxed?: (repo: SandboxedRepo) => void;
}

export function WorkspaceSelector({
  selectedWorkspaceId,
  onWorkspaceChange,
  sandboxedRepo,
  onSelectSandboxed,
}: WorkspaceSelectorProps) {
  const workspaces = useWorkspacesList();

  return (
    <WorkspacePicker
      workspaces={workspaces}
      selectedWorkspaceId={selectedWorkspaceId}
      onSelect={onWorkspaceChange}
      sandboxedRepo={sandboxedRepo}
      onSelectSandboxed={onSelectSandboxed}
      footer={(close) => (
        <NewProject
          onCreated={(id) => {
            onWorkspaceChange(id);
            close();
          }}
          onNavigate={close}
        />
      )}
    />
  );
}
