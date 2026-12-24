package sandboxapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"agentrove/internal/agentstream"
	"agentrove/internal/httpx"
	"agentrove/internal/sandbox"
)

const (
	searchMaxFileMatches  = 100
	searchMaxTotalMatches = 2000
	searchMaxLineLength   = 500
	searchContextBefore   = 40
	searchMaxErrorLength  = 300
)

type SearchMatch struct {
	LineNumber int    `json:"line_number"`
	LineText   string `json:"line_text"`
	MatchStart int    `json:"match_start"`
	MatchEnd   int    `json:"match_end"`
}

type SearchFileResult struct {
	Path    string        `json:"path"`
	Matches []SearchMatch `json:"matches"`
}

type SearchResponse struct {
	Results   []SearchFileResult `json:"results"`
	Truncated bool               `json:"truncated"`
}

type searchOptions struct {
	Query         string
	CaseSensitive bool
	Regex         bool
	WholeWord     bool
	Include       string
	Exclude       string
}

func rgArgs(o searchOptions) []string {
	args := []string{"--json", "-n", "--max-count=" + strconv.Itoa(searchMaxFileMatches), "--max-columns=500"}
	if !o.Regex {
		args = append(args, "-F")
	}
	if !o.CaseSensitive {
		args = append(args, "-i")
	}
	if o.WholeWord {
		args = append(args, "-w")
	}
	if o.Include != "" {
		args = append(args, "-g", o.Include)
	}
	if o.Exclude != "" {
		args = append(args, "-g", "!"+o.Exclude)
	}
	return append(args, "--", o.Query, ".")
}

// search runs ripgrep in the workspace dir rel: on the host when rg is
// installed there (works with the sandbox stopped), else inside the sandbox.
func search(ctx context.Context, sb *sandbox.Sandbox, rel string, o searchOptions) (SearchResponse, error) {
	args := rgArgs(o)
	prefix := ""
	if rel != "" {
		prefix = rel + "/"
	}
	found := newRgMatches(searchMaxTotalMatches, prefix)
	var stdout, stderr string
	var exit int
	if rg, err := exec.LookPath("rg"); err == nil {
		cctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
		defer cancel()
		// Pin the search dir via os.Root (symlink-safe, swap-immune) and hand
		// rg the directory's fd. The child chdirs into /proc/self/fd/3 *after*
		// exec, so the kernel never resolves an agent-swappable path string, and
		// rg (no --follow) won't descend into symlinks under it. Passing the
		// dir as a path argument instead would let rg follow a swapped symlink
		// and read outside the workspace.
		dirFile, err := openSearchDir(sb, rel)
		if err != nil {
			return SearchResponse{}, httpx.BadRequest(err.Error())
		}
		defer dirFile.Close()
		script := `cd /proc/self/fd/3 || exit 125; exec "$@"`
		cmd := exec.CommandContext(cctx, "sh", append([]string{"-c", script, "rg", rg}, args...)...)
		cmd.ExtraFiles = []*os.File{dirFile} // becomes fd 3 in the child
		var se bytes.Buffer
		cmd.Stderr = &se
		err = runRg(cmd, cancel, found)
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			exit = exitErr.ExitCode()
		} else if err != nil {
			return SearchResponse{}, httpx.BadRequest("Search failed: " + err.Error())
		}
		if exit == 125 {
			return SearchResponse{}, httpx.BadRequest("Search failed: could not enter the search directory")
		}
		stderr = se.String()
	} else {
		res, err := sb.Exec(ctx, sandbox.ExecRequest{Cmd: append([]string{"rg"}, args...), Cwd: sb.Resolve(rel), Timeout: 2 * time.Minute})
		if err != nil {
			return SearchResponse{}, httpx.BadRequest("Search failed: " + err.Error())
		}
		stdout, stderr, exit = res.Stdout, res.Stderr, res.ExitCode
	}
	// rg exits 1 when nothing matched.
	if exit != 0 && exit != 1 {
		msg := strings.TrimSpace(stderr)
		if msg == "" {
			msg = strings.TrimSpace(stdout)
		}
		if msg == "" {
			msg = "unknown error"
		}
		if r := []rune(msg); len(r) > searchMaxErrorLength {
			msg = string(r[:searchMaxErrorLength]) + "…"
		}
		return SearchResponse{}, httpx.BadRequest("Search failed: " + msg)
	}
	for _, line := range strings.Split(stdout, "\n") {
		found.add([]byte(line))
	}
	return found.response(searchMaxFileMatches), nil
}

// runRg feeds rg's output to found as it comes and stops rg once found is
// full: a common word in a large project matches hundreds of MB of lines, of
// which only the first few are shown.
func runRg(cmd *exec.Cmd, stop func(), found *rgMatches) error {
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	agentstream.ReadLines(out, func(line []byte) {
		if !found.add(line) {
			stop()
		}
	})
	if err := cmd.Wait(); err != nil && !found.truncated {
		return err
	}
	return nil
}

type rgEvent struct {
	Type string `json:"type"`
	Data struct {
		Path struct {
			Text string `json:"text"`
		} `json:"path"`
		Lines struct {
			Text string `json:"text"`
		} `json:"lines"`
		LineNumber *int `json:"line_number"`
		Submatches []struct {
			Start int `json:"start"`
			End   int `json:"end"`
		} `json:"submatches"`
	} `json:"data"`
}

// rgMatches collects rg's --json output: the first submatch of every match
// line, grouped by file (paths re-based onto prefix), at most max matches.
type rgMatches struct {
	max       int
	prefix    string
	total     int
	truncated bool
	results   []SearchFileResult
	index     map[string]int
}

func newRgMatches(max int, prefix string) *rgMatches {
	return &rgMatches{max: max, prefix: prefix, results: []SearchFileResult{}, index: map[string]int{}}
}

// add takes one output line; false means there is no room for more.
func (c *rgMatches) add(line []byte) bool {
	if c.truncated {
		return false
	}
	var ev rgEvent
	if len(line) == 0 || json.Unmarshal(line, &ev) != nil || ev.Type != "match" {
		return true
	}
	d := ev.Data
	if d.Path.Text == "" || d.LineNumber == nil || len(d.Submatches) == 0 {
		return true
	}
	if c.total >= c.max {
		c.truncated = true
		return false
	}
	text, start, end := PrepareMatchLine(d.Lines.Text, d.Submatches[0].Start, d.Submatches[0].End)
	m := SearchMatch{LineNumber: *d.LineNumber, LineText: text, MatchStart: start, MatchEnd: end}
	full := c.prefix + strings.TrimPrefix(d.Path.Text, "./")
	if i, ok := c.index[full]; ok {
		c.results[i].Matches = append(c.results[i].Matches, m)
	} else {
		c.index[full] = len(c.results)
		c.results = append(c.results, SearchFileResult{Path: full, Matches: []SearchMatch{m}})
	}
	c.total++
	return true
}

func (c *rgMatches) response(maxPerFile int) SearchResponse {
	truncated := c.truncated
	// rg's --max-count doesn't flag clipped files; treat exactly N as clipped.
	for _, r := range c.results {
		truncated = truncated || len(r.Matches) >= maxPerFile
	}
	return SearchResponse{Results: c.results, Truncated: truncated}
}

// PrepareMatchLine converts rg's UTF-8 byte offsets to code-point offsets,
// strips leading whitespace and windows very long lines around the match.
func PrepareMatchLine(lineText string, byteStart, byteEnd int) (string, int, int) {
	raw := []byte(lineText)
	bs := clamp(byteStart, 0, len(raw))
	be := clamp(byteEnd, 0, len(raw))
	if be < bs {
		be = bs
	}
	charStart := utf8.RuneCount(raw[:bs])
	charEnd := charStart + utf8.RuneCount(raw[bs:be])

	line := []rune(strings.TrimRight(lineText, "\n\r"))
	charEnd = min(charEnd, len(line))
	charStart = min(charStart, len(line))

	leading := 0
	for leading < len(line) && unicode.IsSpace(line[leading]) {
		leading++
	}
	if leading > 0 {
		line = line[leading:]
		charStart = max(0, charStart-leading)
		charEnd = max(charStart, charEnd-leading)
	}
	if len(line) <= searchMaxLineLength {
		return string(line), charStart, charEnd
	}
	windowStart := max(0, min(charStart-searchContextBefore, len(line)-searchMaxLineLength))
	windowEnd := windowStart + searchMaxLineLength
	windowed := line[windowStart:windowEnd]
	prefix, suffix := "", ""
	if windowStart > 0 {
		prefix = "…"
	}
	if windowEnd < len(line) {
		suffix = "…"
	}
	pl := utf8.RuneCountInString(prefix)
	adjStart := charStart - windowStart + pl
	adjEnd := min(charEnd-windowStart+pl, pl+len(windowed))
	return prefix + string(windowed) + suffix, adjStart, adjEnd
}

func clamp(v, lo, hi int) int { return max(lo, min(v, hi)) }

// openSearchDir opens the workspace-relative dir rel as a directory fd, rooted
// at the swap-safe workspace Root so the path can't escape via symlinks. The
// returned fd is passed to the rg subprocess as its working directory.
func openSearchDir(sb *sandbox.Sandbox, rel string) (*os.File, error) {
	root, err := sb.OpenWorkspaceRoot()
	if err != nil {
		return nil, err
	}
	defer root.Close()
	name := rel
	if name == "" {
		name = "."
	}
	fi, err := root.Stat(name)
	if err != nil {
		return nil, errors.New("Directory not found: " + rel)
	}
	if !fi.IsDir() {
		return nil, errors.New("Not a directory: " + rel)
	}
	return root.OpenFile(name, os.O_RDONLY, 0)
}
