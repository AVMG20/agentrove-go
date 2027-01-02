import { useMemo, useState, useRef, Suspense } from 'react';
import { lazyNamed } from '@/utils/lazyNamed';
import { Button } from '@/components/ui/primitives/Button/Button';
import { FloatingTooltip } from '@/components/ui/FloatingTooltip/FloatingTooltip';
import { Bot, Maximize2 } from 'lucide-react';
import type { ToolAggregate } from '@/types/tools.types';
import { ToolCard } from '../common/ToolCard/ToolCard';
import { CollapsibleButton } from '../common/CollapsibleButton/CollapsibleButton';
import { getToolComponent } from '../registry';
import { AgentToolsContext } from '@/contexts/AgentToolsContext';
import { extractResultText } from '@/utils/agentTool';
import { useAgentToolsContext } from '@/hooks/useAgentToolsContext';
import { useSubagentSummary } from '@/hooks/queries/useSubagentQueries';
import { useUIStore } from '@/store/uiStore';
import toolText from '../common/toolText.module.scss';
import toolIcon from './toolIcon.module.scss';
import styles from './AgentTool.module.scss';

const LazyExpandedModal = lazyNamed(
  () => import('@/components/ui/AgentToolExpandedModal/AgentToolExpandedModal'),
  'AgentToolExpandedModal',
);

const BACKGROUND_STATUS = {
  running: 'started',
  completed: 'completed',
  failed: 'failed',
  stopped: 'failed',
} as const;

interface AgentToolProps {
  tool: ToolAggregate;
  chatId?: string;
}

export function AgentTool({ tool, chatId }: AgentToolProps) {
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [resultExpanded, setResultExpanded] = useState(false);
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const prevToolIdRef = useRef(tool.id);

  const siblingAgents = useAgentToolsContext();
  // Set once the session panel tracks this subagent (top-level spawns).
  const subagent = useSubagentSummary(chatId, tool.id);
  // A background subagent's call returns at launch: how it goes is up to the
  // subagent. So it is for one Claude continued later.
  const background = subagent?.background ? subagent : undefined;
  const inBackground = background?.status === 'running';
  const status = background ? BACKGROUND_STATUS[background.status] : tool.status;

  if (prevToolIdRef.current !== tool.id) {
    prevToolIdRef.current = tool.id;
    setPromptExpanded(false);
    setResultExpanded(false);
    setToolsExpanded(false);
    setModalOpen(false);
  }

  const prompt = tool.input?.prompt as string | undefined;
  const description = tool.input?.description as string | undefined;
  const subagentType = tool.input?.subagent_type as string | undefined;

  // Older messages hold the launch notes of a background call as its result.
  const returned = extractResultText(tool.result);
  const result =
    returned && !returned.startsWith('Async agent launched') ? returned : background?.result;
  // Scoped context for nested Agent tools so they see their own siblings
  const childAgentTools = useMemo(
    () => tool.children.filter((c) => c.name === 'Agent'),
    [tool.children],
  );

  const expandLabel = subagent ? 'Open subagent view' : 'Expand agent view';
  const expandAction = (
    <FloatingTooltip content={expandLabel} className={styles.tooltip}>
      <Button
        variant="unstyled"
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (subagent && chatId) useUIStore.getState().toggleSubagent(chatId, tool.id);
          else setModalOpen(true);
        }}
        className={styles['expand-button']}
        aria-label={expandLabel}
      >
        <Maximize2 className={styles['expand-icon']} />
        Open
      </Button>
    </FloatingTooltip>
  );

  return (
    <>
      <ToolCard
        icon={<Bot className={toolIcon.icon} />}
        status={status}
        title={(status) => {
          const type = subagentType || 'general-purpose';
          if (inBackground) return `Agent running in background (${type})`;
          if (background?.status === 'stopped') return `Agent stopped (${type})`;
          switch (status) {
            case 'completed':
              return `Agent completed (${type})`;
            case 'failed':
              return `Agent failed (${type})`;
            case 'started':
              return `Running agent (${type})`;
            default:
              return `Agent pending (${type})`;
          }
        }}
        error={tool.error}
        statusDetail={description ? <p className={styles.description}>{description}</p> : undefined}
        actions={expandAction}
      >
        {(prompt || result || tool.children.length > 0) && (
          <div className={styles.stack}>
            {prompt && (
              <div className={styles.stack}>
                <CollapsibleButton
                  label="Prompt"
                  isExpanded={promptExpanded}
                  onToggle={() => setPromptExpanded((value) => !value)}
                  fullWidth
                />
                {promptExpanded && <div className={toolText['agent-box']}>{prompt}</div>}
              </div>
            )}

            {result && (
              <div className={styles.stack}>
                <CollapsibleButton
                  label="Result"
                  isExpanded={resultExpanded}
                  onToggle={() => setResultExpanded((value) => !value)}
                  fullWidth
                />
                {resultExpanded && <div className={toolText['agent-box']}>{result}</div>}
              </div>
            )}

            {tool.children.length > 0 && (
              <div className={styles.stack}>
                <CollapsibleButton
                  label="Tools Used"
                  isExpanded={toolsExpanded}
                  onToggle={() => setToolsExpanded((value) => !value)}
                  count={tool.children.length}
                  fullWidth
                />
                {toolsExpanded && (
                  <AgentToolsContext value={childAgentTools}>
                    <div className={styles.stack}>
                      {tool.children.map((childTool) => {
                        const Component = getToolComponent(childTool.name);
                        return (
                          <div key={childTool.id} className={styles['child-tool']}>
                            <Component tool={childTool} />
                          </div>
                        );
                      })}
                    </div>
                  </AgentToolsContext>
                )}
              </div>
            )}
          </div>
        )}
      </ToolCard>
      {modalOpen && (
        <Suspense fallback={null}>
          <LazyExpandedModal
            agents={siblingAgents}
            initialAgentId={tool.id}
            onClose={() => setModalOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
}
