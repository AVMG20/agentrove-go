import { describe, it, expect } from 'vitest';
import {
  isUploadedImageFile,
  isUploadedPdfFile,
  isUploadedXlsxFile,
  isSupportedUploadedFile,
  isImageUrl,
  detectFileType,
} from './fileTypes';
// checkMimeType only reads name/type, so a bare object stands in for a File.
const file = (name: string, type: string): File => ({ name, type }) as unknown as File;

describe('isUploadedImageFile', () => {
  it('accepts the backend-allowed image mime types', () => {
    expect(isUploadedImageFile(file('a.png', 'image/png'))).toBe(true);
    expect(isUploadedImageFile(file('a.webp', 'image/webp'))).toBe(true);
  });

  it('rejects svg — not in the allowed mime list and no extension fallback here', () => {
    expect(isUploadedImageFile(file('logo.svg', 'image/svg+xml'))).toBe(false);
  });

  it('rejects a png known only by extension (image check has no extension fallback)', () => {
    expect(isUploadedImageFile(file('a.png', ''))).toBe(false);
  });
});

describe('isUploadedPdfFile', () => {
  it('accepts by mime type', () => {
    expect(isUploadedPdfFile(file('a.pdf', 'application/pdf'))).toBe(true);
  });

  it('accepts by extension when the mime is missing', () => {
    expect(isUploadedPdfFile(file('a.PDF', ''))).toBe(true);
  });

  it('rejects unrelated files', () => {
    expect(isUploadedPdfFile(file('a.txt', 'text/plain'))).toBe(false);
  });
});

describe('isUploadedXlsxFile', () => {
  it('accepts by mime type and by .xlsx extension', () => {
    expect(
      isUploadedXlsxFile(
        file('a.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
      ),
    ).toBe(true);
    expect(isUploadedXlsxFile(file('a.xlsx', ''))).toBe(true);
  });

  it('rejects a legacy .xls (only .xlsx is the extension fallback here)', () => {
    expect(isUploadedXlsxFile(file('a.xls', 'application/vnd.ms-excel'))).toBe(false);
  });
});

describe('isSupportedUploadedFile', () => {
  it('is true for supported image/pdf/xlsx uploads', () => {
    expect(isSupportedUploadedFile(file('a.png', 'image/png'))).toBe(true);
    expect(isSupportedUploadedFile(file('a.pdf', 'application/pdf'))).toBe(true);
    expect(isSupportedUploadedFile(file('a.xlsx', ''))).toBe(true);
  });

  it('is false for an unsupported type', () => {
    expect(isSupportedUploadedFile(file('a.txt', 'text/plain'))).toBe(false);
  });
});

describe('isImageUrl', () => {
  it('matches known image extensions case-insensitively', () => {
    expect(isImageUrl('https://host/a.PNG')).toBe(true);
    expect(isImageUrl('logo.svg')).toBe(true);
  });

  it('rejects non-image URLs', () => {
    expect(isImageUrl('https://host/a.txt')).toBe(false);
  });
});

describe('detectFileType', () => {
  it('classifies pdf by mime or extension', () => {
    expect(detectFileType('report.pdf')).toBe('pdf');
    expect(detectFileType('nameless', 'application/pdf')).toBe('pdf');
  });

  it('classifies images by mime or extension', () => {
    expect(detectFileType('photo.JPG')).toBe('image');
    expect(detectFileType('nameless', 'image/png')).toBe('image');
  });

  it('classifies xlsx/xls including the legacy excel mime', () => {
    expect(detectFileType('data.xlsx')).toBe('xlsx');
    expect(detectFileType('old.xls')).toBe('xlsx');
    expect(detectFileType('nameless', 'application/vnd.ms-excel')).toBe('xlsx');
  });

  it('throws for unsupported types', () => {
    expect(() => detectFileType('notes.txt')).toThrow('Unsupported file type: notes.txt');
  });
});
