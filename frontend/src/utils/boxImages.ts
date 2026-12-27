import { isImageUrl, imageDataUrl } from '@/utils/fileTypes';
import { parseFileHref } from '@/utils/file';
import type { MessageAttachment } from '@/types/chat.types';
import type { FileContent } from '@/types/sandbox.types';

// An absolute path to an image in the box, standing on its own in prose: not
// the tail of a URL or of a longer path.
const BOX_IMAGE_PATH_RE =
  /(?<![\w./:~-])\/(?:tmp|home)\/[^\s`'"<>()[\]{}|*,;]+\.(?:png|jpe?g|gif|webp)(?![\w/-]|\.\w)/gi;

export const boxImagePathsIn = (text: string): string[] => text.match(BOX_IMAGE_PATH_RE) ?? [];

// What is left of a text without its box image paths.
export const withoutBoxImagePaths = (text: string): string => text.replace(BOX_IMAGE_PATH_RE, '');

// Whether markdown shows an image of the box, named in prose or linked.
export const showsBoxImage = (markdown: string): boolean =>
  boxImagePathsIn(markdown.replace(/file:\/\//gi, '')).length > 0;

// The box path an image link or source means, absolute or relative to the
// project; null for the web's and the app's own URLs.
export function boxImagePath(url: string): string | null {
  if (!isImageUrl(url)) return null;
  if (/^file:/i.test(url)) return parseFileHref(url)?.path ?? null;
  if (/^[a-z][a-z\d+.-]*:/i.test(url)) return null;
  if (url.startsWith('/') && !/^\/(tmp|home)\//.test(url)) return null;
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

export function boxImageAttachment(path: string, file: FileContent): MessageAttachment {
  return {
    // Per version: a screenshot saved over an older one loads again.
    id: `${path}#${file.version ?? ''}`,
    file_url: imageDataUrl(file.content, path),
    file_type: 'image',
    filename: path.slice(path.lastIndexOf('/') + 1),
    message_id: '',
    created_at: '',
  };
}
