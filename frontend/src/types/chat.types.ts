import type { ToolEventPayload } from './tools.types';
import type { PermissionMode } from '@/store/chatSettingsStore';
import type { ProviderKind } from './profile.types';

export interface MessageAttachment {
  id: string;
  message_id: string;
  file_url: string;
  file_type: 'image' | 'pdf' | 'xlsx';
  filename?: string;
  created_at: string;
}

export interface Message {
  id: string;
  chat_id: string;
  content_text: string;
  content_render: {
    events: AssistantStreamEvent[];
  };
  last_seq: number;
  active_stream_id: string | null;
  stream_status: 'in_progress' | 'completed' | 'failed' | 'interrupted' | null;
  // Why a failed turn failed; absent on older messages (the reason is in their text).
  stream_error?: string | null;
  is_bot?: boolean;
  role: 'user' | 'assistant';
  model_id: string | null;
  duration_ms: number | null;
  attachments: MessageAttachment[];
  created_at: string;
  checkpoint_id: string | null;
  // History omits completed turns' tool results; fetch the full render on demand.
  tool_results_omitted: boolean;
}

// Plan events replace the whole list (not append).
export interface PlanEntry {
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
  priority?: string;
}

// `ts` (unix ms) is when the backend emitted the event; absent on messages
// stored before it was recorded.
export type AssistantStreamEvent = (
  | { type: 'assistant_text'; text: string }
  | { type: 'assistant_thinking'; thinking: string }
  | { type: 'tool_started'; tool: ToolEventPayload }
  | { type: 'tool_completed'; tool: ToolEventPayload }
  | { type: 'tool_failed'; tool: ToolEventPayload }
  | { type: 'user_text'; text: string }
  | {
      type: 'user_steering';
      queued_message_id: string;
      text: string;
      attachments: MessageAttachment[];
    }
  | { type: 'plan'; data?: { entries?: PlanEntry[] } }
  | {
      type: 'system';
      data?: { context_usage?: { tokens_used: number; context_window: number } } & Record<
        string,
        unknown
      >;
    }
  | {
      type: 'permission_request';
      request_id: string;
      tool_name: string;
      tool_input: Record<string, unknown>;
      options: PermissionOption[];
    }
  | {
      type: 'elicitation_request';
      request_id: string;
      data: {
        message: string;
        tool_call_id: string | null;
        requested_schema: ElicitationSchema;
      };
    }
  | { type: 'elicitation_dismissed'; request_id: string }
) & { ts?: number };

export interface Chat {
  id: string;
  user_id: string;
  title: string;
  workspace_id: string;
  sandbox_id: string;
  // Started without a project: runs in the hidden scratch workspace.
  no_project: boolean;
  created_at: string;
  updated_at: string;
  context_token_usage?: number;
  pinned_at: string | null;
  // Done with for now: out of the sidebar's inbox until its next turn.
  settled_at?: string | null;
  worktree_cwd: string | null;
  session_agent_kind: AgentKind | null;
  unread: boolean;
  last_model_id: string | null;
  last_thinking_mode: string | null;
  last_persona_name: string | null;
  // Set when an automation started this chat.
  automation_id?: string | null;
  // The account the chat runs on ('' on threads from before accounts).
  profile_id: string;
  provider: AgentKind;
}

// Work that keeps running past its tool call: a background shell, or a subagent.
export interface BackgroundTask {
  id: string;
  kind: 'shell' | 'agent';
  title: string;
  tool_id: string;
  // Unix seconds.
  started_at: number;
  // Shells stop on their own; a subagent only stops with its turn.
  stoppable: boolean;
}

export type SubagentStatus = 'running' | 'completed' | 'failed' | 'stopped';

// One entry of a subagent's activity log: a tool call, something it thought or
// wrote, or a message Claude sent it after its prompt.
export interface SubagentActivity {
  kind: 'text' | 'thinking' | 'tool' | 'message';
  id?: string;
  name?: string;
  title?: string;
  text?: string;
  status?: 'started' | 'completed' | 'failed';
  // Unix seconds.
  at: number;
}

// A subagent's tool call in full.
export interface SubagentStep {
  id: string;
  // The nested Agent call it belongs to, if any.
  parent_id: string | null;
  name: string;
  title: string;
  status: 'started' | 'completed' | 'failed';
  input: Record<string, unknown> | null;
  result: unknown;
}

// The steps written after a revision, and the revision they reach.
export interface SubagentSteps {
  steps: SubagentStep[];
  rev: number;
  // There are others past `rev`; big ones come in several replies.
  more: boolean;
}

// A subagent Claude spawned, keyed by the id of its Agent tool call. The list
// and the chat event carry the summary; prompt and activity come with the detail.
export interface Subagent {
  id: string;
  chat_id: string;
  description: string;
  subagent_type: string;
  // Model id or alias; absent while it inherits and hasn't replied yet.
  model?: string;
  background: boolean;
  status: SubagentStatus;
  result?: string;
  tool_count: number;
  last_activity: string;
  // Claude Code's id for it: for stopping it, and what Claude messages it by.
  task_id?: string;
  // Of its latest run, as Claude can continue a finished one. Unix seconds.
  started_at: number;
  finished_at: number | null;
  prompt?: string;
  activity?: SubagentActivity[];
}

export interface ChatBackgroundTasks {
  chat_id: string;
  tasks: BackgroundTask[];
}

// /chat/chats/events SSE — useChatEvents.
export type ChatEvent =
  | { kind: 'chat_created'; chat: Chat }
  | { kind: 'stream_started'; chat_id: string; message_id: string }
  | { kind: 'title_updated'; chat_id: string; title: string }
  | { kind: 'background_tasks'; chat_id: string; tasks: BackgroundTask[] }
  | { kind: 'subagent'; chat_id: string; subagent: Subagent }
  // The user's settings or projects changed (possibly in another tab or device).
  | { kind: 'settings_updated' }
  | { kind: 'workspaces_updated' };

export interface ChatRequest {
  prompt: string;
  chat_id?: string;
  model_id: string;
  attached_files?: File[];
  permission_mode: PermissionMode;
  thinking_mode?: string;
  worktree?: boolean;
  // Base branch for the worktree; only sent when worktree creates one this turn.
  base_branch?: string;
  selected_persona_name: string;
}

export interface ChatSearchMatch {
  message_id: string;
  role: 'user' | 'assistant';
  snippet_before: string;
  snippet_match: string;
  snippet_after: string;
  created_at: string;
}

export interface ChatSearchResult {
  chat_id: string;
  chat_title: string;
  workspace_id: string;
  workspace_name: string;
  matches: ChatSearchMatch[];
  match_count: number;
}

export interface ChatSearchResponse {
  results: ChatSearchResult[];
  truncated: boolean;
}

export interface CreateChatRequest {
  title: string;
  model_id: string;
  workspace_id: string;
  // Run in that chat's worktree (post-stream actions reviewing its changes).
  worktree_chat_id?: string;
  // The provider profile; omitted = the user's default.
  profile_id?: string;
}

export interface UpdateChatRequest {
  title?: string;
  // Only while the thread has no messages: its profile is fixed after that.
  profile_id?: string;
}

// The provider a chat's profile runs on.
export type AgentKind = ProviderKind;

export interface Model {
  model_id: string;
  name: string;
  agent_kind: AgentKind;
  context_window: number | null;
  legacy?: boolean;
  thinking_modes: string[];
}

export interface ContextUsage {
  tokens_used: number;
  context_window: number;
  percentage: number;
}

export interface PermissionOption {
  kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always';
  name: string;
  option_id: string;
  permission_mode?: PermissionMode | null;
}

export interface ToolPermissionRequest {
  request_id: string;
  tool_name: string;
  tool_input: Record<string, unknown>;
  options: PermissionOption[];
}

export interface PermissionRequest extends ToolPermissionRequest {
  // Envelope seq for dedupe on reconnect (request_id can be reused across turns).
  seq: number;
}

// Flat JSON-schema subset the agent may ask the user to fill in. Property values
// stay `unknown` — the parser (utils/elicitationSchema) narrows the shapes it knows
// and degrades the rest to a text field.
export interface ElicitationSchema {
  type?: string;
  properties?: Record<string, unknown>;
}

export interface ElicitationRequest {
  request_id: string;
  message: string;
  tool_call_id: string | null;
  requested_schema: ElicitationSchema;
}

export type ElicitationAction = 'accept' | 'decline' | 'cancel';

export type ElicitationContent = Record<string, string | string[] | number | boolean>;

// GET /chat/chats/{id}/status — active-turn snapshot used to recover after a refresh.
export interface ChatStatusResponse {
  has_active_task: boolean;
  message_id?: string;
  stream_id?: string;
  last_seq?: number;
  // Forms still awaiting an answer, oldest first. Server truth: event replay can
  // start past the control event when parallel tool activity advanced the snapshot.
  pending_elicitations?: ElicitationRequest[];
}
