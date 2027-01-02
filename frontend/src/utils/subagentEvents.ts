import type {
  AssistantStreamEvent,
  MessageAttachment,
  Subagent,
  SubagentStep,
} from '@/types/chat.types';

// The tool a step is shown as when only its title was kept.
export const UNKNOWN_STEP_TOOL = 'subagent_step';

// One array, so a message that didn't change isn't drawn again.
const NO_ATTACHMENTS: MessageAttachment[] = [];

const STATUS_EVENT = {
  started: 'tool_started',
  completed: 'tool_completed',
  failed: 'tool_failed',
} as const;

const asText = (value: unknown) =>
  typeof value === 'string' ? value : value == null ? undefined : JSON.stringify(value);

// A subagent's log as the events of a main thread's reply, so both are drawn by
// the same components.
export function subagentEvents(
  subagent: Pick<Subagent, 'id' | 'status' | 'result' | 'activity'>,
  steps: SubagentStep[],
): AssistantStreamEvent[] {
  const stepById = new Map(steps.map((step) => [step.id, step]));
  const events: AssistantStreamEvent[] = [];
  const running = subagent.status === 'running';
  for (const entry of subagent.activity ?? []) {
    const ts = entry.at * 1000;
    if (entry.kind === 'text') {
      events.push({ type: 'assistant_text', text: entry.text ?? '', ts });
    } else if (entry.kind === 'thinking') {
      events.push({ type: 'assistant_thinking', thinking: entry.text ?? '', ts });
    } else if (entry.kind === 'message') {
      events.push({
        type: 'user_steering',
        queued_message_id: entry.id || `${subagent.id}:${events.length}`,
        text: entry.text ?? '',
        attachments: NO_ATTACHMENTS,
        ts,
      });
    } else {
      const step = entry.id ? stepById.get(entry.id) : undefined;
      let status = step?.status ?? entry.status ?? 'completed';
      // Cut off with its subagent: it won't return any more.
      if (status === 'started' && !running) status = 'failed';
      const title = step?.title ?? entry.title ?? entry.name ?? 'Tool call';
      events.push({
        type: STATUS_EVENT[status],
        ts,
        tool: {
          id: entry.id ?? `${subagent.id}:${events.length}`,
          name: step?.name ?? UNKNOWN_STEP_TOOL,
          title,
          status,
          parent_id: step?.parent_id,
          input: step?.input,
          result: status === 'failed' ? undefined : step?.result,
          error: status === 'failed' ? asText(step?.result) : undefined,
        },
      });
    }
  }
  // Its answer is normally the last thing it wrote. An older one was cut short
  // in the log, or it ended without writing any.
  const answer = running ? '' : (subagent.result ?? '').trim();
  const last = events[events.length - 1];
  if (!answer) return events;
  if (last?.type === 'assistant_text') {
    const written = last.text.trim();
    if (written === answer) return events;
    if (written.endsWith('…') && answer.startsWith(written.slice(0, -1))) events.pop();
  }
  events.push({ type: 'assistant_text', text: answer, ts: last?.ts });
  return events;
}
