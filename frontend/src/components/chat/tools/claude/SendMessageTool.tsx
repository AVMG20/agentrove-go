import { Maximize2, MessageSquare } from 'lucide-react';
import type { ToolAggregate } from '@/types/tools.types';
import { Button } from '@/components/ui/primitives/Button/Button';
import { useChatSubagentsQuery } from '@/hooks/queries/useSubagentQueries';
import { useUIStore } from '@/store/uiStore';
import { ToolCard } from '../common/ToolCard/ToolCard';
import toolText from '../common/toolText.module.scss';
import agentStyles from './AgentTool.module.scss';
import toolIcon from './toolIcon.module.scss';

const asText = (value: unknown) => (typeof value === 'string' ? value : '');

// Claude telling a subagent something: one at work reads it along the way, a
// finished one continues with it.
export function SendMessageTool({ tool, chatId }: { tool: ToolAggregate; chatId?: string }) {
  const to = asText(tool.input?.to);
  const summary = asText(tool.input?.summary);
  const message = asText(tool.input?.message);
  const { data: subagents } = useChatSubagentsQuery(chatId);
  const subagent = to ? subagents?.find((s) => s.task_id === to) : undefined;
  const name = subagent ? subagent.description || subagent.subagent_type : 'agent';

  return (
    <ToolCard
      icon={<MessageSquare className={toolIcon.icon} />}
      status={tool.status}
      title={(status) => {
        switch (status) {
          case 'completed':
            return `Messaged ${name}`;
          case 'failed':
            return `Failed to message ${name}`;
          default:
            return `Messaging ${name}`;
        }
      }}
      statusDetail={summary && <p className={agentStyles.description}>{summary}</p>}
      error={tool.error}
      actions={
        subagent &&
        chatId && (
          <Button
            variant="unstyled"
            type="button"
            onClick={() => useUIStore.getState().toggleSubagent(chatId, subagent.id)}
            className={agentStyles['expand-button']}
            aria-label={`Open subagent ${name}`}
          >
            <Maximize2 className={agentStyles['expand-icon']} />
            Open
          </Button>
        )
      }
    >
      {message && <div className={toolText['agent-box']}>{message}</div>}
    </ToolCard>
  );
}
