import { memo, useMemo, useState } from 'react';
import { ChevronRight, FileText, Undo2 } from 'lucide-react';
import clsx from 'clsx';
import { escapeHtml, markRange, splitHtmlLines } from '@/components/ui/code/codeHtml';
import { useHighlighter } from '@/components/ui/code/useHighlighter';
import { FloatingTooltip } from '@/components/ui/FloatingTooltip/FloatingTooltip';
import { Button } from '@/components/ui/primitives/Button/Button';
import type { DiffFile, DiffHunk, FileStatus } from './parseDiff';
import styles from './ChangedFile.module.scss';

const STATUS: Record<FileStatus, { letter: string; label: string }> = {
  added: { letter: 'A', label: 'Added' },
  modified: { letter: 'M', label: 'Modified' },
  deleted: { letter: 'D', label: 'Deleted' },
  renamed: { letter: 'R', label: 'Renamed' },
};

// A lock file or generated data can run to tens of thousands of lines; show
// the start and the rest on request.
const MAX_LINES = 500;

interface ChangedFileProps {
  file: DiffFile;
  isOpen: boolean;
  onToggle: () => void;
  // Missing when there is nothing to view (deleted) or to put back.
  onView?: () => void;
  onDiscard?: () => void;
}

export function ChangedFile({ file, isOpen, onToggle, onView, onDiscard }: ChangedFileProps) {
  const slash = file.path.lastIndexOf('/') + 1;
  const { letter, label } = STATUS[file.status];
  return (
    <li>
      <div className={styles.header}>
        <button type="button" className={styles.toggle} onClick={onToggle} aria-expanded={isOpen}>
          <ChevronRight
            aria-hidden
            className={clsx(styles.chevron, isOpen && styles['chevron--open'])}
          />
          <span
            className={clsx(styles.status, styles[`status--${file.status}`])}
            role="img"
            aria-label={label}
            title={label}
          >
            {letter}
          </span>
          <span className={styles.path} title={file.path}>
            <span className={styles.name}>{file.path.slice(slash)}</span>
            <span className={styles.directory}>
              {file.oldPath ? `from ${file.oldPath}` : file.path.slice(0, slash)}
            </span>
          </span>
          <span className={styles.stats}>
            {file.additions > 0 && <span className={styles.additions}>+{file.additions}</span>}
            {file.deletions > 0 && <span className={styles.deletions}>−{file.deletions}</span>}
          </span>
        </button>
        <div className={styles.actions}>
          {onView && (
            <FloatingTooltip content="View file">
              <Button
                variant="ghost"
                size="icon"
                className={styles.action}
                onClick={onView}
                aria-label={`View ${file.path}`}
              >
                <FileText />
              </Button>
            </FloatingTooltip>
          )}
          {onDiscard && (
            <FloatingTooltip content="Discard changes">
              <Button
                variant="ghost"
                size="icon"
                className={styles.action}
                onClick={onDiscard}
                aria-label={`Discard changes to ${file.path}`}
              >
                <Undo2 />
              </Button>
            </FloatingTooltip>
          )}
        </div>
      </div>
      {isOpen && <FileDiff file={file} />}
    </li>
  );
}

// Why there are no lines to show, or null when there are.
function emptyReason(file: DiffFile): string | null {
  if (file.binary) return 'Binary file, no text to compare';
  if (file.hunks.length > 0) return null;
  if (file.status === 'renamed') return 'Moved without other changes';
  if (file.status === 'modified') return 'Only its permissions changed';
  return 'Empty file';
}

function FileDiff({ file }: { file: DiffFile }) {
  const [showAll, setShowAll] = useState(false);
  const reason = emptyReason(file);
  if (reason) return <p className={styles.empty}>{reason}</p>;

  const total = file.hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0);
  let budget = showAll ? Infinity : MAX_LINES;
  const hunks: DiffHunk[] = [];
  for (const hunk of file.hunks) {
    if (budget <= 0) break;
    hunks.push(hunk.lines.length > budget ? { ...hunk, lines: hunk.lines.slice(0, budget) } : hunk);
    budget -= hunk.lines.length;
  }
  // One new or deleted hunk from line 1 needs no "line 1" heading.
  const isWholeFile = file.status === 'added' || file.status === 'deleted';

  return (
    <div className={styles.diff}>
      {hunks.map((hunk) => (
        <Hunk key={hunk.newStart} hunk={hunk} path={file.path} showHeading={!isWholeFile} />
      ))}
      {total > MAX_LINES && !showAll && (
        <button type="button" className={styles.more} onClick={() => setShowAll(true)}>
          Show the other {total - MAX_LINES} lines
        </button>
      )}
    </div>
  );
}

const MARKERS = { add: '+', del: '−', context: '' } as const;

const Hunk = memo(function Hunk({
  hunk,
  path,
  showHeading,
}: {
  hunk: DiffHunk;
  path: string;
  showHeading: boolean;
}) {
  const highlighter = useHighlighter();
  const html = useMemo(() => {
    const { lines } = hunk;
    // Old and new code are coloured as two separate pieces, so that a comment or
    // string opened on one side doesn't run on into the other.
    const colour = (side: 'add' | 'del') => {
      const code = lines
        .filter((line) => line.type === side || line.type === 'context')
        .map((line) => line.text)
        .join('\n');
      return splitHtmlLines(highlighter?.highlightFile(code, path) ?? escapeHtml(code));
    };
    const added = colour('add');
    const removed = colour('del');
    let nextAdded = 0;
    let nextRemoved = 0;
    return lines.map((line) => {
      let text = '';
      if (line.type !== 'del') text = added[nextAdded++];
      if (line.type !== 'add') text = removed[nextRemoved++];
      return line.changed ? markRange(text, ...line.changed) : text;
    });
  }, [highlighter, hunk, path]);

  return (
    <>
      {showHeading && (
        <p className={styles.hunk}>
          <span>Line {hunk.newStart}</span>
          {hunk.section && <code>{hunk.section}</code>}
        </p>
      )}
      {hunk.lines.map((line, index) => (
        <div key={index} className={clsx(styles.line, styles[`line--${line.type}`])}>
          <span className={clsx(styles.number, styles['number--old'])}>{line.oldNumber}</span>
          <span className={clsx(styles.number, styles['number--new'])}>
            {line.newNumber ?? line.oldNumber}
          </span>
          <span className={styles.marker}>{MARKERS[line.type]}</span>
          <code
            className={clsx('hljs', styles.text)}
            dangerouslySetInnerHTML={{ __html: html[index] }}
          />
        </div>
      ))}
    </>
  );
});
