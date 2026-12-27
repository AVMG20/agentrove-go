package db

import (
	"context"
	"testing"
)

// Upgrading keeps archived chats, as settled ones.
func TestArchivedChatsBecomeSettled(t *testing.T) {
	path := t.TempDir() + "/t.db"
	d, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	// Back to how the release before left it.
	for _, q := range []string{
		`DELETE FROM schema_migrations WHERE name = '029_chat_settled.sql'`,
		`ALTER TABLE chats DROP COLUMN settled_at`,
		`INSERT INTO users (id, email, username, hashed_password, created_at, updated_at) VALUES ('u', 'a@b.c', 'a', 'x', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
		`INSERT INTO workspaces (id, name, user_id, sandbox_id, workspace_path, created_at, updated_at) VALUES ('w', 'w', 'u', 's', '/tmp', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
		`INSERT INTO chats (id, title, user_id, workspace_id, created_at, updated_at, archived_at) VALUES ('archived', 'x', 'u', 'w', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z'), ('open', 'x', 'u', 'w', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', NULL)`,
	} {
		if _, err := d.ExecContext(context.Background(), q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	d.Close()

	if d, err = Open(path); err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	var got string
	if err := d.QueryRow(`SELECT group_concat(id || '=' || COALESCE(settled_at, '') || COALESCE(archived_at, ''), ' ') FROM (SELECT * FROM chats ORDER BY id)`).Scan(&got); err != nil {
		t.Fatal(err)
	}
	if want := "archived=2026-02-01T00:00:00Z open="; got != want {
		t.Fatalf("chats = %q, want %q", got, want)
	}
}
