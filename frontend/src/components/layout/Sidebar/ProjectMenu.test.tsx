// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NO_PROJECT } from '@/store/uiStore';
import type { Workspace } from '@/types/workspace.types';
import { ProjectMenu } from './ProjectMenu';

vi.mock('@/components/chat/workspace-selector/NewProject', () => ({
  NewProject: ({ onCreated }: { onCreated: (id: string) => void }) => (
    <button onClick={() => onCreated('new')}>Create it</button>
  ),
}));

const workspaces = [
  { id: 'a', name: 'agentrove-go' },
  { id: 'b', name: 'bitploy' },
] as Workspace[];

function open(selected: string | null = null) {
  const onSelect = vi.fn();
  const onOpenOptions = vi.fn();
  render(
    <ProjectMenu
      workspaces={workspaces}
      selected={selected}
      onSelect={onSelect}
      onOpenOptions={onOpenOptions}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /^Projects:/ }));
  return { onSelect, onOpenOptions };
}

afterEach(cleanup);

describe('ProjectMenu', () => {
  it('narrows to a project, to none, and back to all', () => {
    const { onSelect } = open('a');
    expect(screen.getByRole('button', { name: 'agentrove-go' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'bitploy' }));
    expect(onSelect).toHaveBeenLastCalledWith('b');
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^Projects:/ }));
    fireEvent.click(screen.getByRole('button', { name: 'No project' }));
    expect(onSelect).toHaveBeenLastCalledWith(NO_PROJECT);

    fireEvent.click(screen.getByRole('button', { name: /^Projects:/ }));
    fireEvent.click(screen.getByRole('button', { name: 'All projects' }));
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it('searches by name, and Enter picks the first match', () => {
    const { onSelect } = open();
    const search = screen.getByLabelText('Search projects');
    fireEvent.change(search, { target: { value: 'BIT' } });
    expect(screen.queryByRole('button', { name: 'agentrove-go' })).toBeNull();
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('b');
  });

  it("opens a project's options, also for one without threads", () => {
    const { onOpenOptions } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Options for bitploy' }));
    expect(onOpenOptions).toHaveBeenCalledWith(expect.anything(), 'b');
  });

  it('adds a project and shows it', () => {
    const { onSelect } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create it' }));
    expect(onSelect).toHaveBeenCalledWith('new');
  });
});
