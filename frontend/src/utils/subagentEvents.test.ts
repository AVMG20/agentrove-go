import { describe, expect, it } from 'vitest';
import type { Subagent, SubagentStep } from '@/types/chat.types';
import { subagentEvents, UNKNOWN_STEP_TOOL } from './subagentEvents';

const subagent = (over: Partial<Subagent>) =>
  ({ id: 'a1', status: 'completed', ...over }) as Subagent;
const step = (over: Partial<SubagentStep>): SubagentStep => ({
  id: 't1',
  parent_id: null,
  name: 'Bash',
  title: 'Run the tests',
  status: 'completed',
  input: { command: 'go test' },
  result: 'ok',
  ...over,
});
const call = { kind: 'tool', id: 't1', name: 'Bash', title: 'Run the tests', at: 3 } as const;

describe('subagentEvents', () => {
  it('reads like a reply, with each tool call in full', () => {
    const events = subagentEvents(
      subagent({
        result: 'All green',
        activity: [
          { kind: 'thinking', text: 'Tests first', at: 1 },
          call,
          { kind: 'text', text: 'All green', at: 4 },
        ],
      }),
      [step({})],
    );
    expect(events.map((e) => e.type)).toEqual([
      'assistant_thinking',
      'tool_completed',
      'assistant_text',
    ]);
    expect(events[1]).toMatchObject({
      ts: 3000,
      tool: { name: 'Bash', input: { command: 'go test' }, result: 'ok' },
    });
  });

  it('shows a message Claude sent it later between its answers', () => {
    const events = subagentEvents(
      subagent({
        result: 'Docs done',
        activity: [
          { kind: 'text', text: 'All green', at: 4 },
          { kind: 'message', id: 'm1', text: 'Now the docs', at: 5 },
          { kind: 'text', text: 'Docs done', at: 6 },
        ],
      }),
      [],
    );
    expect(events.map((e) => e.type)).toEqual([
      'assistant_text',
      'user_steering',
      'assistant_text',
    ]);
    expect(events[1]).toMatchObject({ queued_message_id: 'm1', text: 'Now the docs' });
  });

  it('puts what a failed call returned as its error', () => {
    const [event] = subagentEvents(subagent({ activity: [call] }), [
      step({ status: 'failed', result: 'exit 1' }),
    ]);
    expect(event).toMatchObject({ type: 'tool_failed', tool: { error: 'exit 1' } });
  });

  it('ends a call its stopped subagent left running, but not a live one', () => {
    const started = [step({ status: 'started', result: null })];
    const type = (status: Subagent['status']) =>
      subagentEvents(subagent({ status, activity: [call] }), started)[0].type;
    expect(type('running')).toBe('tool_started');
    expect(type('stopped')).toBe('tool_failed');
  });

  it('falls back to titles and the stored answer for subagents from before steps were kept', () => {
    const events = subagentEvents(
      subagent({
        result: 'Two issues found in the auth code',
        activity: [
          { ...call, status: 'completed' },
          { kind: 'text', text: 'Two issues found…', at: 4 },
        ],
      }),
      [],
    );
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ tool: { name: UNKNOWN_STEP_TOOL, title: 'Run the tests' } });
    expect(events[1]).toMatchObject({ text: 'Two issues found in the auth code' });
  });
});
