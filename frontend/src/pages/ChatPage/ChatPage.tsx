import { useEffect, useLayoutEffect } from 'react';
import { useParams, Navigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Chat as ChatComponent } from '@/components/chat/chat-window/Chat';
import { ChatSessionOrchestrator } from '@/components/chat/chat-window/ChatSessionOrchestrator';
import {
  SessionPanel,
  SessionPanelPlaceholder,
} from '@/components/chat/session-panel/SessionPanel';
import { WorkspaceSurface } from '@/components/layout/WorkspaceSurface/WorkspaceSurface';
import { ChatProvider } from '@/contexts/ChatContext';
import { markChatViewed } from '@/hooks/queries/useChatQueries';
import { useSettingsQuery } from '@/hooks/queries/useSettingsQueries';
import { useWorkspacesList, useWorkspaceResourcesQuery } from '@/hooks/queries/useWorkspaceQueries';
import { useChatData } from '@/hooks/useChatData';
import { useCommandMenu } from '@/hooks/useCommandMenu';
import { useSandboxFiles } from '@/hooks/useSandboxFiles';
import { useChatStore } from '@/store/chatStore';
import { useUIStore } from '@/store/uiStore';

export function ChatPage() {
  const { chatId } = useParams();
  useCommandMenu();

  const { currentChat, fetchedMessages, hasFetchedMessages, messagesQuery } = useChatData(chatId);

  // Before paint, so a chat never flashes the view another one was on.
  useLayoutEffect(() => {
    if (!chatId) return;
    useUIStore.getState().enterChat(chatId);
    // What was open belongs to the chat before.
    return () => {
      useUIStore.setState({
        openedFile: null,
        pendingDiffMode: null,
        createCommitDialogOpen: false,
        createPRDialogOpen: false,
        createBranchDialogOpen: false,
      });
    };
  }, [chatId]);

  const queryClient = useQueryClient();
  // Marks seen (last_viewed_at + clears sidebar unread).
  useEffect(() => {
    if (chatId) void markChatViewed(queryClient, chatId);
  }, [chatId, queryClient]);
  const { fileStructure } = useSandboxFiles(currentChat, chatId);

  const worktreeCwd = currentChat?.worktree_cwd ?? undefined;

  const workspaces = useWorkspacesList();
  const currentWorkspace = workspaces.find((w) => w.id === currentChat?.workspace_id);
  const { data: settings } = useSettingsQuery();

  const { data: workspaceResources } = useWorkspaceResourcesQuery(currentChat?.workspace_id);

  useEffect(() => {
    useChatStore.getState().setCurrentChat(currentChat || null);
  }, [currentChat]);

  if (!chatId) return <Navigate to="/" />;

  return (
    <ChatProvider
      chatId={chatId}
      sandboxId={currentChat?.sandbox_id}
      worktreeCwd={worktreeCwd}
      fileStructure={fileStructure}
      customSkills={workspaceResources?.skills}
      builtinSlashCommands={workspaceResources?.builtin_slash_commands}
      personas={settings?.personas}
    >
      <ChatSessionOrchestrator
        key={chatId}
        chatId={chatId}
        currentChat={currentChat}
        fetchedMessages={fetchedMessages}
        hasFetchedMessages={hasFetchedMessages}
        messagesQuery={messagesQuery}
      >
        <WorkspaceSurface
          chatId={chatId}
          chat={currentChat}
          sessionPanel={
            currentChat ? (
              <SessionPanel chat={currentChat} workspace={currentWorkspace} />
            ) : (
              <SessionPanelPlaceholder />
            )
          }
        >
          <ChatComponent />
        </WorkspaceSurface>
      </ChatSessionOrchestrator>
    </ChatProvider>
  );
}
