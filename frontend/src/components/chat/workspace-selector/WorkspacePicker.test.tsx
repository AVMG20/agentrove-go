// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SANDBOXED_SELECTION } from '@/utils/sandboxedThread';
import { WorkspacePicker } from './WorkspacePicker';

afterEach(cleanup);

function open(props: Partial<Parameters<typeof WorkspacePicker>[0]> = {}) {
  const onSelect = vi.fn();
  const onSelectSandboxed = vi.fn();
  render(
    <WorkspacePicker
      workspaces={[]}
      selectedWorkspaceId={undefined}
      onSelect={onSelect}
      onSelectSandboxed={onSelectSandboxed}
      {...props}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Choose a project/ }));
  return { onSelect, onSelectSandboxed };
}

describe('WorkspacePicker sandboxed threads', () => {
  it('starts an empty sandbox', () => {
    const { onSelectSandboxed, onSelect } = open();
    fireEvent.click(screen.getByRole('button', { name: /Sandboxed/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Start empty' }));
    expect(onSelectSandboxed).toHaveBeenCalledWith({ gitUrl: '', gitToken: '' });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('clones a repo with a one-off token', () => {
    const { onSelectSandboxed } = open();
    fireEvent.click(screen.getByRole('button', { name: /Sandboxed/ }));
    fireEvent.change(screen.getByLabelText('Git repository URL (optional)'), {
      target: { value: ' https://github.com/o/r.git ' },
    });
    fireEvent.change(screen.getByLabelText('Access token for a private repository (optional)'), {
      target: { value: 'tok' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Clone into sandbox' }));
    expect(onSelectSandboxed).toHaveBeenCalledWith({
      gitUrl: 'https://github.com/o/r.git',
      gitToken: 'tok',
    });
  });

  it('shows the sandbox as the pick', () => {
    render(
      <WorkspacePicker
        workspaces={[]}
        selectedWorkspaceId={SANDBOXED_SELECTION}
        onSelect={vi.fn()}
        onSelectSandboxed={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: /Sandboxed/ })).toBeTruthy();
  });

  it('is not offered without a sandbox handler', () => {
    render(<WorkspacePicker workspaces={[]} selectedWorkspaceId={undefined} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Choose a project/ }));
    expect(screen.queryByRole('button', { name: /Sandboxed/ })).toBeNull();
  });
});
