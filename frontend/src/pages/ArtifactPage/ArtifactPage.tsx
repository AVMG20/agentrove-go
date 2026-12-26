import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import { Globe, Link2, Loader2, Lock } from 'lucide-react';
import { Button } from '@/components/ui/primitives/Button/Button';
import { Switch } from '@/components/ui/primitives/Switch/Switch';
import { ArtifactFrame } from '@/components/artifacts/ArtifactFrame';
import {
  useArtifactViewQuery,
  useUpdateArtifactMutation,
} from '@/hooks/queries/useArtifactQueries';
import { artifactService } from '@/services/artifactService';
import { authService } from '@/services/authService';
import { useAuthStore } from '@/store/authStore';
import type { ServiceError } from '@/services/base/ServiceError';
import type { ArtifactView } from '@/types/artifact.types';
import { formatRelativeTime } from '@/utils/date';
import iconDark from '/brand/icon-dark.svg';
import iconLight from '/brand/icon-white.svg';
import styles from './ArtifactPage.module.scss';

export function ArtifactPage() {
  const { artifactId } = useParams<{ artifactId: string }>();
  const navigate = useNavigate();
  const isAuthenticated =
    useAuthStore((state) => state.isAuthenticated) && !!authService.getToken();
  const {
    data: view,
    error,
    isFetchedAfterMount,
    refetch,
  } = useArtifactViewQuery(artifactId, true, 'always');
  // The view the page on screen was loaded from. A newer version waits for the
  // Reload button, so it never interrupts someone using the page. Set only from
  // a fresh fetch: the iframe always loads the latest version, and a cached view
  // would announce that same version as new.
  const [loaded, setLoaded] = useState<ArtifactView | null>(null);
  if (
    view &&
    isFetchedAfterMount &&
    (loaded?.id !== view.id || loaded.is_owner !== view.is_owner)
  ) {
    setLoaded(view);
  }
  const updateArtifact = useUpdateArtifactMutation();

  const handleVisibilityChange = async (isPublic: boolean) => {
    if (!view) return;
    try {
      await updateArtifact.mutateAsync({ artifactId: view.id, data: { is_public: isPublic } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to change visibility');
    }
  };

  const handleCopyLink = async () => {
    if (!view) return;
    try {
      await navigator.clipboard.writeText(artifactService.getShareUrl(view.id));
      toast.success(view.is_public ? 'Link copied' : 'Link copied — only you can open it');
    } catch {
      toast.error('Failed to copy link');
    }
  };

  // Fetched again first: the view token may have expired in a background tab.
  const handleReload = async () => {
    const { data } = await refetch();
    if (data) setLoaded(data);
  };

  if (!isFetchedAfterMount) {
    return (
      <div className={styles.page}>
        <div className={styles.status} role="status" aria-live="polite">
          <Loader2 className={styles.spinner} />
        </div>
      </div>
    );
  }

  if (!view || !loaded) {
    const notFound = (error as ServiceError | null)?.status === 404;
    return (
      <div className={styles.page}>
        <div className={styles.status}>
          <Lock className={styles['status-icon']} />
          <h1 className={styles['status-title']}>
            {notFound ? 'Artifact unavailable' : "Couldn't load this artifact"}
          </h1>
          <p className={styles['status-text']}>
            {!notFound
              ? 'Something went wrong. Try again in a moment.'
              : isAuthenticated
                ? "It was deleted, or it's private and belongs to someone else."
                : "It's private or no longer exists. Sign in if it's yours."}
          </p>
          {notFound && !isAuthenticated ? (
            <Button
              size="sm"
              onClick={() =>
                navigate(`/login?next=${encodeURIComponent(`/artifacts/${artifactId}`)}`)
              }
            >
              Sign in
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => navigate('/')}>
              Go to Bitbox
            </Button>
          )}
        </div>
      </div>
    );
  }

  const hasNewVersion = view.version !== loaded.version;

  return (
    <div className={styles.page}>
      <header className={styles.bar}>
        <Link to="/" className={styles.home} aria-label="Go to Bitbox" title="Bitbox">
          <img src={iconDark} alt="" className={clsx(styles.logo, styles['logo--on-light'])} />
          <img src={iconLight} alt="" className={clsx(styles.logo, styles['logo--on-dark'])} />
        </Link>
        <div className={styles.heading}>
          <h1 className={styles.title}>{view.title}</h1>
          <span className={styles.meta}>
            v{loaded.version}
            {!hasNewVersion && ` · Updated ${formatRelativeTime(view.updated_at)}`}
          </span>
        </div>
        <div className={styles.actions}>
          {view.is_owner ? (
            <label className={styles.visibility}>
              {view.is_public ? (
                <Globe className={styles['visibility-icon']} />
              ) : (
                <Lock className={styles['visibility-icon']} />
              )}
              <span className={styles['visibility-label']}>
                {view.is_public ? 'Public' : 'Private'}
              </span>
              <Switch
                size="sm"
                checked={view.is_public}
                disabled={updateArtifact.isPending}
                onCheckedChange={(checked) => void handleVisibilityChange(checked)}
                aria-label={view.is_public ? 'Make private' : 'Make public'}
              />
            </label>
          ) : null}
          <Button
            variant="ghost"
            size="icon"
            className={styles['action-btn']}
            onClick={() => void handleCopyLink()}
            aria-label="Copy link"
            title="Copy link"
          >
            <Link2 className={styles['action-icon']} />
          </Button>
        </div>
      </header>
      {hasNewVersion && (
        <div className={styles.update} role="status">
          <span>New version available</span>
          <Button size="sm" variant="outline" onClick={() => void handleReload()}>
            Reload
          </Button>
        </div>
      )}
      <ArtifactFrame view={{ ...view, version: loaded.version }} className={styles.frame} />
    </div>
  );
}
