package sandbox

import (
	"context"
	"io"
	"io/fs"
	"sync"
	"testing"
	"time"

	"agentrove/internal/config"
	"agentrove/internal/models"
)

// fakeProvider records lifecycle calls; Exec succeeds only while running.
type fakeProvider struct {
	mu      sync.Mutex
	running map[string]bool
	starts  int
	stops   int
}

func (f *fakeProvider) Kind() string                                    { return KindDocker }
func (f *fakeProvider) Create(context.Context, CreateOptions) error     { return nil }
func (f *fakeProvider) Delete(_ context.Context, id string) error       { return nil }
func (f *fakeProvider) DiskUsage(context.Context, string) (int64, bool) { return 0, false }
func (f *fakeProvider) OpenFile(context.Context, string, string) (io.ReadCloser, error) {
	return nil, fs.ErrNotExist
}
func (f *fakeProvider) EnsureRunning(_ context.Context, id string, _ CreateOptions) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if !f.running[id] {
		f.running[id] = true
		f.starts++
	}
	return nil
}
func (f *fakeProvider) Stop(_ context.Context, id string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.running[id] = false
	f.stops++
	return nil
}
func (f *fakeProvider) Running(context.Context) ([]string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []string
	for id, r := range f.running {
		if r {
			out = append(out, id)
		}
	}
	return out, nil
}
func (f *fakeProvider) Exec(_ context.Context, id string, _ ExecRequest) (ExecResult, error) {
	return ExecResult{}, nil
}
func (f *fakeProvider) State(_ context.Context, id string) (bool, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.running[id], f.running[id], nil
}
func (f *fakeProvider) Start(context.Context, string, ExecRequest) (Process, error) { return nil, nil }
func (f *fakeProvider) StartPTY(context.Context, string, ExecRequest, int, int) (PTY, error) {
	return nil, nil
}

func newTestManager(ttl time.Duration) (*Manager, *fakeProvider) {
	cfg := &config.Config{SandboxIdleTTL: ttl}
	fp := &fakeProvider{running: map[string]bool{}}
	m := &Manager{cfg: cfg, providers: map[string]Provider{KindDocker: fp}, activity: map[string]time.Time{},
		leases: map[string]int{}, starting: map[string]*sync.Mutex{}, userEnv: map[string]map[string]string{}}
	return m, fp
}

func TestIdleReaperStopsAndWakes(t *testing.T) {
	m, fp := newTestManager(50 * time.Millisecond)
	var stopped []string
	m.OnStop = func(id string) { stopped = append(stopped, id) }
	sb, err := m.For(&models.Workspace{SandboxID: "s1", UserID: "u1", SandboxProvider: KindDocker, WorkspacePath: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if _, err := sb.Exec(ctx, ExecRequest{Cmd: []string{"true"}}); err != nil {
		t.Fatal(err)
	}

	// Recently active: kept.
	m.reapOnce(ctx, fp)
	if fp.stops != 0 {
		t.Fatalf("stopped an active sandbox")
	}

	// Leased: kept even after the TTL.
	release := sb.Acquire()
	time.Sleep(80 * time.Millisecond)
	m.reapOnce(ctx, fp)
	if fp.stops != 0 {
		t.Fatalf("stopped a leased sandbox")
	}

	// Released and idle past the TTL: stopped, OnStop ran first.
	release()
	time.Sleep(80 * time.Millisecond)
	m.reapOnce(ctx, fp)
	if fp.stops != 1 || len(stopped) != 1 || stopped[0] != BoxID("u1") {
		t.Fatalf("idle sandbox not stopped: stops=%d onStop=%v", fp.stops, stopped)
	}

	// Next use wakes it transparently.
	if _, err := sb.Exec(ctx, ExecRequest{Cmd: []string{"true"}}); err != nil {
		t.Fatal(err)
	}
	if fp.starts != 2 || !fp.running[BoxID("u1")] {
		t.Fatalf("sandbox not restarted: starts=%d", fp.starts)
	}
}

func TestIdleReaperGivesUnknownSandboxesFullTTL(t *testing.T) {
	m, fp := newTestManager(time.Hour)
	fp.running["orphan"] = true
	m.reapOnce(context.Background(), fp)
	if fp.stops != 0 {
		t.Fatal("stopped a sandbox on first sight")
	}
}

func TestDockerWorkspacesShareTheUserBox(t *testing.T) {
	m, _ := newTestManager(time.Hour)
	a, _ := m.For(&models.Workspace{SandboxID: "s1", UserID: "u-1", SandboxProvider: KindDocker, WorkspacePath: "/data/workspaces/u-1/site-ab12"})
	b, _ := m.For(&models.Workspace{SandboxID: "s2", UserID: "u-1", SandboxProvider: KindDocker, WorkspacePath: "/data/workspaces/u-1/mod-cd34"})
	if a.ID != b.ID || a.ID != "box-u1" {
		t.Fatalf("box ids %q %q", a.ID, b.ID)
	}
	if a.Root != "/home/user/projects/site-ab12" || b.Root != "/home/user/projects/mod-cd34" {
		t.Fatalf("roots %q %q", a.Root, b.Root)
	}
	if hp, err := a.HostPath("/home/user/projects/site-ab12/src/main.rs"); err != nil || hp != "/data/workspaces/u-1/site-ab12/src/main.rs" {
		t.Fatalf("host path %q %v", hp, err)
	}
	if _, err := a.HostPath("/home/user/projects/mod-cd34/x"); err == nil {
		t.Fatal("reached another project")
	}
}

// UnsetGlobal drops deployment vars only: the user's own env vars and the
// request's env keep the same keys.
func TestMergeEnvUnsetGlobalKeepsUserVars(t *testing.T) {
	m := &Manager{
		cfg: &config.Config{AgentEnv: map[string]string{
			"ANTHROPIC_CUSTOM_HEADERS": "X-Gw: 1", "ANTHROPIC_DEFAULT_SONNET_MODEL": "gw-sonnet", "ANTHROPIC_API_KEY": "server",
		}},
		userEnv: map[string]map[string]string{},
		envSource: func(context.Context, string) map[string]string {
			return map[string]string{"ANTHROPIC_DEFAULT_SONNET_MODEL": "my-sonnet", "ANTHROPIC_API_KEY": "mine"}
		},
	}
	s := &Sandbox{UserID: "u", mgr: m}
	env := m.mergeEnv(s, map[string]string{"ANTHROPIC_MODEL": "req-model"}, []string{"ANTHROPIC_API_KEY"},
		[]string{"ANTHROPIC_CUSTOM_HEADERS", "ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_MODEL"})
	if _, ok := env["ANTHROPIC_CUSTOM_HEADERS"]; ok {
		t.Error("the deployment's headers reach the process")
	}
	if env["ANTHROPIC_DEFAULT_SONNET_MODEL"] != "my-sonnet" || env["ANTHROPIC_MODEL"] != "req-model" {
		t.Errorf("user vars dropped: %v", env)
	}
	if _, ok := env["ANTHROPIC_API_KEY"]; ok {
		t.Error("Unset still drops user vars too")
	}
}
