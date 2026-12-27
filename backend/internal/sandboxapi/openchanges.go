package sandboxapi

import (
	"context"
	"net/http"
	"sync"
	"time"

	"agentrove/internal/auth"
	"agentrove/internal/db"
	"agentrove/internal/gitops"
	"agentrove/internal/httpx"
	"agentrove/internal/models"
)

const (
	// Worktrees of chats not used for this long are left out, as are more
	// than this many.
	openChangesWorktreeAge = 30 * 24 * time.Hour
	openChangesWorktrees   = 30
	// Repos looked at side by side, and the time the whole look may take.
	openChangesParallel = 4
	openChangesTimeout  = 30 * time.Second
)

// openChanges is a checkout with work that isn't on its remote: uncommitted
// files, or commits not pushed.
type openChanges struct {
	WorkspaceID string            `json:"workspace_id"`
	SandboxID   string            `json:"sandbox_id"`
	Name        string            `json:"name"`
	Cwd         *string           `json:"cwd"`     // a chat's worktree; null is the project itself
	ChatID      *string           `json:"chat_id"` // whose worktree, else the project's latest chat
	Branch      string            `json:"branch"`
	HasRemote   bool              `json:"has_remote"`
	Unpushed    int               `json:"unpushed"`
	Uncommitted gitops.DiffTotals `json:"uncommitted"`
}

// gitOpenChanges lists the user's checkouts with work not pushed yet, most
// recently used project first. Like every read it leaves a stopped box alone.
func (m *Module) gitOpenChanges(w http.ResponseWriter, r *http.Request) error {
	ctx, cancel := context.WithTimeout(r.Context(), openChangesTimeout)
	defer cancel()
	type checkout struct {
		ws   models.Workspace
		item openChanges
	}
	var all []checkout
	rows, err := m.a.DB.QueryContext(ctx, `SELECT w.id, w.name, w.user_id, w.sandbox_id, w.sandbox_provider, w.workspace_path, NULL,
			(SELECT c.id FROM chats c WHERE c.workspace_id = w.id AND c.worktree_cwd IS NULL AND c.deleted_at IS NULL ORDER BY c.updated_at DESC LIMIT 1),
			COALESCE((SELECT MAX(c.updated_at) FROM chats c WHERE c.workspace_id = w.id AND c.deleted_at IS NULL), w.updated_at) AS used
		FROM workspaces w WHERE w.user_id = ?1 AND w.deleted_at IS NULL AND w.source_type IS NOT '`+models.ScratchSource+`'
		UNION ALL
		SELECT * FROM (SELECT w.id, w.name, w.user_id, w.sandbox_id, w.sandbox_provider, w.workspace_path, c.worktree_cwd, c.id, c.updated_at
			FROM chats c JOIN workspaces w ON w.id = c.workspace_id
			WHERE c.user_id = ?1 AND w.deleted_at IS NULL AND c.worktree_cwd IS NOT NULL AND c.deleted_at IS NULL AND c.updated_at > ?2
			ORDER BY c.updated_at DESC LIMIT ?3)
		ORDER BY used DESC`,
		auth.UserFrom(ctx).ID, db.T(time.Now().Add(-openChangesWorktreeAge)), openChangesWorktrees)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var c checkout
		var used string
		if err := rows.Scan(&c.ws.ID, &c.ws.Name, &c.ws.UserID, &c.ws.SandboxID, &c.ws.SandboxProvider, &c.ws.WorkspacePath, &c.item.Cwd, &c.item.ChatID, &used); err != nil {
			return err
		}
		c.item.WorkspaceID, c.item.SandboxID, c.item.Name = c.ws.ID, c.ws.SandboxID, c.ws.Name
		all = append(all, c)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	rows.Close()

	var wg sync.WaitGroup
	slots := make(chan struct{}, openChangesParallel)
	open := make([]bool, len(all))
	for i := range all {
		wg.Go(func() {
			slots <- struct{}{}
			defer func() { <-slots }()
			// A repo that can't be read (files pruned, unsafe config, not a
			// repo) has nothing to list; opening its thread says why.
			stats, ok := m.checkoutStats(ctx, &all[i].ws, all[i].item.Cwd)
			if !ok {
				return
			}
			it := &all[i].item
			it.Branch, it.HasRemote, it.Unpushed, it.Uncommitted = stats.CurrentBranch, stats.HasRemote, stats.Unpushed, stats.Uncommitted
			open[i] = it.Unpushed > 0 || it.Uncommitted.FilesChanged > 0
		})
	}
	wg.Wait()
	out := []openChanges{}
	for i, c := range all {
		if open[i] {
			out = append(out, c.item)
		}
	}
	return httpx.OK(w, map[string]any{"items": out})
}

func (m *Module) checkoutStats(ctx context.Context, ws *models.Workspace, cwd *string) (gitops.DiffStatsResponse, bool) {
	sb, err := m.a.Sandboxes.For(ws)
	if err != nil || m.a.Sandboxes.FilesMissing(ws) {
		return gitops.DiffStatsResponse{}, false
	}
	rel, err := gitops.ResolveCwd(sb, db.Deref(cwd))
	if err != nil {
		return gitops.DiffStatsResponse{}, false
	}
	repo, err := gitops.OpenHost(sb, rel)
	if err != nil || repo.Verify(ctx) != nil {
		return gitops.DiffStatsResponse{}, false
	}
	stats, err := gitops.DiffStats(ctx, repo)
	return stats, err == nil && stats.IsGitRepo
}
