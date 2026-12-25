package mcpserver

import (
	"slices"
	"testing"

	"agentrove/internal/db"
)

func publishTitled(t *testing.T, m *Module, c *caller, title string) string {
	t.Helper()
	return callTool(t, m, c, "create_artifact", map[string]any{"title": title, "html": "<p>" + title + "</p>"})["artifact"].(map[string]any)["id"].(string)
}

func TestRenameArtifactKeepsPage(t *testing.T) {
	m := newModule(t)
	c := &caller{userID: userID}
	id := publishTitled(t, m, c, "Old")
	got := callTool(t, m, c, "rename_artifact", map[string]any{"artifact_id": id, "title": " New "})["artifact"].(map[string]any)
	if got["title"] != "New" || got["version"].(float64) != 2 {
		t.Fatalf("renamed: %v", got)
	}
	got = callTool(t, m, c, "get_artifact", map[string]any{"artifact_id": id, "include_html": true})["artifact"].(map[string]any)
	if got["html"] != "<p>Old</p>" {
		t.Fatalf("page changed: %v", got)
	}
	toolErr(t, m, c, "rename_artifact", map[string]any{"artifact_id": id, "title": "  "})
}

func TestDeleteArtifacts(t *testing.T) {
	const otherUser = "99999999-9999-9999-9999-999999999999"
	m := newModule(t)
	now := db.Now()
	if _, err := m.a.DB.Exec(`INSERT INTO users (id, email, username, hashed_password, is_active, created_at, updated_at) VALUES (?, 'x@b.c', 'x', 'x', 1, ?, ?)`, otherUser, now, now); err != nil {
		t.Fatal(err)
	}
	full := &caller{userID: userID, fullAccess: true}
	stranger := &caller{userID: otherUser, fullAccess: true}
	own, kept := publishTitled(t, m, full, "Own"), publishTitled(t, m, full, "Kept")
	foreign := publishTitled(t, m, stranger, "Foreign")

	toolErr(t, m, full, "delete_artifacts", map[string]any{"artifact_ids": []string{}})
	toolErr(t, m, full, "delete_artifacts", map[string]any{"artifact_ids": make([]string, maxDeleteArtifacts+1)})

	out := callTool(t, m, full, "delete_artifacts", map[string]any{"artifact_ids": []string{own, own, foreign, "junk"}})
	if got := out["deleted"].([]any); !slices.Equal(got, []any{own}) {
		t.Fatalf("deleted: %v", got)
	}
	if got := out["not_found"].([]any); !slices.Equal(got, []any{foreign, "junk"}) {
		t.Fatalf("not_found: %v", got)
	}
	toolErr(t, m, full, "get_artifact", map[string]any{"artifact_id": own})
	callTool(t, m, full, "get_artifact", map[string]any{"artifact_id": kept})
	callTool(t, m, stranger, "get_artifact", map[string]any{"artifact_id": foreign})
}

func TestArtifactOnlyTokenCannotDelete(t *testing.T) {
	m := newModule(t)
	c := &caller{userID: userID}
	id := publishTitled(t, m, c, "Mine")
	out := rpc(t, m, c, `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"delete_artifacts","arguments":{"artifact_ids":["`+id+`"]}}}`)
	if out["error"] == nil {
		t.Fatalf("artifact-only token deleted: %v", out)
	}
	callTool(t, m, c, "get_artifact", map[string]any{"artifact_id": id})
}
