// Package bloodbrowser keeps a server-managed copy of the newest Blood Browser
// release (https://github.com/context-dot-dev/blood-browser), the engine of
// the boxes' shared browser. The API downloads each release once (checked
// against the release's SHA256SUMS) into STORAGE_PATH/blood-browser, which
// every box mounts read-only; the browser launcher (sandbox/docker/
// agentrove-browser) runs it, or the image's Chromium when it doesn't start.
//
// Layout: versions/<version>/blood-browser, plus current -> versions/<version>.
// A running browser stays on its release until it next starts.
package bloodbrowser

import (
	"bufio"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"time"

	"agentrove/internal/config"
	"agentrove/internal/models"
)

const (
	// releasesURL is where the releases live: /latest redirects to the newest
	// release's page, /download/<tag>/<asset> serves its files.
	releasesURL = "https://github.com/context-dot-dev/blood-browser/releases"
	binaryName  = "blood-browser"
	interval    = time.Hour
	// maxBinary caps the unpacked binary's size (about 26MB now).
	maxBinary = 512 << 20
	// keep is how many versions stay on disk. A browser starts processes from
	// its own binary for as long as it runs, and releases can be hours apart.
	keep = 5
)

var tagRE = regexp.MustCompile(`^v([0-9]+\.[0-9]+\.[0-9]+)$`)

type Updater struct {
	dir     string // STORAGE_PATH/blood-browser
	enabled bool
	baseURL string
	client  *http.Client
	asset   string
}

func New(cfg *config.Config) *Updater {
	arch := map[string]string{"amd64": "x64"}[runtime.GOARCH]
	if arch == "" {
		arch = runtime.GOARCH
	}
	return &Updater{
		dir:     cfg.BloodBrowserDir(),
		enabled: cfg.BrowserEnabled && cfg.BrowserEngine == config.BrowserEngineBlood,
		baseURL: releasesURL,
		client:  &http.Client{Timeout: 15 * time.Minute},
		asset:   binaryName + "-linux-" + arch + ".gz",
	}
}

// Run checks for a new release every hour while boxes use Blood Browser.
func (u *Updater) Run(ctx context.Context) {
	if !u.enabled {
		return
	}
	for {
		if err := u.Check(ctx); err != nil && ctx.Err() == nil {
			slog.Warn("blood browser update", "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(interval):
		}
	}
}

// installed is the version current points to, if its binary is there.
func (u *Updater) installed() string {
	target, err := os.Readlink(filepath.Join(u.dir, "current"))
	if err != nil {
		return ""
	}
	v := filepath.Base(target)
	if _, err := os.Stat(filepath.Join(u.dir, "versions", v, binaryName)); err != nil {
		return ""
	}
	return v
}

// Check installs the latest release if it is newer than the installed one.
func (u *Updater) Check(ctx context.Context) error {
	version, err := u.latest(ctx)
	if err != nil {
		return err
	}
	cur := u.installed()
	if cur != "" && models.CompareVersions(version, cur) <= 0 {
		return nil
	}
	if err := u.install(ctx, version); err != nil {
		return fmt.Errorf("install %s: %w", version, err)
	}
	slog.Info("blood browser updated", "version", version, "previous", cur)
	u.prune(version)
	return nil
}

// latest reads the newest version off the redirect to its release page,
// which unlike GitHub's API has no hourly request limit to run into.
func (u *Updater) latest(ctx context.Context) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, u.baseURL+"/latest", nil)
	if err != nil {
		return "", err
	}
	client := *u.client
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	resp.Body.Close()
	m := tagRE.FindStringSubmatch(path.Base(resp.Header.Get("Location")))
	if m == nil {
		return "", fmt.Errorf("no latest release (%s)", resp.Status)
	}
	return m[1], nil
}

func (u *Updater) get(ctx context.Context, version, asset string) (io.ReadCloser, error) {
	url := u.baseURL + "/download/v" + version + "/" + asset
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	resp, err := u.client.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		return nil, fmt.Errorf("GET %s: %s", url, resp.Status)
	}
	return resp.Body, nil
}

// checksum is the SHA-256 the release lists for our asset.
func (u *Updater) checksum(ctx context.Context, version string) (string, error) {
	body, err := u.get(ctx, version, "SHA256SUMS")
	if err != nil {
		return "", err
	}
	defer body.Close()
	sc := bufio.NewScanner(io.LimitReader(body, 1<<20))
	for sc.Scan() {
		if f := strings.Fields(sc.Text()); len(f) == 2 && f[1] == u.asset {
			return f[0], nil
		}
	}
	return "", fmt.Errorf("SHA256SUMS lists no %s", u.asset)
}

func (u *Updater) install(ctx context.Context, version string) error {
	sum, err := u.checksum(ctx, version)
	if err != nil {
		return err
	}
	versions := filepath.Join(u.dir, "versions")
	if err := os.MkdirAll(versions, 0o755); err != nil {
		return err
	}
	tmp, err := os.MkdirTemp(versions, ".download-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	if err := u.download(ctx, version, filepath.Join(tmp, binaryName), sum); err != nil {
		return err
	}
	if err := os.Chmod(tmp, 0o755); err != nil {
		return err
	}
	dst := filepath.Join(versions, version)
	_ = os.RemoveAll(dst)
	if err := os.Rename(tmp, dst); err != nil {
		return err
	}
	// Repoint current atomically.
	link := filepath.Join(u.dir, ".current-new")
	_ = os.Remove(link)
	if err := os.Symlink(filepath.Join("versions", version), link); err != nil {
		return err
	}
	return os.Rename(link, filepath.Join(u.dir, "current"))
}

// download unpacks the release's binary to dst; checksum is of the packed file.
func (u *Updater) download(ctx context.Context, version, dst, checksum string) error {
	body, err := u.get(ctx, version, u.asset)
	if err != nil {
		return err
	}
	defer body.Close()
	h := sha256.New()
	packed := io.TeeReader(body, h)
	gz, err := gzip.NewReader(packed)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		return err
	}
	n, err := io.Copy(f, io.LimitReader(gz, maxBinary+1))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	if n > maxBinary {
		return errors.New("the binary is too large")
	}
	// gzip may leave the end of the file unread.
	if _, err := io.Copy(io.Discard, packed); err != nil {
		return err
	}
	if hex.EncodeToString(h.Sum(nil)) != checksum {
		return errors.New("checksum mismatch")
	}
	return nil
}

// prune keeps the newest versions (current among them) and drops the rest.
func (u *Updater) prune(current string) {
	versions := filepath.Join(u.dir, "versions")
	entries, err := os.ReadDir(versions)
	if err != nil {
		return
	}
	var vs []string
	for _, e := range entries {
		if e.IsDir() && tagRE.MatchString("v"+e.Name()) && e.Name() != current {
			vs = append(vs, e.Name())
		}
	}
	slices.SortFunc(vs, func(a, b string) int { return models.CompareVersions(b, a) })
	for i, v := range vs {
		if i >= keep-1 {
			_ = os.RemoveAll(filepath.Join(versions, v))
		}
	}
}
