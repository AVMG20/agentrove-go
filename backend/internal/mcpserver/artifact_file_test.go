package mcpserver

import (
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

const otherUserID = "99999999-9999-9999-9999-999999999999"

func writeFile(t *testing.T, p, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestArtifactFromBoxFile(t *testing.T) {
	m := newModule(t)
	c := &caller{userID: userID}
	page := "<!doctype html><p>" + strings.Repeat("game ", 200_000) + "</p>"
	writeFile(t, filepath.Join(m.a.Cfg.UserWorkspacesDir(userID), "game", "dist", "index.html"), page)
	writeFile(t, filepath.Join(m.a.Cfg.AgentHomeDir(userID), "out", "v2.html"), "<p>v2</p>")

	created := callTool(t, m, c, "create_artifact", map[string]any{
		"title": "Game", "file_path": "/home/user/projects/game/dist/index.html"})["artifact"].(map[string]any)
	id := created["id"].(string)
	got := callTool(t, m, c, "get_artifact", map[string]any{"artifact_id": id, "include_html": true})["artifact"].(map[string]any)
	if got["html"] != page {
		t.Fatalf("published html has %d chars, want %d", len(got["html"].(string)), len(page))
	}

	callTool(t, m, c, "update_artifact", map[string]any{"artifact_id": id, "file_path": "/home/user/out/v2.html"})
	got = callTool(t, m, c, "get_artifact", map[string]any{"artifact_id": id, "include_html": true})["artifact"].(map[string]any)
	if got["html"] != "<p>v2</p>" || got["current_version"].(float64) != 2 {
		t.Fatalf("after update: %v", got)
	}
}

func TestArtifactFileRejections(t *testing.T) {
	m := newModule(t)
	c := &caller{userID: userID}
	projects := m.a.Cfg.UserWorkspacesDir(userID)
	writeFile(t, filepath.Join(projects, "ok.html"), "<p>ok</p>")
	writeFile(t, filepath.Join(projects, "bin.html"), "\xff\xfe\x00")
	secret := filepath.Join(m.a.Cfg.UserWorkspacesDir(otherUserID), "secret.html")
	writeFile(t, secret, "<p>other user's page</p>")
	if err := os.Symlink(secret, filepath.Join(projects, "escape.html")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("../"+otherUserID, filepath.Join(projects, "other")); err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		name, want string
		args       map[string]any
	}{
		{"neither", "Pass the page", map[string]any{"title": "x"}},
		{"both", "not both", map[string]any{"title": "x", "html": "<p>", "file_path": "/home/user/projects/ok.html"}},
		{"relative", "absolute path", map[string]any{"title": "x", "file_path": "projects/ok.html"}},
		{"outside home", "must be under", map[string]any{"title": "x", "file_path": "/etc/passwd"}},
		{"dotdot", "must be under", map[string]any{"title": "x", "file_path": "/home/user/projects/../../../etc/passwd"}},
		{"missing", "does not exist", map[string]any{"title": "x", "file_path": "/home/user/projects/nope.html"}},
		{"directory", "not a regular file", map[string]any{"title": "x", "file_path": "/home/user/projects"}},
		{"binary", "not UTF-8", map[string]any{"title": "x", "file_path": "/home/user/projects/bin.html"}},
		{"symlinked file", "Cannot read", map[string]any{"title": "x", "file_path": "/home/user/projects/escape.html"}},
		{"symlinked dir", "Cannot read", map[string]any{"title": "x", "file_path": "/home/user/projects/other/secret.html"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if msg := toolErr(t, m, c, "create_artifact", tc.args); !strings.Contains(msg, tc.want) {
				t.Fatalf("error %q, want it to contain %q", msg, tc.want)
			}
		})
	}
}

func TestArtifactFileFIFODoesNotHang(t *testing.T) {
	m := newModule(t)
	fifo := filepath.Join(m.a.Cfg.UserWorkspacesDir(userID), "pipe.html")
	if err := os.MkdirAll(filepath.Dir(fifo), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := syscall.Mkfifo(fifo, 0o644); err != nil {
		t.Fatal(err)
	}
	done := make(chan string, 1)
	go func() {
		done <- toolErr(t, m, &caller{userID: userID}, "create_artifact",
			map[string]any{"title": "x", "file_path": "/home/user/projects/pipe.html"})
	}()
	select {
	case msg := <-done:
		if !strings.Contains(msg, "not a regular file") {
			t.Fatalf("error %q", msg)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("reading a FIFO hung")
	}
}
