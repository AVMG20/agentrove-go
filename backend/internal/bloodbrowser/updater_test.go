package bloodbrowser

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func pack(version string) []byte {
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	_, _ = gz.Write([]byte("binary " + version))
	_ = gz.Close()
	return buf.Bytes()
}

// release serves *latest the way GitHub does; corrupt makes the binary not
// match SHA256SUMS.
func release(t *testing.T, latest *string, corrupt *bool) *Updater {
	t.Helper()
	const asset = "blood-browser-linux-x64.gz"
	mux := http.NewServeMux()
	mux.HandleFunc("/latest", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/tag/v"+*latest, http.StatusFound)
	})
	mux.HandleFunc("GET /download/{tag}/SHA256SUMS", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, "00  other.gz\n%x  %s\n", sha256.Sum256(pack(r.PathValue("tag"))), asset)
	})
	mux.HandleFunc("GET /download/{tag}/"+asset, func(w http.ResponseWriter, r *http.Request) {
		if *corrupt {
			_, _ = w.Write(pack("something else"))
			return
		}
		_, _ = w.Write(pack(r.PathValue("tag")))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return &Updater{dir: filepath.Join(t.TempDir(), "blood"), enabled: true, baseURL: srv.URL, client: srv.Client(), asset: asset}
}

func TestCheckInstallsNewerReleasesAndPrunes(t *testing.T) {
	latest, corrupt := "", false
	u := release(t, &latest, &corrupt)
	for i := range keep + 2 {
		latest = fmt.Sprintf("0.1.%d", 8+i)
		if err := u.Check(context.Background()); err != nil {
			t.Fatal(err)
		}
		b, err := os.ReadFile(filepath.Join(u.dir, "current", binaryName))
		if err != nil || string(b) != "binary v"+latest || u.installed() != latest {
			t.Fatalf("after %s: %q, installed %q, %v", latest, b, u.installed(), err)
		}
	}
	if entries, _ := os.ReadDir(filepath.Join(u.dir, "versions")); len(entries) != keep {
		t.Fatalf("%d versions kept, want %d", len(entries), keep)
	}
	newest := latest
	latest = "0.1.2"
	if err := u.Check(context.Background()); err != nil || u.installed() != newest {
		t.Fatalf("older release: installed %q, %v", u.installed(), err)
	}
}

func TestCheckRejectsChecksumMismatch(t *testing.T) {
	latest, corrupt := "0.1.8", true
	u := release(t, &latest, &corrupt)
	if err := u.Check(context.Background()); err == nil || u.installed() != "" {
		t.Fatalf("installed %q, err %v", u.installed(), err)
	}
	if entries, _ := os.ReadDir(filepath.Join(u.dir, "versions")); len(entries) != 0 {
		t.Fatalf("leftovers: %v", entries)
	}
}
