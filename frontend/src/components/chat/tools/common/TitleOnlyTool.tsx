import { Wrench } from 'lucide-react';
import type { ToolComponent } from '@/types/ui.types';
import { ToolCard } from './ToolCard/ToolCard';
import toolIcon from '../claude/toolIcon.module.scss';

// A call of which only the title was kept.
export const TitleOnlyTool: ToolComponent = ({ tool }) => (
  <ToolCard
    icon={<Wrench className={toolIcon.icon} />}
    status={tool.status}
    title={tool.title}
    error={tool.error}
  />
);
