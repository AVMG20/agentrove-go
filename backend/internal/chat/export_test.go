package chat

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"agentrove/internal/app"
	"agentrove/internal/auth"
	"agentrove/internal/config"
	"agentrove/internal/db"
	"agentrove/internal/models"
)

func TestExportTranscriptLeavesOutTheExportTurn(t *testing.T) {
	m, d := newTestModule(t)
	base := time.Now().Add(-time.Hour)
	render := `{"events":[{"type":"assistant_text","text":"Looking."},` +
		`{"type":"tool_started","tool":{"id":"t1","title":"Read main.go","parent_id":null}},` +
		`{"type":"tool_completed","tool":{"id":"t1","title":"Read main.go","parent_id":null}},` +
		`{"type":"tool_started","tool":{"id":"t2","title":"Grep in a subagent","parent_id":"t9"}},` +
		`{"type":"user_steering","text":"also check tests"},` +
		`{"type":"assistant_text","text":"It prints hello."}]}`
	rows := []struct {
		id, role, text, render string
		at                     time.Time
	}{
		{"a0000000-0000-0000-0000-000000000001", "user", "What does main.go do?", "", base},
		{"a0000000-0000-0000-0000-000000000002", "assistant", "Looking.It prints hello.", render, base.Add(time.Second)},
		{"a0000000-0000-0000-0000-000000000003", "user", "/export", "", base.Add(2 * time.Second)},
	}
	for _, r := range rows {
		rd := r.render
		if rd == "" {
			rd = "{}"
		}
		if _, err := d.Exec(`INSERT INTO messages (id, chat_id, role, content_text, content_render, stream_status, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, 'completed', ?, ?)`, r.id, testChat, r.role, r.text, rd, db.T(r.at), db.T(r.at)); err != nil {
			t.Fatal(err)
		}
	}

	msgs, err := m.exportMessages(context.Background(), testChat, testMsg)
	if err != nil {
		t.Fatal(err)
	}
	if len(msgs) != 2 {
		t.Fatalf("got %d messages, want the 2 before /export", len(msgs))
	}
	got := string(renderTranscript(&models.Chat{Title: "Main"}, msgs))
	for _, want := range []string{"# Main", "What does main.go do?", "> Tool: Read main.go", "> **User:** also check tests", "It prints hello."} {
		if !strings.Contains(got, want) {
			t.Errorf("transcript lacks %q:\n%s", want, got)
		}
	}
	if strings.Count(got, "Read main.go") != 1 || strings.Contains(got, "subagent") || strings.Contains(got, "/export") {
		t.Errorf("transcript repeats a tool, shows a subagent's tool or the export itself:\n%s", got)
	}
}

func TestExportNamesStayInsideTheExportDir(t *testing.T) {
	for name, ok := range map[string]bool{
		"20261221-101500.md":    true,
		"20261221-101500.jsonl": true,
		"../agentrove.db":       false,
		"20261221-101500.md/..": false,
		"notes.md":              false,
	} {
		if exportNameRE.MatchString(name) != ok {
			t.Errorf("%q: got %v, want %v", name, !ok, ok)
		}
	}
}

func TestExportLinksHitTheDownloadRoute(t *testing.T) {
	m, _ := newTestModule(t)
	m.a = &app.App{Cfg: &config.Config{APIPrefix: "/api/v1"}, Auth: &auth.Service{}}
	mux := http.NewServeMux()
	m.Routes(mux)
	_, pattern := mux.Handler(httptest.NewRequest(http.MethodGet, m.exportURL(testChat, "20261221-101500.md"), nil))
	if pattern != "GET /api/v1/chat/chats/{chat_id}/exports/{name}" {
		t.Fatalf("export link routes to %q", pattern)
	}
}
