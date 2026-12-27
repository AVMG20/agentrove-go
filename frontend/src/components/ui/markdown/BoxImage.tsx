import { use, useMemo, type ReactNode } from 'react';
import { ChatContext } from '@/contexts/ChatContextDefinition';
import { useFileContentQuery } from '@/hooks/queries/useSandboxQueries';
import { boxImageAttachment } from '@/utils/boxImages';
import { AttachmentViewer } from '../attachment-viewer/AttachmentViewer';
import styles from './markdownComponents.module.scss';

interface BoxImageProps {
  // In the box: absolute, or relative to the chat's project.
  path: string;
  // Shown until the image is there, and if there is none (deleted, or no chat
  // around to read it from).
  fallback: ReactNode;
}

// An image file in the chat's box, such as a screenshot the agent took.
export function BoxImage({ path, fallback }: BoxImageProps) {
  const chat = use(ChatContext);
  const boxPath = path.startsWith('/') || !chat?.worktreeCwd ? path : `${chat.worktreeCwd}/${path}`;
  const { data } = useFileContentQuery(chat?.sandboxId, boxPath, {
    // Agents save new screenshots under old names.
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const attachments = useMemo(() => data && [boxImageAttachment(boxPath, data)], [data, boxPath]);
  if (!attachments) return fallback;
  return (
    <div className={styles['image-paragraph']}>
      <AttachmentViewer attachments={attachments} large />
    </div>
  );
}
