package mcpserver

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"unicode/utf8"
)

func createTestArtifact(t *testing.T, m *Module, html string) string {
	t.Helper()
	created := callTool(t, m, &caller{userID: userID}, "create_artifact", map[string]any{"title": "Page", "html": html})
	return created["artifact"].(map[string]any)["id"].(string)
}

func getTestArtifact(t *testing.T, m *Module, args map[string]any) map[string]any {
	t.Helper()
	return callTool(t, m, &caller{userID: userID}, "get_artifact", args)["artifact"].(map[string]any)
}

func TestGetArtifactOmitsHTMLByDefault(t *testing.T) {
	m := newModule(t)
	id := createTestArtifact(t, m, "<p>★ hi</p>")
	got := getTestArtifact(t, m, map[string]any{"artifact_id": id})
	if _, ok := got["html"]; ok {
		t.Fatalf("html returned without include_html: %v", got)
	}
	if got["html_length"] != float64(11) {
		t.Fatalf("html_length: %v", got["html_length"])
	}
}

func TestGetArtifactIncludeHTML(t *testing.T) {
	m := newModule(t)
	id := createTestArtifact(t, m, "<p>★</p>")
	got := getTestArtifact(t, m, map[string]any{"artifact_id": id, "include_html": true})
	if got["html"] != "<p>★</p>" {
		t.Fatalf("html: %v", got["html"])
	}
}

func TestGetArtifactSearchReturnsRuneOffsets(t *testing.T) {
	m := newModule(t)
	html := "<main>★ alpha</main><p>beta ★ gamma</p>"
	id := createTestArtifact(t, m, html)
	got := getTestArtifact(t, m, map[string]any{"artifact_id": id, "search": "★"})
	if got["match_count"] != float64(2) {
		t.Fatalf("match_count: %v", got["match_count"])
	}
	matches := got["matches"].([]any)
	for i, offset := range []float64{6, 28} {
		mt := matches[i].(map[string]any)
		if mt["offset"] != offset || mt["snippet"] != html {
			t.Fatalf("match %d: %v", i, mt)
		}
	}
}

func TestGetArtifactSearchSnippetKeepsCharacters(t *testing.T) {
	m := newModule(t)
	html := strings.Repeat("★", 300) + "X" + strings.Repeat("★", 300)
	id := createTestArtifact(t, m, html)
	got := getTestArtifact(t, m, map[string]any{"artifact_id": id, "search": "X"})
	if got["html_length"] != float64(601) {
		t.Fatalf("html_length: %v", got["html_length"])
	}
	mt := got["matches"].([]any)[0].(map[string]any)
	snippet := mt["snippet"].(string)
	if mt["offset"] != float64(300) || utf8.RuneCountInString(snippet) != 401 || !utf8.ValidString(snippet) {
		t.Fatalf("match: %v", mt)
	}
}

func TestGetArtifactSearchCapsMatches(t *testing.T) {
	m := newModule(t)
	id := createTestArtifact(t, m, strings.Repeat("a", 25))
	got := getTestArtifact(t, m, map[string]any{"artifact_id": id, "search": "a"})
	if got["match_count"] != float64(25) || len(got["matches"].([]any)) != 20 {
		t.Fatalf("match_count %v, matches %d", got["match_count"], len(got["matches"].([]any)))
	}
}

func TestGetArtifactSearchRejectsOverlongQuery(t *testing.T) {
	m := newModule(t)
	id := createTestArtifact(t, m, "<p>hi</p>")
	c := &caller{userID: userID}
	msg := toolErr(t, m, c, "get_artifact", map[string]any{"artifact_id": id, "search": strings.Repeat("★", 501)})
	if !strings.Contains(msg, "at most 500 characters") {
		t.Fatalf("error: %s", msg)
	}
	getTestArtifact(t, m, map[string]any{"artifact_id": id, "search": strings.Repeat("★", 500)})
}

func TestToolResultTextKeepsHTMLUnescaped(t *testing.T) {
	m := newModule(t)
	id := createTestArtifact(t, m, "<p>hi</p>")
	cfg, err := ServerConfig(m.a, userID, false)
	if err != nil {
		t.Fatal(err)
	}
	token := strings.TrimPrefix(cfg["headers"].(map[string]any)["Authorization"].(string), "Bearer ")
	mux := http.NewServeMux()
	m.Routes(mux)
	body := `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_artifact","arguments":{"artifact_id":"` +
		id + `","include_html":true}}}`
	req := httptest.NewRequest(http.MethodPost, "/api/v1/mcp", strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if strings.Contains(rec.Body.String(), `\u003c`) {
		t.Fatalf("html escaped on the wire: %s", rec.Body)
	}
	var out struct {
		Result struct {
			Content []struct {
				Text string `json:"text"`
			} `json:"content"`
		} `json:"result"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if text := out.Result.Content[0].Text; !strings.Contains(text, "<p>hi</p>") {
		t.Fatalf("content text: %s", text)
	}
}
