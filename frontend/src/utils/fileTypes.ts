type UploadedFileType = 'image' | 'pdf' | 'xlsx';

const IMAGE_EXT_RE = /\.(jpg|jpeg|png|gif|bmp|webp|svg)$/i;

const checkMimeType = (file: File, mimeType: string | string[], extension?: string): boolean => {
  const types = Array.isArray(mimeType) ? mimeType : [mimeType];
  const lowerName = file.name?.toLowerCase();

  const mimeMatches = types.some((type) =>
    type.endsWith('/*') ? file.type?.startsWith(type.slice(0, -1)) : file.type === type,
  );

  const extensionMatches = extension && lowerName ? lowerName.endsWith(extension) : false;

  return mimeMatches || extensionMatches;
};

// Must match backend ALLOWED_IMAGE_TYPES (image/jpeg, image/png, image/gif, image/webp)
export const isUploadedImageFile = (file: File): boolean =>
  checkMimeType(file, ['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

export const isUploadedPdfFile = (file: File): boolean =>
  checkMimeType(file, 'application/pdf', '.pdf');

export const isUploadedXlsxFile = (file: File): boolean =>
  checkMimeType(file, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xlsx');

export const isSupportedUploadedFile = (file: File): boolean =>
  isUploadedImageFile(file) || isUploadedPdfFile(file) || isUploadedXlsxFile(file);

export const isImageUrl = (url: string): boolean => {
  const imageExtensions = ['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp'];
  return imageExtensions.some((ext) => url.toLowerCase().endsWith(ext));
};

const IMAGE_MIME_TYPES: Record<string, string> = {
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};

// A data URL for an image file as the API sends it.
export function imageDataUrl(content: string, path: string): string {
  const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  // SVG is text, every other format comes as base64.
  if (extension === 'svg') return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(content)}`;
  return `data:${IMAGE_MIME_TYPES[extension] ?? 'image/jpeg'};base64,${content}`;
}

export const detectFileType = (filename: string, mimeType?: string): UploadedFileType => {
  const lowerFilename = filename?.toLowerCase() || '';
  const lowerMimeType = mimeType?.toLowerCase() || '';

  if (lowerMimeType === 'application/pdf' || lowerFilename.endsWith('.pdf')) {
    return 'pdf';
  }

  if (lowerMimeType.startsWith('image/') || IMAGE_EXT_RE.test(lowerFilename)) {
    return 'image';
  }

  if (
    lowerMimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    lowerMimeType === 'application/vnd.ms-excel' ||
    lowerFilename.endsWith('.xlsx') ||
    lowerFilename.endsWith('.xls')
  ) {
    return 'xlsx';
  }

  throw new Error(`Unsupported file type: ${filename}`);
};
