package sandbox

import (
	"archive/tar"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"agentrove/internal/config"

	"github.com/docker/docker/client"
)

// boxManager is a Manager on a fake Docker daemon with one running box; sized
// counts the requests that made it measure the container layer.
func boxManager(t *testing.T) (m *Manager, sized *atomic.Int32) {
	t.Helper()
	sized = &atomic.Int32{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/json") {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		size := ""
		if r.URL.Query().Get("size") == "1" {
			size = fmt.Sprintf(`,"SizeRw":%d`, 1000+sized.Add(1))
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"Id":"c1","State":{"Running":true}%s}`, size)
	}))
	t.Cleanup(srv.Close)
	cli, err := client.NewClientWithOpts(client.WithHost("tcp://" + srv.Listener.Addr().String()))
	if err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{StoragePath: t.TempDir(), SandboxIdleTTL: time.Hour}
	d := &DockerProvider{cfg: cfg, cli: cli}
	return &Manager{cfg: cfg, providers: map[string]Provider{KindDocker: d}, activity: map[string]time.Time{},
		leases: map[string]int{}, starting: map[string]*sync.Mutex{}, userEnv: map[string]map[string]string{}}, sized
}

func TestBoxPollDoesNotRemeasureTheLayer(t *testing.T) {
	m, sized := boxManager(t)
	ctx := context.Background()
	for range 5 {
		if info := m.Box(ctx, "u1", false); info.State != "running" || info.DiskBytes == nil || *info.DiskBytes != 1001 {
			t.Fatalf("box = %+v", info)
		}
	}
	if n := sized.Load(); n != 1 {
		t.Fatalf("measured the layer %d times for 5 polls", n)
	}
	// A stopped box had its /tmp emptied.
	if err := m.StopBox(ctx, "u1", false); err != nil {
		t.Fatal(err)
	}
	if info := m.Box(ctx, "u1", false); info.DiskBytes == nil || *info.DiskBytes == 1001 {
		t.Fatalf("disk = %v, want it measured again after a stop", info.DiskBytes)
	}
}

func TestBoxSizesCutShortAreNotCached(t *testing.T) {
	m, _ := boxManager(t)
	for _, dir := range []string{m.cfg.AgentHomeDir("u1"), m.cfg.UserWorkspacesDir("u1")} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	gone, cancel := context.WithCancel(context.Background())
	cancel()
	m.Box(gone, "u1", false)
	info := m.Box(context.Background(), "u1", false)
	if info.HomeBytes == nil || info.ProjectsBytes == nil || info.DiskBytes == nil {
		t.Fatalf("a poll the client abandoned hides the sizes from the next one: %+v", info)
	}
}

// Files in the box's /tmp are read through the daemon: regular files only.
func TestDockerOpenFile(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := &tar.Header{Name: "f", Mode: 0o644, Typeflag: tar.TypeReg, Size: 3}
		switch r.URL.Query().Get("path") {
		case "/tmp/shot.png":
		case "/tmp/link.png":
			h = &tar.Header{Name: "f", Typeflag: tar.TypeSymlink, Linkname: "/etc/passwd"}
		default:
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.Header().Set("X-Docker-Container-Path-Stat", base64.StdEncoding.EncodeToString([]byte(`{"name":"f"}`)))
		tw := tar.NewWriter(w)
		_ = tw.WriteHeader(h)
		if h.Size > 0 {
			_, _ = tw.Write([]byte("png"))
		}
		_ = tw.Close()
	}))
	defer srv.Close()
	cli, err := client.NewClientWithOpts(client.WithHost("tcp://" + srv.Listener.Addr().String()))
	if err != nil {
		t.Fatal(err)
	}
	d := &DockerProvider{cli: cli}
	f, err := d.OpenFile(context.Background(), "u1", "/tmp/shot.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if b, err := io.ReadAll(f); err != nil || string(b) != "png" {
		t.Fatalf("read %q, %v", b, err)
	}
	for _, p := range []string{"/tmp/link.png", "/tmp/gone.png"} {
		if _, err := d.OpenFile(context.Background(), "u1", p); !errors.Is(err, fs.ErrNotExist) {
			t.Fatalf("%s: %v", p, err)
		}
	}
}
