import { useEffect, useMemo, useRef, useState } from 'react';
import { Square } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  ConversationColumn,
  ConversationScroller,
} from '@/components/chat/chat-window/ConversationLayout';
import { StreamWorkingStatus } from '@/components/chat/chat-window/StreamWorkingStatus';
import { AssistantMessage, UserMessage } from '@/components/chat/message-bubble/Message';
import { BackToChat } from '@/components/ui/BackToChat/BackToChat';
import { Button } from '@/components/ui/primitives/Button/Button';
import { Spinner } from '@/components/ui/primitives/Spinner/Spinner';
import { TraceOpenContext } from '@/contexts/TraceOpenContext';
import {
  useChatSubagentsQuery,
  useSubagentQuery,
  useSubagentStepsQuery,
} from '@/hooks/queries/useSubagentQueries';
import { useSecondTick } from '@/hooks/useSecondTick';
import { chatService } from '@/services/chatService';
import { useUIStore } from '@/store/uiStore';
import type { AssistantStreamEvent, MessageAttachment, Subagent } from '@/types/chat.types';
import { subagentEvents } from '@/utils/subagentEvents';
import { subagentDuration, subagentStatusLabel } from '@/utils/subagents';
import { SubagentStatusIcon } from './SubagentRow';
import styles from './SubagentView.module.scss';

interface SubagentViewProps {
  chatId: string;
  isVisible: boolean;
}

const NO_ATTACHMENTS: MessageAttachment[] = [];
// This close to the end, the view keeps following new work.
const FOLLOW_SLOP = 80;

// One subagent in place of the chat, drawn like any thread: what it was asked,
// then everything it did and its answer.
export function SubagentView({ chatId, isVisible }: SubagentViewProps) {
  const subagentId = useUIStore((s) => s.subagentByChat[chatId]);
  if (!subagentId) return null;
  // Keyed so another subagent starts fresh: at its end, with no stop pending.
  return (
    <SubagentThread
      key={subagentId}
      chatId={chatId}
      subagentId={subagentId}
      isVisible={isVisible}
    />
  );
}

function SubagentThread({
  chatId,
  subagentId,
  isVisible,
}: SubagentViewProps & { subagentId: string }) {
  const { data: list } = useChatSubagentsQuery(chatId);
  const { data: detail, isError } = useSubagentQuery(chatId, subagentId, isVisible);
  const { data: steps, isPending: stepsPending } = useSubagentStepsQuery(
    chatId,
    subagentId,
    isVisible,
  );
  // The list follows chat events; prefer it for the header so it never lags. It
  // only has the start of the result, though.
  const summary = list?.find((s) => s.id === subagentId);
  const subagent: Subagent | undefined = summary
    ? { ...detail, ...summary, result: detail?.result ?? summary.result }
    : detail;
  const running = subagent?.status === 'running';
  const now = useSecondTick(!!running && isVisible);

  const prompt = detail?.prompt ?? '';
  const promptRender = useMemo<{ events: AssistantStreamEvent[] }>(
    () => ({ events: [{ type: 'user_text', text: prompt }] }),
    [prompt],
  );
  // Of the detail alone: the list's fresher status would claim an end whose
  // last steps haven't arrived.
  const reply = useMemo(
    () => (detail && !stepsPending ? { events: subagentEvents(detail, steps?.steps ?? []) } : null),
    [detail, steps, stepsPending],
  );
  const hasReply = !!reply && reply.events.length > 0;
  const isStreaming = detail?.status === 'running';

  // Opens at the end, like a thread, and stays there as steps arrive and images
  // load, unless scrolled up.
  const scrollerRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let lastTop = 0;
    const onScroll = () => {
      const { scrollHeight, scrollTop, clientHeight } = scroller;
      if (clientHeight === 0) return;
      // Content that grew since looks like being away from the end too; only
      // going up means the reader left it.
      const isAtEnd = scrollHeight - scrollTop - clientHeight < FOLLOW_SLOP;
      if (isAtEnd || scrollTop < lastTop) followRef.current = isAtEnd;
      lastTop = scrollTop;
    };
    const observer = new ResizeObserver(() => {
      if (followRef.current) scroller.scrollTop = scroller.scrollHeight;
    });
    if (scroller.firstElementChild) observer.observe(scroller.firstElementChild);
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener('scroll', onScroll);
    };
  }, []);

  const lastEvent = reply?.events[reply.events.length - 1];
  return (
    <section className={styles.view} aria-label="Subagent">
      <header className={styles.header}>
        <BackToChat />
        <div className={styles['header-text']}>
          <h2 className={styles.title}>
            {subagent && <SubagentStatusIcon status={subagent.status} />}
            <span className={styles['title-text']}>
              {subagent?.description || subagent?.subagent_type || 'Subagent'}
            </span>
          </h2>
          {subagent && (
            <p className={styles.meta}>
              {[
                subagentStatusLabel(subagent),
                subagentDuration(subagent, now),
                `${subagent.tool_count} ${subagent.tool_count === 1 ? 'tool' : 'tools'}`,
                subagent.subagent_type,
              ].join(' · ')}
            </p>
          )}
        </div>
        {running && subagent.background && subagent.task_id && (
          <StopButton chatId={chatId} taskId={subagent.task_id} />
        )}
      </header>

      <ConversationScroller ref={scrollerRef}>
        <TraceOpenContext value>
          <ConversationColumn>
            {isError && !detail && (
              <p className={styles.empty}>This subagent is no longer available.</p>
            )}
            {!detail && !isError && <p className={styles.empty}>Loading…</p>}
            {detail && prompt && (
              <UserMessage
                id={`${subagentId}:prompt`}
                contentText={prompt}
                contentRender={promptRender}
                attachments={NO_ATTACHMENTS}
                isStreaming={false}
              />
            )}
            {detail && hasReply && (
              <AssistantMessage
                id={subagentId}
                contentText={isStreaming ? '' : (detail.result ?? '')}
                contentRender={reply}
                attachments={NO_ATTACHMENTS}
                isStreaming={isStreaming}
                createdAt={new Date((detail.finished_at ?? detail.started_at) * 1000).toISOString()}
                modelId={detail.model}
                durationMs={
                  detail.finished_at ? (detail.finished_at - detail.started_at) * 1000 : null
                }
                checkpointId={null}
                toolResultsOmitted={false}
              />
            )}
            {detail && isStreaming && (
              <StreamWorkingStatus
                streamStartTime={detail.started_at * 1000}
                activityKey={`${reply?.events.length ?? 0}:${lastEvent?.type ?? ''}`}
                assistantTextIsActive={false}
              />
            )}
            <div className={styles.end} />
          </ConversationColumn>
        </TraceOpenContext>
      </ConversationScroller>
    </section>
  );
}

function StopButton({ chatId, taskId }: { chatId: string; taskId: string }) {
  const [stopping, setStopping] = useState(false);
  const stop = async () => {
    setStopping(true);
    try {
      await chatService.stopBackgroundTask(chatId, taskId);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to stop the subagent');
      setStopping(false);
    }
  };
  return (
    <Button
      variant="unstyled"
      type="button"
      className={styles.stop}
      onClick={() => void stop()}
      disabled={stopping}
      aria-label="Stop subagent"
    >
      {stopping ? <Spinner size="xs" /> : <Square className={styles['stop-glyph']} />}
      {stopping ? 'Stopping…' : 'Stop'}
    </Button>
  );
}
