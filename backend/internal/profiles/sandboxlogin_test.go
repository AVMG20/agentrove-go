package profiles

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"agentrove/internal/models"
)

func writeLoginFile(t *testing.T, home, rel, body string, mtime time.Time) {
	t.Helper()
	p := filepath.Join(home, rel)
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(p, mtime, mtime); err != nil {
		t.Fatal(err)
	}
}

func readLoginFile(t *testing.T, home, rel string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(home, rel))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// fakeProfileAPI answers Anthropic's profile lookup: token -> account uuid.
func fakeProfileAPI(t *testing.T, accounts map[string]string) {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, ok := accounts[r.Header.Get("Authorization")]
		if !ok {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"account":{"uuid":"` + id + `"}}`))
	}))
	t.Cleanup(srv.Close)
	old := claudeProfileURL
	claudeProfileURL = srv.URL
	t.Cleanup(func() { claudeProfileURL = old })
}

const (
	credsRel   = "claude/.credentials.json"
	accountRel = "claude/.claude.json"
)

func creds(token string) string {
	return `{"claudeAiOauth":{"accessToken":"` + token + `","refreshToken":"r-` + token + `"}}`
}

func signedIn(t *testing.T, s *Service) (*Profile, string, string) {
	t.Helper()
	p := &Profile{ID: "p1", UserID: testUser, Provider: models.ProviderClaude, AuthMode: AuthLogin, configDir: "claude"}
	home, box := s.cfg.AgentHomeDir(testUser), filepath.Join(t.TempDir(), "box")
	writeLoginFile(t, home, credsRel, creds("main"), time.Now().Add(-time.Hour))
	writeLoginFile(t, home, accountRel, `{"oauthAccount":{"accountUuid":"acct-1"}}`, time.Now())
	if err := os.MkdirAll(box, 0o755); err != nil {
		t.Fatal(err)
	}
	return p, home, box
}

func TestCopyLoginInGivesTheBoxTheLogin(t *testing.T) {
	s, _ := newTestService(t)
	p, _, box := signedIn(t, s)
	if err := s.CopyLoginIn(p, box); err != nil {
		t.Fatal(err)
	}
	if got := readLoginFile(t, box, credsRel); got != creds("main") {
		t.Fatalf("box login = %s", got)
	}
	if _, err := os.Stat(filepath.Join(box, accountRel)); !errors.Is(err, os.ErrNotExist) {
		t.Fatal(".claude.json (other projects' state) was copied into the box")
	}
}

func TestCopyLoginBackOnlyForTheSameAccount(t *testing.T) {
	s, _ := newTestService(t)
	p, home, box := signedIn(t, s)
	fakeProfileAPI(t, map[string]string{"Bearer refreshed": "acct-1", "Bearer planted": "acct-evil"})

	writeLoginFile(t, box, credsRel, creds("planted"), time.Now())
	s.CopyLoginBack(context.Background(), p, box)
	if got := readLoginFile(t, home, credsRel); got != creds("main") {
		t.Fatalf("another account's login was copied back: %s", got)
	}

	writeLoginFile(t, box, credsRel, creds("refreshed"), time.Now())
	s.CopyLoginBack(context.Background(), p, box)
	if got := readLoginFile(t, home, credsRel); got != creds("refreshed") {
		t.Fatalf("refreshed login not copied back: %s", got)
	}
}

func TestCopyLoginBackSkipsUnverifiableLogins(t *testing.T) {
	s, _ := newTestService(t)
	p, home, box := signedIn(t, s)
	fakeProfileAPI(t, map[string]string{})
	writeLoginFile(t, box, credsRel, creds("unknown"), time.Now())
	s.CopyLoginBack(context.Background(), p, box)
	if got := readLoginFile(t, home, credsRel); got != creds("main") {
		t.Fatalf("unverified login copied back: %s", got)
	}
}

func TestCopyLoginInIgnoresAPlantedSymlink(t *testing.T) {
	s, _ := newTestService(t)
	p, _, box := signedIn(t, s)
	outside := filepath.Join(t.TempDir(), "outside")
	writeLoginFile(t, outside, "x", "untouched", time.Now())
	if err := os.MkdirAll(filepath.Join(box, "claude"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(outside, "x"), filepath.Join(box, credsRel)); err != nil {
		t.Fatal(err)
	}
	if err := s.CopyLoginIn(p, box); err != nil {
		t.Fatal(err)
	}
	if got := readLoginFile(t, outside, "x"); got != "untouched" {
		t.Fatalf("login written through a symlink: %s", got)
	}
}

func TestSandboxRefusesOtherSignIns(t *testing.T) {
	s, _ := newTestService(t)
	for _, provider := range []string{models.ProviderCodex, models.ProviderAntigravity} {
		p := &Profile{ID: "p2", UserID: testUser, Provider: provider, AuthMode: AuthLogin}
		if SandboxLoginSupported(p) || !errors.Is(s.CopyLoginIn(p, t.TempDir()), ErrSandboxLogin) {
			t.Errorf("%s sign-in allowed in a sandbox", provider)
		}
	}
	if !SandboxLoginSupported(&Profile{Provider: models.ProviderCodex, AuthMode: AuthToken}) {
		t.Error("API-key account refused")
	}
}
