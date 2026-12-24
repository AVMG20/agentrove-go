package chat

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"agentrove/internal/db"
	"agentrove/internal/httpx"
	"agentrove/internal/models"
)

// /export never reaches the CLI: Claude Code only exports from its
// interactive UI, and Codex and Antigravity have no such command.
func isExportCommand(prompt string) bool {
	p := strings.TrimSpace(prompt)
	return p == "/export" || strings.HasPrefix(p, "/export ")
}

var exportNameRE = regexp.MustCompile(`^[0-9]{8}-[0-9]{6}\.(md|jsonl)$`)

func (m *Module) exportDir(chatID string) string {
	return filepath.Join(m.a.Cfg.StoragePath, "exports", chatID)
}

// exportURL is the downloadExport route for a file; the frontend matches it
// to download through the API client.
func (m *Module) exportURL(chatID, name string) string {
	return m.a.Cfg.APIPrefix + "/chat/chats/" + chatID + "/exports/" + name
}

// runExport writes the thread's transcript (and, on Claude, the CLI's own
// session file) and answers with links to download them.
func (t *turn) runExport() error {
	ctx := t.ctx
	chat := t.req.chat
	msgs, err := t.m.exportMessages(ctx, chat.ID, t.req.messageID)
	if err != nil {
		return err
	}
	dir := t.m.exportDir(chat.ID)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	stamp := time.Now().UTC().Format("20060102-150405")
	transcript := stamp + ".md"
	if err := os.WriteFile(filepath.Join(dir, transcript), renderTranscript(chat, msgs), 0o644); err != nil {
		return err
	}
	reply := fmt.Sprintf("Exported this thread (%d messages).\n\n- [%s](%s): the conversation as Markdown\n", len(msgs), transcript, t.m.exportURL(chat.ID, transcript))
	if raw := stamp + ".jsonl"; t.copySessionFile(filepath.Join(dir, raw)) {
		reply += fmt.Sprintf("- [%s](%s): the raw Claude Code session\n", raw, t.m.exportURL(chat.ID, raw))
	}
	t.emit("assistant_text", map[string]any{"text": reply})
	return nil
}

// copySessionFile copies the Claude CLI's transcript of this chat's session
// to dest and reports whether there was one.
func (t *turn) copySessionFile(dest string) bool {
	sid := db.Deref(t.req.chat.SessionID)
	if sid == "" || reqProvider(t.req) != models.ProviderClaude || t.req.profile == nil {
		return false
	}
	cfgDir := t.req.profile.HostConfigDir(t.m.a.Cfg.AgentHomeDir(t.req.userID))
	// The CLI files sessions under an encoding of the working dir; the id alone
	// is unique, so match on it rather than re-derive the encoding.
	matches, _ := filepath.Glob(filepath.Join(cfgDir, "projects", "*", filepath.Base(sid)+".jsonl"))
	if len(matches) == 0 {
		return false
	}
	src, err := os.Open(matches[0])
	if err != nil {
		return false
	}
	defer src.Close()
	out, err := os.Create(dest)
	if err != nil {
		return false
	}
	_, err = io.Copy(out, src)
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		_ = os.Remove(dest)
		return false
	}
	return true
}

type exportMessage struct {
	role    string
	text    string
	render  map[string]any
	created db.Time
}

// exportMessages lists the chat's messages oldest first, without the /export
// turn itself.
func (m *Module) exportMessages(ctx context.Context, chatID, exportAssistantID string) ([]exportMessage, error) {
	rows, err := m.st.db.QueryContext(ctx, `SELECT id, role, content_text, content_render, created_at FROM messages
		WHERE chat_id = ? AND deleted_at IS NULL ORDER BY created_at, id`, chatID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []exportMessage
	for rows.Next() {
		var id string
		var e exportMessage
		var render db.JSON[map[string]any]
		if err := rows.Scan(&id, &e.role, &e.text, &render, &e.created); err != nil {
			return nil, err
		}
		if id == exportAssistantID {
			continue
		}
		e.render = render.V
		out = append(out, e)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// The user message of this turn is the last one before its reply.
	if n := len(out); n > 0 && out[n-1].role == "user" && isExportCommand(out[n-1].text) {
		out = out[:n-1]
	}
	return out, nil
}

func renderTranscript(chat *models.Chat, msgs []exportMessage) []byte {
	var b strings.Builder
	title := strings.TrimSpace(chat.Title)
	if title == "" {
		title = "Untitled thread"
	}
	fmt.Fprintf(&b, "# %s\n\nExported %s\n", title, time.Now().UTC().Format("2006-01-02 15:04 UTC"))
	for _, msg := range msgs {
		who := "User"
		if msg.role == "assistant" {
			who = "Assistant"
		}
		fmt.Fprintf(&b, "\n---\n\n## %s (%s)\n\n", who, msg.created.Time.UTC().Format("2006-01-02 15:04"))
		if msg.role != "assistant" {
			b.WriteString(strings.TrimSpace(msg.text) + "\n")
			continue
		}
		b.WriteString(renderAssistant(msg))
	}
	return []byte(b.String())
}

// renderAssistant writes the reply's text and steering in order, with each
// top-level tool call as a one-line note. Older messages without a render
// fall back to their plain text.
func renderAssistant(msg exportMessage) string {
	events, _ := msg.render["events"].([]any)
	if len(events) == 0 {
		return strings.TrimSpace(msg.text) + "\n"
	}
	var b strings.Builder
	seenTool := map[string]bool{}
	for _, raw := range events {
		ev, _ := raw.(map[string]any)
		switch ev["type"] {
		case "assistant_text":
			if s, _ := ev["text"].(string); strings.TrimSpace(s) != "" {
				b.WriteString(strings.TrimSpace(s) + "\n\n")
			}
		case "user_steering":
			if s, _ := ev["text"].(string); strings.TrimSpace(s) != "" {
				b.WriteString("> **User:** " + strings.TrimSpace(s) + "\n\n")
			}
		case "tool_started", "tool_completed", "tool_failed":
			tool, _ := ev["tool"].(map[string]any)
			id, _ := tool["id"].(string)
			if tool == nil || tool["parent_id"] != nil || seenTool[id] {
				continue
			}
			seenTool[id] = true
			title, _ := tool["title"].(string)
			if title == "" {
				title, _ = tool["name"].(string)
			}
			b.WriteString("> Tool: " + strings.ReplaceAll(title, "\n", " ") + "\n\n")
		}
	}
	return b.String()
}

func (m *Module) downloadExport(w http.ResponseWriter, r *http.Request) error {
	c, err := m.a.Store.GetChat(r.Context(), user(r).ID, r.PathValue("chat_id"))
	if err != nil {
		return err
	}
	name := r.PathValue("name")
	if !exportNameRE.MatchString(name) {
		return httpx.NotFound("Export not found")
	}
	download := "thread-" + name
	if title := exportSlug(c.Title); title != "" {
		download = title + "-" + name
	}
	return m.serveFile(w, r, filepath.Join(m.exportDir(c.ID), name), download, false)
}

var slugRE = regexp.MustCompile(`[^a-z0-9]+`)

func exportSlug(title string) string {
	s := strings.Trim(slugRE.ReplaceAllString(strings.ToLower(title), "-"), "-")
	if len(s) > 60 {
		s = strings.TrimRight(s[:60], "-")
	}
	return s
}
