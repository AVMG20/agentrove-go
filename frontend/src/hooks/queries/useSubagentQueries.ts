import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { chatService } from '@/services/chatService';
import type { Subagent, SubagentSteps } from '@/types/chat.types';
import { queryKeys } from './queryKeys';

// Newest first, like the server.
function sortSubagents(subagents: Subagent[]): Subagent[] {
  return [...subagents].sort((a, b) => b.started_at - a.started_at || b.id.localeCompare(a.id));
}

// The chat's subagents (session panel). Kept live by `subagent` chat events.
export const useChatSubagentsQuery = (chatId: string | undefined) =>
  useQuery<Subagent[]>({
    queryKey: queryKeys.subagents(chatId),
    queryFn: () => chatService.getSubagents(chatId!),
    enabled: !!chatId,
    staleTime: Infinity,
  });

// One subagent with its prompt and activity, while its pane is on screen.
export const useSubagentQuery = (
  chatId: string | undefined,
  subagentId: string | undefined,
  enabled: boolean,
) =>
  useQuery<Subagent>({
    queryKey: queryKeys.subagent(chatId, subagentId),
    queryFn: () => chatService.getSubagent(chatId!, subagentId!),
    enabled: enabled && !!chatId && !!subagentId,
    // A deleted chat's subagent won't come back on retry.
    retry: false,
  });

// Its tool calls with their input and result, by id. Refetches ask only for
// what changed, so following a subagent with big outputs stays cheap; a step
// that didn't change keeps its identity.
export const useSubagentStepsQuery = (chatId: string, subagentId: string, enabled: boolean) => {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.subagentSteps(chatId, subagentId);
  return useQuery<SubagentSteps>({
    queryKey,
    queryFn: async () => {
      const known = queryClient.getQueryData<SubagentSteps>(queryKey);
      const steps = new Map(known?.steps.map((step) => [step.id, step]));
      let rev = known?.rev ?? 0;
      let more = true;
      while (more) {
        const fresh = await chatService.getSubagentSteps(chatId, subagentId, rev);
        for (const step of fresh.steps) steps.set(step.id, step);
        ({ rev, more } = fresh);
      }
      return { steps: [...steps.values()], rev, more };
    },
    enabled,
    // The merge above keeps identities; a deep compare of outputs is wasted.
    structuralSharing: false,
    retry: false,
  });
};

// Applies a `subagent` chat event: the summary replaces the list entry and an
// open view refetches the detail (the server sends at most one event per
// subagent per flush, so this stays cheap).
export function applySubagentEvent(queryClient: QueryClient, chatId: string, subagent: Subagent) {
  const listKey = queryKeys.subagents(chatId);
  if (queryClient.getQueryData<Subagent[]>(listKey)) {
    queryClient.setQueryData<Subagent[]>(listKey, (current) => {
      const rest = (current ?? []).filter((s) => s.id !== subagent.id);
      return sortSubagents([subagent, ...rest]);
    });
  } else {
    // The list may be fetching from before this event; never-stale data won't
    // catch up on its own.
    void queryClient.invalidateQueries({ queryKey: listKey });
  }
  for (const queryKey of [
    queryKeys.subagent(chatId, subagent.id),
    queryKeys.subagentSteps(chatId, subagent.id),
  ]) {
    void queryClient.invalidateQueries({ queryKey, refetchType: 'active' });
  }
}

export function useSubagentSummary(
  chatId: string | undefined,
  subagentId: string,
): Subagent | undefined {
  const { data } = useChatSubagentsQuery(chatId);
  return data?.find((s) => s.id === subagentId);
}
