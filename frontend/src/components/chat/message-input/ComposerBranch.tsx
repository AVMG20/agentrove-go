import { BranchSelector } from '@/components/chat/branch-selector/BranchSelector';
import { useInputState } from '@/hooks/useInputContext';

// The branch the thread works on; nothing outside a git project.
export function ComposerBranch() {
  const state = useInputState();
  if (!state.showBranch) return null;
  return (
    // Picking a branch leaves the cursor in the message.
    <div onMouseDown={(e) => e.preventDefault()}>
      <BranchSelector
        dropdownPosition={state.dropdownPosition}
        dropdownAlign="right"
        disabled={state.isLoading}
        variant="text"
      />
    </div>
  );
}
