import { create } from 'zustand';

export interface LightboxImage {
  // An object, data or same-origin URL that is already loaded on the page.
  src: string;
  filename: string;
}

interface LightboxState {
  images: LightboxImage[];
  // Of the image on screen; null while closed.
  index: number | null;
  show: (images: LightboxImage[], index: number) => void;
  goTo: (index: number) => void;
  close: () => void;
}

export const useLightboxStore = create<LightboxState>((set) => ({
  images: [],
  index: null,
  show: (images, index) => set({ images, index }),
  goTo: (index) => set({ index }),
  close: () => set({ images: [], index: null }),
}));

// Opens the lightbox on an image, with every other viewable image of its
// message (or subagent) around it to step through.
export function openLightbox(image: HTMLImageElement) {
  const scope = image.closest('[data-lightbox-scope]') ?? image.parentElement ?? image;
  const all = [...scope.querySelectorAll<HTMLImageElement>('img[data-lightbox]')];
  const shown = all.includes(image) ? all : [image];
  useLightboxStore.getState().show(
    shown.map((img) => ({ src: img.src, filename: img.alt || 'image.png' })),
    shown.indexOf(image),
  );
}
