import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { ChevronLeft, ChevronRight, Download, X, ZoomIn, ZoomOut } from 'lucide-react';
import { BaseModal } from '@/components/ui/shared/BaseModal/BaseModal';
import { Button } from '@/components/ui/primitives/Button/Button';
import { useCloseOnBack } from '@/hooks/useCloseOnBack';
import { useLightboxStore } from '@/store/lightboxStore';
import { apiClient } from '@/lib/api';
import { downloadAttachmentFile } from '@/utils/file';
import { fitScale, type Size } from '@/utils/imageFit';
import { logger } from '@/utils/logger';
import styles from './Lightbox.module.scss';

const ZOOM_STEP = 1.5;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
// A press that moves further than this pans instead of zooming.
const DRAG_SLOP = 4;

// The app's image viewer: images over the whole window, to step through with
// the arrow keys, zoom into with a click and drag around.
export function Lightbox() {
  const images = useLightboxStore((s) => s.images);
  const index = useLightboxStore((s) => s.index);
  const isOpen = index !== null;
  // The phone's back gesture closes the viewer instead of leaving the chat.
  const requestClose = useCloseOnBack(isOpen, () => useLightboxStore.getState().close());
  const image = index === null ? undefined : images[index];
  if (index === null || !image) return null;
  return (
    <BaseModal
      isOpen
      onClose={requestClose}
      size="full"
      className={styles.lightbox}
      sheetHandle={false}
      ariaLabel={`Image: ${image.filename}`}
    >
      {/* Keyed: every image opens at its own fit. */}
      <Viewer
        key={`${index}:${image.src}`}
        src={image.src}
        filename={image.filename}
        index={index}
        total={images.length}
        onClose={requestClose}
      />
    </BaseModal>
  );
}

function Viewer({
  src,
  filename,
  index,
  total,
  onClose,
}: {
  src: string;
  filename: string;
  index: number;
  total: number;
  onClose: () => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<Size | null>(null);
  const [stage, setStage] = useState<Size>({ width: 0, height: 0 });
  // null: at its fit, following the window's size.
  const [zoom, setZoom] = useState<number | null>(null);
  // The point of the image (0-1) to keep under a point of the stage.
  const anchorRef = useRef<{ x: number; y: number; atX: number; atY: number } | null>(null);
  const dragRef = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
    moved: boolean;
  } | null>(null);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setStage({ width: el.clientWidth, height: el.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const fit = natural ? fitScale(natural, stage) : 1;
  const scale = zoom ?? fit;
  const isZoomed = zoom !== null && zoom > fit;

  const zoomTo = useCallback(
    (next: number | null, point?: { clientX: number; clientY: number }) => {
      const el = stageRef.current;
      const img = el?.querySelector('img');
      if (!el || !img) return;
      const box = img.getBoundingClientRect();
      const frame = el.getBoundingClientRect();
      const clientX = point?.clientX ?? frame.left + frame.width / 2;
      const clientY = point?.clientY ?? frame.top + frame.height / 2;
      anchorRef.current = {
        x: Math.min(1, Math.max(0, (clientX - box.left) / box.width)),
        y: Math.min(1, Math.max(0, (clientY - box.top) / box.height)),
        atX: clientX - frame.left,
        atY: clientY - frame.top,
      };
      setZoom(next === null ? null : Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next)));
    },
    [],
  );

  // Scroll the anchor back under the pointer once the image has its new size.
  useLayoutEffect(() => {
    const el = stageRef.current;
    const img = el?.querySelector('img');
    const anchor = anchorRef.current;
    anchorRef.current = null;
    if (!el || !img || !anchor) return;
    el.scrollLeft = img.offsetLeft + anchor.x * img.offsetWidth - anchor.atX;
    el.scrollTop = img.offsetTop + anchor.y * img.offsetHeight - anchor.atY;
  }, [zoom]);

  useEffect(() => {
    const { goTo } = useLightboxStore.getState();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowLeft' && total > 1) goTo((index - 1 + total) % total);
      else if (e.key === 'ArrowRight' && total > 1) goTo((index + 1) % total);
      else if (e.key === '+' || e.key === '=') zoomTo(scale * ZOOM_STEP);
      else if (e.key === '-') zoomTo(scale / ZOOM_STEP);
      else if (e.key === '0') zoomTo(null);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [index, total, scale, zoomTo]);

  // Pinching a trackpad, or Ctrl and the wheel; a plain wheel scrolls. Not
  // React's onWheel, which is passive and couldn't keep the page from zooming.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomTo(scale * Math.exp(-e.deltaY / 200), e);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [scale, zoomTo]);

  const { goTo } = useLightboxStore.getState();
  return (
    <>
      <div
        ref={stageRef}
        className={styles.stage}
        // The room around the image closes the viewer.
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <img
          src={src}
          alt={filename}
          draggable={false}
          className={clsx(styles.image, isZoomed && styles['image--zoomed'])}
          style={natural ? { width: natural.width * scale } : { visibility: 'hidden' }}
          onLoad={(e) => {
            const { naturalWidth, naturalHeight } = e.currentTarget;
            setNatural({ width: naturalWidth || 1, height: naturalHeight || 1 });
          }}
          onPointerDown={(e) => {
            // Fingers scroll and pinch natively.
            if (e.pointerType !== 'mouse' || e.button !== 0) return;
            const el = stageRef.current!;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            dragRef.current = {
              x: e.clientX,
              y: e.clientY,
              left: el.scrollLeft,
              top: el.scrollTop,
              moved: false,
            };
          }}
          onPointerMove={(e) => {
            const drag = dragRef.current;
            if (!drag) return;
            const dx = e.clientX - drag.x;
            const dy = e.clientY - drag.y;
            if (Math.hypot(dx, dy) > DRAG_SLOP) drag.moved = true;
            if (drag.moved) stageRef.current!.scrollTo(drag.left - dx, drag.top - dy);
          }}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
          onClick={(e) => {
            const moved = dragRef.current?.moved;
            dragRef.current = null;
            if (moved) return;
            // In to its real pixels, or closer when it already shows them.
            zoomTo(isZoomed ? null : Math.max(1, fit * 2), e);
          }}
        />
      </div>

      <div className={styles.bar}>
        <span className={styles.filename}>{filename}</span>
        {total > 1 && (
          <span className={styles.counter}>
            {index + 1} / {total}
          </span>
        )}
        <span className={styles.spacer} />
        <Button
          variant="unstyled"
          className={styles.button}
          onClick={() => zoomTo(scale / ZOOM_STEP)}
          aria-label="Zoom out"
          title="Zoom out · -"
        >
          <ZoomOut />
        </Button>
        <Button
          variant="unstyled"
          className={clsx(styles.button, styles['button--scale'])}
          onClick={() => zoomTo(zoom === null ? 1 : null)}
          title={zoom === null ? 'Actual size' : 'Fit to window · 0'}
        >
          {Math.round(scale * 100)}%
        </Button>
        <Button
          variant="unstyled"
          className={styles.button}
          onClick={() => zoomTo(scale * ZOOM_STEP)}
          aria-label="Zoom in"
          title="Zoom in · +"
        >
          <ZoomIn />
        </Button>
        <Button
          variant="unstyled"
          className={styles.button}
          onClick={() =>
            void downloadAttachmentFile(src, filename, apiClient).catch((error: unknown) =>
              logger.error('Image download failed', 'Lightbox', error),
            )
          }
          aria-label="Download image"
          title="Download"
        >
          <Download />
        </Button>
        <Button
          variant="unstyled"
          className={styles.button}
          onClick={onClose}
          aria-label="Close"
          title="Close · Esc"
        >
          <X />
        </Button>
      </div>

      {total > 1 && (
        <>
          <Button
            variant="unstyled"
            onClick={() => goTo((index - 1 + total) % total)}
            className={clsx(styles.button, styles.nav, styles['nav--previous'])}
            aria-label="Previous image"
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="unstyled"
            onClick={() => goTo((index + 1) % total)}
            className={clsx(styles.button, styles.nav, styles['nav--next'])}
            aria-label="Next image"
          >
            <ChevronRight />
          </Button>
        </>
      )}
    </>
  );
}
