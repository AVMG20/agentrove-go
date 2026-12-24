package workspace

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"agentrove/internal/app"
	"agentrove/internal/config"
	"agentrove/internal/db"
	"agentrove/internal/models"
	"agentrove/internal/sandbox"
	"agentrove/internal/store"
)

type nopProvider struct{ deleted []string }

func (p *nopProvider) Kind() string                                        { return sandbox.KindDocker }
func (p *nopProvider) Create(context.Context, sandbox.CreateOptions) error { return nil }
func (p *nopProvider) Delete(_ context.Context, id string) error {
	p.deleted = append(p.deleted, id)
	return nil
}
func (p *nopProvider) EnsureRunning(context.Context, string, sandbox.CreateOptions) error { return nil }
func (p *nopProvider) Stop(context.Context, string) error                                 { return nil }
func (p *nopProvider) Running(context.Context) ([]string, error)                          { return nil, nil }
func (p *nopProvider) Exec(context.Context, string, sandbox.ExecRequest) (sandbox.ExecResult, error) {
	return sandbox.ExecResult{}, nil
}
func (p *nopProvider) Start(context.Context, string, sandbox.ExecRequest) (sandbox.Process, error) {
	return nil, nil
}
func (p *nopProvider) StartPTY(context.Context, string, sandbox.ExecRequest, int, int) (sandbox.PTY, error) {
	return nil, nil
}
func (p *nopProvider) DiskUsage(context.Context, string) (int64, bool)   { return 0, false }
func (p *nopProvider) State(context.Context, string) (bool, bool, error) { return false, false, nil }

func TestSandboxedThreadWorkspaceLivesAndDiesWithItsThread(t *testing.T) {
	d, err := db.Open(t.TempDir() + "/t.db")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	const userID = "11111111-1111-1111-1111-111111111111"
	now := db.Now()
	if _, err := d.Exec(`INSERT INTO users (id, email, username, hashed_password, is_active, created_at, updated_at) VALUES (?, 'a@b.c', 'a', 'x', 1, ?, ?)`, userID, now, now); err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{StoragePath: t.TempDir()}
	prov := &nopProvider{}
	a := &app.App{Cfg: cfg, DB: d, Store: &store.Store{DB: d}, Sandboxes: sandbox.NewManagerWith(cfg, prov)}
	m := New(a, nil)

	ws, err := a.Hooks.CreateSandboxedWorkspace(context.Background(), userID, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if !ws.IsSandboxed() || filepath.Dir(ws.WorkspacePath) != cfg.SandboxProjectsDir(ws.SandboxID) {
		t.Fatalf("workspace = %+v", ws)
	}
	if st, err := os.Stat(ws.WorkspacePath); err != nil || !st.IsDir() {
		t.Fatalf("project dir: %v", err)
	}
	var listed int
	if err := d.QueryRow(`SELECT COUNT(*) FROM workspaces WHERE user_id = ? AND source_type IS NOT ? AND source_type IS NOT ?`,
		userID, models.ScratchSource, models.SandboxedSource).Scan(&listed); err != nil || listed != 0 {
		t.Fatalf("sandboxed workspace would be listed: %d %v", listed, err)
	}

	for _, id := range []string{"c1", "c2"} {
		if _, err := d.Exec(`INSERT INTO chats (id, title, user_id, workspace_id, created_at, updated_at) VALUES (?, 't', ?, ?, ?, ?)`, id, userID, ws.ID, now, now); err != nil {
			t.Fatal(err)
		}
	}
	deleteChat := func(id string) {
		if _, err := d.Exec(`UPDATE chats SET deleted_at = ? WHERE id = ?`, db.Now(), id); err != nil {
			t.Fatal(err)
		}
		m.dropEmptySandbox(id)
	}
	deleteChat("c1")
	if _, err := a.Store.GetWorkspaceByID(context.Background(), ws.ID); err != nil {
		t.Fatal("workspace deleted while another thread still uses it")
	}
	deleteChat("c2")
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, err := os.Stat(cfg.SandboxDir(ws.SandboxID)); os.IsNotExist(err) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("sandbox dir left behind after its last thread was deleted")
		}
		time.Sleep(20 * time.Millisecond)
	}
	var deleted bool
	if err := d.QueryRow(`SELECT deleted_at IS NOT NULL FROM workspaces WHERE id = ?`, ws.ID).Scan(&deleted); err != nil || !deleted {
		t.Fatalf("workspace not deleted: %v", err)
	}
}
