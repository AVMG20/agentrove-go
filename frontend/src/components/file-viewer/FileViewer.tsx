import { Suspense, useState } from 'react';
import { AlertCircle, Check, Copy, FileX, X } from 'lucide-react';
import { useFileContentQuery } from '@/hooks/queries/useSandboxQueries';
import { useCloseOnBack } from '@/hooks/useCloseOnBack';
import { useUIStore } from '@/store/uiStore';
import type { FileContent } from '@/types/sandbox.types';
import { BaseModal } from '@/components/ui/shared/BaseModal/BaseModal';
import { EmptyState } from '@/components/ui/shared/EmptyState/EmptyState';
import { FileIcon } from '@/components/ui/shared/FileIcon/FileIcon';
import { FloatingTooltip } from '@/components/ui/FloatingTooltip/FloatingTooltip';
import { SegmentedControl } from '@/components/ui/primitives/SegmentedControl/SegmentedControl';
import { Button } from '@/components/ui/primitives/Button/Button';
import { Spinner } from '@/components/ui/primitives/Spinner/Spinner';
import { previewFor } from './previews';
import { SourceView } from './SourceView';
import styles from './FileViewer.module.scss';

type Mode = 'preview' | 'source';

const MODES: { value: Mode; label: string }[] = [
  { value: 'preview', label: 'Preview' },
  { value: 'source', label: 'Source' },
];

// One file, read-only, over the page: what a file link or a tool call's file
// button opens.
export function FileViewer() {
  const file = useUIStore((s) => s.openedFile);
  const requestClose = useCloseOnBack(file !== null, useUIStore.getState().closeFile);
  const {
    data,
    isPending,
    error,
    refetch: retry,
  } = useFileContentQuery(file?.sandboxId, file?.path, { retry: 1 });
  // Picked by hand; otherwise a link to a line shows the source, the rest what
  // reads best.
  const [pickedMode, setPickedMode] = useState<Mode | null>(null);
  const [copied, setCopied] = useState(false);
  if (!file) return null;

  const name = file.path.slice(file.path.lastIndexOf('/') + 1);
  const directory = file.path.slice(0, file.path.lastIndexOf('/') + 1);
  const Preview = previewFor(file.path);
  const hasSource = data !== undefined && !data.is_binary;
  const defaultMode: Mode = Preview && file.line === undefined ? 'preview' : 'source';
  const mode = Preview && !hasSource ? 'preview' : (pickedMode ?? defaultMode);

  const copy = async (content: string) => {
    await navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const renderContent = (content: FileContent) => {
    if (Preview && mode === 'preview') {
      return (
        <Suspense fallback={null}>
          <Preview content={content.content} path={file.path} />
        </Suspense>
      );
    }
    if (content.is_binary) {
      return <EmptyState icon={FileX} title="This file isn't text, so there's nothing to show" />;
    }
    return <SourceView content={content.content} path={file.path} line={file.line} />;
  };

  return (
    <BaseModal isOpen onClose={requestClose} ariaLabel={file.path} className={styles.viewer}>
      <header className={styles.header}>
        <FileIcon name={name} className={styles['file-icon']} />
        <p className={styles.path} title={file.path}>
          <span className={styles.name}>{name}</span>
          <bdi className={styles.directory}>{directory}</bdi>
        </p>
        {Preview && hasSource && (
          <SegmentedControl options={MODES} value={mode} onChange={setPickedMode} size="sm" />
        )}
        {hasSource && (
          <FloatingTooltip content={copied ? 'Copied' : 'Copy contents'}>
            <Button
              variant="ghost"
              size="icon"
              className={styles.action}
              onClick={() => void copy(data.content)}
              aria-label="Copy file contents"
            >
              {copied ? <Check /> : <Copy />}
            </Button>
          </FloatingTooltip>
        )}
        <Button
          variant="ghost"
          size="icon"
          className={styles.action}
          onClick={requestClose}
          aria-label="Close file"
        >
          <X />
        </Button>
      </header>
      {data?.lossy && (
        <p className={styles.note}>Not valid UTF-8: some characters are shown as �.</p>
      )}
      <div className={styles.body}>
        {isPending && <Spinner size="md" className={styles.spinner} />}
        {error && (
          <EmptyState
            icon={AlertCircle}
            title="Couldn't open this file"
            description={error.message}
          >
            <Button variant="outline" size="sm" onClick={() => void retry()}>
              Retry
            </Button>
          </EmptyState>
        )}
        {data && !error && renderContent(data)}
      </div>
    </BaseModal>
  );
}
