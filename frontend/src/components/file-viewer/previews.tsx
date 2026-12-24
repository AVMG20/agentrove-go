import type { ComponentType } from 'react';
import { lazyNamed } from '@/utils/lazyNamed';

export interface PreviewProps {
  // Text as is; binary files as base64.
  content: string;
  path: string;
}

const MarkdownPreview = lazyNamed(() => import('./MarkdownPreview'), 'MarkdownPreview');
const HtmlPreview = lazyNamed(() => import('./HtmlPreview'), 'HtmlPreview');
const TablePreview = lazyNamed(() => import('./TablePreview'), 'TablePreview');
const ImagePreview = lazyNamed(() => import('./ImagePreview'), 'ImagePreview');
const PdfPreview = lazyNamed(() => import('./PdfPreview'), 'PdfPreview');

const PREVIEWS: [RegExp, ComponentType<PreviewProps>][] = [
  [/\.(md|markdown)$/i, MarkdownPreview],
  [/\.html?$/i, HtmlPreview],
  [/\.(csv|xlsx?)$/i, TablePreview],
  [/\.(jpe?g|png|gif|webp|svg|bmp|ico)$/i, ImagePreview],
  [/\.pdf$/i, PdfPreview],
];

export const previewFor = (path: string): ComponentType<PreviewProps> | undefined =>
  PREVIEWS.find(([pattern]) => pattern.test(path))?.[1];
