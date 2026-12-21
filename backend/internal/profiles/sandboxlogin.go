package profiles

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path"
	"strings"
	"sync"
	"time"

	"agentrove/internal/models"
	"agentrove/internal/sandbox"
)

// A sandboxed thread's box has a home of its own, so a sign-in account's
// login has to be copied into it. The user's home stays the source of
// truth: the login is copied in before each turn, and a login the CLI
// refreshed in the box is copied back only once Anthropic confirms it is
// the same account. A box could otherwise plant another account's login
// and have the user's other threads run on it.

// ErrSandboxLogin is returned for sign-in accounts a sandboxed thread can't
// use: their logins can't be checked before being copied back.
var ErrSandboxLogin = errors.New("sandboxed threads can't use a Codex or Antigravity sign-in yet; use a Claude account, or an account with an API key or token")

// claudeProfileURL returns the account an OAuth access token belongs to.
var claudeProfileURL = "https://api.anthropic.com/api/oauth/profile"

var loginHTTP = &http.Client{Timeout: 15 * time.Second}

var loginLocks sync.Map // profile id -> *sync.Mutex

func loginLock(id string) *sync.Mutex {
	v, _ := loginLocks.LoadOrStore(id, &sync.Mutex{})
	return v.(*sync.Mutex)
}

// SandboxLoginSupported reports whether p can run in a sandboxed thread.
func SandboxLoginSupported(p *Profile) bool {
	return p.AuthMode != AuthLogin || p.Provider == models.ProviderClaude
}

func (p *Profile) credentialsRel() string {
	return path.Join(strings.TrimPrefix(p.ConfigDir(), sandbox.ContainerHome+"/"), ".credentials.json")
}

// CopyLoginIn puts p's login into a sandboxed box's home (boxHome on the
// host) when the box has none or an older one. Accounts without a stored
// login (tokens, endpoints) need nothing.
func (s *Service) CopyLoginIn(p *Profile, boxHome string) error {
	if p.AuthMode != AuthLogin {
		return nil
	}
	if !SandboxLoginSupported(p) {
		return ErrSandboxLogin
	}
	mu := loginLock(p.ID)
	mu.Lock()
	defer mu.Unlock()
	rel := p.credentialsRel()
	main, mainTime, err := readLogin(s.cfg.AgentHomeDir(p.UserID), rel)
	if err != nil {
		return fmt.Errorf("the account %q isn't signed in", p.Name)
	}
	box, boxTime, err := readLogin(boxHome, rel)
	if err == nil && (bytes.Equal(box, main) || boxTime.After(mainTime)) {
		// Up to date, or refreshed in the box: CopyLoginBack decides.
		return nil
	}
	return writeLogin(boxHome, rel, main, mainTime)
}

// CopyLoginBack returns a login the CLI refreshed in a sandboxed box to the
// user's home, after checking with Anthropic that it is still the account's
// own. It never fails a turn: a login it can't verify stays in the box.
func (s *Service) CopyLoginBack(ctx context.Context, p *Profile, boxHome string) {
	if p.AuthMode != AuthLogin || p.Provider != models.ProviderClaude {
		return
	}
	mu := loginLock(p.ID)
	mu.Lock()
	defer mu.Unlock()
	rel := p.credentialsRel()
	home := s.cfg.AgentHomeDir(p.UserID)
	main, mainTime, err := readLogin(home, rel)
	if err != nil {
		return
	}
	box, boxTime, err := readLogin(boxHome, rel)
	if err != nil || bytes.Equal(box, main) || !boxTime.After(mainTime) {
		return
	}
	want := claudeAccountID(home, path.Join(path.Dir(rel), ".claude.json"))
	got, err := tokenAccount(ctx, box)
	if err != nil || want == "" || got != want {
		slog.Warn("not copying a sandboxed thread's login back: can't confirm it is this account's", "profile", p.ID, "err", err)
		return
	}
	if err := writeLogin(home, rel, box, boxTime); err != nil {
		slog.Warn("copy a sandboxed thread's login back", "profile", p.ID, "err", err)
	}
}

// claudeAccountID is the account uuid the CLI recorded for the login.
func claudeAccountID(home, rel string) string {
	data, err := readHostFile(home, rel)
	if err != nil {
		return ""
	}
	var cfg struct {
		OAuthAccount *struct {
			AccountUUID string `json:"accountUuid"`
		} `json:"oauthAccount"`
	}
	if json.Unmarshal(data, &cfg) != nil || cfg.OAuthAccount == nil {
		return ""
	}
	return cfg.OAuthAccount.AccountUUID
}

// tokenAccount asks Anthropic which account a credentials file's access
// token belongs to.
func tokenAccount(ctx context.Context, creds []byte) (string, error) {
	var c struct {
		OAuth *struct {
			AccessToken string `json:"accessToken"`
		} `json:"claudeAiOauth"`
	}
	if json.Unmarshal(creds, &c) != nil || c.OAuth == nil || c.OAuth.AccessToken == "" {
		return "", errors.New("no access token")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, claudeProfileURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+c.OAuth.AccessToken)
	req.Header.Set("anthropic-beta", "oauth-2025-04-20")
	resp, err := loginHTTP.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("profile lookup: HTTP %d", resp.StatusCode)
	}
	var out struct {
		Account *struct {
			UUID string `json:"uuid"`
		} `json:"account"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&out); err != nil || out.Account == nil || out.Account.UUID == "" {
		return "", errors.New("profile lookup: no account in the answer")
	}
	return out.Account.UUID, nil
}

// readLogin reads a credentials file through os.Root, so a symlink a box
// plants never leads outside its home.
func readLogin(home, rel string) ([]byte, time.Time, error) {
	root, err := os.OpenRoot(home)
	if err != nil {
		return nil, time.Time{}, err
	}
	defer root.Close()
	st, err := root.Lstat(rel)
	if err != nil {
		return nil, time.Time{}, err
	}
	if !st.Mode().IsRegular() {
		return nil, time.Time{}, errors.New("not a regular file")
	}
	data, err := sandbox.ReadRegular(root, rel, maxCredentialFile)
	if err != nil || len(bytes.TrimSpace(data)) == 0 {
		return nil, time.Time{}, errors.New("empty login")
	}
	return data, st.ModTime(), nil
}

// writeLogin replaces a credentials file atomically, private to the box
// user, with the source's modification time so the copies compare equal.
func writeLogin(home, rel string, data []byte, mtime time.Time) error {
	root, err := os.OpenRoot(home)
	if err != nil {
		return err
	}
	defer root.Close()
	if err := root.MkdirAll(path.Dir(rel), 0o700); err != nil {
		return err
	}
	if err := sandbox.WriteFileAtomic(root, rel, data, 0o600, sandbox.ContainerUID); err != nil {
		return err
	}
	return root.Chtimes(rel, mtime, mtime)
}
