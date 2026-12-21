package workspace

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"agentrove/internal/db"
	"agentrove/internal/httpx"
	"agentrove/internal/models"
	"agentrove/internal/sandbox"

	"github.com/google/uuid"
)

// A sandboxed thread runs in a hidden workspace of its own, whose box
// mounts only that workspace's dirs (sandbox.Manager.For). It lives and dies
// with its thread.
const (
	sandboxedName    = "Sandboxed"
	sandboxedDirName = "project"
)

// CreateSandboxed makes a sandboxed thread's workspace: an empty folder, or
// a clone of gitURL. gitToken is used for the clone only and kept nowhere;
// the user's own GitHub token is never used, as the box never gets it.
func (m *Module) CreateSandboxed(ctx context.Context, userID, gitURL, gitToken string) (*models.Workspace, error) {
	provider := sandbox.KindDocker
	if !m.a.Sandboxes.HasProvider(provider) {
		return nil, httpx.Errorf(http.StatusServiceUnavailable, "Docker isn't available on the server, so threads can't run")
	}
	sandboxID := NewSandboxID()
	projects := m.a.Cfg.SandboxProjectsDir(sandboxID)
	if err := os.MkdirAll(projects, 0o755); err != nil {
		return nil, err
	}
	cleanup := func() { _ = os.RemoveAll(m.a.Cfg.SandboxDir(sandboxID)) }
	name, dir := sandboxedName, filepath.Join(projects, sandboxedDirName)
	var sourceURL *string
	if gitURL != "" {
		u, err := NormalizeGitURL(gitURL)
		if err != nil {
			cleanup()
			return nil, err
		}
		if dir, err = cloneRepo(ctx, projects, u, gitToken); err != nil {
			cleanup()
			return nil, err
		}
		name, sourceURL = RepoName(u), &u
	} else if err := os.MkdirAll(dir, 0o755); err != nil {
		cleanup()
		return nil, err
	}
	if err := m.a.Sandboxes.Create(ctx, provider, sandboxID, dir, userID); err != nil {
		cleanup()
		return nil, httpx.Errorf(http.StatusInternalServerError, "Failed to create sandbox: %v", err)
	}
	now := db.Now()
	source := models.SandboxedSource
	ws := &models.Workspace{
		ID: uuid.NewString(), Name: name, UserID: userID, SandboxID: sandboxID, SandboxProvider: provider,
		WorkspacePath: dir, SourceType: &source, SourceURL: sourceURL, CreatedAt: now, UpdatedAt: now,
	}
	_, err := m.a.DB.ExecContext(ctx, `INSERT INTO workspaces (id, name, user_id, sandbox_id, sandbox_provider, workspace_path,
		source_type, source_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		ws.ID, ws.Name, ws.UserID, ws.SandboxID, ws.SandboxProvider, ws.WorkspacePath, ws.SourceType, ws.SourceURL, now, now)
	if err != nil {
		cleanup()
		return nil, err
	}
	return ws, nil
}

// dropEmptySandbox deletes a sandboxed thread's workspace, box and files
// once its last chat is deleted. Archived chats keep it.
func (m *Module) dropEmptySandbox(chatID string) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	ws := &models.Workspace{}
	err := m.a.DB.QueryRowContext(ctx, `SELECT `+qualified("w.", models.WorkspaceColumns)+` FROM chats c
		JOIN workspaces w ON w.id = c.workspace_id
		WHERE c.id = ? AND w.deleted_at IS NULL AND w.source_type = ?`, chatID, models.SandboxedSource).Scan(ws.ScanFields()...)
	if err != nil {
		return // not a sandboxed thread, or its workspace is already going
	}
	var live int
	if err := m.a.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM chats WHERE workspace_id = ? AND deleted_at IS NULL`, ws.ID).Scan(&live); err != nil || live > 0 {
		return
	}
	if err := m.deleteWorkspace(ctx, ws); err != nil {
		slog.Warn("delete sandboxed thread's workspace", "workspace", ws.ID, "err", err)
	}
}
