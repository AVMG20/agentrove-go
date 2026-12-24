package mcpserver

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"strings"
	"syscall"
	"unicode/utf8"

	"agentrove/internal/artifact"
	"agentrove/internal/sandbox"
)

// maxArtifactFileBytes caps a read at the most bytes MaxHTMLLength runes can
// take, so validHTML stays the one place that enforces the length.
const maxArtifactFileBytes = artifact.MaxHTMLLength * utf8.UTFMax

// readBoxFile reads a page the agent wrote in its Docker box, so publishing a
// large page doesn't mean retyping it into tool arguments. The path is
// resolved against the user's own bind-mount sources, never anything the token
// doesn't already grant, and through os.Root anchored at those mount points:
// the agent is root in the box and can plant symlinks pointing at other users'
// storage, which os.Root refuses to follow out.
func (m *Module) readBoxFile(c *caller, boxPath string) (string, error) {
	clean := path.Clean(boxPath)
	if !path.IsAbs(clean) {
		return "", errorf("file_path must be an absolute path in your box, like %s/<project>/dist/index.html", sandbox.ContainerProjects)
	}
	// A sandboxed thread's box mounts its own dirs, never the user's.
	projects, home := m.a.Cfg.UserWorkspacesDir(c.userID), m.a.Cfg.AgentHomeDir(c.userID)
	if c.sandboxID != "" {
		projects, home = m.a.Cfg.SandboxProjectsDir(c.sandboxID), m.a.Cfg.SandboxHomeDir(c.sandboxID)
	}
	var base, rel string
	if r, ok := strings.CutPrefix(clean+"/", sandbox.ContainerProjects+"/"); ok {
		base, rel = projects, path.Clean("./"+r)
	} else if r, ok := strings.CutPrefix(clean+"/", sandbox.ContainerHome+"/"); ok {
		base, rel = home, path.Clean("./"+r)
	} else {
		return "", errorf("file_path must be under %s; copy the file there first", sandbox.ContainerHome)
	}

	root, err := os.OpenRoot(base)
	if err != nil {
		return "", errorf("Cannot read %s: %v", boxPath, err)
	}
	defer root.Close()
	// O_NONBLOCK: opening a FIFO the agent planted would otherwise hang this
	// request forever waiting for a writer.
	f, err := root.OpenFile(rel, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if errors.Is(err, fs.ErrNotExist) {
		return "", errorf("%s does not exist", boxPath)
	}
	if err != nil {
		return "", errorf("Cannot read %s: %v", boxPath, err)
	}
	defer f.Close()
	if st, err := f.Stat(); err != nil || !st.Mode().IsRegular() {
		return "", errorf("%s is not a regular file", boxPath)
	}
	b, err := io.ReadAll(io.LimitReader(f, maxArtifactFileBytes+1))
	if err != nil {
		return "", errorf("Cannot read %s: %v", boxPath, err)
	}
	if len(b) > maxArtifactFileBytes || utf8.RuneCount(b) > artifact.MaxHTMLLength {
		return "", errorf("%s is larger than the %d-character artifact limit", boxPath, artifact.MaxHTMLLength)
	}
	if !utf8.Valid(b) {
		return "", errorf("%s is not UTF-8 text", boxPath)
	}
	return string(b), nil
}

// pageSource returns the page from exactly one of html or file_path.
func (m *Module) pageSource(c *caller, html string, filePath *string) (string, error) {
	hasFile := filePath != nil && *filePath != ""
	switch {
	case hasFile && html != "":
		return "", errorf("Pass either html or file_path, not both.")
	case hasFile:
		return m.readBoxFile(c, *filePath)
	case html == "":
		return "", errorf("Pass the page as html, or as file_path for a file in your box.")
	}
	return html, nil
}
