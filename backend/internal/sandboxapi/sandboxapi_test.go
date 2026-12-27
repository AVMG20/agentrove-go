package sandboxapi

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"testing"
	"time"

	"agentrove/internal/httpx"
	"agentrove/internal/sandbox"
)

func TestSearchStaysInsideWorkspace(t *testing.T) {
	if _, err := exec.LookPath("rg"); err != nil {
		t.Skip("ripgrep not installed")
	}
	if runtime.GOOS != "linux" {
		t.Skip("host search enters the directory through /proc")
	}
	parent, _ := filepath.EvalSymlinks(t.TempDir())
	ws := filepath.Join(parent, "proj")
	if err := os.MkdirAll(filepath.Join(ws, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "sub", "a.txt"), []byte("hello NEEDLE\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	outside, _ := filepath.EvalSymlinks(t.TempDir())
	if err := os.WriteFile(filepath.Join(outside, "pw"), []byte("secret NEEDLE\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	// A symlinked file inside the searched dir must not be followed.
	if err := os.Symlink(filepath.Join(outside, "pw"), filepath.Join(ws, "sub", "leak.txt")); err != nil {
		t.Fatal(err)
	}
	sb := &sandbox.Sandbox{Kind: sandbox.KindDocker, Root: "/home/user/projects/proj", WorkspacePath: ws}

	res, err := search(context.Background(), sb, "sub", searchOptions{Query: "NEEDLE"})
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range res.Results {
		if strings.Contains(r.Path, "leak") {
			t.Errorf("search followed a symlink out of the workspace: %s", r.Path)
		}
	}
	if len(res.Results) != 1 || !strings.HasSuffix(res.Results[0].Path, "a.txt") {
		t.Errorf("results = %+v (want only sub/a.txt)", res.Results)
	}

	// Searching a subdir that is itself a symlink out of the workspace fails.
	if err := os.RemoveAll(filepath.Join(ws, "sub")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(ws, "sub")); err != nil {
		t.Fatal(err)
	}
	if _, err := search(context.Background(), sb, "sub", searchOptions{Query: "NEEDLE"}); err == nil {
		t.Error("search into a symlinked-out subdir must fail")
	}
}

func TestParseLsFiles(t *testing.T) {
	got := ParseLsFiles("a.txt\x00src/lib/x.go\x00src/img.PNG\x00")
	want := []string{"a.txt:file", "src:directory", "src/lib:directory", "src/lib/x.go:file", "src/img.PNG:file"}
	if len(got) != len(want) {
		t.Fatalf("got %+v", got)
	}
	for i, g := range got {
		if g.Path+":"+g.Type != want[i] {
			t.Errorf("%d: %s:%s want %s", i, g.Path, g.Type, want[i])
		}
	}
	if got[4].IsBinary == nil || !*got[4].IsBinary || *got[0].IsBinary || got[1].IsBinary != nil {
		t.Errorf("binary flags wrong: %+v", got)
	}
}

func TestEncodeContent(t *testing.T) {
	if c, bin, lossy := EncodeContent("a.png", []byte{0, 1}); !bin || lossy || c != base64.StdEncoding.EncodeToString([]byte{0, 1}) {
		t.Errorf("png: %q %v %v", c, bin, lossy)
	}
	if c, bin, lossy := EncodeContent("a.txt", []byte("hé\xff")); bin || !lossy || c != "hé\uFFFD" {
		t.Errorf("txt: %q %v %v", c, bin, lossy)
	}
	// SVG is text: it must open as editable source, not base64.
	if c, bin, lossy := EncodeContent("icon.svg", []byte("<svg/>")); bin || lossy || c != "<svg/>" {
		t.Errorf("svg: %q %v %v", c, bin, lossy)
	}
}

// Nested repos come out of ls-files as "dir/" and submodules as gitlinks;
// both are directories, never nameless files.
func TestParseLsFilesNestedRepos(t *testing.T) {
	out := "nested/\x00u.txt\x00" +
		"100644 78981922613b2afb6025042ff6bd878ac1994e85 0\ta.txt\x00" +
		"160000 cd8baa9c7a28c6aa5e02e57666833aa88ebbd34e 0\tlib/sub\x00" +
		"100644 78981922613b2afb6025042ff6bd878ac1994e85 1\tc.txt\x00" +
		"100644 78981922613b2afb6025042ff6bd878ac1994e85 2\tc.txt\x00"
	var got []string
	for _, it := range ParseLsFiles(out) {
		got = append(got, it.Path+":"+it.Type)
	}
	want := "[nested:directory u.txt:file a.txt:file lib:directory lib/sub:directory c.txt:file]"
	if fmt.Sprint(got) != want {
		t.Fatalf("got %v, want %s", got, want)
	}
}

func TestSaveFileVersionCheck(t *testing.T) {
	ws := t.TempDir()
	sb := &sandbox.Sandbox{Kind: sandbox.KindDocker, Root: "/home/user/workspace", WorkspacePath: ws}
	if err := os.WriteFile(filepath.Join(ws, "a.txt"), []byte("v1"), 0o644); err != nil {
		t.Fatal(err)
	}
	fc, err := readFile(sb, "a.txt")
	if err != nil {
		t.Fatal(err)
	}
	// The agent edits the file after the editor loaded it.
	if err := os.WriteFile(filepath.Join(ws, "a.txt"), []byte("agent"), 0o644); err != nil {
		t.Fatal(err)
	}
	var he *httpx.Error
	if _, err := saveFile(sb, "a.txt", "mine", fc.Version); !errors.As(err, &he) || he.Status != 409 {
		t.Fatalf("stale save = %v, want 409", err)
	}
	if b, _ := os.ReadFile(filepath.Join(ws, "a.txt")); string(b) != "agent" {
		t.Fatalf("stale save overwrote the file: %q", b)
	}
	fc, _ = readFile(sb, "a.txt")
	v, err := saveFile(sb, "a.txt", "mine", fc.Version)
	if err != nil {
		t.Fatal(err)
	}
	if fc, _ = readFile(sb, "a.txt"); fc.Content != "mine" || fc.Version != v {
		t.Fatalf("after save = %+v, version %s", fc, v)
	}
	// No base version: an explicit overwrite.
	if _, err := saveFile(sb, "a.txt", "forced", ""); err != nil {
		t.Fatal(err)
	}
}

func TestSaveFileKeepsBOM(t *testing.T) {
	ws := t.TempDir()
	sb := &sandbox.Sandbox{Kind: sandbox.KindDocker, Root: "/home/user/workspace", WorkspacePath: ws}
	p := filepath.Join(ws, "w.txt")
	if err := os.WriteFile(p, []byte("\xEF\xBB\xBFold"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := saveFile(sb, "w.txt", "new", ""); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(p); string(b) != "\xEF\xBB\xBFnew" {
		t.Fatalf("saved %q, want the BOM kept", b)
	}
	if _, err := saveFile(sb, "w.txt", "\uFEFFnew", ""); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(p); string(b) != "\xEF\xBB\xBFnew" {
		t.Fatalf("saved %q, want a single BOM", b)
	}
}

func TestPrepareMatchLine(t *testing.T) {
	cases := []struct {
		line       string
		bs, be     int
		text       string
		start, end int
	}{
		{"hello world\n", 6, 11, "hello world", 6, 11},
		{"    indented foo\n", 13, 16, "indented foo", 9, 12},
		{"héllo wörld", 7, 13, "héllo wörld", 6, 11}, // byte -> code point offsets
	}
	for _, c := range cases {
		text, s, e := PrepareMatchLine(c.line, c.bs, c.be)
		if text != c.text || s != c.start || e != c.end {
			t.Errorf("PrepareMatchLine(%q,%d,%d) = %q,%d,%d", c.line, c.bs, c.be, text, s, e)
		}
	}
	long := strings.Repeat("a", 1000) + "NEEDLE" + strings.Repeat("b", 1000)
	text, s, e := PrepareMatchLine(long, 1000, 1006)
	if !strings.HasPrefix(text, "…") || !strings.HasSuffix(text, "…") || []rune(text)[s] != 'N' || string([]rune(text)[s:e]) != "NEEDLE" {
		t.Errorf("windowed: start=%d end=%d", s, e)
	}
}

func TestRgMatches(t *testing.T) {
	ev := func(path string, line int, text string, s, e int) string {
		b, _ := json.Marshal(map[string]any{"type": "match", "data": map[string]any{
			"path": map[string]any{"text": path}, "lines": map[string]any{"text": text},
			"line_number": line, "submatches": []any{map[string]any{"start": s, "end": e}},
		}})
		return string(b)
	}
	out := strings.Join([]string{
		`{"type":"begin","data":{}}`,
		ev("./src/a.go", 3, "foo bar\n", 0, 3),
		ev("./src/a.go", 9, "x foo\n", 2, 5),
		ev("b.go", 1, "foo\n", 0, 3),
		`not json`,
	}, "\n")
	parse := func(maxTotal, maxPerFile int, prefix string) SearchResponse {
		c := newRgMatches(maxTotal, prefix)
		for _, line := range strings.Split(out, "\n") {
			c.add([]byte(line))
		}
		return c.response(maxPerFile)
	}
	res := parse(2000, 100, ".worktrees/abc/")
	if len(res.Results) != 2 || res.Results[0].Path != ".worktrees/abc/src/a.go" || len(res.Results[0].Matches) != 2 || res.Truncated {
		t.Fatalf("got %+v", res)
	}
	if res.Results[0].Matches[1].MatchStart != 2 || res.Results[0].Matches[1].LineNumber != 9 {
		t.Errorf("match = %+v", res.Results[0].Matches[1])
	}
	if r := parse(1, 100, ""); !r.Truncated || len(r.Results) != 1 {
		t.Errorf("total cap: %+v", r)
	}
	if r := parse(2000, 2, ""); !r.Truncated {
		t.Errorf("per-file cap should flag truncation")
	}
}

// A word that matches everywhere must not run (and buffer) the whole search.
func TestSearchStopsOnceFull(t *testing.T) {
	cmd := exec.Command("sh", "-c", `while :; do echo '{"type":"match","data":{"path":{"text":"./a"},"lines":{"text":"x"},"line_number":1,"submatches":[{"start":0,"end":1}]}}'; done`)
	c := newRgMatches(50, "")
	done := make(chan error, 1)
	go func() { done <- runRg(cmd, func() { _ = cmd.Process.Kill() }, c) }()
	select {
	case err := <-done:
		if r := c.response(100); err != nil || !r.Truncated || len(r.Results[0].Matches) != 50 {
			t.Fatalf("err %v, %+v", err, r)
		}
	case <-time.After(10 * time.Second):
		_ = cmd.Process.Kill()
		t.Fatal("search did not stop")
	}
}

func TestSplitUTF8(t *testing.T) {
	euro := []byte("€") // 3 bytes
	cases := []struct {
		in   []byte
		text string
		rest int
	}{
		{[]byte("abc"), "abc", 0},
		{append([]byte("a"), euro[:2]...), "a", 2},
		{append([]byte("a"), euro...), "a€", 0},
		{[]byte{'a', 0xff, 'b'}, "a\uFFFDb", 0},
		{euro[:1], "", 1},
	}
	for _, c := range cases {
		text, rest := SplitUTF8(c.in)
		if text != c.text || len(rest) != c.rest {
			t.Errorf("SplitUTF8(%v) = %q, %v", c.in, text, rest)
		}
	}
}

func TestParseDimension(t *testing.T) {
	cases := []struct {
		raw  string
		want int
	}{
		{"", 24}, {"40", 40}, {"0", 1}, {"9999", 500}, {"40.5", 24}, {`"40"`, 24}, {"true", 24}, {"null", 24},
	}
	for _, c := range cases {
		if got := ParseDimension(json.RawMessage(c.raw), 24, 1, 500); got != c.want {
			t.Errorf("ParseDimension(%s) = %d want %d", c.raw, got, c.want)
		}
	}
}

func TestTmux(t *testing.T) {
	if n := TmuxSessionName("ab-cd", "terminal-1", ".worktrees/abcd1234"); n != "agentrove_ab_cd_terminal_1__worktrees_abcd1234" {
		t.Errorf("name = %s", n)
	}
	if n := TmuxSessionName("x", "terminal-1", ""); n != "agentrove_x_terminal_1" {
		t.Errorf("name = %s", n)
	}
	cmd := BuildTmuxCommand("s1", "/bin/zsh", map[string]string{"HOME": "/h"}, []string{"GITHUB_TOKEN"})
	for _, want := range []string{"new -A -e 'HOME=/h' -s 's1'", "update-environment 'DISPLAY KRB5CCNAME SSH_ASKPASS SSH_AUTH_SOCK SSH_AGENT_PID SSH_CONNECTION WINDOWID XAUTHORITY GITHUB_TOKEN'", "|| exec '/bin/zsh'"} {
		if !strings.Contains(cmd, want) {
			t.Errorf("command missing %q:\n%s", want, cmd)
		}
	}
}

func TestHostFileOps(t *testing.T) {
	ws, _ := filepath.EvalSymlinks(t.TempDir())
	outside := t.TempDir()
	if err := os.WriteFile(filepath.Join(outside, "secret"), []byte("s"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(ws, "link")); err != nil {
		t.Fatal(err)
	}
	sb := &sandbox.Sandbox{Kind: sandbox.KindDocker, Root: ws, WorkspacePath: ws}

	if err := writeFile(sb, "dir/sub/a.txt", []byte("hi")); err != nil {
		t.Fatal(err)
	}
	fc, err := readFile(sb, "dir/sub/a.txt")
	if err != nil || fc.Content != "hi" || fc.IsBinary {
		t.Errorf("read back = %+v %v", fc, err)
	}
	if _, err := readFile(sb, "link/secret"); err == nil {
		t.Error("read through escaping symlink must fail")
	}
	if err := writeFile(sb, "link/evil", []byte("x")); err == nil {
		t.Error("write through escaping symlink must fail")
	}
	if _, err := readFile(sb, "dir"); err == nil {
		t.Error("reading a directory must fail")
	}
}

// The box mounts the parent of the project dir and the agent is root there, so
// it can replace the project dir with a symlink pointing at other host files.
// Host file ops must anchor at the (non-swappable) parent, not the project dir.
func TestHostFileOpsProjectDirSwap(t *testing.T) {
	parent, _ := filepath.EvalSymlinks(t.TempDir())
	ws := filepath.Join(parent, "proj")
	if err := os.Mkdir(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	outside, _ := filepath.EvalSymlinks(t.TempDir())
	if err := os.WriteFile(filepath.Join(outside, "secret"), []byte("TOPSECRET"), 0o644); err != nil {
		t.Fatal(err)
	}
	sb := &sandbox.Sandbox{Kind: sandbox.KindDocker, Root: "/home/user/projects/proj", WorkspacePath: ws}
	// The agent swaps the project dir for a symlink to an outside host dir.
	if err := os.Remove(ws); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, ws); err != nil {
		t.Fatal(err)
	}
	if _, err := readFile(sb, "secret"); err == nil {
		t.Error("read through swapped project-dir symlink must fail")
	}
	if err := writeFile(sb, "planted", []byte("x")); err == nil {
		t.Error("write through swapped project-dir symlink must fail")
	}
	if _, err := os.Stat(filepath.Join(outside, "planted")); err == nil {
		t.Error("write escaped into the outside dir")
	}
}

// The agent controls file sizes; opening a huge file must not load it.
func TestReadFileSizeCap(t *testing.T) {
	ws := t.TempDir()
	sb := &sandbox.Sandbox{Kind: sandbox.KindDocker, Root: "/home/user/workspace", WorkspacePath: ws}
	big := filepath.Join(ws, "big.txt")
	f, err := os.Create(big)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.Truncate(maxReadBytes + 1); err != nil {
		t.Fatal(err)
	}
	f.Close()
	if _, err := readFile(sb, "big.txt"); !errors.Is(err, errTooLarge) {
		t.Errorf("oversized file: %v", err)
	}
	if err := os.WriteFile(filepath.Join(ws, "ok.txt"), []byte("hi"), 0o644); err != nil {
		t.Fatal(err)
	}
	if fc, err := readFile(sb, "ok.txt"); err != nil || fc.Content != "hi" {
		t.Errorf("small file = %+v, %v", fc, err)
	}
}

func TestListFilesNestedRepoAndSubmodule(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not installed")
	}
	ws, _ := filepath.EvalSymlinks(t.TempDir())
	run := func(dir string, args ...string) {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-c", "user.email=t@t", "-c", "user.name=t"}, args...)...)
		cmd.Dir = dir
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	for _, f := range []string{"a.txt", "sub/x", "nested/y"} {
		if err := os.MkdirAll(filepath.Dir(filepath.Join(ws, f)), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(ws, f), []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	run(filepath.Join(ws, "sub"), "init", "-q")
	run(filepath.Join(ws, "sub"), "add", "x")
	run(filepath.Join(ws, "sub"), "commit", "-qm", "x")
	run(filepath.Join(ws, "nested"), "init", "-q")
	run(ws, "init", "-q")
	run(ws, "add", "a.txt", "sub") // sub becomes a gitlink
	sb := &sandbox.Sandbox{Kind: sandbox.KindDocker, Root: ws, WorkspacePath: ws}
	items, err := listFiles(context.Background(), sb, "")
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for _, it := range items {
		got[it.Path] = it.Type
	}
	if len(got) != 3 || got["a.txt"] != "file" || got["sub"] != "directory" || got["nested"] != "directory" {
		t.Fatalf("listing = %+v", items)
	}
}

// Opening a named pipe waits for a writer, forever: a project holding one
// (outside git, which skips them) must still download.
func TestZipSkipsNamedPipes(t *testing.T) {
	parent, _ := filepath.EvalSymlinks(t.TempDir())
	ws := filepath.Join(parent, "proj")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "a.txt"), []byte("hello"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := syscall.Mkfifo(filepath.Join(ws, "pipe"), 0o644); err != nil {
		t.Skip("no named pipes here:", err)
	}
	sb := &sandbox.Sandbox{Kind: sandbox.KindDocker, Root: "/home/user/projects/proj", WorkspacePath: ws}
	var buf bytes.Buffer
	done := make(chan error, 1)
	go func() { done <- writeZip(context.Background(), sb, &buf) }()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("download hangs on a named pipe")
	}
	zr, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		t.Fatal(err)
	}
	if len(zr.File) != 1 || zr.File[0].Name != "a.txt" {
		t.Fatalf("files = %v", zr.File)
	}
}
