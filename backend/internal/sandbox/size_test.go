package sandbox

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestPruneHomeKeepsLoginsAndSettings(t *testing.T) {
	home := t.TempDir()
	for _, p := range []string{"claude/.credentials.json", ".gitconfig", ".ssh/id_ed25519", ".config/gh/hosts.yml",
		"custom-claude/x", ".cargo/bin/cargo", ".rustup/toolchains/x", "go/pkg/mod/x", ".cache/pip/x", ".npm/x", "notes.txt"} {
		path := filepath.Join(home, p)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := pruneHome(home, []string{"custom-claude"}); err != nil {
		t.Fatal(err)
	}
	entries, _ := os.ReadDir(home)
	var left []string
	for _, e := range entries {
		left = append(left, e.Name())
	}
	want := []string{".config", ".gitconfig", ".ssh", "claude", "custom-claude"}
	if !slices.Equal(left, want) {
		t.Fatalf("left %v, want %v", left, want)
	}
	if err := pruneHome(filepath.Join(home, "missing"), nil); err != nil {
		t.Fatalf("missing home: %v", err)
	}
}

func TestPruneHomeClearsProfileHomesAndBrowserCaches(t *testing.T) {
	home := t.TempDir()
	write := func(p string) {
		t.Helper()
		path := filepath.Join(home, p)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	agy := ".agentrove/profiles/p1/home"
	bp := ".agentrove/browser-profile"
	for _, p := range []string{agy + "/.gemini/oauth.json", agy + "/go/pkg/mod/x", agy + "/.cache/go-build/x",
		".agentrove/profiles/p2/codex/auth.json", bp + "/Local State", bp + "/ShaderCache/x",
		bp + "/Default/Cookies", bp + "/Default/Cache/x", bp + "/Default/Code Cache/js/x"} {
		write(p)
	}
	// A symlink the box planted must not lead the prune out of the home.
	outside := t.TempDir()
	if err := os.WriteFile(filepath.Join(outside, "keep"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(home, ".agentrove/profiles/p3")); err != nil {
		t.Fatal(err)
	}
	if err := pruneHome(home, nil); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{agy + "/.gemini/oauth.json", ".agentrove/profiles/p2/codex/auth.json",
		bp + "/Local State", bp + "/Default/Cookies"} {
		if _, err := os.Stat(filepath.Join(home, p)); err != nil {
			t.Errorf("%s should stay: %v", p, err)
		}
	}
	for _, p := range []string{agy + "/go", agy + "/.cache", bp + "/ShaderCache", bp + "/Default/Cache", bp + "/Default/Code Cache"} {
		if _, err := os.Lstat(filepath.Join(home, p)); err == nil {
			t.Errorf("%s should be pruned", p)
		}
	}
	if _, err := os.Stat(filepath.Join(outside, "keep")); err != nil {
		t.Fatalf("prune followed a symlink out of the home: %v", err)
	}
}

func TestFilesMissing(t *testing.T) {
	dir := t.TempDir()
	if !filesMissing(filepath.Join(dir, "gone")) {
		t.Fatal("a missing dir needs restoring")
	}
	if filesMissing(dir) {
		t.Fatal("an empty project is there")
	}
}
