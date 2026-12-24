import { useUIStore } from '@/store/uiStore';
import { findFileByToolPath } from '@/utils/file';
import type { FileStructure } from '@/types/file-system.types';

export interface ChatFiles {
  sandboxId: string | undefined;
  fileStructure: FileStructure[];
}

// Shows a file the agent named. Its path may be absolute in the box or carry a
// prefix of its own; the project's file list settles which file is meant.
export function openChatFile({ sandboxId, fileStructure }: ChatFiles, path: string, line?: number) {
  if (!sandboxId) return;
  const known = findFileByToolPath(fileStructure, path);
  useUIStore.getState().openFile({ path: known?.path ?? path, sandboxId, line });
}
