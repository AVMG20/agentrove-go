// Package sandbox runs commands and agent processes for a workspace, either in
// the user's Docker box or directly on the host.
//
// Each user gets one Docker "box": a container that holds all their projects
// (/home/user/projects/<project>) and a persistent home (/home/user), so
// toolchains and caches installed once serve every project. Workspace files
// live on host directories the API can read (bind mounts), so read-only
// operations (file tree, content, diffs, search) run on the host via HostPath
// and never wake the box. Mutations and agent processes go through
// Exec/Start, which start it on demand. The Manager stops a box that sat idle
// longer than SANDBOX_IDLE_TTL_SECONDS and holds leases so a busy one is
// never stopped.
package sandbox

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"
)

const (
	KindDocker = "docker"

	// Paths inside a Docker box.
	ContainerHome     = "/home/user"
	ContainerProjects = "/home/user/projects"
	// Claude's config dir inside HOME.
	ContainerClaudeDir = ContainerHome + "/claude"
	ContainerAskpass   = "/usr/local/bin/git-askpass"
	// The server-managed Claude CLI releases (read-only mount).
	ContainerClaudeCLIDir = "/opt/agentrove/claude-cli"
	ContainerAgyCLIDir    = "/opt/agentrove/agy-cli"
	ContainerBloodDir     = "/opt/agentrove/blood-browser"
	// ContainerBrowserFiles is where agentrove-browser-mcp keeps screenshots.
	ContainerBrowserFiles = "/tmp/playwright-mcp"
	ContainerUser         = "user"
	ContainerUID          = 1000
	TerminalType          = "xterm-256color"
	ContainerPrefix       = "agentrove-sandbox-"
	ManagedLabel          = "agentrove.managed"
	BoxLabel              = "agentrove.box"
	// InstanceLabel scopes containers to the API instance (by storage path),
	// so two instances sharing a Docker daemon never reap each other's boxes.
	InstanceLabel = "agentrove.instance"
)

// BoxID is the sandbox id of a user's Docker box.
func BoxID(userID string) string {
	return "box-" + strings.ReplaceAll(userID, "-", "")
}

var ErrNotFound = errors.New("sandbox not found")

// ErrNotRunning is ExecIfRunning's answer for a stopped sandbox.
var ErrNotRunning = errors.New("sandbox is not running")

type ExecRequest struct {
	Cmd []string
	Cwd string // absolute path in the sandbox; empty = workspace root
	Env map[string]string
	// Unset drops these keys from the merged env (deployment and user env
	// included), e.g. credentials a provider profile must not inherit.
	Unset []string
	// UnsetGlobal drops these keys from the deployment's env only (the
	// user's env vars and Env keep them).
	UnsetGlobal []string
	Stdin       io.Reader
	Timeout     time.Duration
	// Root runs as root in Docker sandboxes (ownership fixes).
	Root bool
}

type ExecResult struct {
	ExitCode int
	Stdout   string
	Stderr   string
}

func (r ExecResult) Output() string {
	if r.Stderr == "" {
		return r.Stdout
	}
	if r.Stdout == "" {
		return r.Stderr
	}
	return r.Stdout + "\n" + r.Stderr
}

// Process is a long-running child with piped stdio (the Claude CLI).
type Process interface {
	Stdin() io.WriteCloser
	Stdout() io.Reader
	Stderr() io.Reader
	Wait() error
	Kill() error
}

// PTY is an interactive terminal process.
type PTY interface {
	io.ReadWriteCloser
	Resize(rows, cols int) error
	Wait() error
}

type CreateOptions struct {
	SandboxID     string
	WorkspacePath string // host path of the workspace directory
	UserID        string
}

type Provider interface {
	Kind() string
	Create(ctx context.Context, opts CreateOptions) error
	Delete(ctx context.Context, sandboxID string) error
	EnsureRunning(ctx context.Context, sandboxID string, opts CreateOptions) error
	Stop(ctx context.Context, sandboxID string) error
	// Running lists sandbox ids this provider currently has running.
	Running(ctx context.Context) ([]string, error)
	Exec(ctx context.Context, sandboxID string, req ExecRequest) (ExecResult, error)
	Start(ctx context.Context, sandboxID string, req ExecRequest) (Process, error)
	StartPTY(ctx context.Context, sandboxID string, req ExecRequest, rows, cols int) (PTY, error)
	DiskUsage(ctx context.Context, sandboxID string) (int64, bool)
	// OpenFile reads a regular file by its absolute path in the sandbox,
	// running or not; anything else there is fs.ErrNotExist.
	OpenFile(ctx context.Context, sandboxID, path string) (io.ReadCloser, error)
	// State reports whether the sandbox exists and is running.
	State(ctx context.Context, sandboxID string) (exists, running bool, err error)
}

// Sandbox is a workspace-bound handle: it knows the provider, the workspace
// root as seen inside the sandbox, and how to map those paths to the host.
type Sandbox struct {
	ID            string
	Kind          string
	UserID        string
	WorkspacePath string // host path
	Root          string // workspace root inside the sandbox
	Home          string // HOME inside the sandbox
	provider      Provider
	mgr           *Manager
}

func (s *Sandbox) createOpts() CreateOptions {
	return CreateOptions{SandboxID: s.ID, WorkspacePath: s.WorkspacePath, UserID: s.UserID}
}

// Resolve turns a workspace-relative path into an absolute sandbox path.
func (s *Sandbox) Resolve(rel string) string {
	rel = strings.TrimPrefix(path.Clean("/"+rel), "/")
	if rel == "" || rel == "." {
		return s.Root
	}
	return path.Join(s.Root, rel)
}

// HostPath maps an absolute sandbox path (or "" for the root) to the host
// path the API can read. Paths outside the workspace are rejected.
func (s *Sandbox) HostPath(sandboxPath string) (string, error) {
	if sandboxPath == "" {
		return s.WorkspacePath, nil
	}
	clean := path.Clean(sandboxPath)
	if !path.IsAbs(clean) {
		clean = path.Join(s.Root, clean)
	}
	if clean == s.Root {
		return s.WorkspacePath, nil
	}
	rel, ok := strings.CutPrefix(clean, s.Root+"/")
	if !ok {
		return "", fmt.Errorf("path %q is outside the workspace", sandboxPath)
	}
	return filepath.Join(s.WorkspacePath, filepath.FromSlash(rel)), nil
}

// OpenWorkspaceRoot opens the workspace directory as an *os.Root for race-free,
// symlink-safe host access. The box mounts the *parent* (the user's projects
// dir) and the agent is root inside the box, so it can delete the project dir
// and replace it with a symlink; os.OpenRoot(WorkspacePath) would then follow
// that link and escape. Anchoring at the parent (the bind-mount point, which
// the box cannot replace) and sub-rooting the project's base name defeats the
// swap: OpenRoot refuses a base that is a symlink out, and pins the returned
// Root to the real directory's fd so later swaps can't move it.
func (s *Sandbox) OpenWorkspaceRoot() (*os.Root, error) {
	parent := filepath.Dir(s.WorkspacePath)
	base := filepath.Base(s.WorkspacePath)
	if parent == s.WorkspacePath || base == "." || base == "/" {
		// No usable parent (e.g. root path): fall back to a direct root.
		return os.OpenRoot(s.WorkspacePath)
	}
	pr, err := os.OpenRoot(parent)
	if err != nil {
		return nil, err
	}
	defer pr.Close()
	return pr.OpenRoot(base)
}

// IsRunning reports whether the sandbox container is currently running. It is
// false when there is no provider (e.g. in unit tests) or the state can't be
// read, so callers treat "unknown" as "not running".
func (s *Sandbox) IsRunning(ctx context.Context) bool {
	if s.provider == nil {
		return false
	}
	_, running, err := s.provider.State(ctx, s.ID)
	return err == nil && running
}

// SandboxPath maps a host path back into the sandbox.
func (s *Sandbox) SandboxPath(hostPath string) (string, error) {
	rel, err := filepath.Rel(s.WorkspacePath, hostPath)
	if err != nil || strings.HasPrefix(rel, "..") {
		return "", fmt.Errorf("path %q is outside the workspace", hostPath)
	}
	if rel == "." {
		return s.Root, nil
	}
	return path.Join(s.Root, filepath.ToSlash(rel)), nil
}

// OpenFile reads a file outside the dirs the host shares with the sandbox (its
// /tmp), without waking it.
func (s *Sandbox) OpenFile(ctx context.Context, path string) (io.ReadCloser, error) {
	if s.provider == nil {
		return nil, fs.ErrNotExist
	}
	return s.provider.OpenFile(ctx, s.ID, path)
}

func (s *Sandbox) ensure(ctx context.Context) error {
	return s.mgr.ensureRunning(ctx, s)
}

// Wake starts the sandbox if it is stopped.
func (s *Sandbox) Wake(ctx context.Context) error { return s.ensure(ctx) }

// Exec runs a command to completion inside the sandbox, waking it if needed.
func (s *Sandbox) Exec(ctx context.Context, req ExecRequest) (ExecResult, error) {
	if err := s.ensure(ctx); err != nil {
		return ExecResult{}, err
	}
	s.mgr.Touch(s.ID)
	res, err := s.exec(ctx, req)
	s.mgr.Touch(s.ID)
	return res, err
}

// ExecIfRunning is Exec for background reads (CLI checks, usage polls): it
// never wakes a stopped sandbox and isn't activity, so polling it doesn't
// keep the box up.
func (s *Sandbox) ExecIfRunning(ctx context.Context, req ExecRequest) (ExecResult, error) {
	if !s.IsRunning(ctx) {
		return ExecResult{}, ErrNotRunning
	}
	return s.exec(ctx, req)
}

func (s *Sandbox) exec(ctx context.Context, req ExecRequest) (ExecResult, error) {
	if req.Cwd == "" {
		req.Cwd = s.Root
	}
	req.Env = s.mgr.mergeEnv(s, req.Env, req.Unset, req.UnsetGlobal)
	if req.Timeout == 0 {
		req.Timeout = 2 * time.Minute
	}
	ctx, cancel := context.WithTimeout(ctx, req.Timeout)
	defer cancel()
	return s.provider.Exec(ctx, s.ID, req)
}

// Shell runs a bash command string.
func (s *Sandbox) Shell(ctx context.Context, cwd, script string, timeout time.Duration) (ExecResult, error) {
	return s.Exec(ctx, ExecRequest{Cmd: []string{"bash", "-c", script}, Cwd: cwd, Timeout: timeout})
}

// Start launches a long-running process. The returned release func must be
// called when the process ends; until then the sandbox is never idle-stopped.
func (s *Sandbox) Start(ctx context.Context, req ExecRequest) (Process, func(), error) {
	if err := s.ensure(ctx); err != nil {
		return nil, nil, err
	}
	if req.Cwd == "" {
		req.Cwd = s.Root
	}
	req.Env = s.mgr.mergeEnv(s, req.Env, req.Unset, req.UnsetGlobal)
	// Turns hold their own lease; the process lease only keeps the box up.
	release := s.mgr.acquire(s.ID, false)
	p, err := s.provider.Start(ctx, s.ID, req)
	if err != nil {
		release()
		return nil, nil, err
	}
	return p, release, nil
}

// StartPTY opens a terminal; release must be called when it closes.
func (s *Sandbox) StartPTY(ctx context.Context, req ExecRequest, rows, cols int) (PTY, func(), error) {
	if err := s.ensure(ctx); err != nil {
		return nil, nil, err
	}
	if req.Cwd == "" {
		req.Cwd = s.Root
	}
	req.Env = s.mgr.mergeEnv(s, req.Env, req.Unset, req.UnsetGlobal)
	release := s.mgr.Acquire(s.ID)
	p, err := s.provider.StartPTY(ctx, s.ID, req, rows, cols)
	if err != nil {
		release()
		return nil, nil, err
	}
	return p, release, nil
}

// Acquire pins the sandbox awake (e.g. for the length of an agent turn).
func (s *Sandbox) Acquire() func() { return s.mgr.Acquire(s.ID) }

func (s *Sandbox) Touch() { s.mgr.Touch(s.ID) }

// DiskUsage is the size of the box's own layer, cached for a few minutes
// unless refresh.
func (s *Sandbox) DiskUsage(ctx context.Context, refresh bool) (int64, bool) {
	return s.mgr.layerBytes(ctx, s.provider, s.UserID, s.ID, refresh)
}

// Env returns the full environment agent processes and terminals get.
func (s *Sandbox) Env() map[string]string { return s.mgr.mergeEnv(s, nil, nil, nil) }

// GitAskpassPath is the askpass helper path inside the box.
func (s *Sandbox) GitAskpassPath() string { return ContainerAskpass }
