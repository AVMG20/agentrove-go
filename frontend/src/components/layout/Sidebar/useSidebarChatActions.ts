import { useState, useRef, useCallback, type RefObject } from 'react';
import { useMountEffect } from '@/hooks/useMountEffect';
import type { NavigateFunction } from 'react-router-dom';
import toast from 'react-hot-toast';
import type { Chat } from '@/types/chat.types';
import {
  useDeleteChatMutation,
  useGenerateChatTitleMutation,
  useUpdateChatMutation,
  usePinChatMutation,
  useSettleChatMutation,
} from '@/hooks/queries/useChatQueries';
import { useUIStore } from '@/store/uiStore';
import { useChatStore } from '@/store/chatStore';
import { useStreamStore } from '@/store/streamStore';
import { showSettledToast } from './SettledToast';
import { mutateWithToast, calculateDropdownPosition } from './sidebarHelpers';

interface UseSidebarChatActionsParams {
  selectedChatId: string | null;
  isMobile: boolean;
  navigate: NavigateFunction;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
}

export function useSidebarChatActions({
  selectedChatId,
  isMobile,
  navigate,
  scrollContainerRef,
}: UseSidebarChatActionsParams) {
  const [chatToDelete, setChatToDelete] = useState<string | null>(null);
  const [chatToRename, setChatToRename] = useState<Chat | null>(null);
  const [dropdown, setDropdown] = useState<{
    chat: Chat;
    position: { top: number; left: number };
  } | null>(null);

  const dropdownRef = useRef<HTMLDivElement>(null);
  const deleteChat = useDeleteChatMutation();
  const updateChat = useUpdateChatMutation();
  const generateChatTitle = useGenerateChatTitleMutation();
  const pinChat = usePinChatMutation();
  const { mutate: settleChat } = useSettleChatMutation();

  useMountEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdown(null);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  });

  const dropdownStateRef = useRef(dropdown);
  dropdownStateRef.current = dropdown;

  useMountEffect(() => {
    const scrollContainer = scrollContainerRef.current;
    if (!scrollContainer) return;

    const handleScroll = () => {
      if (dropdownStateRef.current) setDropdown(null);
    };

    // Capture: scroll doesn't bubble, and the lists scroll inside this element.
    const options = { passive: true, capture: true };
    scrollContainer.addEventListener('scroll', handleScroll, options);
    return () => scrollContainer.removeEventListener('scroll', handleScroll, options);
  });

  const onChatSelect = useCallback((chatId: string) => navigate(`/chat/${chatId}`), [navigate]);

  const handleChatSelect = useCallback(
    (chatId: string) => {
      onChatSelect(chatId);
      if (isMobile) {
        useUIStore.getState().setSidebarOpen(false);
      }
    },
    [onChatSelect, isMobile],
  );

  const handleDeleteChat = useCallback((chatId: string) => {
    setChatToDelete(chatId);
    setDropdown(null);
  }, []);

  const confirmDeleteChat = useCallback(async () => {
    if (!chatToDelete) return;
    try {
      await mutateWithToast(
        () => deleteChat.mutateAsync(chatToDelete),
        'Chat deleted successfully',
        'Failed to delete chat',
      );
      if (chatToDelete === selectedChatId) {
        navigate('/');
      }
      // Release any pending File blobs held for this chat.
      useChatStore.getState().clearAttachedFilesForChat(chatToDelete);
    } catch {
      // toast already shown by mutateWithToast
    } finally {
      setChatToDelete(null);
    }
  }, [chatToDelete, deleteChat, selectedChatId, navigate]);

  const handleDropdownClick = useCallback((e: React.MouseEvent<HTMLButtonElement>, chat: Chat) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();

    setDropdown((prev) => {
      if (prev?.chat.id === chat.id) {
        return null;
      }

      const position = calculateDropdownPosition(rect);
      return { chat, position };
    });
  }, []);

  // Right-click / long-press on a row: always opens, at that point.
  const handleChatMenuAt = useCallback((point: { x: number; y: number }, chat: Chat) => {
    const position = calculateDropdownPosition(new DOMRect(point.x, point.y, 0, 0));
    setDropdown({ chat, position });
  }, []);

  const handleRenameClick = useCallback((chat: Chat) => {
    setChatToRename(chat);
    setDropdown(null);
  }, []);

  // Optimistic: the sidebar shows the new title at once, so the dialog closes
  // without waiting; a failure puts the old title back.
  const handleSaveRename = useCallback(
    async (newTitle: string) => {
      if (!chatToRename) return;
      setChatToRename(null);
      try {
        await mutateWithToast(
          () =>
            updateChat.mutateAsync({ chatId: chatToRename.id, updateData: { title: newTitle } }),
          'Chat renamed successfully',
          'Failed to rename chat',
        );
      } catch {
        // toast already shown by mutateWithToast
      }
    },
    [chatToRename, updateChat],
  );

  const handleGenerateChatTitle = useCallback(async () => {
    if (!chatToRename) return '';
    try {
      return await generateChatTitle.mutateAsync(chatToRename.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to generate title');
      return '';
    }
  }, [chatToRename, generateChatTitle]);

  // One click: the title model writes a new title and it's saved right away.
  const handleRegenerateTitle = useCallback(
    async (chat: Chat) => {
      setDropdown(null);
      const toastId = toast.loading('Generating a title…');
      try {
        const title = await generateChatTitle.mutateAsync(chat.id);
        await updateChat.mutateAsync({ chatId: chat.id, updateData: { title } });
        toast.success('Title updated', { id: toastId });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Failed to generate title', {
          id: toastId,
        });
      }
    },
    [generateChatTitle, updateChat],
  );

  const handleTogglePin = useCallback(
    async (chat: Chat) => {
      setDropdown(null);
      const isPinned = !!chat.pinned_at;
      try {
        await mutateWithToast(
          () => pinChat.mutateAsync({ chatId: chat.id, pinned: !isPinned }),
          isPinned ? 'Chat unpinned' : 'Chat pinned',
          'Failed to update pin status',
        );
      } catch {
        // toast already shown by mutateWithToast
      }
    },
    [pinChat],
  );

  // Optimistic, and a click away from undone (Bring back), so it needs no toast.
  const handleSettleChat = useCallback(
    (chat: Chat, settled: boolean) => {
      setDropdown(null);
      useStreamStore.getState().clearCompleted(chat.id);
      settleChat(
        { chatId: chat.id, settled },
        {
          onSuccess: () => {
            if (settled) showSettledToast(() => settleChat({ chatId: chat.id, settled: false }));
            else toast.dismiss('thread-settled');
          },
          onError: (error) =>
            toast.error(error instanceof Error ? error.message : 'Failed to settle thread'),
        },
      );
    },
    [settleChat],
  );

  return {
    dropdown,
    setDropdown,
    dropdownRef,
    chatToDelete,
    setChatToDelete,
    chatToRename,
    setChatToRename,
    updateChat,
    generateChatTitle,
    handleChatSelect,
    handleDeleteChat,
    confirmDeleteChat,
    handleDropdownClick,
    handleChatMenuAt,
    handleRenameClick,
    handleSaveRename,
    handleGenerateChatTitle,
    handleRegenerateTitle,
    handleTogglePin,
    handleSettleChat,
  };
}

export type SidebarChatActions = ReturnType<typeof useSidebarChatActions>;
