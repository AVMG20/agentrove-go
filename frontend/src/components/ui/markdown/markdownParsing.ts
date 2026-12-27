import type { Options } from 'react-markdown';
import type { Element as HastElement, ElementContent, Root as HastRoot } from 'hast';
import type { MessageAttachment } from '@/types/chat.types';
import { boxImagePath, boxImagePathsIn, withoutBoxImagePaths } from '@/utils/boxImages';
import { buildHighlightSegments } from '@/utils/mentionParser';
import { MENTION_PILL_CLASSNAME } from '../shared/HighlightedText/HighlightedText';

export const MATH_PATTERN = /(^|[^\\])(\$\$[\s\S]*?\$\$|\\\(|\\\[)/;

// Safe to start a new block; indented/list/blockquote lines must stay attached.
const SAFE_BLOCK_START_RE = /^(?![ \t]|[-*+] |\d+[.)] |>)\S/;
// Fence marker + info string separate — closer must match opener, not any 3+ fence.
const CODE_FENCE_LINE_RE = /^\s*(`{3,}|~{3,})(.*)$/;
const MATH_FENCE_LINE_RE = /^\s*\$\$\s*$/;

export const createImageAttachment = (url: string, alt?: string): MessageAttachment => {
  return {
    id: url,
    file_url: url,
    file_type: 'image',
    filename: url.split('/').pop() || alt || 'image.jpg',
    message_id: '',
    created_at: '',
  };
};

// Chunk at blank lines outside fences so streaming keeps completed blocks byte-identical
// (memo skips re-parse). Isolation breaks cross-block refs — only use while streaming.
export function splitMarkdownBlocks(md: string): string[] {
  const lines = md.split('\n');
  const blocks: string[] = [];
  let current: string[] = [];
  let openFence: string | null = null;
  let inMathFence = false;
  let pendingBlanks = 0;

  for (const line of lines) {
    if (!openFence && !inMathFence && line.trim() === '') {
      if (current.length > 0) pendingBlanks++;
      continue;
    }
    if (pendingBlanks > 0) {
      if (SAFE_BLOCK_START_RE.test(line)) {
        blocks.push(current.join('\n'));
        current = [];
      } else {
        // Blank lines inside a loose list / continuation must be preserved
        for (let i = 0; i < pendingBlanks; i++) current.push('');
      }
      pendingBlanks = 0;
    }
    current.push(line);
    const fence = inMathFence ? null : CODE_FENCE_LINE_RE.exec(line);
    if (fence) {
      if (!openFence) {
        openFence = fence[1];
      } else if (
        // Per CommonMark, a closing fence uses the same character, is at least
        // as long as the opener, and has no info string — so ``` examples
        // inside a ```` fence don't end the block early.
        fence[1][0] === openFence[0] &&
        fence[1].length >= openFence.length &&
        fence[2].trim() === ''
      ) {
        openFence = null;
      }
    } else if (!openFence && MATH_FENCE_LINE_RE.test(line)) {
      inMathFence = !inMathFence;
    }
  }
  if (current.length > 0) blocks.push(current.join('\n'));
  return blocks;
}

function buildMentionPillNodes(value: string): ElementContent[] | null {
  // null → caller keeps the original node (no tokens)
  const segments = buildHighlightSegments(value);
  if (!segments.some((segment) => segment.isToken)) return null;
  return segments.map((segment) =>
    segment.isToken
      ? {
          type: 'element',
          tagName: 'span',
          properties: { className: MENTION_PILL_CLASSNAME },
          children: [{ type: 'text', value: segment.text }],
        }
      : { type: 'text', value: segment.text },
  );
}

function walkMentionPills(node: HastRoot | HastElement): void {
  const children = node.children;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.type === 'text') {
      const replacement = buildMentionPillNodes(child.value);
      if (replacement) {
        children.splice(i, 1, ...replacement);
        i += replacement.length - 1;
      }
    } else if (child.type === 'element' && child.tagName !== 'code' && child.tagName !== 'pre') {
      walkMentionPills(child);
    }
  }
}

// Wraps @file mention and /command tokens of user-authored messages in pill
// spans, matching the input box's token highlighting. Code spans/blocks are
// skipped so pasted snippets (e.g. Python decorators) aren't restyled.
export const rehypeMentionPills: NonNullable<Options['rehypePlugins']>[number] = () => {
  return (tree: HastRoot) => {
    walkMentionPills(tree);
  };
};

// Elements that hold blocks of their own; everything else is one block, whose
// images go below it.
const CONTAINER_TAGS = new Set(['ul', 'ol', 'li', 'blockquote']);

const boxImageNode = (path: string, props: HastElement['properties'] = {}): HastElement => ({
  type: 'element',
  tagName: 'img',
  properties: { src: encodeURI(path), ...props },
  children: [],
});

function inlineText(node: HastElement): string {
  return node.children
    .map((child) => {
      if (child.type === 'text') return child.value;
      // Links to images turn into them by themselves; code blocks stay code.
      if (child.type !== 'element' || ['a', 'pre'].includes(child.tagName)) return ' ';
      return CONTAINER_TAGS.has(child.tagName) || child.tagName === 'p' ? ' ' : inlineText(child);
    })
    .join('');
}

function linkedBoxImages(node: HastRoot | HastElement, seen: Set<string>): Set<string> {
  for (const child of node.children) {
    if (child.type !== 'element') continue;
    const url = child.properties.src ?? child.properties.href;
    const path = typeof url === 'string' ? boxImagePath(url) : null;
    if (path) seen.add(path);
    linkedBoxImages(child, seen);
  }
  return seen;
}

function addBoxImages(node: HastRoot | HastElement, seen: Set<string>): void {
  const unseen = (text: string) =>
    boxImagePathsIn(text).filter((path) => !seen.has(path) && seen.add(path));
  const children: ElementContent[] = [];
  for (const child of node.children as ElementContent[]) {
    if (child.type !== 'element' || child.tagName === 'pre') {
      children.push(child);
      continue;
    }
    if (CONTAINER_TAGS.has(child.tagName)) {
      if (child.tagName === 'li') {
        const paths = unseen(inlineText(child));
        addBoxImages(child, seen);
        child.children.push(...paths.map((path) => boxImageNode(path, { dataMentioned: '' })));
      } else {
        addBoxImages(child, seen);
      }
      children.push(child);
      continue;
    }
    // Inline parts of a list item: the item itself saw to them.
    if (node.type === 'element' && node.tagName === 'li' && child.tagName !== 'p') {
      children.push(child);
      continue;
    }
    const text = inlineText(child);
    const paths = unseen(text);
    if (child.tagName === 'p' && paths.length > 0 && !withoutBoxImagePaths(text).trim()) {
      children.push(...paths.map((path) => boxImageNode(path)));
    } else {
      children.push(child, ...paths.map((path) => boxImageNode(path, { dataMentioned: '' })));
    }
  }
  node.children = children;
}

// Shows the images whose box path a message names: in place of a paragraph
// that is only the path, else below the block that mentions it.
export const rehypeBoxImages: NonNullable<Options['rehypePlugins']>[number] = () => {
  return (tree: HastRoot) => {
    addBoxImages(tree, linkedBoxImages(tree, new Set()));
  };
};
