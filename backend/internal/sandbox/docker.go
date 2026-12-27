package sandbox

import (
	"archive/tar"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"agentrove/internal/config"
	"agentrove/internal/httpx"

	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/api/types/filters"
	"github.com/docker/docker/api/types/network"
	"github.com/docker/docker/client"
	"github.com/docker/docker/errdefs"
	"github.com/docker/docker/pkg/stdcopy"
	"github.com/google/uuid"
)

type DockerProvider struct {
	cfg *config.Config
	cli *client.Client
	net dockerNetAPI
	// hostname is os.Hostname and mountinfo reads /proc/self/mountinfo,
	// swappable in tests (nil mountinfo: no such source).
	hostname  func() (string, error)
	mountinfo func() ([]byte, error)

	netOnce  sync.Once
	selfOnce sync.Once
	self     string // the API's own container id; "" = not in a container
	netMu    sync.Mutex
	joined   map[string]bool // per-user networks the API is connected to
	// subnets collects the box networks' subnets for httpx.ClientIP.
	subnets *httpx.PrefixSet
}

func NewDockerProvider(cfg *config.Config, subnets *httpx.PrefixSet) (*DockerProvider, error) {
	opts := []client.Opt{client.FromEnv, client.WithAPIVersionNegotiation()}
	if cfg.DockerHost != "" {
		opts = append(opts, client.WithHost(cfg.DockerHost))
	}
	cli, err := client.NewClientWithOpts(opts...)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if _, err := cli.Ping(ctx); err != nil {
		cli.Close()
		return nil, fmt.Errorf("docker daemon unreachable: %w", err)
	}
	return &DockerProvider{cfg: cfg, cli: cli, net: cli, hostname: os.Hostname,
		mountinfo: func() ([]byte, error) { return os.ReadFile("/proc/self/mountinfo") }, joined: map[string]bool{}, subnets: subnets}, nil
}

func (d *DockerProvider) Kind() string { return KindDocker }

func containerName(id string) string { return ContainerPrefix + id }

// hostPath translates an API-visible storage path to the daemon's view.
func (d *DockerProvider) hostPath(p string) string {
	if d.cfg.HostStoragePath == d.cfg.StoragePath {
		return p
	}
	if rel, err := filepath.Rel(d.cfg.StoragePath, p); err == nil && !strings.HasPrefix(rel, "..") {
		return filepath.Join(d.cfg.HostStoragePath, rel)
	}
	return p
}

func (d *DockerProvider) ensureNetwork(ctx context.Context) {
	d.netOnce.Do(func() {
		if d.cfg.DockerNetwork == "" {
			return
		}
		if info, err := d.net.NetworkInspect(ctx, d.cfg.DockerNetwork, network.InspectOptions{}); err == nil {
			d.recordSubnets(info)
			return
		}
		if _, err := d.net.NetworkCreate(ctx, d.cfg.DockerNetwork, network.CreateOptions{Driver: "bridge"}); err != nil {
			slog.Warn("create docker network", "network", d.cfg.DockerNetwork, "err", err)
			return
		}
		if info, err := d.net.NetworkInspect(ctx, d.cfg.DockerNetwork, network.InspectOptions{}); err == nil {
			d.recordSubnets(info)
		}
	})
}

// prepareDirs creates the user's persistent home and projects dirs and hands
// them to the box user.
func (d *DockerProvider) prepareDirs(userID string) (home, projects string, err error) {
	home = d.cfg.AgentHomeDir(userID)
	projects = d.cfg.UserWorkspacesDir(userID)
	if err := SeedHome(home); err != nil {
		return "", "", err
	}
	if err := os.MkdirAll(projects, 0o755); err != nil {
		return "", "", err
	}
	_ = os.Chown(projects, ContainerUID, ContainerUID)
	_ = chownTree(home)
	return home, projects, nil
}

// boxMemory keeps a box's limit under what the host has: past three quarters
// of it, a runaway build would take the API and other boxes down with it
// before it hit its own limit.
func boxMemory(limit, host int64) int64 {
	if most := host / 4 * 3; host > 0 && (limit <= 0 || limit > most) {
		return most
	}
	return limit
}

// boxCPUQuota is the configured quota, or for a negative one all of the host's
// cores but one (at least two), which leaves the API room to answer.
func boxCPUQuota(quota, period int64, cores int) int64 {
	if quota >= 0 || period <= 0 {
		return quota
	}
	return int64(max(2, cores-1)) * period
}

// Create creates and starts the user's box: one container per user with the
// persistent home and all projects mounted.
func (d *DockerProvider) Create(ctx context.Context, opts CreateOptions) error {
	netName := d.boxNetwork(ctx, opts.UserID)
	home, projects, err := d.prepareDirs(opts.UserID)
	if err != nil {
		return fmt.Errorf("prepare box dirs: %w", err)
	}
	// The managed Claude and Antigravity CLIs and Blood Browser
	// (internal/claudecli, internal/agycli, internal/bloodbrowser); empty until
	// a release is downloaded, so the image's CLIs and browser are used
	// meanwhile.
	cli, agy, blood := d.cfg.ClaudeCLIDir(), d.cfg.AgyCLIDir(), d.cfg.BloodBrowserDir()
	for _, dir := range []string{cli, agy, blood} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return fmt.Errorf("prepare cli dir: %w", err)
		}
	}
	hc := &container.HostConfig{
		NetworkMode: container.NetworkMode(netName),
		// no-new-privileges stays off on purpose: the box is a dev environment
		// where the agent uses sudo (NOPASSWD in the image) to apt/npm install,
		// so uid 1000 is effectively root inside the box. Host-side code must
		// never trust box file ownership (see the os.Root-based file access).
		// The default seccomp and AppArmor (docker-default) profiles still
		// apply since the box is not privileged.
		SecurityOpt: []string{"no-new-privileges=false"},
		// Drop CAP_NET_RAW so the box can't craft raw/spoofed packets on its
		// bridge (e.g. ARP-spoof the "api" alias). Nothing in apt/npm/dev-server
		// workflows needs it; only raw ICMP `ping` stops working. The rest of
		// the default caps are kept because a sudo-capable dev box needs them to
		// install packages (chown/setuid/etc.), so CapDrop=ALL isn't viable.
		CapDrop: []string{"NET_RAW"},
		Init:    boolPtr(true),
		Binds: []string{
			d.hostPath(home) + ":" + ContainerHome,
			d.hostPath(projects) + ":" + ContainerProjects,
			d.hostPath(cli) + ":" + ContainerClaudeCLIDir + ":ro",
			d.hostPath(agy) + ":" + ContainerAgyCLIDir + ":ro",
			d.hostPath(blood) + ":" + ContainerBloodDir + ":ro",
		},
	}
	host, err := d.cli.Info(ctx)
	if err != nil {
		slog.Warn("read the host's memory and CPUs", "err", err)
	}
	if d.cfg.DockerMemLimit != "" {
		if n, err := parseByteSize(d.cfg.DockerMemLimit); err == nil {
			hc.Memory = boxMemory(n, host.MemTotal)
		}
	}
	if quota := boxCPUQuota(d.cfg.DockerCPUQuota, d.cfg.DockerCPUPeriod, host.NCPU); quota > 0 {
		hc.CPUPeriod, hc.CPUQuota = d.cfg.DockerCPUPeriod, quota
	}
	if d.cfg.DockerPidsLimit > 0 {
		hc.PidsLimit = &d.cfg.DockerPidsLimit
	}
	env := []string{
		"TERM=" + TerminalType,
		"HOME=" + ContainerHome,
		"USER=" + ContainerUser,
		"CLAUDE_CONFIG_DIR=" + ContainerClaudeDir,
	}
	if d.cfg.DockerNodeMaxOldMB > 0 {
		env = append(env, fmt.Sprintf("NODE_OPTIONS=--max-old-space-size=%d", d.cfg.DockerNodeMaxOldMB))
	}
	cc := &container.Config{
		Image:      d.cfg.DockerImage,
		Cmd:        []string{"sleep", "infinity"},
		Hostname:   "box",
		User:       ContainerUser,
		WorkingDir: ContainerProjects,
		Env:        env,
		Labels: map[string]string{
			ManagedLabel:        "true",
			BoxLabel:            "true",
			InstanceLabel:       d.instance(),
			"agentrove.sandbox": opts.SandboxID,
			UserLabel:           opts.UserID,
		},
	}
	name := containerName(opts.SandboxID)
	_ = d.cli.ContainerRemove(ctx, name, container.RemoveOptions{Force: true})
	if _, err := d.cli.ContainerCreate(ctx, cc, hc, nil, nil, name); err != nil {
		return fmt.Errorf("create sandbox container: %w", err)
	}
	if err := d.cli.ContainerStart(ctx, name, container.StartOptions{}); err != nil {
		return fmt.Errorf("start sandbox container: %w", err)
	}
	return nil
}

// RemoveLegacy removes containers from the old one-container-per-workspace
// layout. Their files live on the host, so nothing is lost but packages
// installed inside them.
func (d *DockerProvider) RemoveLegacy(ctx context.Context) {
	list, err := d.cli.ContainerList(ctx, container.ListOptions{All: true, Filters: filters.NewArgs(filters.Arg("label", ManagedLabel+"=true"))})
	if err != nil {
		return
	}
	for _, c := range list {
		if c.Labels[BoxLabel] == "true" || !d.ours(c.Labels) {
			continue
		}
		slog.Info("removing legacy per-workspace sandbox", "container", strings.TrimPrefix(firstName(c.Names), "/"))
		_ = d.cli.ContainerRemove(ctx, c.ID, container.RemoveOptions{Force: true})
	}
}

func firstName(names []string) string {
	if len(names) == 0 {
		return ""
	}
	return names[0]
}

func (d *DockerProvider) Delete(ctx context.Context, sandboxID string) error {
	err := d.cli.ContainerRemove(ctx, containerName(sandboxID), container.RemoveOptions{Force: true})
	if err != nil && !errdefs.IsNotFound(err) {
		return err
	}
	return nil
}

func (d *DockerProvider) EnsureRunning(ctx context.Context, sandboxID string, opts CreateOptions) error {
	info, err := d.cli.ContainerInspect(ctx, containerName(sandboxID))
	if errdefs.IsNotFound(err) {
		// Container was removed out-of-band (or the image was rebuilt and
		// pruned): recreate it — workspace files live on the host.
		slog.Info("recreating missing sandbox container", "sandbox", sandboxID)
		return d.Create(ctx, opts)
	}
	if err != nil {
		return err
	}
	target := d.boxNetwork(ctx, opts.UserID)
	if info.State != nil && info.State.Running {
		// Left on its network until it next starts; the API has joined it.
		if info.State.Paused {
			return d.cli.ContainerUnpause(ctx, info.ID)
		}
		return nil
	}
	// A stopped box on an outdated image is rebuilt on wake so image updates
	// (e.g. a newer Claude CLI) roll out; home and projects are on the host.
	if img, err := d.cli.ImageInspect(ctx, d.cfg.DockerImage); err == nil && img.ID != info.Image {
		slog.Info("recreating sandbox on the current image", "sandbox", sandboxID)
		return d.Create(ctx, opts)
	}
	// Boxes created before a managed release dir lack its mount.
	for _, dir := range []string{ContainerClaudeCLIDir, ContainerAgyCLIDir, ContainerBloodDir} {
		if !slices.ContainsFunc(info.Mounts, func(m container.MountPoint) bool { return m.Destination == dir }) {
			slog.Info("recreating sandbox to mount the managed releases", "dir", dir, "sandbox", sandboxID)
			return d.Create(ctx, opts)
		}
	}
	if err := d.moveBox(ctx, info, target); err != nil {
		return fmt.Errorf("move sandbox to network %s: %w", target, err)
	}
	slog.Info("starting sandbox container", "sandbox", sandboxID)
	return d.cli.ContainerStart(ctx, info.ID, container.StartOptions{})
}

// tmpClearTimeout bounds emptying /tmp on stop; what's left goes on the
// next stop.
const tmpClearTimeout = 15 * time.Second

// Stop empties the box's /tmp, as a reboot would, then stops it. /tmp is
// in the container's own layer, so build output agents leave there (Rust
// targets, clones) would otherwise hold the disk until the box is reset. The
// browser's screenshots stay, since chats show them by path; the browser proxy
// bounds that dir itself.
func (d *DockerProvider) Stop(ctx context.Context, sandboxID string) error {
	d.clearTmp(ctx, sandboxID)
	timeout := 10
	err := d.cli.ContainerStop(ctx, containerName(sandboxID), container.StopOptions{Timeout: &timeout})
	if err != nil && !errdefs.IsNotFound(err) {
		return err
	}
	return nil
}

// clearTmp empties a running box's /tmp, best effort.
func (d *DockerProvider) clearTmp(ctx context.Context, sandboxID string) {
	if _, running, err := d.State(ctx, sandboxID); err != nil || !running {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, tmpClearTimeout)
	defer cancel()
	res, err := d.Exec(ctx, sandboxID, ExecRequest{Root: true, Cmd: []string{"find", "/tmp", "-xdev", "-mindepth", "1",
		"-not", "-path", ContainerBrowserFiles, "-not", "-path", ContainerBrowserFiles + "/*", "-delete"}})
	if err != nil || res.ExitCode != 0 {
		stderr := res.Stderr
		if len(stderr) > 300 {
			stderr = stderr[:300]
		}
		slog.Warn("clear box /tmp", "sandbox", sandboxID, "err", err, "exit", res.ExitCode, "stderr", stderr)
	}
}

// OpenFile reads the file through the daemon's archive endpoint, which also
// works on a stopped container and resolves symlinks inside it.
func (d *DockerProvider) OpenFile(ctx context.Context, sandboxID, path string) (io.ReadCloser, error) {
	rc, _, err := d.cli.CopyFromContainer(ctx, containerName(sandboxID), path)
	if errdefs.IsNotFound(err) {
		return nil, fs.ErrNotExist
	}
	if err != nil {
		return nil, err
	}
	tr := tar.NewReader(rc)
	if h, err := tr.Next(); err != nil || h.Typeflag != tar.TypeReg {
		rc.Close()
		return nil, errors.Join(fs.ErrNotExist, err)
	}
	return struct {
		io.Reader
		io.Closer
	}{tr, rc}, nil
}

// instance identifies this API instance's containers.
func (d *DockerProvider) instance() string {
	sum := sha256.Sum256([]byte(d.cfg.HostStoragePath))
	return hex.EncodeToString(sum[:6])
}

// ours reports a container of this instance; ones from before the instance
// label existed count as ours.
func (d *DockerProvider) ours(labels map[string]string) bool {
	v, ok := labels[InstanceLabel]
	return !ok || v == d.instance()
}

func (d *DockerProvider) Running(ctx context.Context) ([]string, error) {
	list, err := d.cli.ContainerList(ctx, container.ListOptions{Filters: filters.NewArgs(filters.Arg("label", ManagedLabel+"=true"))})
	if err != nil {
		return nil, err
	}
	var ids []string
	for _, c := range list {
		if !d.ours(c.Labels) {
			continue
		}
		if c.State != "running" {
			continue
		}
		if id := c.Labels["agentrove.sandbox"]; id != "" {
			ids = append(ids, id)
		}
	}
	sort.Strings(ids)
	return ids, nil
}

func (d *DockerProvider) DiskUsage(ctx context.Context, sandboxID string) (int64, bool) {
	info, _, err := d.cli.ContainerInspectWithRaw(ctx, containerName(sandboxID), true)
	if err != nil || info.SizeRw == nil {
		return 0, false
	}
	return *info.SizeRw, true
}

func envList(env map[string]string) []string {
	out := make([]string, 0, len(env))
	for k, v := range env {
		out = append(out, k+"="+v)
	}
	sort.Strings(out)
	return out
}

func (d *DockerProvider) execOptions(req ExecRequest, tty, stdin bool) container.ExecOptions {
	user := ContainerUser
	if req.Root {
		user = "root"
	}
	return container.ExecOptions{
		User:         user,
		Tty:          tty,
		AttachStdin:  stdin,
		AttachStdout: true,
		AttachStderr: true,
		Env:          envList(req.Env),
		WorkingDir:   req.Cwd,
		Cmd:          req.Cmd,
	}
}

func (d *DockerProvider) Exec(ctx context.Context, sandboxID string, req ExecRequest) (ExecResult, error) {
	created, err := d.cli.ContainerExecCreate(ctx, containerName(sandboxID), d.execOptions(req, false, req.Stdin != nil))
	if err != nil {
		return ExecResult{}, err
	}
	att, err := d.cli.ContainerExecAttach(ctx, created.ID, container.ExecAttachOptions{})
	if err != nil {
		return ExecResult{}, err
	}
	defer att.Close()
	if req.Stdin != nil {
		go func() {
			_, _ = io.Copy(att.Conn, req.Stdin)
			_ = att.CloseWrite()
		}()
	}
	res, err := collectOutput(ctx, att.Reader, att.Close)
	if err != nil {
		return res, err
	}
	insp, err := d.cli.ContainerExecInspect(ctx, created.ID)
	if err != nil {
		return ExecResult{}, err
	}
	res.ExitCode = insp.ExitCode
	return res, nil
}

// maxExecOutput bounds each of stdout and stderr of one Exec. The box decides
// how much a command prints (a diff of a multi-GB untracked file, a replaced
// binary), and all of it is held in memory: without a cap it can take the API
// down. A var so tests can lower it.
var maxExecOutput = 64 << 20

// ErrOutputTooLarge is Exec's answer for a command that printed more than
// maxExecOutput.
var ErrOutputTooLarge = errors.New("the command printed too much output")

type cappedBuffer struct{ bytes.Buffer }

func (b *cappedBuffer) Write(p []byte) (int, error) {
	if b.Len()+len(p) > maxExecOutput {
		return 0, ErrOutputTooLarge
	}
	return b.Buffer.Write(p)
}

// collectOutput demultiplexes an exec's output until it ends, ctx is done or
// a stream exceeds maxExecOutput. closeConn must end reads from r.
func collectOutput(ctx context.Context, r io.Reader, closeConn func()) (ExecResult, error) {
	var stdout, stderr cappedBuffer
	done := make(chan error, 1)
	go func() {
		_, err := stdcopy.StdCopy(&stdout, &stderr, r)
		done <- err
	}()
	var err error
	select {
	case <-ctx.Done():
		closeConn()
		// The buffers are the copier's until it returns.
		<-done
		return ExecResult{ExitCode: -1, Stdout: stdout.String(), Stderr: stderr.String()}, ctx.Err()
	case err = <-done:
	}
	if err != nil && !errors.Is(err, io.EOF) {
		return ExecResult{}, err
	}
	return ExecResult{Stdout: stdout.String(), Stderr: stderr.String()}, nil
}

// dockerProcess is a long-lived exec with demultiplexed stdio. The command is
// wrapped so it records its pid, letting Kill signal it inside the container.
type dockerProcess struct {
	d        *DockerProvider
	sandbox  string
	execID   string
	pidFile  string
	conn     io.WriteCloser
	closeAll func()
	stdout   *io.PipeReader
	stderr   *io.PipeReader
	done     chan error
}

type halfCloser struct {
	write func([]byte) (int, error)
	close func() error
}

func (h halfCloser) Write(p []byte) (int, error) { return h.write(p) }
func (h halfCloser) Close() error                { return h.close() }

func (d *DockerProvider) Start(ctx context.Context, sandboxID string, req ExecRequest) (Process, error) {
	pidFile := "/tmp/agentrove-" + uuid.NewString()[:8] + ".pid"
	wrapped := req
	wrapped.Cmd = append([]string{"sh", "-c", `echo $$ > "$0"; exec "$@"`, pidFile}, req.Cmd...)
	// Background context: the process outlives the request that started it.
	created, err := d.cli.ContainerExecCreate(context.Background(), containerName(sandboxID), d.execOptions(wrapped, false, true))
	if err != nil {
		return nil, err
	}
	att, err := d.cli.ContainerExecAttach(context.Background(), created.ID, container.ExecAttachOptions{})
	if err != nil {
		return nil, err
	}
	outR, outW := io.Pipe()
	errR, errW := io.Pipe()
	p := &dockerProcess{d: d, sandbox: sandboxID, execID: created.ID, pidFile: pidFile, stdout: outR, stderr: errR, done: make(chan error, 1)}
	p.conn = halfCloser{write: att.Conn.Write, close: att.CloseWrite}
	p.closeAll = att.Close
	go func() {
		_, err := stdcopy.StdCopy(outW, errW, att.Reader)
		outW.Close()
		errW.Close()
		att.Close()
		if err == nil || errors.Is(err, io.EOF) {
			insp, ierr := d.cli.ContainerExecInspect(context.Background(), created.ID)
			if ierr == nil && insp.ExitCode != 0 {
				err = fmt.Errorf("exit status %d", insp.ExitCode)
			} else {
				err = nil
			}
		}
		// exec hands the wrapper's pid to the command, so nothing in the box
		// removes the pid file; one would pile up per process (e.g. per
		// browser viewer). Best effort: the box may be stopping.
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			_, _ = d.Exec(ctx, sandboxID, ExecRequest{Cmd: []string{"rm", "-f", pidFile}, Root: true})
		}()
		p.done <- err
		close(p.done)
	}()
	return p, nil
}

func (p *dockerProcess) Stdin() io.WriteCloser { return p.conn }
func (p *dockerProcess) Stdout() io.Reader     { return p.stdout }
func (p *dockerProcess) Stderr() io.Reader     { return p.stderr }

func (p *dockerProcess) Wait() error {
	err, ok := <-p.done
	if !ok {
		return nil
	}
	return err
}

func (p *dockerProcess) Kill() error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	script := fmt.Sprintf(`pid=$(cat %[1]s 2>/dev/null) && [ -n "$pid" ] && { pkill -TERM -P "$pid" 2>/dev/null; kill -TERM "$pid" 2>/dev/null; sleep 2; pkill -KILL -P "$pid" 2>/dev/null; kill -KILL "$pid" 2>/dev/null; }; rm -f %[1]s`, p.pidFile)
	_, err := p.d.Exec(ctx, p.sandbox, ExecRequest{Cmd: []string{"sh", "-c", script}, Root: true})
	p.closeAll()
	return err
}

type dockerPTY struct {
	d      *DockerProvider
	execID string
	conn   io.ReadWriteCloser
	done   chan struct{}
}

func (d *DockerProvider) StartPTY(ctx context.Context, sandboxID string, req ExecRequest, rows, cols int) (PTY, error) {
	opts := d.execOptions(req, true, true)
	if rows > 0 && cols > 0 {
		opts.ConsoleSize = &[2]uint{uint(rows), uint(cols)}
	}
	created, err := d.cli.ContainerExecCreate(context.Background(), containerName(sandboxID), opts)
	if err != nil {
		return nil, err
	}
	att, err := d.cli.ContainerExecAttach(context.Background(), created.ID, container.ExecAttachOptions{Tty: true, ConsoleSize: opts.ConsoleSize})
	if err != nil {
		return nil, err
	}
	p := &dockerPTY{d: d, execID: created.ID, done: make(chan struct{})}
	p.conn = &hijackedRW{r: att.Reader, w: att.Conn, close: att.Close}
	return p, nil
}

type hijackedRW struct {
	r     io.Reader
	w     io.Writer
	close func()
	once  sync.Once
}

func (h *hijackedRW) Read(b []byte) (int, error)  { return h.r.Read(b) }
func (h *hijackedRW) Write(b []byte) (int, error) { return h.w.Write(b) }
func (h *hijackedRW) Close() error {
	h.once.Do(h.close)
	return nil
}

func (p *dockerPTY) Read(b []byte) (int, error) {
	n, err := p.conn.Read(b)
	if err != nil {
		select {
		case <-p.done:
		default:
			close(p.done)
		}
	}
	return n, err
}
func (p *dockerPTY) Write(b []byte) (int, error) { return p.conn.Write(b) }
func (p *dockerPTY) Close() error                { return p.conn.Close() }
func (p *dockerPTY) Resize(rows, cols int) error {
	if rows < 1 {
		rows = 1
	}
	if cols < 1 {
		cols = 1
	}
	return p.d.cli.ContainerExecResize(context.Background(), p.execID, container.ResizeOptions{Height: uint(rows), Width: uint(cols)})
}
func (p *dockerPTY) Wait() error {
	<-p.done
	return nil
}

func parseByteSize(s string) (int64, error) {
	s = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(s)), "b")
	if s == "" {
		return 0, nil
	}
	mult := int64(1)
	switch s[len(s)-1] {
	case 'k':
		mult = 1 << 10
	case 'm':
		mult = 1 << 20
	case 'g':
		mult = 1 << 30
	}
	if mult > 1 {
		s = s[:len(s)-1]
	}
	n, err := strconv.ParseInt(s, 10, 64)
	return n * mult, err
}

func boolPtr(b bool) *bool { return &b }

// chownTree hands a workspace to the sandbox user. Best effort: it only
// succeeds when the API runs as root (the Docker deployment). Entries the
// user already owns are left alone, since a home with toolchains holds
// hundreds of thousands and a chown writes every one of them.
func chownTree(root string) error {
	if os.Geteuid() != 0 {
		return nil
	}
	return filepath.WalkDir(root, func(p string, e fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if info, err := e.Info(); err == nil && !ownedBy(info, ContainerUID) {
			_ = os.Lchown(p, ContainerUID, ContainerUID)
		}
		return nil
	})
}

func ownedBy(info fs.FileInfo, id uint32) bool {
	st, ok := info.Sys().(*syscall.Stat_t)
	return ok && st.Uid == id && st.Gid == id
}

// State reports whether a sandbox container exists and is running.
func (d *DockerProvider) State(ctx context.Context, sandboxID string) (exists, running bool, err error) {
	info, err := d.cli.ContainerInspect(ctx, containerName(sandboxID))
	if errdefs.IsNotFound(err) {
		return false, false, nil
	}
	if err != nil {
		return false, false, err
	}
	return true, info.State != nil && info.State.Running, nil
}
