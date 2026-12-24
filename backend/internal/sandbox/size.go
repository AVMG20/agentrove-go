package sandbox

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"os/exec"
	"path"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	// Walking a home with toolchains takes seconds and sizes barely move
	// minute to minute.
	sizeCacheTTL = 5 * time.Minute
	duTimeout    = time.Minute
)

// DirBytes runs `du -sk`; du still prints a total when some entries were
// unreadable, so its exit status is ignored. nil when it failed or timed out.
func DirBytes(ctx context.Context, path string) *int64 {
	ctx, cancel := context.WithTimeout(ctx, duTimeout)
	defer cancel()
	out, _ := exec.CommandContext(ctx, "du", "-sk", path).Output()
	if ctx.Err() != nil {
		return nil
	}
	fields := strings.Fields(string(out))
	if len(fields) == 0 {
		return nil
	}
	kb, err := strconv.ParseInt(fields[0], 10, 64)
	if err != nil {
		return nil
	}
	n := kb * 1024
	return &n
}

type boxSizes struct {
	at       time.Time
	home     *int64
	projects *int64
}

// layerSize is the size of a box's own container layer.
type layerSize struct {
	at    time.Time
	bytes int64
	ok    bool
}

// sizeCache holds each user's home and projects sizes and each box's layer
// size; computing one is serialized per user so a burst of box polls measures
// once.
type sizeCache struct {
	mu      sync.Mutex
	entries map[string]boxSizes
	layers  map[string]layerSize // by box id
	locks   map[string]*sync.Mutex
}

func (c *sizeCache) lock(userID string) *sync.Mutex {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.locks == nil {
		c.locks = map[string]*sync.Mutex{}
		c.entries = map[string]boxSizes{}
		c.layers = map[string]layerSize{}
	}
	l := c.locks[userID]
	if l == nil {
		l = &sync.Mutex{}
		c.locks[userID] = l
	}
	return l
}

func (c *sizeCache) forget(userID string) {
	c.mu.Lock()
	delete(c.entries, userID)
	c.mu.Unlock()
}

// forgetLayer drops a box's layer size: stopping empties its /tmp, and a
// recreated box starts with an empty layer.
func (c *sizeCache) forgetLayer(boxID string) {
	c.mu.Lock()
	delete(c.layers, boxID)
	c.mu.Unlock()
}

// minMeasureAge is how old a layer size may be when a refresh is asked for:
// refreshing every project's usage asks once per project of the same box.
const minMeasureAge = 10 * time.Second

// layerBytes is the size of a box's container layer. Docker computes it by
// walking the whole layer (installed packages, build output in /tmp), so the
// box panel's polling must not ask for it every time.
func (m *Manager) layerBytes(ctx context.Context, p Provider, userID, boxID string, refresh bool) (int64, bool) {
	l := m.sizes.lock(userID)
	l.Lock()
	defer l.Unlock()
	maxAge := sizeCacheTTL
	if refresh {
		maxAge = minMeasureAge
	}
	m.sizes.mu.Lock()
	e, cached := m.sizes.layers[boxID]
	m.sizes.mu.Unlock()
	if cached && time.Since(e.at) < maxAge {
		return e.bytes, e.ok
	}
	n, ok := p.DiskUsage(ctx, boxID)
	if ctx.Err() == nil {
		m.sizes.mu.Lock()
		m.sizes.layers[boxID] = layerSize{at: time.Now(), bytes: n, ok: ok}
		m.sizes.mu.Unlock()
	}
	return n, ok
}

func (m *Manager) userSizes(ctx context.Context, userID string, refresh bool) boxSizes {
	l := m.sizes.lock(userID)
	l.Lock()
	defer l.Unlock()
	m.sizes.mu.Lock()
	e, ok := m.sizes.entries[userID]
	m.sizes.mu.Unlock()
	if ok && !refresh && time.Since(e.at) < sizeCacheTTL {
		return e
	}
	e = boxSizes{at: time.Now(), home: DirBytes(ctx, m.cfg.AgentHomeDir(userID)), projects: DirBytes(ctx, m.cfg.UserWorkspacesDir(userID))}
	if ctx.Err() != nil {
		// The client left mid-measure: don't show the next one no sizes.
		return e
	}
	m.sizes.mu.Lock()
	m.sizes.entries[userID] = e
	m.sizes.mu.Unlock()
	return e
}

// filesMissing reports a project dir that is gone (pruned, or removed by
// hand), so its files have to be restored before use.
func filesMissing(dir string) bool {
	_, err := os.Stat(dir)
	return errors.Is(err, fs.ErrNotExist)
}

// homeKeep are the home entries a prune leaves: agent logins, sessions and
// settings, git identity and SSH keys, CLI config and shell setup. Everything
// else (toolchains, package caches, global installs) is reinstallable.
var homeKeep = map[string]bool{
	"claude": true, ".claude": true, ".claude.json": true, ".agentrove": true, ".codex": true, ".gemini": true,
	".gitconfig": true, ".git-credentials": true, ".ssh": true, ".gnupg": true, ".netrc": true, ".config": true,
	".bashrc": true, ".bash_profile": true, ".profile": true, ".zshrc": true, ".bash_history": true,
	// The mount point of the projects dir.
	"projects": true,
}

// profilesDir holds each agent profile's dir in the box home; an
// Antigravity profile's dir has its own HOME ("home"), where that agent's
// toolchains and caches land.
const profilesDir = ".agentrove/profiles"

// browserProfileDir is the box browser's profile (agentrove-browser).
const browserProfileDir = ".agentrove/browser-profile"

// browserCaches are the Chromium profile dirs a prune clears: caches only,
// so cookies and logins stay. browserProfileCaches sit in each profile
// ("Default", "Profile 1"), the others in the profile root.
var (
	browserCaches        = map[string]bool{"ShaderCache": true, "GrShaderCache": true, "GraphiteDawnCache": true}
	browserProfileCaches = []string{"Cache", "Code Cache", "GPUCache", "DawnGraphiteCache", "DawnWebGPUCache"}
)

// pruneHome removes the home entries outside homeKeep and keep, then what
// can be rebuilt inside the kept ~/.agentrove: each profile's own HOME
// (pruned the same way) and the browser's caches. The box can plant
// symlinks anywhere in its home, so all of it goes through an os.Root.
func pruneHome(home string, keep []string) error {
	root, err := os.OpenRoot(home)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer root.Close()
	errs := []error{pruneDir(root, ".", keep)}
	profiles, err := fs.ReadDir(root.FS(), profilesDir)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		errs = append(errs, err)
	}
	for _, p := range profiles {
		if p.IsDir() {
			errs = append(errs, pruneDir(root, path.Join(profilesDir, p.Name(), "home"), nil))
		}
	}
	return errors.Join(append(errs, pruneBrowserCaches(root))...)
}

// pruneDir removes the entries of dir (under root) outside homeKeep and keep.
func pruneDir(root *os.Root, dir string, keep []string) error {
	entries, err := fs.ReadDir(root.FS(), dir)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var errs []error
	for _, e := range entries {
		if homeKeep[e.Name()] || slices.Contains(keep, e.Name()) {
			continue
		}
		if err := root.RemoveAll(path.Join(dir, e.Name())); err != nil {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

func pruneBrowserCaches(root *os.Root) error {
	entries, err := fs.ReadDir(root.FS(), browserProfileDir)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var errs []error
	for _, e := range entries {
		name := path.Join(browserProfileDir, e.Name())
		switch {
		case browserCaches[e.Name()]:
			errs = append(errs, root.RemoveAll(name))
		case e.IsDir():
			for _, c := range browserProfileCaches {
				errs = append(errs, root.RemoveAll(path.Join(name, c)))
			}
		}
	}
	return errors.Join(errs...)
}
