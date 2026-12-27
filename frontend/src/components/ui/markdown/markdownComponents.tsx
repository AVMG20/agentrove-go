import { Suspense, use } from 'react';
import { lazyNamed } from '@/utils/lazyNamed';
import type { Components } from 'react-markdown';
import type { AnchorHTMLAttributes, HTMLAttributes, ImgHTMLAttributes } from 'react';
import clsx from 'clsx';
import { AttachmentViewer } from '../attachment-viewer/AttachmentViewer';
import { Link } from '../primitives/Link/Link';
import { FloatingTooltip } from '../FloatingTooltip/FloatingTooltip';
import { isImageUrl } from '@/utils/fileTypes';
import { boxImagePath } from '@/utils/boxImages';
import { parseFileHref } from '@/utils/file';
import { openChatFile, type ChatFiles } from '@/components/file-viewer/openChatFile';
import { ChatContext } from '@/contexts/ChatContextDefinition';
import { createImageAttachment } from './markdownParsing';
import { BoxImage } from './BoxImage';
import { CodeBlock } from './CodeBlock';
import styles from './markdownComponents.module.scss';

const Mermaid = lazyNamed(() => import('../Mermaid/Mermaid'), 'Mermaid');

type CommonProps = {
  children?: React.ReactNode;
} & HTMLAttributes<HTMLElement>;

interface CodeProps extends CommonProps {
  inline?: boolean;
  className?: string;
}

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement>;

type ImageProps = ImgHTMLAttributes<HTMLImageElement> & {
  // The text above names the image, so there is nothing to show without it.
  'data-mentioned'?: string;
};

function openFileLink(href: string, chat: ChatFiles | null) {
  const file = parseFileHref(href);
  if (chat && file) openChatFile(chat, file.path, file.line);
}

// Module-level so every MarkdownBlock sees the same components identity forever
// — the memo on completed blocks never busts after CodeBlock took copy state.
export const MARKDOWN_COMPONENTS: Components = {
  table: ({ children, ...props }: CommonProps) => (
    <div className={styles['table-wrap']}>
      <table className={styles.table} {...props}>
        {children}
      </table>
    </div>
  ),
  thead: ({ children, ...props }: CommonProps) => <thead {...props}>{children}</thead>,
  tbody: ({ children, ...props }: CommonProps) => (
    <tbody className={styles.tbody} {...props}>
      {children}
    </tbody>
  ),
  tr: ({ children, ...props }: CommonProps) => <tr {...props}>{children}</tr>,
  th: ({ children, ...props }: CommonProps) => (
    <th className={styles.th} {...props}>
      {children}
    </th>
  ),
  td: ({ children, ...props }: CommonProps) => (
    <td className={styles.td} {...props}>
      {children}
    </td>
  ),

  h1: ({ children, ...props }: CommonProps) => (
    <h1 className={styles.h1} {...props}>
      {children}
    </h1>
  ),
  h2: ({ children, ...props }: CommonProps) => (
    <h2 className={styles.h2} {...props}>
      {children}
    </h2>
  ),
  h3: ({ children, ...props }: CommonProps) => (
    <h3 className={styles.h3} {...props}>
      {children}
    </h3>
  ),

  p: ({ children, ...props }: CommonProps) => {
    if (typeof children === 'string' && isImageUrl(children.trim())) {
      const url = children.trim();
      const path = boxImagePath(url);
      if (path) return <BoxImage path={path} fallback={<p className={styles.p}>{url}</p>} />;
      return (
        <div className={styles['image-paragraph']}>
          <AttachmentViewer attachments={[createImageAttachment(url)]} large />
        </div>
      );
    }

    return (
      <p className={styles.p} {...props}>
        {children}
      </p>
    );
  },
  strong: ({ children, ...props }: CommonProps) => (
    <strong className={styles.strong} {...props}>
      {children}
    </strong>
  ),
  em: ({ children, ...props }: CommonProps) => (
    <em className={styles.em} {...props}>
      {children}
    </em>
  ),

  code: ({ inline, className, children, ...props }: CodeProps) => {
    const match = /language-(\w+)/.exec(className || '');
    const codeContent = String(children).replace(/\n$/, '');
    const hasNewlines = codeContent.includes('\n');
    const isInline = inline || (!match && !hasNewlines);

    if (isInline) {
      return (
        <code className={clsx(styles['code-inline'], className)} {...props}>
          {codeContent}
        </code>
      );
    }

    if (!match) {
      return (
        <div className={styles['plain-code-block']}>
          <pre className={styles['plain-pre']}>
            <code className={styles['code-content']} {...props}>
              {codeContent}
            </code>
          </pre>
        </div>
      );
    }

    const language = match[1];
    if (language === 'mermaid') {
      return (
        <Suspense
          fallback={
            <pre className={styles['plain-pre']}>
              <code className={styles['code-content']}>{codeContent}</code>
            </pre>
          }
        >
          <Mermaid content={codeContent} />
        </Suspense>
      );
    }

    return (
      <CodeBlock language={language} codeContent={codeContent} className={className} {...props} />
    );
  },

  ul: ({ children, ...props }: CommonProps) => (
    <ul className={styles.ul} {...props}>
      {children}
    </ul>
  ),
  ol: ({ children, ...props }: CommonProps) => (
    <ol className={styles.ol} {...props}>
      {children}
    </ol>
  ),
  li: ({ children, ...props }: CommonProps) => (
    <li className={styles.li} {...props}>
      {children}
    </li>
  ),
  blockquote: ({ children, ...props }: CommonProps) => (
    <blockquote className={styles.blockquote} {...props}>
      {children}
    </blockquote>
  ),

  a: function MarkdownAnchor({ children, href, ...props }: LinkProps) {
    // useChatContext throws outside ChatProvider (file preview, landing, etc.).
    const chat = use(ChatContext);

    const imagePath = href ? boxImagePath(href) : null;

    if (href && /^file:/i.test(href)) {
      const link = (
        <FloatingTooltip content={chat ? 'View file' : ''} inline>
          <Link
            {...props}
            variant="unstyled"
            className={clsx(styles.link, styles['file-link'])}
            role="button"
            tabIndex={0}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              openFileLink(href, chat);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              openFileLink(href, chat);
            }}
          >
            {children}
          </Link>
        </FloatingTooltip>
      );
      return imagePath ? <BoxImage path={imagePath} fallback={link} /> : link;
    }

    if (imagePath) return <BoxImage path={imagePath} fallback={children} />;

    if (href && isImageUrl(href)) {
      return <AttachmentViewer attachments={[createImageAttachment(href)]} large />;
    }

    return (
      <Link
        href={href}
        variant="unstyled"
        className={styles.link}
        target="_blank"
        rel="noopener noreferrer"
        {...props}
      >
        {children}
      </Link>
    );
  },

  img: ({ src, alt, 'data-mentioned': mentioned, ...props }: ImageProps) => {
    const path = src ? boxImagePath(src) : null;
    if (path) {
      const name = <code className={styles['code-inline']}>{alt || path}</code>;
      return <BoxImage path={path} fallback={mentioned === undefined ? name : null} />;
    }
    if (src) {
      return <AttachmentViewer attachments={[createImageAttachment(src, alt)]} large />;
    }

    return <img className={styles.img} alt={alt || ''} loading="lazy" {...props} />;
  },

  hr: (props: HTMLAttributes<HTMLHRElement>) => <hr className={styles.hr} {...props} />,

  pre: ({ children, ...props }: CommonProps) => (
    <pre className={styles.pre} {...props}>
      {children}
    </pre>
  ),
};
