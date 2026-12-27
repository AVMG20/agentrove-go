import { useEffect, useMemo, useRef, type PointerEvent, type UIEvent } from 'react';

const HIDE_AFTER_MS = 1000;
const EDGE_PX = 20;

// Handlers for a scroller whose scrollbar is only there while it's used: they
// set `data-scrollbar-visible` on it, which its styles show the thumb for.
export function useAutoHideScrollbar<T extends HTMLElement>() {
  const timerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  return useMemo(() => {
    const show = (scroller: T) => {
      scroller.dataset.scrollbarVisible = '';
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        delete scroller.dataset.scrollbarVisible;
      }, HIDE_AFTER_MS);
    };
    const onUse = (e: UIEvent<T>) => show(e.currentTarget);
    const onPointer = (e: PointerEvent<T>) => {
      const scroller = e.currentTarget;
      if (e.clientX >= scroller.getBoundingClientRect().right - EDGE_PX) show(scroller);
    };
    return {
      onWheel: onUse,
      onTouchMove: onUse,
      onPointerMove: onPointer,
      onPointerDown: onPointer,
      // Keeps it up while the thumb is dragged or the scroll glides on. Never
      // shows it by itself, nor counts at the end: a streaming reply scrolls too.
      onScroll: (e: UIEvent<T>) => {
        const scroller = e.currentTarget;
        const { scrollHeight, scrollTop, clientHeight } = scroller;
        const isAtEnd = scrollHeight - scrollTop - clientHeight <= 1;
        if (!isAtEnd && 'scrollbarVisible' in scroller.dataset) show(scroller);
      },
    };
  }, []);
}
