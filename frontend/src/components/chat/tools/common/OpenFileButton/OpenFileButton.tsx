import { use } from 'react';
import { FileText } from 'lucide-react';
import { Button } from '@/components/ui/primitives/Button/Button';
import { FloatingTooltip } from '@/components/ui/FloatingTooltip/FloatingTooltip';
import { openChatFile } from '@/components/file-viewer/openChatFile';
import { ChatContext } from '@/contexts/ChatContextDefinition';
import styles from './OpenFileButton.module.scss';

export function OpenFileButton({ filePath }: { filePath: string }) {
  // The file is looked up in the project of the chat this tool belongs to.
  const chat = use(ChatContext);
  if (!chat) return null;
  return (
    <FloatingTooltip content="View file" className={styles.tooltip}>
      <Button
        type="button"
        onClick={() => openChatFile(chat, filePath)}
        variant="unstyled"
        className={styles.button}
        aria-label="View file"
      >
        <FileText className={styles.icon} />
      </Button>
    </FloatingTooltip>
  );
}
