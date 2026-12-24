package chat

import (
	"context"
	"strings"
	"testing"
	"time"

	"agentrove/internal/app"
	"agentrove/internal/db"
)

func TestSearchFindsLiveMessages(t *testing.T) {
	m, d := newTestModule(t)
	m.a = &app.App{DB: d}
	base := time.Now()
	for i, row := range []struct {
		id, role, text string
		deleted        bool
	}{
		{"m1", "user", "please fix the Zebra crossing", false},
		{"m2", "assistant", "the zebra is fixed", false},
		{"m3", "assistant", "a deleted zebra", true},
	} {
		at := db.T(base.Add(time.Duration(i) * time.Second))
		var deleted any
		if row.deleted {
			deleted = at
		}
		if _, err := d.Exec(`INSERT INTO messages (id, chat_id, role, content_text, stream_status, deleted_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'completed', ?, ?, ?)`,
			row.id, testChat, row.role, row.text, deleted, at, at); err != nil {
			t.Fatal(err)
		}
	}
	res, err := m.search(context.Background(), testUser, "zebra", 50, 5)
	if err != nil {
		t.Fatal(err)
	}
	results := res["results"].([]*searchResult)
	if len(results) != 1 || results[0].MatchCount != 2 {
		t.Fatalf("results = %+v", results)
	}
	got := results[0].Matches
	if got[0].MessageID != "m2" || got[1].MessageID != "m1" || got[1].Role != "user" {
		t.Fatalf("matches = %+v, want newest first", got)
	}
	if got[1].SnippetBefore != "please fix the " || got[1].SnippetMatch != "Zebra" || got[1].SnippetAfter != " crossing" {
		t.Fatalf("snippet = %+v", got[1])
	}
}

func TestSnippetCountsRunes(t *testing.T) {
	before, match, after := snippet("ééé ÀB tail", "àb")
	if before != "ééé " || match != "ÀB" || after != " tail" {
		t.Fatalf("snippet = %q %q %q", before, match, after)
	}
	if before, match, _ := snippet(strings.Repeat("x", 500), "nope"); len(before) != searchSnippetMax || match != "" {
		t.Fatalf("no match: %q %q", before, match)
	}
}

// Everything the hot lookups need besides the text comes from the index: a
// column behind content_render costs a walk over the whole render.
func TestMessageLookupsUseTheLiveIndexes(t *testing.T) {
	_, d := newTestModule(t)
	for q, index := range map[string]string{
		`SELECT id FROM messages WHERE stream_status = 'in_progress' AND deleted_at IS NULL`:                                          "idx_messages_in_progress",
		`SELECT id FROM messages WHERE chat_id = 'c' AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1`:                "idx_messages_chat_live",
		`SELECT id FROM messages WHERE chat_id = 'c' AND role = 'assistant' AND deleted_at IS NULL ORDER BY created_at DESC, id DESC`: "idx_messages_chat_live",
	} {
		rows, err := d.Query(`EXPLAIN QUERY PLAN ` + q)
		if err != nil {
			t.Fatal(err)
		}
		plan := ""
		for rows.Next() {
			var id, parent, unused int
			var detail string
			if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
				t.Fatal(err)
			}
			plan += detail + "; "
		}
		rows.Close()
		if !strings.Contains(plan, index) || strings.Contains(plan, "TEMP B-TREE") {
			t.Errorf("%s\n  plan: %s", q, plan)
		}
	}
}
