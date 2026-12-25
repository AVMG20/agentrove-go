package mcpserver

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"agentrove/internal/artifact"
	"agentrove/internal/httpx"
)

// --- artifacts ---

func (m *Module) artifactSummary(x *artifact.Artifact) map[string]any {
	return map[string]any{
		"id": x.ID, "title": x.Title, "url": strings.TrimRight(m.a.Cfg.FrontendURL, "/") + "/artifacts/" + x.ID,
		"is_public": x.IsPublic, "version": x.Version, "updated_at": x.UpdatedAt,
	}
}

func (m *Module) createArtifact(ctx context.Context, c *caller, args json.RawMessage) (any, error) {
	var a struct {
		Title    string  `json:"title"`
		HTML     string  `json:"html"`
		FilePath *string `json:"file_path"`
	}
	if err := decode(args, &a); err != nil {
		return nil, err
	}
	html, err := m.pageSource(c.userID, a.HTML, a.FilePath)
	if err != nil {
		return nil, err
	}
	var chatID *string
	if c.chatID != "" {
		chatID = &c.chatID
	}
	x, err := m.artifacts.Create(ctx, c.userID, a.Title, html, chatID)
	if errors.Is(err, artifact.ErrChatNotFound) {
		// A chat id the user doesn't own: publish unlinked rather than fail.
		x, err = m.artifacts.Create(ctx, c.userID, a.Title, html, nil)
	}
	if err != nil {
		return nil, err
	}
	return map[string]any{"artifact": m.artifactSummary(x)}, nil
}

func (m *Module) updateArtifact(ctx context.Context, c *caller, args json.RawMessage) (any, error) {
	var a struct {
		ArtifactID string  `json:"artifact_id"`
		HTML       string  `json:"html"`
		FilePath   *string `json:"file_path"`
		Title      *string `json:"title"`
	}
	if err := decode(args, &a); err != nil {
		return nil, err
	}
	if a.Title != nil && *a.Title == "" {
		a.Title = nil
	}
	html, err := m.pageSource(c.userID, a.HTML, a.FilePath)
	if err != nil {
		return nil, err
	}
	x, err := m.artifacts.Update(ctx, a.ArtifactID, c.userID, a.Title, &html, nil)
	if err != nil {
		return nil, err
	}
	return map[string]any{"artifact": m.artifactSummary(x)}, nil
}

func (m *Module) editArtifact(ctx context.Context, c *caller, args json.RawMessage) (any, error) {
	var a struct {
		ArtifactID string          `json:"artifact_id"`
		Edits      []artifact.Edit `json:"edits"`
		Title      *string         `json:"title"`
	}
	if err := decode(args, &a); err != nil {
		return nil, err
	}
	if a.Title != nil && *a.Title == "" {
		a.Title = nil
	}
	x, err := m.artifacts.Edit(ctx, a.ArtifactID, c.userID, a.Edits, a.Title)
	if err != nil {
		return nil, err
	}
	return map[string]any{"artifact": m.artifactSummary(x)}, nil
}

func (m *Module) restoreArtifact(ctx context.Context, c *caller, args json.RawMessage) (any, error) {
	var a struct {
		ArtifactID string `json:"artifact_id"`
		Version    int    `json:"version"`
	}
	if err := decode(args, &a); err != nil {
		return nil, err
	}
	x, err := m.artifacts.Restore(ctx, a.ArtifactID, c.userID, a.Version)
	if err != nil {
		return nil, err
	}
	return map[string]any{"artifact": m.artifactSummary(x)}, nil
}

func (m *Module) renameArtifact(ctx context.Context, c *caller, args json.RawMessage) (any, error) {
	var a struct {
		ArtifactID string `json:"artifact_id"`
		Title      string `json:"title"`
	}
	if err := decode(args, &a); err != nil {
		return nil, err
	}
	title := strings.TrimSpace(a.Title)
	x, err := m.artifacts.Update(ctx, a.ArtifactID, c.userID, &title, nil, nil)
	if err != nil {
		return nil, err
	}
	return map[string]any{"artifact": m.artifactSummary(x)}, nil
}

// maxDeleteArtifacts caps one delete_artifacts call, so a runaway agent can't
// wipe everything in a single step.
const maxDeleteArtifacts = 100

func (m *Module) deleteArtifacts(ctx context.Context, c *caller, args json.RawMessage) (any, error) {
	var a struct {
		ArtifactIDs []string `json:"artifact_ids"`
	}
	if err := decode(args, &a); err != nil {
		return nil, err
	}
	if len(a.ArtifactIDs) == 0 {
		return nil, errorf("artifact_ids must not be empty")
	}
	if len(a.ArtifactIDs) > maxDeleteArtifacts {
		return nil, errorf("Delete at most %d artifacts per call.", maxDeleteArtifacts)
	}
	deleted, notFound := []string{}, []string{}
	seen := map[string]bool{}
	for _, id := range a.ArtifactIDs {
		if seen[id] {
			continue
		}
		seen[id] = true
		err := m.artifacts.Delete(ctx, id, c.userID)
		var he *httpx.Error
		if errors.As(err, &he) && he.Status == http.StatusNotFound {
			notFound = append(notFound, id)
			continue
		}
		if err != nil {
			return nil, err
		}
		deleted = append(deleted, id)
	}
	return map[string]any{"deleted": deleted, "not_found": notFound}, nil
}

func (m *Module) listArtifacts(ctx context.Context, c *caller, args json.RawMessage) (any, error) {
	var a struct {
		ThisChat bool `json:"this_chat"`
	}
	if len(args) > 0 {
		if err := decode(args, &a); err != nil {
			return nil, err
		}
	}
	out := []map[string]any{}
	if a.ThisChat && c.chatID == "" {
		return map[string]any{"artifacts": out}, nil
	}
	var o artifact.ListOptions
	if a.ThisChat {
		o.ChatID = c.chatID
	}
	list, err := m.artifacts.List(ctx, c.userID, o)
	if err != nil {
		return nil, err
	}
	for _, x := range list {
		out = append(out, m.artifactSummary(x))
	}
	return map[string]any{"artifacts": out}, nil
}

func (m *Module) getArtifact(ctx context.Context, c *caller, args json.RawMessage) (any, error) {
	var a struct {
		ArtifactID  string `json:"artifact_id"`
		Version     *int   `json:"version"`
		IncludeHTML bool   `json:"include_html"`
		Search      string `json:"search"`
	}
	if err := decode(args, &a); err != nil {
		return nil, err
	}
	if utf8.RuneCountInString(a.Search) > maxSearchRunes {
		return nil, errorf("search must be at most %d characters; search for a shorter unique fragment", maxSearchRunes)
	}
	current, err := m.artifacts.Get(ctx, a.ArtifactID, c.userID)
	if err != nil {
		return nil, err
	}
	x := current
	if a.Version != nil && *a.Version != current.Version {
		if x, err = m.artifacts.AtVersion(ctx, a.ArtifactID, c.userID, *a.Version); err != nil {
			return nil, err
		}
	}
	versions, err := m.artifacts.Versions(ctx, a.ArtifactID, c.userID)
	if err != nil {
		return nil, err
	}
	pageErrors, err := m.artifacts.Errors(ctx, current.ID, current.Version)
	if err != nil {
		return nil, err
	}
	s := m.artifactSummary(x)
	s["html_length"] = utf8.RuneCountInString(x.HTML)
	if a.IncludeHTML {
		s["html"] = x.HTML
	}
	if a.Search != "" {
		matches, count := searchHTML(x.HTML, a.Search)
		s["matches"] = matches
		s["match_count"] = count
	}
	s["current_version"] = current.Version
	s["versions"] = versions
	s["page_errors"] = pageErrors
	return map[string]any{"artifact": s}, nil
}

const (
	maxSearchMatches = 20
	maxSearchRunes   = 500
	snippetRunes     = 200
)

type htmlMatch struct {
	Offset  int    `json:"offset"`
	Snippet string `json:"snippet"`
}

// Matches are found by byte and offsets are counted in runes, so an offset
// means the same character to the model as it does in the page text.
func searchHTML(html, query string) ([]htmlMatch, int) {
	out := []htmlMatch{}
	count, runes, bytesAt, pos := 0, 0, 0, 0
	for {
		i := strings.Index(html[pos:], query)
		if i < 0 {
			break
		}
		start := pos + i
		runes += utf8.RuneCountInString(html[bytesAt:start])
		bytesAt = start
		count++
		if count <= maxSearchMatches {
			out = append(out, htmlMatch{Offset: runes, Snippet: snippetAround(html, start, start+len(query))})
		}
		pos = start + len(query)
	}
	return out, count
}

// snippetAround widens the match by snippetRunes characters on each side,
// stepping by whole runes so a snippet never ends inside a UTF-8 sequence.
func snippetAround(html string, start, end int) string {
	lo := start
	for n := 0; n < snippetRunes && lo > 0; n++ {
		_, size := utf8.DecodeLastRuneInString(html[:lo])
		lo -= size
	}
	hi := end
	for n := 0; n < snippetRunes && hi < len(html); n++ {
		_, size := utf8.DecodeRuneInString(html[hi:])
		hi += size
	}
	return html[lo:hi]
}

func (m *Module) getArtifactState(ctx context.Context, c *caller, args json.RawMessage) (any, error) {
	var a struct {
		ArtifactID string `json:"artifact_id"`
	}
	if err := decode(args, &a); err != nil {
		return nil, err
	}
	st, err := m.artifacts.State(ctx, a.ArtifactID, c.userID)
	if err != nil {
		return nil, err
	}
	return map[string]any{"state": st}, nil
}

func (m *Module) setArtifactState(ctx context.Context, c *caller, args json.RawMessage) (any, error) {
	var a struct {
		ArtifactID string          `json:"artifact_id"`
		Key        string          `json:"key"`
		Value      json.RawMessage `json:"value"`
	}
	if err := decode(args, &a); err != nil {
		return nil, err
	}
	if err := m.artifacts.SetState(ctx, a.ArtifactID, c.userID, a.Key, a.Value); err != nil {
		return nil, err
	}
	return map[string]any{"ok": true}, nil
}
