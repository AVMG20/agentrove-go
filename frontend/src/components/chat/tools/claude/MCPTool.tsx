import { memo, useMemo } from 'react';
import { Wrench } from 'lucide-react';
import type { ToolAggregate } from '@/types/tools.types';
import { formatResult, formatValue } from '@/utils/format';
import { extractToolResultImages } from '@/utils/mcpToolImages';
import { AttachmentViewer } from '@/components/ui/attachment-viewer/AttachmentViewer';
import { ToolCard } from '../common/ToolCard/ToolCard';
import toolText from '../common/toolText.module.scss';
import toolIcon from './toolIcon.module.scss';
import styles from './MCPTool.module.scss';

interface MCPToolProps {
  tool: ToolAggregate;
}

const words = (name: string) => name.split(/[_-]+/).filter(Boolean);
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// "mcp__browser__browser_take_screenshot" -> "Browser: take screenshot".
const formatToolName = (toolName: string): string => {
  const [prefix, server, ...rest] = toolName.split('__');
  if (prefix !== 'mcp' || !server || rest.length === 0) {
    return words(toolName).map(capitalize).join(' ');
  }
  const tool = words(rest.join('_'));
  // Many servers repeat their own name in every tool's.
  if (tool.length > 1 && tool[0].toLowerCase() === server.toLowerCase()) tool.shift();
  return `${capitalize(words(server).join(' '))}: ${tool.join(' ')}`;
};

// A result that is only text blocks reads as that text, not as JSON.
const joinTextBlocks = (result: unknown): unknown => {
  if (!Array.isArray(result) || result.length === 0) return result;
  const texts = result.map((block: unknown) => {
    const { type, text } = (block ?? {}) as { type?: unknown; text?: unknown };
    return type === 'text' && typeof text === 'string' ? text : null;
  });
  return texts.includes(null) ? result : texts.join('\n');
};

export const MCPTool = memo(function MCPTool({ tool }: MCPToolProps) {
  const isMcpTool = tool.name.startsWith('mcp__');
  const formattedToolName = formatToolName(tool.name);

  const toolStatus = tool.status;
  const errorMessage = tool.error;

  const description =
    !isMcpTool && typeof tool.input?.description === 'string' ? tool.input.description : null;
  const inputEntries = Object.entries(tool.input || {}).filter(
    ([key]) => !(key === 'description' && description),
  );
  const hasInput = inputEntries.length > 0;
  // Base64 image blocks (e.g. browser screenshots) render as real images; the
  // remainder is what's left for the JSON/text output.
  const { resultImages, textResult } = useMemo(() => {
    const { attachments, remainder } = extractToolResultImages(tool.id, tool.result);
    return { resultImages: attachments, textResult: joinTextBlocks(remainder) };
  }, [tool.id, tool.result]);
  const hasImages = resultImages.length > 0;
  const hasResult = Boolean(
    textResult &&
    (Array.isArray(textResult)
      ? textResult.length > 0
      : typeof textResult === 'object'
        ? Object.keys(textResult as object).length > 0
        : true),
  );
  const hasDetails = hasInput || hasResult || hasImages;
  const title = description ? `${formattedToolName}: ${description}` : formattedToolName;

  return (
    <ToolCard
      // ToolCard reads defaultExpanded only at mount; remount when an image
      // arrives mid-stream so screenshots open without a click.
      key={hasImages ? 'image' : 'default'}
      icon={<Wrench className={toolIcon.icon} />}
      status={toolStatus}
      title={title}
      loadingContent="Processing..."
      error={errorMessage}
      defaultExpanded={hasImages || undefined}
    >
      {hasDetails ? (
        <div className={styles.details}>
          {hasInput
            ? inputEntries.map(([key, value]) => (
                <div key={key}>
                  <span className={styles.key}>{key}: </span>
                  <span className={styles.value}>{formatValue(value)}</span>
                </div>
              ))
            : null}
          {hasImages ? <AttachmentViewer attachments={resultImages} large /> : null}
          {hasResult ? (
            <pre className={toolText['output-pre']}>{formatResult(textResult)}</pre>
          ) : null}
        </div>
      ) : null}
    </ToolCard>
  );
});
