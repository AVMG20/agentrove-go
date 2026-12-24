package sandboxapi

import "testing"

func TestTerminalProfileScriptSwitchesToTheTurnEnv(t *testing.T) {
	base := map[string]string{"TERM": "xterm-256color", "ANTHROPIC_API_KEY": "server", "GITHUB_TOKEN": "gh"}
	launched := map[string]string{"TERM": "xterm-256color", "GITHUB_TOKEN": "gh",
		"CLAUDE_CONFIG_DIR": "/home/user/.agentrove/profiles/p1/claude", "CLAUDE_CODE_OAUTH_TOKEN": "it's"}
	got := terminalProfileScript(base, launched, "mkdir -p /x")
	want := "unset ANTHROPIC_API_KEY\n" +
		"export CLAUDE_CODE_OAUTH_TOKEN='it'\\''s'\n" +
		"export CLAUDE_CONFIG_DIR='/home/user/.agentrove/profiles/p1/claude'\n" +
		"{ mkdir -p /x; } || return 1\n"
	if got != want {
		t.Fatalf("got:\n%s\nwant:\n%s", got, want)
	}
}
