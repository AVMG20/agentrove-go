package sandbox

import (
	"context"
	"errors"
	"time"
)

// BoxInfo is the user-facing state of their Docker box.
type BoxInfo struct {
	Available      bool   `json:"available"` // Docker is reachable
	State          string `json:"state"`     // running | stopped | none
	Busy           bool   `json:"busy"`      // an agent or terminal holds it awake
	IdleForSeconds int64  `json:"idle_for_seconds"`
	IdleTTLSeconds int64  `json:"idle_ttl_seconds"`
	DiskBytes      *int64 `json:"disk_bytes"`     // system: the container's own layer (apt packages)
	HomeBytes      *int64 `json:"home_bytes"`     // home: toolchains, caches, logins
	ProjectsBytes  *int64 `json:"projects_bytes"` // project files
	TotalBytes     *int64 `json:"total_bytes"`
}

var ErrBoxBusy = errors.New("Claude is working in the box: stop the running chats first")

func (m *Manager) docker() (*DockerProvider, bool) {
	p, ok := m.providers[KindDocker]
	if !ok {
		return nil, false
	}
	d, ok := p.(*DockerProvider)
	return d, ok
}

// Box describes the user's box; refresh re-measures its sizes instead of using the ones cached for a few minutes.
func (m *Manager) Box(ctx context.Context, userID string, refresh bool) BoxInfo {
	info := m.box(ctx, userID, refresh)
	if info.Available {
		sz := m.userSizes(ctx, userID, refresh)
		info.HomeBytes, info.ProjectsBytes = sz.home, sz.projects
		var total int64
		for _, p := range []*int64{info.DiskBytes, info.HomeBytes, info.ProjectsBytes} {
			if p != nil {
				total += *p
				info.TotalBytes = &total
			}
		}
	}
	return info
}

func (m *Manager) box(ctx context.Context, userID string, refresh bool) BoxInfo {
	info := BoxInfo{State: "none", IdleTTLSeconds: int64(m.cfg.SandboxIdleTTL / time.Second)}
	d, ok := m.docker()
	if !ok {
		return info
	}
	info.Available = true
	id := BoxID(userID)
	exists, running, err := d.State(ctx, id)
	if err != nil || !exists {
		return info
	}
	info.State = "stopped"
	if running {
		info.State = "running"
	}
	info.Busy = m.Working != nil && m.Working(id)
	m.mu.Lock()
	if last, ok := m.activity[id]; ok && running {
		info.IdleForSeconds = int64(time.Since(last) / time.Second)
	}
	m.mu.Unlock()
	if n, ok := m.layerBytes(ctx, d, userID, id, refresh); ok {
		info.DiskBytes = &n
	}
	return info
}

// StopBox stops the user's box now instead of waiting for the idle timeout.
// Idle agent processes and open terminals end with it.
// With reset it is removed too, so the next start gets a fresh system from
// the current image; home and projects are kept.
// StartBox starts the user's box now, so it is warm before the first chat.
func (m *Manager) StartBox(ctx context.Context, userID string) error {
	if _, ok := m.docker(); !ok {
		return errors.New("docker is not available")
	}
	s, err := m.ForUser(userID)
	if err != nil {
		return err
	}
	return m.ensureRunning(ctx, s)
}

func (m *Manager) StopBox(ctx context.Context, userID string, reset bool) error {
	return m.stopBox(ctx, userID, reset, nil)
}

// PruneBox frees the box's disk: it removes the container (system packages),
// the home except logins and settings (see homeKeep, plus keepHome), and
// then runs prune (deleting project files) before the box can start again.
func (m *Manager) PruneBox(ctx context.Context, userID string, keepHome []string, prune func() error) error {
	defer m.sizes.forget(userID)
	return m.stopBox(ctx, userID, true, func() error {
		err := pruneHome(m.cfg.AgentHomeDir(userID), keepHome)
		return errors.Join(err, prune())
	})
}

// stopBox stops (or with reset removes) the box; then runs under the box's
// start lock, so nothing wakes the box while it works.
func (m *Manager) stopBox(ctx context.Context, userID string, reset bool, then func() error) error {
	d, ok := m.docker()
	if !ok {
		return errors.New("docker is not available")
	}
	id := BoxID(userID)
	lock := m.lockFor(id)
	lock.Lock()
	defer lock.Unlock()
	if m.Working != nil && m.Working(id) {
		return ErrBoxBusy
	}
	if m.OnStop != nil {
		m.OnStop(id)
	}
	defer m.sizes.forgetLayer(id)
	if !reset {
		return d.Stop(ctx, id)
	}
	if err := d.Delete(ctx, id); err != nil {
		return err
	}
	if then != nil {
		return then()
	}
	return nil
}
