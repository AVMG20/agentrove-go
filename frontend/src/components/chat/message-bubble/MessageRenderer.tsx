import React, { memo } from 'react';
import { SegmentView } from './SegmentView';
import { TraceLoadState, WorkedRollup } from './WorkedRollup';
import { StepGroup } from './StepGroup';
import { StepAction } from './StepAction';
import { groupSteps, stepsLabel, workedLabel } from './stepGroups';
import { useMessageRenderQuery } from '@/hooks/queries/useChatQueries';
import { buildSegments, segmentsEqual, type MessageSegment } from './segmentBuilder';
import { AgentToolsContext } from '@/contexts/AgentToolsContext';
import { showsBoxImage } from '@/utils/boxImages';
import { ARTIFACT_TOOL_NAMES } from '@/components/chat/tools/registry';
import { latestArtifactSegments } from '@/components/chat/tools/agentrove/artifactResult';
import type { AssistantStreamEvent } from '@/types/chat.types';
import type { ToolAggregate } from '@/types/tools.types';

interface MessageRendererProps {
  events: AssistantStreamEvent[];
  // Set when `events` lack tool results; the full render is fetched before the
  // trace mounts.
  omittedToolResults?: { messageId: string };
  className?: string;
  isStreaming?: boolean;
  chatId?: string;
  durationMs?: number | null;
  highlightMentions?: boolean;
}

export const MessageRenderer = memo(function MessageRenderer({
  events: initialEvents,
  omittedToolResults,
  className = '',
  isStreaming = false,
  chatId,
  durationMs = null,
  highlightMentions = false,
}: MessageRendererProps) {
  const prevSegmentsRef = React.useRef<Map<string, MessageSegment>>(new Map());
  const [fullRenderRequested, setFullRenderRequested] = React.useState(false);
  const hasSteering = initialEvents.some((event) => event.type === 'user_steering');
  const fullRender = useMessageRenderQuery(
    omittedToolResults?.messageId ?? '',
    omittedToolResults !== undefined && (fullRenderRequested || hasSteering),
  );
  const events = fullRender.data?.events ?? initialEvents;
  const awaitingFullRender = omittedToolResults !== undefined && !fullRender.data;
  const requestFullRender = React.useCallback(() => setFullRenderRequested(true), []);

  const { segments, activeThinkingId, activeTextId } = React.useMemo(() => {
    const builtSegments = buildSegments(events);

    // Reuse the previous object for any segment whose content didn't change so
    // memoized SegmentViews bail out — otherwise every stream flush re-renders
    // every completed tool/thinking/text segment, not just the growing tail.
    const previousById = prevSegmentsRef.current;
    const stableSegments = builtSegments.map((segment) => {
      const previous = previousById.get(segment.id);
      return previous && segmentsEqual(previous, segment) ? previous : segment;
    });
    prevSegmentsRef.current = new Map(stableSegments.map((segment) => [segment.id, segment]));

    // The live thinking indicator and the word-reveal animation apply only to
    // the segment currently receiving stream output — always the last segment,
    // gated on the last event's type so a late tool update on an earlier
    // segment doesn't masquerade as active thinking/typing.
    const lastEvent = events[events.length - 1];
    const lastSegment = stableSegments[stableSegments.length - 1];
    const thinkingId =
      isStreaming && lastEvent?.type === 'assistant_thinking' && lastSegment?.kind === 'thinking'
        ? lastSegment.id
        : null;
    const textId =
      isStreaming && lastEvent?.type === 'assistant_text' && lastSegment?.kind === 'text'
        ? lastSegment.id
        : null;

    return { segments: stableSegments, activeThinkingId: thinkingId, activeTextId: textId };
  }, [events, isStreaming]);

  const agentTools = React.useMemo(
    () =>
      segments.reduce<ToolAggregate[]>((acc, seg) => {
        // Claude `Agent` — expand-modal sibling list.
        if (seg.kind === 'tool' && seg.tool.name === 'Agent') {
          acc.push(seg.tool);
        }
        return acc;
      }, []),
    [segments],
  );

  // Completed turns: collapsible work trace ends at last tool/thinking/plan; streaming stays flat.
  const { traceSegments, tailSegments } = React.useMemo(() => {
    if (isStreaming || hasSteering) return { traceSegments: [], tailSegments: segments };
    let traceEnd = -1;
    for (let i = segments.length - 1; i >= 0; i--) {
      const kind = segments[i].kind;
      if (kind === 'tool' || kind === 'thinking' || kind === 'plan') {
        traceEnd = i;
        break;
      }
    }
    if (traceEnd < 0) return { traceSegments: [], tailSegments: segments };
    return {
      traceSegments: segments.slice(0, traceEnd + 1),
      tailSegments: segments.slice(traceEnd + 1),
    };
  }, [segments, isStreaming, hasSteering]);
  // If a turn is cut off before an answer, the trace is the only visible content —
  // unless its tool results were omitted, where showing it would mean fetching
  // the full render on chat open.
  const rollUpTrace =
    traceSegments.length > 0 && (tailSegments.length > 0 || omittedToolResults !== undefined);
  // Published artifacts, and texts that show a screenshot, stay visible below
  // the collapsed trace.
  const { rolledSegments, keptSegments } = React.useMemo(() => {
    if (!rollUpTrace) return { rolledSegments: traceSegments, keptSegments: [] };
    const isKept = (segment: MessageSegment) =>
      segment.kind === 'text'
        ? showsBoxImage(segment.text)
        : segment.kind === 'tool' &&
          segment.tool.status === 'completed' &&
          ARTIFACT_TOOL_NAMES.has(segment.tool.name);
    return {
      rolledSegments: traceSegments.filter((segment) => !isKept(segment)),
      keptSegments: latestArtifactSegments(traceSegments.filter(isKept)),
    };
  }, [traceSegments, rollUpTrace]);
  // Without the rollup (live turns, steered turns), each run of tool calls and
  // thoughts folds behind its own header instead: the live run counts its steps
  // and names the current one; a finished run reads "Worked for 14s" like the
  // rollup a completed turn gets.
  const items = React.useMemo(
    () => (rollUpTrace || awaitingFullRender ? null : groupSteps(segments, isStreaming)),
    [rollUpTrace, awaitingFullRender, segments, isStreaming],
  );
  // Per-segment booleans instead of the active ids: when the active segment
  // changes, only the segments whose flag flipped lose their memo bailout.
  const renderSegment = (segment: MessageSegment) => (
    <SegmentView
      key={segment.id}
      segment={segment}
      isActiveThinking={segment.id === activeThinkingId}
      isActiveText={segment.id === activeTextId}
      chatId={chatId}
      highlightMentions={highlightMentions}
    />
  );
  const traceNodes = awaitingFullRender ? (
    <TraceLoadState failed={fullRender.isError} onRetry={() => void fullRender.refetch()} />
  ) : (
    rolledSegments.map(renderSegment)
  );
  const tailNodes = [...keptSegments, ...tailSegments].map(renderSegment);

  return (
    <AgentToolsContext value={agentTools}>
      <div className={className}>
        {hasSteering && awaitingFullRender && (
          <TraceLoadState failed={fullRender.isError} onRetry={() => void fullRender.refetch()} />
        )}
        {items ? (
          items.map((item, index) => {
            if (item.kind === 'segment') return renderSegment(item.segment);
            const isLive = isStreaming && index === items.length - 1;
            const latest = item.segments[item.segments.length - 1];
            return (
              <StepGroup
                key={item.id}
                label={isLive ? stepsLabel(item.segments) : workedLabel(item.durationMs)}
                isLive={isLive}
                action={
                  isLive && (
                    <StepAction
                      segment={latest}
                      isActiveThinking={latest.id === activeThinkingId}
                      chatId={chatId}
                    />
                  )
                }
              >
                {item.segments.map(renderSegment)}
              </StepGroup>
            );
          })
        ) : (
          <>
            {rollUpTrace ? (
              <WorkedRollup durationMs={durationMs} onExpand={requestFullRender}>
                {traceNodes}
              </WorkedRollup>
            ) : (
              traceNodes
            )}
            {tailNodes}
          </>
        )}
      </div>
    </AgentToolsContext>
  );
});
