import { describe, expect, it } from 'vitest';
import {
  boxImageAttachment,
  boxImagePath,
  boxImagePathsIn,
  showsBoxImage,
  withoutBoxImagePaths,
} from './boxImages';

describe('boxImagePathsIn', () => {
  it('finds image paths in prose', () => {
    expect(
      boxImagePathsIn('See `/tmp/playwright-mcp/page-1.png`, /home/user/projects/a/b.JPG.'),
    ).toEqual(['/tmp/playwright-mcp/page-1.png', '/home/user/projects/a/b.JPG']);
  });

  it.each([
    'https://example.com/tmp/a.png',
    'assets/tmp/a.png',
    '/assets/logo.png',
    '/tmp/*.png',
    '/tmp/a.png.bak',
    '/tmp/a.pngs',
    '/tmp/notes.txt',
  ])('leaves %s alone', (text) => {
    expect(boxImagePathsIn(text)).toEqual([]);
  });

  it('strips them from a text', () => {
    expect(withoutBoxImagePaths('/tmp/a.png\n/tmp/b.png').trim()).toBe('');
  });
});

it('knows markdown that shows a box image', () => {
  expect(showsBoxImage('![after](/tmp/a.png)')).toBe(true);
  expect(showsBoxImage('[after](file:///home/user/a.png)')).toBe(true);
  expect(showsBoxImage('![x](https://example.com/a.png)')).toBe(false);
});

describe('boxImagePath', () => {
  it.each([
    ['/tmp/a%20b.png', '/tmp/a b.png'],
    ['file:///home/user/a.png', '/home/user/a.png'],
    ['docs/shot.png', 'docs/shot.png'],
  ])('resolves %s', (url, path) => expect(boxImagePath(url)).toBe(path));

  it.each([
    'https://example.com/a.png',
    '//example.com/a.png',
    '/api/v1/attachments/1/a.png',
    'data:image/png;base64,x.png',
    '/tmp/a.txt',
  ])('leaves %s to the browser', (url) => expect(boxImagePath(url)).toBeNull());
});

it('gives a changed file a new attachment id', () => {
  const file = { path: '/tmp/a.png', content: 'QQ==', type: 'file', is_binary: true };
  const first = boxImageAttachment('/tmp/a.png', { ...file, version: '1' });
  expect(first).toMatchObject({ file_url: 'data:image/png;base64,QQ==', filename: 'a.png' });
  expect(boxImageAttachment('/tmp/a.png', { ...file, version: '2' }).id).not.toBe(first.id);
});
