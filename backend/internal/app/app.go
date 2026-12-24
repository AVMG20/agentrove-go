// Package app holds the shared dependencies every feature module receives.
package app

import (
	"context"

	"agentrove/internal/auth"
	"agentrove/internal/claudecli"
	"agentrove/internal/config"
	"agentrove/internal/db"
	"agentrove/internal/events"
	"agentrove/internal/models"
	"agentrove/internal/profiles"
	"agentrove/internal/sandbox"
	"agentrove/internal/store"
)

type App struct {
	Cfg       *config.Config
	DB        *db.DB
	Auth      *auth.Service
	Keys      *auth.Keys
	Hub       *events.Hub
	Sandboxes *sandbox.Manager
	Store     *store.Store
	// Profiles are the provider accounts chats run on.
	Profiles *profiles.Service
	// ClaudeCLI is the server-managed Claude CLI (nil: the image's).
	ClaudeCLI *claudecli.Updater

	// Late-bound hooks so modules can call each other without import cycles.
	// Set by main after all modules are constructed.
	Hooks Hooks
}

// Hooks are cross-module entry points. A nil hook means the feature is absent.
type Hooks struct {
	// StartChatTurn starts an agent turn in a chat as if the user sent prompt.
	// Used by automations and the MCP server.
	StartChatTurn func(req ChatTurnRequest) (ChatTurnResult, error)
	// CancelChatTurn interrupts a running turn.
	CancelChatTurn func(chatID string) error
	// ChatTurnActive reports whether a chat has a turn running.
	ChatTurnActive func(chatID string) bool
	// GenerateText runs a one-shot, tool-less Claude prompt with the user's
	// Claude login (commit messages, PR descriptions, titles).
	GenerateText func(ctx context.Context, userID, modelID, systemPrompt, prompt string) (string, error)
	// CreateSandboxedWorkspace makes the hidden workspace a new sandboxed
	// thread runs in: empty, or cloned from gitURL (with gitToken, used for
	// the clone only).
	CreateSandboxedWorkspace func(ctx context.Context, userID, gitURL, gitToken string) (*models.Workspace, error)
	// DeleteWorkspace deletes a workspace with its chats, box and files.
	DeleteWorkspace func(ctx context.Context, ws *models.Workspace) error
	// OnChatDeleted lets modules clean up per-chat state (processes, worktrees).
	OnChatDeleted []func(chatID string)
	// OnWorkspaceDeleted lets modules clean up per-workspace state.
	OnWorkspaceDeleted []func(workspaceID string)
}

// ChatTurnRequest mirrors the fields of POST /chat/chat.
type ChatTurnRequest struct {
	UserID              string
	ChatID              string
	Prompt              string
	ModelID             string
	PermissionMode      string
	ThinkingMode        *string
	Worktree            bool
	BaseBranch          *string
	SelectedPersonaName string
	Attachments         []AttachmentInput
	// OnDone runs once the turn reaches a terminal state.
	OnDone func(status string, content string)
	// Unattended turns (automations, MCP workers) auto-approve and never ask.
	Unattended bool
}

type AttachmentInput struct {
	FileURL  string  `json:"file_url"`
	FilePath *string `json:"file_path"`
	FileType string  `json:"file_type"`
	Filename *string `json:"filename"`
}

type ChatTurnResult struct {
	ChatID       string  `json:"chat_id"`
	MessageID    string  `json:"message_id"`
	LastSeq      int64   `json:"last_seq"`
	CheckpointID *string `json:"checkpoint_id"`
	WorktreeCwd  *string `json:"worktree_cwd"`
}
