package sandboxapi

import (
	"context"
	"os"
	"path"
	"slices"
	"strings"

	"agentrove/internal/sandbox"
)

// terminalProfileDir holds, per provider, the script the box's claude, codex
// and agy shell functions source (sandbox/docker/Dockerfile), so the CLI
// typed in a terminal runs on the account of the thread the terminal was
// opened from, as that thread's turns do.
const terminalProfileDir = ".agentrove/terminal"

func (m *Module) writeTerminalProfile(ctx context.Context, userID string, sb *sandbox.Sandbox, profileID string) error {
	p, err := m.a.Profiles.Get(ctx, userID, profileID)
	if err != nil {
		return err
	}
	l := p.Launch()
	script := terminalProfileScript(sb.Env(), sb.LaunchEnv(l.Env, l.Unset, l.UnsetGlobal), l.Setup)
	root, err := os.OpenRoot(m.a.Cfg.AgentHomeDir(userID))
	if err != nil {
		return err
	}
	defer root.Close()
	if err := root.MkdirAll(terminalProfileDir, 0o700); err != nil {
		return err
	}
	uid := 0
	if sb.Kind == sandbox.KindDocker {
		uid = sandbox.ContainerUID
		if os.Geteuid() == 0 {
			_ = root.Lchown(path.Dir(terminalProfileDir), uid, uid)
			_ = root.Lchown(terminalProfileDir, uid, uid)
		}
	}
	return sandbox.WriteFileAtomic(root, path.Join(terminalProfileDir, p.Provider+".sh"), []byte(script), 0o600, uid)
}

// terminalProfileScript turns a terminal's env (base) into the one a turn
// on the profile gets (launched), then runs the profile's setup.
func terminalProfileScript(base, launched map[string]string, setup string) string {
	var unset, set []string
	for k := range base {
		if _, ok := launched[k]; !ok {
			unset = append(unset, k)
		}
	}
	for k, v := range launched {
		if bv, ok := base[k]; !ok || bv != v {
			set = append(set, k)
		}
	}
	slices.Sort(unset)
	slices.Sort(set)
	var b strings.Builder
	if len(unset) > 0 {
		b.WriteString("unset " + strings.Join(unset, " ") + "\n")
	}
	for _, k := range set {
		b.WriteString("export " + k + "=" + shq(launched[k]) + "\n")
	}
	if setup != "" {
		b.WriteString("{ " + setup + "; } || return 1\n")
	}
	return b.String()
}
