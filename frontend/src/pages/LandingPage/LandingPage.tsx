import { useState, useRef, useMemo, useCallback, useEffect, ReactNode, Suspense } from 'react';
import clsx from 'clsx';
import { lazyNamed } from '@/utils/lazyNamed';
import { useMountEffect } from '@/hooks/useMountEffect';
import { useNavigate, useLocation } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useQueryClient } from '@tanstack/react-query';
import { Input as ChatInput } from '@/components/chat/message-input/Input';
import { WorkspaceSelector } from '@/components/chat/workspace-selector/WorkspaceSelector';
import { BranchWorktreeSelector } from '@/components/chat/worktree-selector/BranchWorktreeSelector';
import { useChatStore } from '@/store/chatStore';
import { selectDraftText, useComposerDraftStore } from '@/store/composerDraftStore';
import { useUIStore } from '@/store/uiStore';
import { useModelStore } from '@/store/modelStore';
import { useChatSettingsStore, DEFAULT_CHAT_SETTINGS_KEY } from '@/store/chatSettingsStore';
import { useCreateChatMutation } from '@/hooks/queries/useChatQueries';
import {
  fetchScratchWorkspace,
  useScratchWorkspaceQuery,
  useWorkspacesList,
  useWorkspacesQuery,
  useWorkspaceResourcesQuery,
} from '@/hooks/queries/useWorkspaceQueries';
import { useFilesMetadataQuery } from '@/hooks/queries/useSandboxQueries';
import { useModelSelection } from '@/hooks/queries/useModelQueries';
import { useProfileMap } from '@/hooks/queries/useProfileQueries';
import { useProfileStore } from '@/store/profileStore';
import { useAuthStore } from '@/store/authStore';
import { useSettingsQuery } from '@/hooks/queries/useSettingsQueries';
import { ChatProvider } from '@/contexts/ChatContext';
import { Button } from '@/components/ui/primitives/Button/Button';
import { buildFileStructureFromSandboxFiles } from '@/utils/file';
import { SplitViewContainer } from '@/components/ui/SplitViewContainer/SplitViewContainer';
import { CommandMenu } from '@/components/ui/command-menu/CommandMenu';
import { useCommandMenu } from '@/hooks/useCommandMenu';
import { useEditorState } from '@/hooks/useEditorState';
import { viewLoadingFallback } from '@/components/ui/shared/ViewLoadingFallback/ViewLoadingFallback';
import { PENDING_NEW_CHAT_KEY, type TileId } from '@/types/ui.types';
import { tileIdToViewType } from '@/utils/tileHelpers';
import { useCurrentUserQuery } from '@/hooks/queries/useAuthQueries';
import { useSidebarChatLists } from '@/hooks/queries/useSidebarChatLists';
import { defaultWorkspaceId } from '@/utils/defaultWorkspace';
import { SANDBOXED_SELECTION, type SandboxedRepo } from '@/utils/sandboxedThread';
import { PlanSplit } from './PlanSplit';
import { RecentChats } from './RecentChats';
import iconDark from '/brand/icon-dark.svg';
import iconLight from '/brand/icon-white.svg';
import styles from './LandingPage.module.scss';

const Editor = lazyNamed(() => import('@/components/editor/editor-core/Editor'), 'Editor');
const DiffView = lazyNamed(() => import('@/components/sandbox/git/DiffView/DiffView'), 'DiffView');
const TerminalContainer = lazyNamed(
  () => import('@/components/sandbox/terminal/Container/Container'),
  'Container',
);
const BrowserTab = lazyNamed(
  () => import('@/components/sandbox/browser/BrowserTab/BrowserTab'),
  'BrowserTab',
);

const EXAMPLE_PROMPTS = [
  'Build a REST API with authentication',
  'Find and fix bugs in my codebase',
  'Refactor this project to use TypeScript',
];

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

// Base-branch intent is workspace-scoped, so switching workspace resets it.
const clearDefaultWorktreeBase = () =>
  useChatSettingsStore.getState().setWorktreeBaseBranch(DEFAULT_CHAT_SETTINGS_KEY, undefined);

export function LandingPage() {
  const navigate = useNavigate();
  const location = useLocation();
  useCommandMenu();
  const attachedFiles = useChatStore(
    (state) => state.attachedFilesByChat[PENDING_NEW_CHAT_KEY] ?? null,
  );
  // New threads start on the last-picked profile, else the default.
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const { byId: profilesById, defaultProfile } = useProfileMap(isAuthenticated);
  const lastProfileId = useProfileStore((s) => s.lastProfileId);
  const landingProfile = (lastProfileId && profilesById.get(lastProfileId)) || defaultProfile;
  const agentKind = landingProfile?.provider ?? 'claude';
  const handleProfileChange = useCallback(
    (profileId: string) => useProfileStore.getState().setLastProfileId(profileId),
    [],
  );
  // Each provider keeps its own new-thread model.
  const { selectedModelId, selectModel } = useModelSelection({
    agentKind,
    chatId: agentKind === 'claude' ? undefined : `__default__:${agentKind}`,
  });

  const workspaces = useWorkspacesList();
  const { isSuccess: workspacesLoaded } = useWorkspacesQuery();
  const queryClient = useQueryClient();

  const { data: currentUser } = useCurrentUserQuery();
  // Same list as the sidebar (empty → example prompts).
  const { recentChats, workspaceBadgeById, isLoadingChats } = useSidebarChatLists(workspaces);
  const showRecents = !isLoadingChats && recentChats.length > 0;
  const greeting = getTimeGreeting();
  // Handles are lowercase — capitalize for the greeting.
  const username = currentUser?.username ?? '';
  const greetingName = username && username.charAt(0).toUpperCase() + username.slice(1);

  const createChat = useCreateChatMutation();
  // New-thread draft persists like a chat's, under the pending-chat key.
  const message = useComposerDraftStore(selectDraftText(PENDING_NEW_CHAT_KEY));
  const setMessage = useCallback(
    (value: string) => useComposerDraftStore.getState().setText(PENDING_NEW_CHAT_KEY, value),
    [],
  );
  const [isLoading, setIsLoading] = useState(false);
  const consumedInitialMessageRef = useRef(false);
  const routeState = location.state as {
    // null = no project.
    workspaceId?: string | null;
    initialMessage?: string;
  } | null;
  const initialWorkspaceId = routeState?.workspaceId;
  const initialMessage = routeState?.initialMessage ?? null;
  // location.key (not target id) so re-clicking the same "new thread" re-applies it.
  const consumedNavKeyRef = useRef<string | null>(null);

  // null = no project; undefined until the default is picked.
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null | undefined>();
  const [sandboxedRepo, setSandboxedRepo] = useState<SandboxedRepo>({ gitUrl: '', gitToken: '' });

  // Single entry points for selection changes: clear the workspace-scoped default
  // base only on a genuine switch (prior selection existed and differs) so
  // auto-select (undefined -> default) and reload keep a persisted base for the same workspace.
  const handleWorkspaceChange = useCallback(
    (id: string | null) => {
      if (selectedWorkspaceId !== undefined && id !== selectedWorkspaceId) {
        clearDefaultWorktreeBase();
      }
      setSelectedWorkspaceId(id);
    },
    [selectedWorkspaceId],
  );

  // Default workspace once projects and threads load, or when the current pick is gone.
  useEffect(() => {
    if (!workspacesLoaded || isLoadingChats) return;
    if (selectedWorkspaceId === null || selectedWorkspaceId === SANDBOXED_SELECTION) return;
    if (selectedWorkspaceId && workspaces.some((ws) => ws.id === selectedWorkspaceId)) return;
    handleWorkspaceChange(defaultWorkspaceId(workspaces, recentChats));
  }, [
    workspacesLoaded,
    isLoadingChats,
    workspaces,
    recentChats,
    selectedWorkspaceId,
    handleWorkspaceChange,
  ]);

  // One-shot per navigation: preselect workspace.
  useEffect(() => {
    if (location.key === consumedNavKeyRef.current) return;
    consumedNavKeyRef.current = location.key;
    if (initialWorkspaceId !== undefined) handleWorkspaceChange(initialWorkspaceId);
  }, [location.key, initialWorkspaceId, handleWorkspaceChange]);

  // An effect, not render: the draft is an external store.
  useEffect(() => {
    if (!initialMessage || consumedInitialMessageRef.current) return;
    consumedInitialMessageRef.current = true;
    setMessage(initialMessage);
  }, [initialMessage, setMessage]);

  const noProject = selectedWorkspaceId === null;
  const sandboxed = selectedWorkspaceId === SANDBOXED_SELECTION;
  const { data: scratchWorkspace } = useScratchWorkspaceQuery(noProject);
  // Where the new thread will run: the picked project or the scratch workspace.
  // A sandboxed thread's box is only made with the thread.
  const targetWorkspace = noProject
    ? scratchWorkspace
    : workspaces.find((ws) => ws.id === selectedWorkspaceId);

  const { data: workspaceResources } = useWorkspaceResourcesQuery(targetWorkspace?.id);

  const { data: settings } = useSettingsQuery();

  // Sandbox for editor/@file/branch before a chat exists.
  const selectedSandboxId = targetWorkspace?.sandbox_id;

  const {
    data: filesMetadata = [],
    isLoading: isFilesMetadataLoading,
    refetch: refetchFilesMetadata,
  } = useFilesMetadataQuery(selectedSandboxId, undefined, {
    enabled: !!selectedSandboxId,
  });

  const fileStructure = useMemo(
    () => buildFileStructureFromSandboxFiles(filesMetadata),
    [filesMetadata],
  );

  const { selectedFile, setSelectedFile, isRefreshing, handleRefresh, openFiles, closeFile } =
    useEditorState(refetchFilesMetadata, undefined, fileStructure);

  // Landing editor tabs are store-backed — clear on sandbox change (effect, not render).
  useEffect(() => {
    setSelectedFile(null);
  }, [selectedSandboxId, setSelectedFile]);

  // Global git shortcuts need a sandbox on landing; clear on leave so it doesn't leak.
  useEffect(() => {
    useUIStore.getState().setWorkspaceSandboxId(selectedSandboxId ?? null);
    return () => useUIStore.getState().setWorkspaceSandboxId(null);
  }, [selectedSandboxId]);

  useMountEffect(() => {
    useChatStore.getState().setCurrentChat(null);
    // Drop a prior chat's split layout so it doesn't stick on landing.
    useUIStore.getState().resetWorkspace();
    // Every new chat starts on the default model and effort; a pick made for one new chat
    // isn't carried over to the next.
    useModelStore.getState().clearNewChatModels();
    useChatSettingsStore.getState().clearNewChatThinkingMode();
  });

  const handleFileAttach = useCallback((files: File[]) => {
    useChatStore.getState().setAttachedFilesForChat(PENDING_NEW_CHAT_KEY, files);
  }, []);

  const handleNewChat = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const trimmedPrompt = message.trim();
      if (!trimmedPrompt || isLoading) return;

      if (!selectedModelId?.trim()) {
        toast.error('Please select an AI model');
        return;
      }

      const title = trimmedPrompt.replace(/\s+/g, ' ').slice(0, 80) || 'New Chat';

      if (selectedWorkspaceId === undefined) {
        toast.error('Choose a project first');
        return;
      }

      setIsLoading(true);
      try {
        const workspaceId = sandboxed
          ? ''
          : (selectedWorkspaceId ?? (await fetchScratchWorkspace(queryClient)).id);
        const newChat = await createChat.mutateAsync({
          title,
          model_id: selectedModelId,
          workspace_id: workspaceId,
          // Unset while the list loads: the server picks the default.
          profile_id: landingProfile?.id,
          ...(sandboxed && {
            sandboxed: true,
            git_url: sandboxedRepo.gitUrl || undefined,
            git_token: sandboxedRepo.gitToken || undefined,
          }),
        });
        useModelStore.getState().selectModel(newChat.id, selectedModelId);
        useChatSettingsStore.getState().initChatFromDefaults(newChat.id);
        // No git repo to cut a worktree from.
        if (newChat.no_project || newChat.sandboxed)
          useChatSettingsStore.getState().setWorktree(newChat.id, false);
        setMessage('');
        if (sandboxed) setSandboxedRepo({ gitUrl: '', gitToken: '' });
        useChatStore.getState().promoteAttachedFiles(PENDING_NEW_CHAT_KEY, newChat.id);
        navigate(`/chat/${newChat.id}`, { state: { initialPrompt: trimmedPrompt } });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Failed to create chat');
      } finally {
        setIsLoading(false);
      }
    },
    [
      createChat,
      isLoading,
      message,
      navigate,
      selectedModelId,
      selectedWorkspaceId,
      setMessage,
      landingProfile?.id,
      queryClient,
      sandboxed,
      sandboxedRepo,
    ],
  );

  const handleChatSelect = useCallback(
    (chatId: string) => {
      navigate(`/chat/${chatId}`);
    },
    [navigate],
  );

  const composerSelectors = useMemo(
    () => (
      <div className={styles['selector-row']}>
        <WorkspaceSelector
          selectedWorkspaceId={selectedWorkspaceId}
          onWorkspaceChange={handleWorkspaceChange}
          sandboxedRepo={sandboxedRepo}
          onSelectSandboxed={(repo) => {
            setSandboxedRepo(repo);
            handleWorkspaceChange(SANDBOXED_SELECTION);
          }}
        />
        {!noProject && !sandboxed && <BranchWorktreeSelector disabled={isLoading} />}
      </div>
    ),
    [selectedWorkspaceId, handleWorkspaceChange, isLoading, noProject, sandboxed, sandboxedRepo],
  );

  const renderView = useCallback(
    (tileId: TileId, isVisible: boolean): ReactNode => {
      switch (tileIdToViewType(tileId)) {
        case 'agent':
          return (
            <div className={styles['agent-view']}>
              <div className={styles['agent-panel']}>
                <div className={styles.greeting}>
                  <div className={styles['greeting-mark']}>
                    <img
                      src={iconDark}
                      alt="Bitbox"
                      className={clsx(styles['greeting-logo'], styles['greeting-logo--on-light'])}
                    />
                    <img
                      src={iconLight}
                      alt="Bitbox"
                      className={clsx(styles['greeting-logo'], styles['greeting-logo--on-dark'])}
                    />
                  </div>
                  <h1 className={styles['greeting-title']}>
                    {greeting}
                    {greetingName && `, ${greetingName}`}
                  </h1>
                  <p className={styles['greeting-subtitle']}>What are we building today?</p>
                  {landingProfile?.id && <PlanSplit profileId={landingProfile.id} />}
                </div>

                {composerSelectors}

                <ChatInput
                  message={message}
                  setMessage={setMessage}
                  onSubmit={handleNewChat}
                  onAttach={handleFileAttach}
                  attachedFiles={attachedFiles}
                  isLoading={isLoading}
                  showLoadingSpinner={true}
                  selectedModelId={selectedModelId}
                  onModelChange={selectModel}
                  selectedProfileId={landingProfile?.id}
                  onProfileChange={handleProfileChange}
                  agentKind={agentKind}
                  showTip={false}
                  showBranch={false}
                  placeholder="Message Bitbox... (@ to mention, / for commands)"
                />

                <div className={styles['panel-below']}>
                  {showRecents ? (
                    <RecentChats
                      chats={recentChats}
                      workspaceBadgeById={workspaceBadgeById}
                      onChatSelect={handleChatSelect}
                    />
                  ) : (
                    <div className={styles['example-prompts']}>
                      {EXAMPLE_PROMPTS.map((prompt) => (
                        <Button
                          key={prompt}
                          type="button"
                          variant="unstyled"
                          onClick={() => setMessage(prompt)}
                          className={styles['example-prompt']}
                        >
                          {prompt}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        case 'editor':
          return (
            <Suspense fallback={viewLoadingFallback}>
              <Editor
                files={fileStructure}
                selectedFile={selectedFile}
                onFileSelect={setSelectedFile}
                openFiles={openFiles}
                onCloseFile={closeFile}
                sandboxId={selectedSandboxId}
                isSandboxSyncing={isFilesMetadataLoading}
                onRefresh={handleRefresh}
                isRefreshing={isRefreshing}
                chatId={undefined}
              />
            </Suspense>
          );
        case 'diff':
          // Pre-chat: workspace sandbox root; review comments off (no chatId).
          return (
            <Suspense fallback={viewLoadingFallback}>
              <DiffView chatId={undefined} sandboxId={selectedSandboxId} isVisible={isVisible} />
            </Suspense>
          );
        case 'terminal':
          // storageScope by sandbox (PTY keys); unmount on toggle — restore-on-mount keeps sessions.
          return (
            <Suspense fallback={viewLoadingFallback}>
              <TerminalContainer
                sandboxId={selectedSandboxId}
                storageScope={selectedSandboxId ? `landing-${selectedSandboxId}` : undefined}
                isVisible={isVisible}
                panelKey={`tile-${tileId}`}
              />
            </Suspense>
          );
        case 'browser':
          return (
            <Suspense fallback={viewLoadingFallback}>
              <BrowserTab sandboxId={selectedSandboxId} isVisible={isVisible} />
            </Suspense>
          );
        default:
          return null;
      }
    },
    [
      attachedFiles,
      handleFileAttach,
      handleNewChat,
      handleChatSelect,
      isLoading,
      message,
      selectModel,
      selectedModelId,
      landingProfile?.id,
      handleProfileChange,
      agentKind,
      setMessage,
      composerSelectors,
      showRecents,
      recentChats,
      workspaceBadgeById,
      greeting,
      greetingName,
      fileStructure,
      selectedFile,
      setSelectedFile,
      openFiles,
      closeFile,
      selectedSandboxId,
      isFilesMetadataLoading,
      handleRefresh,
      isRefreshing,
    ],
  );

  return (
    <ChatProvider
      sandboxId={selectedSandboxId}
      fileStructure={fileStructure}
      customSkills={workspaceResources?.skills}
      builtinSlashCommands={workspaceResources?.builtin_slash_commands}
      personas={settings?.personas}
    >
      <div className={styles.surface}>
        <SplitViewContainer renderView={renderView} />
      </div>
      <CommandMenu />
    </ChatProvider>
  );
}
