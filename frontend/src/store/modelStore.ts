import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ModelSelectionState } from '@/types/ui.types';

export const useModelStore = create<ModelSelectionState>()(
  persist(
    (set, get) => ({
      modelByChat: {},
      favoriteModelIds: [],
      selectModel: (chatId: string, modelId: string) => {
        const trimmedId = modelId?.trim();
        if (trimmedId && get().modelByChat[chatId] !== trimmedId) {
          set((state) => ({
            modelByChat: { ...state.modelByChat, [chatId]: trimmedId },
          }));
        }
      },
      // Drops the new-thread picks (__default__ and __default__:<provider>) so
      // the next new chat starts on the default model again.
      clearNewChatModels: () => {
        const kept = Object.fromEntries(
          Object.entries(get().modelByChat).filter(
            ([key]) => key !== '__default__' && !key.startsWith('__default__:'),
          ),
        );
        set({ modelByChat: kept });
      },
      toggleFavoriteModel: (modelId: string) => {
        set((state) => {
          const exists = state.favoriteModelIds.includes(modelId);
          return {
            favoriteModelIds: exists
              ? state.favoriteModelIds.filter((id) => id !== modelId)
              : [...state.favoriteModelIds, modelId],
          };
        });
      },
    }),
    { name: 'model-storage' },
  ),
);
