package mcpserver

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"agentrove/internal/db"
	"agentrove/internal/models"
)

const (
	plainChat     = "22222222-2222-2222-2222-222222222222"
	sandboxedChat = "33333333-3333-3333-3333-333333333333"
	sandboxID     = "abcdef012345"
)

// withChats adds a chat in a normal project and one in a sandboxed thread's
// workspace.
func withChats(t *testing.T, m *Module) {
	t.Helper()
	now := db.Now()
	for _, q := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO workspaces (id, name, user_id, sandbox_id, sandbox_provider, workspace_path, source_type, created_at, updated_at)
			VALUES ('w1', 'p', ?, 'aaaaaaaaaaaa', 'docker', '/x/p', 'empty', ?, ?)`, []any{userID, now, now}},
		{`INSERT INTO workspaces (id, name, user_id, sandbox_id, sandbox_provider, workspace_path, source_type, created_at, updated_at)
			VALUES ('w2', 's', ?, ?, 'docker', '/x/s', ?, ?, ?)`, []any{userID, sandboxID, models.SandboxedSource, now, now}},
		{`INSERT INTO chats (id, title, user_id, workspace_id, created_at, updated_at) VALUES (?, 'a', ?, 'w1', ?, ?)`, []any{plainChat, userID, now, now}},
		{`INSERT INTO chats (id, title, user_id, workspace_id, created_at, updated_at) VALUES (?, 'b', ?, 'w2', ?, ?)`, []any{sandboxedChat, userID, now, now}},
	} {
		if _, err := m.a.DB.Exec(q.sql, q.args...); err != nil {
			t.Fatal(err)
		}
	}
}

func bearer(t *testing.T, cfg map[string]any) *http.Request {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/mcp", nil)
	req.Header.Set("Authorization", cfg["headers"].(map[string]any)["Authorization"].(string))
	return req
}

func TestSandboxTokenOnlyWorksForItsSandboxedChat(t *testing.T) {
	m := newModule(t)
	withChats(t, m)
	cfg, err := SandboxServerConfig(m.a, userID, sandboxedChat)
	if err != nil {
		t.Fatal(err)
	}
	c := m.authenticate(bearer(t, cfg))
	if c == nil || c.fullAccess || c.sandboxID != sandboxID || c.chatID != sandboxedChat {
		t.Fatalf("caller = %+v, want the sandboxed chat with artifact tools only", c)
	}
	if cfg, _ = SandboxServerConfig(m.a, userID, plainChat); m.authenticate(bearer(t, cfg)) != nil {
		t.Fatal("sandbox token accepted for a normal chat")
	}
	if cfg, _ = ServerConfigForChat(m.a, userID, sandboxedChat, true); m.authenticate(bearer(t, cfg)) != nil {
		t.Fatal("full token accepted for a sandboxed chat")
	}
}

func TestSandboxedCallerSeesOnlyArtifactTools(t *testing.T) {
	m := newModule(t)
	c := &caller{userID: userID, chatID: sandboxedChat, sandboxID: sandboxID, fullAccess: true}
	for _, tl := range m.visibleTools(c) {
		if !tl.artifact {
			t.Errorf("sandboxed caller sees %s", tl.name)
		}
	}
	out := rpc(t, m, c, `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_chats","arguments":{}}}`)
	if out["error"] == nil {
		t.Fatalf("list_chats ran for a sandboxed caller: %v", out)
	}
}

func TestSandboxedCallerOnlyReachesItsOwnArtifacts(t *testing.T) {
	m := newModule(t)
	withChats(t, m)
	plain := &caller{userID: userID, chatID: plainChat}
	sbx := &caller{userID: userID, chatID: sandboxedChat, sandboxID: sandboxID}
	other := callTool(t, m, plain, "create_artifact", map[string]any{"title": "Other", "html": "<p>secret</p>"})["artifact"].(map[string]any)["id"].(string)
	own := callTool(t, m, sbx, "create_artifact", map[string]any{"title": "Own", "html": "<p>mine</p>"})["artifact"].(map[string]any)["id"].(string)

	toolErr(t, m, sbx, "get_artifact", map[string]any{"artifact_id": other, "include_html": true})
	toolErr(t, m, sbx, "update_artifact", map[string]any{"artifact_id": other, "html": "<p>x</p>"})
	toolErr(t, m, sbx, "get_artifact_state", map[string]any{"artifact_id": other})
	callTool(t, m, sbx, "get_artifact", map[string]any{"artifact_id": own})

	list := callTool(t, m, sbx, "list_artifacts", map[string]any{})["artifacts"].([]any)
	if len(list) != 1 || list[0].(map[string]any)["id"] != own {
		t.Fatalf("sandboxed list = %v, want only its own artifact", list)
	}
}

func TestSandboxedCallerReadsOnlyItsBoxFiles(t *testing.T) {
	m := newModule(t)
	cfg := m.a.Cfg
	writeFile(t, filepath.Join(cfg.AgentHomeDir(userID), "secret.html"), "<p>user home</p>")
	writeFile(t, filepath.Join(cfg.SandboxHomeDir(sandboxID), "page.html"), "<p>sandbox home</p>")
	sbx := &caller{userID: userID, sandboxID: sandboxID}

	got, err := m.readBoxFile(sbx, "/home/user/page.html")
	if err != nil || got != "<p>sandbox home</p>" {
		t.Fatalf("got %q, %v", got, err)
	}
	if _, err := m.readBoxFile(sbx, "/home/user/secret.html"); err == nil {
		t.Fatal("sandboxed caller read the user's home")
	}
	if _, err := os.Stat(filepath.Join(cfg.AgentHomeDir(userID), "secret.html")); err != nil {
		t.Fatal(err)
	}
}
