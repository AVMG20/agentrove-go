import { Fragment, useEffect } from 'react';
import { useMatch } from 'react-router-dom';
import { PanelRight } from 'lucide-react';
import clsx from 'clsx';
import { Button } from '@/components/ui/primitives/Button/Button';
import { Tooltip } from '@/components/ui/Tooltip/Tooltip';
import {
  ALL_COMMANDS,
  formatShortcut,
  SESSION_PANEL_SHORTCUT,
} from '@/components/ui/command-menu/commandRegistry';
import { useUIStore } from '@/store/uiStore';
import { useIsMobile } from '@/hooks/useIsMobile';
import { isCoarsePointer } from '@/utils/device';
import { useSettingsQuery } from '@/hooks/queries/useSettingsQueries';
import { useChatArtifactsQuery } from '@/hooks/queries/useArtifactQueries';
import { latestArtifact } from '@/hooks/useOpenArtifact';
import { VIEW_ICONS, VIEW_LABELS } from '@/utils/views';
import type { ViewType } from '@/types/ui.types';

import styles from './ViewSwitcher.module.scss';

const ArtifactIcon = VIEW_ICONS.artifact;

type SwitchableView = Exclude<ViewType, 'agent' | 'subagent' | 'artifact'>;

const SWITCHABLE_VIEWS: SwitchableView[] = ['diff', 'terminal', 'browser'];

// Same shortcut bindings as the command palette so tooltips can't drift.
const VIEW_SHORTCUTS = new Map<ViewType, string>(
  ALL_COMMANDS.flatMap((cmd) =>
    cmd.type === 'view' && cmd.shortcut ? [[cmd.id, formatShortcut(cmd.shortcut)] as const] : [],
  ),
);

const SESSION_PANEL_TOOLTIP = `Session panel · ${formatShortcut(SESSION_PANEL_SHORTCUT)}`;

function viewTooltip(view: SwitchableView): string {
  const shortcut = VIEW_SHORTCUTS.get(view);
  return shortcut ? `${VIEW_LABELS[view]} · ${shortcut}` : VIEW_LABELS[view];
}

export function ViewSwitcher() {
  const shownView = useUIStore((s) => s.view);
  const sessionPanelShown = useUIStore((s) => s.sessionPanelOpen);
  const isLandingPage = useMatch('/');
  const routeChatId = useMatch('/chat/:chatId')?.params.chatId;
  const isMobile = useIsMobile();
  // Shortcut hints mean nothing on a phone, and a tap leaves the CSS
  // tooltip stuck open; the buttons keep their aria-labels.
  const showTooltips = !isMobile && !isCoarsePointer();
  // Hidden when the server runs no box browsers; shown until settings load.
  const browserAvailable = useSettingsQuery().data?.browser_available !== false;
  const views = browserAvailable
    ? SWITCHABLE_VIEWS
    : SWITCHABLE_VIEWS.filter((view) => view !== 'browser');

  return (
    <div className={styles['view-switcher']}>
      <div className={styles.segment} role="group" aria-label="Workspace views">
        {views.map((view) => {
          const Icon = VIEW_ICONS[view];
          const isActive = shownView === view;
          const button = (
            <Button
              variant="unstyled"
              onClick={() => useUIStore.getState().toggleView(view, true)}
              className={styles['view-button']}
              aria-label={`Toggle ${VIEW_LABELS[view]} view`}
              aria-pressed={isActive}
            >
              <Icon className={styles.icon} />
              <span className={styles.label}>{VIEW_LABELS[view]}</span>
            </Button>
          );
          return showTooltips ? (
            <Tooltip key={view} content={viewTooltip(view)} position="bottom-end">
              {button}
            </Tooltip>
          ) : (
            <Fragment key={view}>{button}</Fragment>
          );
        })}
        {routeChatId && !isMobile && (
          <ArtifactButton chatId={routeChatId} showTooltip={showTooltips} />
        )}
      </div>
      {!isLandingPage && !isMobile && (
        <Tooltip content={SESSION_PANEL_TOOLTIP} position="bottom-end">
          <Button
            variant="unstyled"
            onClick={() => useUIStore.getState().toggleSessionPanel()}
            className={styles['view-button']}
            aria-label="Toggle session panel"
            aria-pressed={sessionPanelShown}
          >
            <PanelRight className={styles.icon} />
          </Button>
        </Tooltip>
      )}
    </div>
  );
}

// Only there once the chat has published an artifact. Opens it in place of
// the chat; a dot marks a version the user hasn't had on screen yet.
function ArtifactButton({ chatId, showTooltip }: { chatId: string; showTooltip: boolean }) {
  const { data: artifacts } = useChatArtifactsQuery(chatId);
  const newest = latestArtifact(artifacts)?.updated_at;
  const seen = useUIStore((s) => s.artifactSeenByChat[chatId]);
  const isActive = useUIStore((s) => s.view === 'artifact');
  // What's there on first load counts as seen; only later edits get the dot.
  useEffect(() => {
    if (artifacts && seen === undefined) {
      useUIStore.getState().markArtifactsSeen(chatId, newest ?? '');
    }
  }, [artifacts, chatId, newest, seen]);
  if (!artifacts?.length) return null;
  const unseen = !isActive && seen !== undefined && !!newest && newest > seen;

  const button = (
    <Button
      variant="unstyled"
      onClick={() => useUIStore.getState().toggleArtifact(chatId, null)}
      className={clsx(styles['view-button'], unseen && styles['view-button--dot'])}
      aria-label={unseen ? 'Toggle artifact view (updated)' : 'Toggle artifact view'}
      aria-pressed={isActive}
    >
      <ArtifactIcon className={styles.icon} />
      <span className={styles.label}>{VIEW_LABELS.artifact}</span>
    </Button>
  );
  return showTooltip ? (
    <Tooltip content={artifacts.length > 1 ? 'Artifacts' : 'Artifact'} position="bottom-end">
      {button}
    </Tooltip>
  ) : (
    button
  );
}
