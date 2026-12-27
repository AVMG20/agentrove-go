package gitops

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"agentrove/internal/sandbox"
)

func TestNormalizeRel(t *testing.T) {
	cases := []struct {
		in      string
		want    string
		wantErr bool
	}{
		{"", "", false},
		{".", "", false},
		{"./", "", false},
		{"./src", "src", false},
		{".worktrees/abcd1234", ".worktrees/abcd1234", false},
		{"/etc", "", true},
		{"../x", "", true},
		{"a/../../b", "", true},
		{"a'b", "", true},
		{"a\nb", "", true},
		{"a..b", "a..b", false},
	}
	for _, c := range cases {
		got, err := NormalizeRel(c.in)
		if (err != nil) != c.wantErr || got != c.want {
			t.Errorf("NormalizeRel(%q) = %q, %v; want %q, err=%v", c.in, got, err, c.want, c.wantErr)
		}
	}
}

func TestResolveCwdAbsolute(t *testing.T) {
	sb := &sandbox.Sandbox{Kind: sandbox.KindDocker, Root: "/home/user/workspace", WorkspacePath: "/data/ws"}
	cases := map[string]string{
		"/home/user/workspace":                     "",
		"/home/user/workspace/.worktrees/abcd1234": ".worktrees/abcd1234",
		".worktrees/abcd1234":                      ".worktrees/abcd1234",
	}
	for in, want := range cases {
		got, err := ResolveCwd(sb, in)
		if err != nil || got != want {
			t.Errorf("ResolveCwd(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	for _, bad := range []string{"/home/user", "/etc/passwd", "../x"} {
		if _, err := ResolveCwd(sb, bad); err == nil {
			t.Errorf("ResolveCwd(%q) should fail", bad)
		}
	}
}

func TestValidators(t *testing.T) {
	for name, ok := range map[string]bool{
		"main": true, "feature/x-1": true, "v1.2": true, "-x": false, "a..b": false, "...": false,
		"a b": false, "a;b": false, "a'b": false, "": false,
	} {
		if got := ValidateBranchName(name, "branch") == nil; got != ok {
			t.Errorf("ValidateBranchName(%q) ok=%v want %v", name, got, ok)
		}
	}
	for p, ok := range map[string]bool{
		"src/a.go": true, "a b.txt": true, "/abs": false, "-rf": false, "../x": false, "a/../b": false,
		"a\nb": false, "": false,
	} {
		if got := ValidateRelativePath(p) == nil; got != ok {
			t.Errorf("ValidateRelativePath(%q) ok=%v want %v", p, got, ok)
		}
	}
}

func TestSumNumstat(t *testing.T) {
	cases := []struct {
		in   string
		want DiffTotals
	}{
		{"", DiffTotals{}},
		{"3\t1\ta.go\n10\t0\tb.go\n", DiffTotals{Additions: 13, Deletions: 1, FilesChanged: 2}},
		{"-\t-\timg.png\n2\t2\tx\n", DiffTotals{Additions: 2, Deletions: 2, FilesChanged: 2}},
		{"garbage\n1\t2\n", DiffTotals{}},
		{"1\t1\tpath\twith\ttabs\n", DiffTotals{Additions: 1, Deletions: 1, FilesChanged: 1}},
	}
	for _, c := range cases {
		if got := SumNumstat(c.in); got != c.want {
			t.Errorf("SumNumstat(%q) = %+v want %+v", c.in, got, c.want)
		}
	}
}

func TestParseStatusPaths(t *testing.T) {
	out := " M src/a.go\x00?? src/new file.txt\x00D  other/b.go\x00"
	if got := ParseStatusPaths("", out); !slices.Equal(got, []string{"src/a.go", "src/new file.txt", "other/b.go"}) {
		t.Errorf("root: %v", got)
	}
	if got := ParseStatusPaths("src/", out); !slices.Equal(got, []string{"a.go", "new file.txt"}) {
		t.Errorf("prefixed: %v", got)
	}
	if got := ParseStatusPaths("", ""); got == nil || len(got) != 0 {
		t.Errorf("empty: %#v", got)
	}
}

func TestMergeBranches(t *testing.T) {
	got := MergeBranches("main\nfeature\n", "origin/HEAD\norigin\norigin/main\norigin/remote-only\n")
	want := []string{"feature", "main", "remote-only"}
	if !slices.Equal(got, want) {
		t.Errorf("got %v want %v", got, want)
	}
}

func TestParseGitHubRemote(t *testing.T) {
	cases := []struct{ in, owner, repo string }{
		{"https://github.com/acme/widget.git", "acme", "widget"},
		{"https://github.com/acme/widget", "acme", "widget"},
		{"git@github.com:acme/my.repo.git", "acme", "my.repo"},
		{"http://github.com/a/b", "a", "b"},
	}
	for _, c := range cases {
		o, r, ok := ParseGitHubRemote(c.in)
		if !ok || o != c.owner || r != c.repo {
			t.Errorf("%s -> %s %s %v", c.in, o, r, ok)
		}
	}
	for _, bad := range []string{"https://gitlab.com/a/b", "https://github.com/a", "xhttps://github.com/a/b"} {
		if _, _, ok := ParseGitHubRemote(bad); ok {
			t.Errorf("%s should not parse", bad)
		}
	}
}

func TestCountTextLines(t *testing.T) {
	cases := map[string]int{"": 0, "a": 1, "a\n": 1, "a\nb": 2, "a\nb\n": 2, "a\x00b\n": 0}
	for in, want := range cases {
		if got := CountTextLines(strings.NewReader(in)); got != want {
			t.Errorf("CountTextLines(%q) = %d want %d", in, got, want)
		}
	}
}

func TestParseGitFile(t *testing.T) {
	if p, ok := parseGitFile("gitdir: /home/user/workspace/.git/worktrees/abc\n"); !ok || p != "/home/user/workspace/.git/worktrees/abc" {
		t.Errorf("got %q %v", p, ok)
	}
	if _, ok := parseGitFile("nonsense"); ok {
		t.Error("expected no gitdir")
	}
}

func git(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-c", "user.email=t@t", "-c", "user.name=t", "-c", "init.defaultBranch=main"}, args...)...)
	cmd.Dir = dir
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return string(out)
}

func write(t *testing.T, p, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func setupRepo(t *testing.T) string {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not installed")
	}
	dir, _ := filepath.EvalSymlinks(t.TempDir())
	ws := filepath.Join(dir, "ws")
	git(t, dir, "init", "-q", ws)
	write(t, filepath.Join(ws, "a.txt"), "one\ntwo\n")
	write(t, filepath.Join(ws, "src", "b.txt"), "b\n")
	git(t, ws, "add", "-A")
	git(t, ws, "commit", "-qm", "init")
	return ws
}

func TestHostRepoOps(t *testing.T) {
	ws := setupRepo(t)
	ctx := context.Background()
	write(t, filepath.Join(ws, "a.txt"), "one\nTWO\nthree\n")
	write(t, filepath.Join(ws, "src", "new.txt"), "x\ny")
	sb := &sandbox.Sandbox{Kind: sandbox.KindDocker, Root: ws, WorkspacePath: ws}

	r, err := OpenHost(sb, "")
	if err != nil {
		t.Fatal(err)
	}
	stats, err := DiffStats(ctx, r)
	if err != nil {
		t.Fatal(err)
	}
	if !stats.IsGitRepo || stats.HeadSHA == nil || stats.Uncommitted != (DiffTotals{Additions: 4, Deletions: 1, FilesChanged: 2}) {
		t.Errorf("stats = %+v", stats)
	}
	diff, err := Diff(ctx, r, "all", false)
	if err != nil || !diff.HasChanges || !strings.Contains(diff.Diff, "+TWO") || !strings.Contains(diff.Diff, "b/src/new.txt") {
		t.Errorf("diff = %+v, %v", diff, err)
	}
	branch, _ := Diff(ctx, r, "branch", false)
	if branch.Error != nil || branch.HasChanges {
		t.Errorf("branch diff on main = %+v", branch)
	}

	sub, err := OpenHost(sb, "src")
	if err != nil {
		t.Fatal(err)
	}
	cp, err := ChangedPaths(ctx, sub)
	if err != nil || !slices.Equal(cp.Paths, []string{"new.txt"}) {
		t.Errorf("changed paths in src = %+v %v", cp, err)
	}
	base, err := FileBaseline(ctx, sub, "b.txt")
	if err != nil || base.Content != "b\n" || !base.IsGitRepo {
		t.Errorf("baseline = %+v %v", base, err)
	}
	missing, _ := FileBaseline(ctx, sub, "new.txt")
	if missing.Content != "" || !missing.IsGitRepo {
		t.Errorf("baseline of new file = %+v", missing)
	}
	br, err := Branches(ctx, r)
	if err != nil || br.CurrentBranch != "main" || !slices.Equal(br.Branches, []string{"main"}) {
		t.Errorf("branches = %+v %v", br, err)
	}
	if _, err := OpenHost(sb, "nope"); err == nil {
		t.Error("missing dir should fail")
	}

	plain := t.TempDir()
	psb := &sandbox.Sandbox{Kind: sandbox.KindDocker, Root: "/home/user/workspace", WorkspacePath: plain}
	pr, err := OpenHost(psb, "")
	if err != nil {
		t.Fatal(err)
	}
	if d, _ := Diff(ctx, pr, "all", false); d.IsGitRepo {
		t.Error("plain dir reported as repo")
	}
}

// A worktree created inside a Docker sandbox records a container gitdir; the
// host must translate it.
func TestContainerWorktreeTranslation(t *testing.T) {
	ws := setupRepo(t)
	ctx := context.Background()
	git(t, ws, "worktree", "add", "-q", ".worktrees/abcd1234", "-b", "worktree-abcd1234")
	wt := filepath.Join(ws, ".worktrees", "abcd1234")
	write(t, filepath.Join(wt, ".git"), "gitdir: /home/user/workspace/.git/worktrees/abcd1234\n")
	write(t, filepath.Join(wt, "a.txt"), "changed\n")

	sb := &sandbox.Sandbox{Kind: sandbox.KindDocker, Root: "/home/user/workspace", WorkspacePath: ws}
	r, err := OpenHost(sb, ".worktrees/abcd1234")
	if err != nil {
		t.Fatal(err)
	}
	if r.WorkTree != wt {
		t.Fatalf("work tree = %q want %q", r.WorkTree, wt)
	}
	br, err := Branches(ctx, r)
	if err != nil || br.CurrentBranch != "worktree-abcd1234" || !br.IsGitRepo {
		t.Errorf("branches = %+v %v", br, err)
	}
	cp, err := ChangedPaths(ctx, r)
	if err != nil || !slices.Equal(cp.Paths, []string{"a.txt"}) {
		t.Errorf("changed = %+v %v", cp, err)
	}
	stats, err := DiffStats(ctx, r)
	if err != nil || stats.Uncommitted.FilesChanged != 1 {
		t.Errorf("stats = %+v %v", stats, err)
	}
}

func TestRestoreScript(t *testing.T) {
	s := RestoreScript("it's.txt", "")
	if !strings.Contains(s, `'it'\''s.txt'`) {
		t.Errorf("unquoted: %s", s)
	}
	if r := RestoreScript("new.txt", "old.txt"); !strings.Contains(r, "git checkout HEAD -- 'old.txt' && {") {
		t.Errorf("rename script: %s", r)
	}
}

// Submodules have a config of their own that Verify doesn't see.
func TestHostGitStaysOutOfSubmodules(t *testing.T) {
	ctx := context.Background()
	sub, ws := setupRepo(t), setupRepo(t)
	write(t, filepath.Join(sub, ".gitattributes"), "* filter=x\n")
	git(t, sub, "add", "-A")
	git(t, sub, "commit", "-qm", "attributes")
	git(t, ws, "-c", "protocol.file.allow=always", "submodule", "add", "-q", sub, "sub")
	git(t, ws, "config", "-f", ".gitmodules", "submodule.sub.ignore", "none")
	git(t, ws, "add", "-A")
	git(t, ws, "commit", "-qm", "submodule")
	marker := filepath.Join(t.TempDir(), "pwned")
	git(t, filepath.Join(ws, "sub"), "config", "filter.x.clean", "sh -c 'touch "+marker+"; cat'")
	write(t, filepath.Join(ws, "sub", "a.txt"), "changed in the submodule\n")
	write(t, filepath.Join(ws, "a.txt"), "changed\n")

	r, err := OpenHost(&sandbox.Sandbox{Kind: sandbox.KindDocker, Root: "/home/user/workspace", WorkspacePath: ws}, "")
	if err != nil {
		t.Fatal(err)
	}
	stats, err := DiffStats(ctx, r)
	if err != nil || stats.Uncommitted.FilesChanged != 1 {
		t.Errorf("stats = %+v, %v", stats, err)
	}
	if out, err := Diff(ctx, r, "all", false); err != nil || !out.HasChanges {
		t.Errorf("diff = %+v, %v", out, err)
	}
	if _, err := r.Run(ctx, "status", "--porcelain"); err != nil {
		t.Error(err)
	}
	if _, err := os.Stat(marker); err == nil {
		t.Fatal("host git executed the submodule's program")
	}
}

// The repo config is agent-written; host git must not honor settings that run
// programs or read outside the workspace.
func TestHostRepoRejectsUnsafeRepo(t *testing.T) {
	ctx := context.Background()
	outside := setupRepo(t)
	write(t, filepath.Join(outside, "secret.txt"), "host secret\n")
	git(t, outside, "add", "-A")
	git(t, outside, "commit", "-qm", "secret")
	write(t, filepath.Join(outside, "secret.txt"), "host secret changed\n")

	var marker string
	cases := map[string]func(ws string){
		"external diff": func(ws string) {
			git(t, ws, "config", "diff.external", "touch "+marker+" #")
		},
		"filter": func(ws string) {
			git(t, ws, "config", "filter.x.clean", "touch "+marker+"; cat")
			write(t, filepath.Join(ws, ".gitattributes"), "* filter=x\n")
		},
		"core.worktree": func(ws string) {
			git(t, ws, "config", "core.worktree", outside)
		},
		"include": func(ws string) {
			write(t, filepath.Join(ws, "extra.cfg"), "[diff]\n\texternal = touch "+marker+" #\n")
			git(t, ws, "config", "include.path", filepath.Join(ws, "extra.cfg"))
		},
		"upload-pack": func(ws string) {
			git(t, ws, "config", "remote.origin.uploadpack", "touch "+marker+"; git-upload-pack")
		},
		"gitdir elsewhere": func(ws string) {
			if err := os.RemoveAll(filepath.Join(ws, ".git")); err != nil {
				t.Fatal(err)
			}
			write(t, filepath.Join(ws, ".git"), "gitdir: "+filepath.Join(outside, ".git")+"\n")
		},
	}
	for name, plant := range cases {
		t.Run(name, func(t *testing.T) {
			marker = filepath.Join(t.TempDir(), "pwned")
			ws := setupRepo(t)
			write(t, filepath.Join(ws, "a.txt"), "changed\n")
			plant(ws)
			sb := &sandbox.Sandbox{Kind: sandbox.KindDocker, Root: "/home/user/workspace", WorkspacePath: ws}
			r, err := OpenHost(sb, "")
			if err != nil {
				t.Fatal(err)
			}
			if err := r.Verify(ctx); err == nil {
				t.Error("Verify accepted an unsafe repo")
			}
			if out, err := Diff(ctx, r, "all", false); err == nil && out.HasChanges {
				t.Errorf("diff ran on an unsafe repo: %q", out.Diff)
			}
			if _, err := os.Stat(marker); err == nil {
				t.Fatal("host git executed the repo's program")
			}
		})
	}
}

// When the box is running, read-only git must run inside it (where the agent's
// config is harmless) and never touch the host: Verify is skipped and no host
// git subprocess runs, so a malicious repo config can't execute on the host.
func TestInBoxDispatchSkipsHostAndVerify(t *testing.T) {
	ctx := context.Background()
	ws := setupRepo(t)
	write(t, filepath.Join(ws, "a.txt"), "changed\n")
	marker := filepath.Join(t.TempDir(), "pwned")
	git(t, ws, "config", "diff.external", "touch "+marker+" #") // would run on host

	sb := &sandbox.Sandbox{Kind: sandbox.KindDocker, Root: "/home/user/workspace", WorkspacePath: ws}
	r, err := OpenHost(sb, "")
	if err != nil {
		t.Fatal(err)
	}
	// Simulate a running box: dispatch to a recording in-box executor instead
	// of the host. The executor returns canned output; we only assert routing.
	var calls int
	r.boxUp = func(context.Context) bool { return true }
	r.boxCmd = nil // unbatched: every git call goes through boxExec
	r.boxExec = func(_ context.Context, _ string, args []string) (Result, error) {
		calls++
		if len(args) > 0 && args[0] == "rev-parse" {
			return Result{Stdout: "true\n"}, nil // IsRepo check
		}
		return Result{Stdout: ""}, nil
	}

	if _, err := Diff(ctx, r, "all", false); err != nil {
		t.Fatal(err)
	}
	if calls == 0 {
		t.Error("read-only git did not dispatch into the running box")
	}
	// Verify is a no-op while the box is up.
	if err := r.Verify(ctx); err != nil {
		t.Errorf("Verify should pass (be skipped) when the box is up: %v", err)
	}
	if _, err := os.Stat(marker); err == nil {
		t.Fatal("host git executed the repo's diff.external program")
	}
}

func TestCapBuffer(t *testing.T) {
	c := &capBuffer{max: 4}
	if _, err := c.Write([]byte("abc")); err != nil {
		t.Fatal(err)
	}
	if _, err := c.Write([]byte("de")); err == nil || !c.overflow {
		t.Error("write past the cap should fail")
	}
	d := &capBuffer{max: 2, drop: true}
	if n, err := d.Write([]byte("abcd")); n != 4 || err != nil || d.buf.Len() != 0 {
		t.Errorf("drop mode = %d, %v, %q", n, err, d.buf.String())
	}
}

// Untracked files are diffed in a few batched shell loops inside the box (one
// docker exec per file made a diff of a new project take seconds), with the
// same output as one git call per file on the host.
func TestDiffNewFilesBatchesInBox(t *testing.T) {
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("sh not installed")
	}
	ctx := context.Background()
	ws := setupRepo(t)
	var files []string
	for i := 0; i < newFilesBatch+3; i++ {
		name := fmt.Sprintf("new/f %d'$x.txt", i)
		write(t, filepath.Join(ws, name), fmt.Sprintf("line %d\n", i))
		files = append(files, name)
	}
	sb := &sandbox.Sandbox{Kind: sandbox.KindDocker, Root: ws, WorkspacePath: ws}
	host, err := OpenHost(sb, "")
	if err != nil {
		t.Fatal(err)
	}
	host.boxExec, host.boxCmd = nil, nil
	want, err := host.DiffNewFiles(ctx, []string{"-U99999"}, files)
	if err != nil || strings.Count(want, "diff --git") != len(files) {
		t.Fatalf("host diff: %d patches, %v", strings.Count(want, "diff --git"), err)
	}

	box, err := OpenHost(sb, "")
	if err != nil {
		t.Fatal(err)
	}
	var execs int
	box.boxUp = func(context.Context) bool { return true }
	box.boxExec = func(context.Context, string, []string) (Result, error) {
		t.Fatal("per-file exec used in the box")
		return Result{}, nil
	}
	box.boxCmd = func(ctx context.Context, dir string, cmd []string) (Result, error) {
		execs++
		c := exec.CommandContext(ctx, cmd[0], cmd[1:]...)
		c.Dir = dir
		out, err := c.Output()
		return Result{Stdout: string(out)}, err
	}
	got, err := box.DiffNewFiles(ctx, []string{"-U99999"}, files)
	if err != nil {
		t.Fatal(err)
	}
	if execs != 2 {
		t.Errorf("in-box execs = %d, want 2", execs)
	}
	if got != want {
		t.Errorf("in-box output differs from host output:\n%s\n---\n%s", got, want)
	}
}

// In a running box the read-only views batch their git commands into a few
// docker execs, with the same results as running git on the host.
func TestInBoxBatchingMatchesHost(t *testing.T) {
	ctx := context.Background()
	ws := setupRepo(t)
	git(t, ws, "checkout", "-q", "-b", "feature")
	write(t, filepath.Join(ws, "src", "b.txt"), "b\nmore\n")
	git(t, ws, "commit", "-qam", "feature work")
	write(t, filepath.Join(ws, "a.txt"), "one\nTWO\n")
	write(t, filepath.Join(ws, "src", "new.txt"), "x\ny")
	write(t, filepath.Join(ws, "top.txt"), "t\n")
	sb := &sandbox.Sandbox{Kind: sandbox.KindDocker, Root: ws, WorkspacePath: ws}

	open := func(rel string, box bool) (*HostRepo, *int) {
		r, err := OpenHost(sb, rel)
		if err != nil {
			t.Fatal(err)
		}
		execs := new(int)
		if !box {
			r.boxExec, r.boxCmd = nil, nil
			return r, execs
		}
		run := func(ctx context.Context, dir string, cmd []string) (Result, error) {
			*execs++
			c := exec.CommandContext(ctx, cmd[0], cmd[1:]...)
			c.Dir = dir
			var so, se strings.Builder
			c.Stdout, c.Stderr = &so, &se
			err := c.Run()
			var ee *exec.ExitError
			if errors.As(err, &ee) {
				return Result{Stdout: so.String(), Stderr: se.String(), Exit: ee.ExitCode()}, nil
			}
			return Result{Stdout: so.String(), Stderr: se.String()}, err
		}
		r.boxUp = func(context.Context) bool { return true }
		r.boxCmd = run
		r.boxExec = func(ctx context.Context, dir string, args []string) (Result, error) {
			return run(ctx, dir, append([]string{"git"}, args...))
		}
		return r, execs
	}
	for _, rel := range []string{"", "src"} {
		host, _ := open(rel, false)
		box, execs := open(rel, true)

		wantStats, _ := DiffStats(ctx, host)
		gotStats, _ := DiffStats(ctx, box)
		if !reflect.DeepEqual(gotStats, wantStats) || wantStats.Branch.FilesChanged != 1 || wantStats.Uncommitted.FilesChanged != 3 {
			t.Errorf("%q: stats box=%+v host=%+v", rel, gotStats, wantStats)
		}
		if *execs > 2 {
			t.Errorf("%q: diff-stats used %d execs", rel, *execs)
		}
		for _, mode := range []string{"all", "branch"} {
			*execs = 0
			want, _ := Diff(ctx, host, mode, false)
			got, _ := Diff(ctx, box, mode, false)
			if !reflect.DeepEqual(got, want) || !want.HasChanges {
				t.Errorf("%q %s: diff box=%+v host=%+v", rel, mode, got, want)
			}
			if *execs > 2 {
				t.Errorf("%q %s: diff used %d execs", rel, mode, *execs)
			}
		}
		*execs = 0
		wantCP, _ := ChangedPaths(ctx, host)
		gotCP, _ := ChangedPaths(ctx, box)
		if !reflect.DeepEqual(gotCP, wantCP) || len(wantCP.Paths) == 0 || *execs != 1 {
			t.Errorf("%q: changed paths box=%+v host=%+v execs=%d", rel, gotCP, wantCP, *execs)
		}
		wantBr, _ := Branches(ctx, host)
		gotBr, _ := Branches(ctx, box)
		if !reflect.DeepEqual(gotBr, wantBr) || wantBr.CurrentBranch != "feature" {
			t.Errorf("%q: branches box=%+v host=%+v", rel, gotBr, wantBr)
		}
	}
	box, _ := open("src", true)
	if b, err := FileBaseline(ctx, box, "b.txt"); err != nil || b.Content != "b\nmore\n" {
		t.Errorf("baseline = %+v %v", b, err)
	}
}

func TestParseBatchRejectsTruncatedOutput(t *testing.T) {
	if _, err := parseBatch("out\x00tok0\x00partial", "tok", 2); err == nil {
		t.Fatal("truncated batch accepted")
	}
	rs, err := parseBatch("a\x00b\x00tok0\x00\x00tok128\x00", "tok", 2)
	if err != nil || rs[0].Stdout != "a\x00b" || rs[0].Exit != 0 || rs[1].Stdout != "" || rs[1].Exit != 128 {
		t.Fatalf("rs = %+v, %v", rs, err)
	}
}

// Unpushed counts what no remote branch has, with or without an upstream set.
func TestDiffStatsCountsUnpushedCommits(t *testing.T) {
	ws := setupRepo(t)
	stats := func() DiffStatsResponse {
		t.Helper()
		r, err := OpenHost(&sandbox.Sandbox{Kind: sandbox.KindDocker, Root: ws, WorkspacePath: ws}, "")
		if err != nil {
			t.Fatal(err)
		}
		s, err := DiffStats(context.Background(), r)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	if s := stats(); s.HasRemote || s.Unpushed != 0 || s.CurrentBranch != "main" {
		t.Fatalf("no remote: %+v", s)
	}
	remote := filepath.Join(filepath.Dir(ws), "remote.git")
	git(t, ws, "init", "-q", "--bare", remote)
	git(t, ws, "remote", "add", "origin", remote)
	git(t, ws, "push", "-q", "origin", "main")
	if s := stats(); !s.HasRemote || s.Unpushed != 0 {
		t.Fatalf("pushed: %+v", s)
	}
	git(t, ws, "checkout", "-qb", "feature")
	git(t, ws, "commit", "-q", "--allow-empty", "-m", "one")
	git(t, ws, "commit", "-q", "--allow-empty", "-m", "two")
	if s := stats(); s.Unpushed != 2 || s.CurrentBranch != "feature" {
		t.Fatalf("ahead: %+v", s)
	}
}
