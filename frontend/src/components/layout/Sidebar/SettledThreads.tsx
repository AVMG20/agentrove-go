import { useMemo } from 'react';
import { Button } from '@/components/ui/primitives/Button/Button';
import { Spinner } from '@/components/ui/primitives/Spinner/Spinner';
import type { Chat } from '@/types/chat.types';
import { settledSections } from './settledSections';
import { SidebarChatRow, type ChatRowProps } from './SidebarChatRow';
import styles from './SettledThreads.module.scss';

interface SettledThreadsProps {
  chats: Chat[];
  rowProps: ChatRowProps;
  hasMore: boolean;
  isFetchingMore: boolean;
  onLoadMore: () => void;
}

// The threads that are done with, one line each, by when they were last active.
export function SettledThreads({
  chats,
  rowProps,
  hasMore,
  isFetchingMore,
  onLoadMore,
}: SettledThreadsProps) {
  const sections = useMemo(() => settledSections(chats), [chats]);
  return (
    <>
      {sections.map((section) => (
        <div key={section.key} className={styles.section}>
          <h3 className={styles['group-label']}>{section.label}</h3>
          {section.chats.map((chat) => (
            <SidebarChatRow key={chat.id} chat={chat} rowProps={rowProps} />
          ))}
        </div>
      ))}
      {hasMore && (
        <Button
          variant="unstyled"
          type="button"
          onClick={onLoadMore}
          disabled={isFetchingMore}
          className={styles['load-more']}
        >
          {isFetchingMore ? (
            <>
              <Spinner size="xs" />
              Loading…
            </>
          ) : (
            'Load more'
          )}
        </Button>
      )}
    </>
  );
}
