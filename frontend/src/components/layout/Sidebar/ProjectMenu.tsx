import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { Check, Ellipsis, Folder, FolderPlus, Search, SquareDashed } from 'lucide-react';
import clsx from 'clsx';
import { Button } from '@/components/ui/primitives/Button/Button';
import { FloatingTooltip } from '@/components/ui/FloatingTooltip/FloatingTooltip';
import { BaseModal } from '@/components/ui/shared/BaseModal/BaseModal';
import { ModalHeader } from '@/components/ui/shared/ModalHeader/ModalHeader';
import { NewProject } from '@/components/chat/workspace-selector/NewProject';
import { useDropdown } from '@/hooks/useDropdown';
import { useIsMobile } from '@/hooks/useIsMobile';
import { NO_PROJECT } from '@/store/uiStore';
import type { Workspace } from '@/types/workspace.types';
import { ProjectMark } from './ProjectMark';
import { SidebarMenu } from './SidebarMenu';
import styles from './ProjectMenu.module.scss';

interface ProjectMenuProps {
  workspaces: Workspace[];
  // The project whose threads are shown: its id, NO_PROJECT, or null for all.
  selected: string | null;
  onSelect: (project: string | null) => void;
  onOpenOptions: (anchor: DOMRect, workspaceId: string) => void;
}

// The folder button: whose threads the sidebar shows, and where to add a project.
export function ProjectMenu({ workspaces, selected, onSelect, onOpenOptions }: ProjectMenuProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const { isOpen, dropdownRef, setIsOpen } = useDropdown(panelRef);
  const [isAdding, setIsAdding] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const project = workspaces.find((ws) => ws.id === selected);
  const name = selected === NO_PROJECT ? 'No project' : (project?.name ?? 'All projects');
  const close = () => setIsOpen(false);

  const toggle = (event: React.MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setPosition({ top: rect.bottom + 6, left: rect.left });
    setIsOpen(!isOpen);
  };

  return (
    <div ref={dropdownRef}>
      <FloatingTooltip content={isOpen ? '' : name}>
        <Button
          onClick={toggle}
          variant="unstyled"
          className={clsx(styles.trigger, isOpen && styles['trigger--open'])}
          aria-label={`Projects: ${name}`}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
        >
          {project ? (
            <ProjectMark
              name={project.name}
              icon={project.icon}
              color={project.color}
              className={styles['trigger-mark']}
            />
          ) : selected === NO_PROJECT ? (
            <SquareDashed className={clsx(styles.icon, styles['icon--active'])} />
          ) : (
            <Folder className={styles.icon} />
          )}
        </Button>
      </FloatingTooltip>

      {isOpen &&
        // The sliding sidebar would re-anchor a fixed panel inside it.
        createPortal(
          <ProjectList
            ref={panelRef}
            position={position}
            workspaces={workspaces}
            selected={selected}
            onSelect={(next) => {
              onSelect(next);
              close();
            }}
            onAdd={() => {
              close();
              setIsAdding(true);
            }}
            onOpenOptions={(anchor, workspaceId) => {
              close();
              onOpenOptions(anchor, workspaceId);
            }}
            onClose={close}
          />,
          document.body,
        )}

      <BaseModal
        isOpen={isAdding}
        onClose={() => setIsAdding(false)}
        size="md"
        ariaLabel="Add project"
      >
        <ModalHeader title="Add project" onClose={() => setIsAdding(false)} />
        <div className={styles['add-body']}>
          <NewProject
            onCreated={(id) => {
              setIsAdding(false);
              onSelect(id);
            }}
            onNavigate={() => setIsAdding(false)}
          />
        </div>
      </BaseModal>
    </div>
  );
}

function ProjectList({
  ref,
  position,
  workspaces,
  selected,
  onSelect,
  onAdd,
  onOpenOptions,
  onClose,
}: ProjectMenuProps & {
  ref: Ref<HTMLDivElement>;
  position: { top: number; left: number };
  onAdd: () => void;
  onClose: () => void;
}) {
  const isMobile = useIsMobile();
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const needle = query.trim().toLowerCase();
  const matches = needle
    ? workspaces.filter((ws) => ws.name.toLowerCase().includes(needle))
    : workspaces;

  // On a phone the keyboard would cover the list before anything was asked of it.
  useEffect(() => {
    if (!isMobile) searchRef.current?.focus();
  }, [isMobile]);

  // Arrow keys walk the search field and the rows.
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-stop]')];
    const step = event.key === 'ArrowDown' ? 1 : -1;
    event.preventDefault();
    stops[stops.indexOf(document.activeElement as HTMLElement) + step]?.focus();
  };

  return (
    <SidebarMenu
      ref={ref}
      position={position}
      onClose={onClose}
      role="dialog"
      aria-label="Projects"
      title="Projects"
    >
      <div className={styles.body} onKeyDown={handleKeyDown}>
        <div className={styles.search}>
          <Search className={styles.icon} aria-hidden />
          <input
            ref={searchRef}
            data-stop
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && needle && matches[0]) onSelect(matches[0].id);
            }}
            placeholder="Search projects…"
            aria-label="Search projects"
            autoComplete="off"
            spellCheck={false}
            className={styles['search-input']}
          />
        </div>
        <div className={styles.rows}>
          {!needle && (
            <>
              <Row
                icon={<FolderPlus className={styles.icon} />}
                label="Add project"
                onClick={onAdd}
              />
              <Row
                icon={<Folder className={styles.icon} />}
                label="All projects"
                isSelected={selected === null}
                onClick={() => onSelect(null)}
              />
              <Row
                icon={<SquareDashed className={styles.icon} />}
                label="No project"
                isSelected={selected === NO_PROJECT}
                onClick={() => onSelect(NO_PROJECT)}
              />
            </>
          )}
          {matches.map((ws) => (
            <Row
              key={ws.id}
              icon={
                <ProjectMark
                  name={ws.name}
                  icon={ws.icon}
                  color={ws.color}
                  className={styles.mark}
                />
              }
              label={ws.name}
              isSelected={selected === ws.id}
              onClick={() => onSelect(ws.id)}
              onOptions={(anchor) => onOpenOptions(anchor, ws.id)}
            />
          ))}
          {needle && matches.length === 0 && <p className={styles.empty}>No matching projects</p>}
        </div>
      </div>
    </SidebarMenu>
  );
}

function Row({
  icon,
  label,
  isSelected,
  onClick,
  onOptions,
}: {
  icon: ReactNode;
  label: string;
  // Absent on a row that isn't a choice.
  isSelected?: boolean;
  onClick: () => void;
  onOptions?: (anchor: DOMRect) => void;
}) {
  return (
    <div className={styles.row}>
      <Button
        variant="unstyled"
        data-stop
        onClick={onClick}
        aria-pressed={isSelected}
        className={styles.item}
      >
        <span className={styles['item-icon']}>{icon}</span>
        <span className={styles.label}>{label}</span>
        {isSelected && <Check className={styles.check} aria-hidden />}
      </Button>
      {onOptions && (
        <Button
          variant="unstyled"
          onClick={(event) => onOptions(event.currentTarget.getBoundingClientRect())}
          aria-label={`Options for ${label}`}
          className={styles.options}
        >
          <Ellipsis className={styles.icon} />
        </Button>
      )}
    </div>
  );
}
