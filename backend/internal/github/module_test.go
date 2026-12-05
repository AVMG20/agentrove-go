package github

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"agentrove/internal/app"
	"agentrove/internal/auth"
	"agentrove/internal/db"
	"agentrove/internal/models"
	appstore "agentrove/internal/store"
)

const testUser = "11111111-1111-1111-1111-111111111111"

// Commit messages and PR descriptions run on the title model setting, whatever
// model the chat uses.
func TestGeneratedTextUsesTitleModel(t *testing.T) {
	d, err := db.Open(t.TempDir() + "/t.db")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	now := db.Now()
	if _, err := d.Exec(`INSERT INTO users (id, email, username, hashed_password, created_at, updated_at) VALUES (?, 'a@b.c', 'a', 'x', ?, ?)`, testUser, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := d.Exec(`INSERT INTO user_settings (id, user_id, title_model_id, created_at, updated_at) VALUES ('s', ?, 'sonnet', ?, ?)`, testUser, now, now); err != nil {
		t.Fatal(err)
	}

	var gotModel string
	a := &app.App{DB: d, Store: &appstore.Store{DB: d}}
	a.Hooks.GenerateText = func(_ context.Context, _, modelID, _, _ string) (string, error) {
		gotModel = modelID
		return "generated", nil
	}
	m := New(a)

	for name, h := range map[string]func(http.ResponseWriter, *http.Request) error{
		"commit": m.generateCommitMessage,
		"pr":     m.generatePRDescription,
	} {
		gotModel = ""
		r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"title":"t","diff":"+x","model_id":"opus"}`))
		r = r.WithContext(auth.WithUser(r.Context(), &models.User{ID: testUser}))
		if err := h(httptest.NewRecorder(), r); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if gotModel != "sonnet" {
			t.Fatalf("%s used model %q, want the title model", name, gotModel)
		}
	}
}
