package artifact

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"agentrove/internal/app"
	"agentrove/internal/auth"
	"agentrove/internal/config"
	"agentrove/internal/db"
)

const owner = "11111111-1111-1111-1111-111111111111"

func setup(t *testing.T) (*Module, *http.ServeMux) {
	t.Helper()
	d, err := db.Open(t.TempDir() + "/t.db")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	keys, _ := auth.NewKeys(strings.Repeat("k", 40))
	cfg := &config.Config{APIPrefix: "/api/v1", ArtifactViewTokenTTL: time.Minute, SessionTTL: time.Hour}
	a := &app.App{Cfg: cfg, DB: d, Keys: keys, Auth: &auth.Service{DB: d, Cfg: cfg, Keys: keys}}
	now := db.Now()
	for i, id := range []string{owner, "22222222-2222-2222-2222-222222222222"} {
		if _, err := d.Exec(`INSERT INTO users (id, email, username, hashed_password, is_active, created_at, updated_at) VALUES (?, ?, ?, 'x', 1, ?, ?)`,
			id, string(rune('a'+i))+"@x.y", string(rune('a'+i)), now, now); err != nil {
			t.Fatal(err)
		}
	}
	m := New(a)
	mux := http.NewServeMux()
	m.Routes(mux)
	return m, mux
}

// sessionToken signs userID in and returns the session's token.
func sessionToken(t *testing.T, m *Module, userID string) (string, error) {
	t.Helper()
	sid, err := m.a.Auth.CreateSession(context.Background(), userID, "ua", "ip")
	if err != nil {
		t.Fatal(err)
	}
	return m.a.Auth.IssueSessionToken(userID, sid)
}

func do(mux *http.ServeMux, method, path, token, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func TestArtifactLifecycle(t *testing.T) {
	m, mux := setup(t)
	session, _ := sessionToken(t, m, owner)
	agent, _ := m.a.Keys.IssueToken(owner, auth.AudienceArtifactAgent, time.Hour)
	other, _ := sessionToken(t, m, "22222222-2222-2222-2222-222222222222")

	rec := do(mux, "POST", "/api/v1/artifacts", agent, `{"title":"T","html":"<p>1</p>"}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", rec.Code, rec.Body)
	}
	var created map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &created)
	id := created["id"].(string)
	if created["html"] != "<p>1</p>" || created["version"].(float64) != 1 || created["chat_id"] != nil {
		t.Fatalf("created: %v", created)
	}

	cases := []struct {
		name, method, path, token, body string
		want                            int
	}{
		{"agent cannot publish", "PATCH", "/api/v1/artifacts/" + id, agent, `{"is_public":true}`, 403},
		{"agent cannot pin", "PATCH", "/api/v1/artifacts/" + id, agent, `{"pinned":true}`, 403},
		{"agent cannot delete", "DELETE", "/api/v1/artifacts/" + id, agent, ``, 403},
		{"null rejected", "PATCH", "/api/v1/artifacts/" + id, session, `{"title":null}`, 422},
		{"other user 404", "GET", "/api/v1/artifacts/" + id, other, ``, 404},
		{"no auth 401", "GET", "/api/v1/artifacts", "", ``, 401},
		{"private view hidden from others", "GET", "/api/v1/artifacts/" + id + "/view", other, ``, 404},
		{"private content hidden anonymously", "GET", "/api/v1/artifacts/" + id + "/content", "", ``, 404},
		{"bad id 404", "GET", "/api/v1/artifacts/not-a-uuid", session, ``, 404},
	}
	for _, c := range cases {
		if rec := do(mux, c.method, c.path, c.token, c.body); rec.Code != c.want {
			t.Errorf("%s: got %d %s", c.name, rec.Code, rec.Body)
		}
	}

	// Content edits bump the version; visibility changes don't.
	rec = do(mux, "PATCH", "/api/v1/artifacts/"+id, agent, `{"html":"<p>2</p>"}`)
	var a map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &a)
	if a["version"].(float64) != 2 {
		t.Fatalf("after html edit: %v", a)
	}
	rec = do(mux, "PATCH", "/api/v1/artifacts/"+id, session, `{"title":"T"}`)
	_ = json.Unmarshal(rec.Body.Bytes(), &a)
	if a["version"].(float64) != 2 {
		t.Fatalf("unchanged title must not bump: %v", a)
	}

	// Owner view carries a view token that unlocks the sandboxed content.
	rec = do(mux, "GET", "/api/v1/artifacts/"+id+"/view", session, ``)
	var view map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &view)
	path := view["content_path"].(string)
	if view["is_owner"] != true || !strings.Contains(path, "view_token=") || !strings.HasPrefix(path, "/artifacts/"+id+"/content?v=2") {
		t.Fatalf("view: %v", view)
	}
	rec = do(mux, "GET", "/api/v1"+path, "", ``)
	if rec.Code != 200 || rec.Body.String() != WithErrorReporter("<p>2</p>") {
		t.Fatalf("content: %d %s", rec.Code, rec.Body)
	}
	h := rec.Header()
	if !strings.HasPrefix(h.Get("Content-Security-Policy"), "sandbox allow-scripts") || h.Get("Referrer-Policy") != "no-referrer" ||
		h.Get("Cache-Control") != "private, no-store" || !strings.HasPrefix(h.Get("Content-Type"), "text/html") {
		t.Fatalf("headers: %v", h)
	}

	// Public: anyone can view, no token.
	do(mux, "PATCH", "/api/v1/artifacts/"+id, session, `{"is_public":true}`)
	rec = do(mux, "GET", "/api/v1/artifacts/"+id+"/view", "", ``)
	_ = json.Unmarshal(rec.Body.Bytes(), &view)
	if rec.Code != 200 || view["is_owner"] != false || strings.Contains(view["content_path"].(string), "view_token") {
		t.Fatalf("public view: %d %v", rec.Code, view)
	}

	if rec := do(mux, "DELETE", "/api/v1/artifacts/"+id, session, ``); rec.Code != 204 {
		t.Fatalf("delete: %d", rec.Code)
	}
	rec = do(mux, "GET", "/api/v1/artifacts/", session, ``)
	if rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != "[]" {
		t.Fatalf("list after delete: %d %s", rec.Code, rec.Body)
	}
}

func TestWithErrorReporter(t *testing.T) {
	cases := map[string]string{
		"<!doctype html><html lang=en><head><title>x</title></head></html>": "<!doctype html><html lang=en><head>" + errorReporter + "<title>",
		"<!DOCTYPE html><html><body>x</body></html>":                        "<!DOCTYPE html><html>" + errorReporter + "<body>",
		"<!doctype html><p>x</p>":                                           "<!doctype html>" + errorReporter + "<p>",
		"<p>x</p>":                                                          errorReporter + "<p>",
	}
	for in, prefix := range cases {
		if got := WithErrorReporter(in); !strings.HasPrefix(got, prefix) {
			t.Errorf("%q: got %q", in, got)
		}
	}
	// <header> is not <head>.
	if got := WithErrorReporter("<!doctype html><header>h</header>"); !strings.HasPrefix(got, "<!doctype html>"+errorReporter+"<header>") {
		t.Errorf("header: %q", got)
	}
}

func TestApplyEdits(t *testing.T) {
	got, err := ApplyEdits("<p>a</p><p>b</p>", []Edit{{Old: "<p>a</p>", New: "<p>A</p>"}, {Old: "p>", New: "div>", ReplaceAll: true}})
	if err != nil || got != "<div>A</div><div>b</div>" {
		t.Fatalf("got %q, %v", got, err)
	}
	for _, edits := range [][]Edit{nil, {{Old: "", New: "x"}}, {{Old: "zzz", New: "x"}}, {{Old: "p>", New: "x"}}} {
		if _, err := ApplyEdits("<p>a</p>", edits); err == nil {
			t.Errorf("%v: want error", edits)
		}
	}
}

func TestHistoryErrorsAndState(t *testing.T) {
	m, mux := setup(t)
	ctx := t.Context()
	svc := m.svc
	a, err := svc.Create(ctx, owner, "T", "<p>one</p>", nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Edit(ctx, a.ID, owner, []Edit{{Old: "one", New: "two"}}, nil); err != nil {
		t.Fatal(err)
	}
	restored, err := svc.Restore(ctx, a.ID, owner, 1)
	if err != nil || restored.Version != 3 || restored.HTML != "<p>one</p>" {
		t.Fatalf("restore: %+v %v", restored, err)
	}
	if v2, err := svc.AtVersion(ctx, a.ID, owner, 2); err != nil || v2.HTML != "<p>two</p>" {
		t.Fatalf("v2: %+v %v", v2, err)
	}
	if vs, _ := svc.Versions(ctx, a.ID, owner); len(vs) != 3 || vs[0].Version != 3 {
		t.Fatalf("versions: %v", vs)
	}
	for i := 0; i < KeepVersions+2; i++ {
		html := "<p>" + strings.Repeat("x", i+1) + "</p>"
		if _, err := svc.Update(ctx, a.ID, owner, nil, &html, nil); err != nil {
			t.Fatal(err)
		}
	}
	if vs, _ := svc.Versions(ctx, a.ID, owner); len(vs) != KeepVersions {
		t.Fatalf("pruned versions: %d", len(vs))
	}
	if _, err := svc.Restore(ctx, a.ID, owner, 1); err == nil {
		t.Fatal("restoring a pruned version must fail")
	}

	cur, _ := svc.Get(ctx, a.ID, owner)
	session, _ := sessionToken(t, m, owner)
	other, _ := sessionToken(t, m, "22222222-2222-2222-2222-222222222222")
	base := "/api/v1/artifacts/" + a.ID
	body := `{"version":` + strconv.Itoa(cur.Version) + `,"messages":["boom","boom"," "]}`
	if rec := do(mux, "POST", base+"/errors", session, body); rec.Code != 204 {
		t.Fatalf("report: %d %s", rec.Code, rec.Body)
	}
	do(mux, "POST", base+"/errors", session, `{"version":1,"messages":["stale"]}`)
	if rec := do(mux, "POST", base+"/errors", other, body); rec.Code != 404 {
		t.Fatalf("other user report: %d", rec.Code)
	}
	if errs, _ := svc.Errors(ctx, a.ID, cur.Version); len(errs) != 1 || errs[0].Message != "boom" {
		t.Fatalf("errors: %v", errs)
	}

	if rec := do(mux, "PUT", base+"/state/answers", session, `{"value":{"q1":"yes"}}`); rec.Code != 204 {
		t.Fatalf("set state: %d %s", rec.Code, rec.Body)
	}
	if rec := do(mux, "PUT", base+"/state/bad", session, `{"value":`+`"`+strings.Repeat("x", MaxStateValue)+`"}`); rec.Code != 422 {
		t.Fatalf("oversized state: %d", rec.Code)
	}
	if rec := do(mux, "GET", base+"/state", other, ``); rec.Code != 404 {
		t.Fatalf("other user state: %d", rec.Code)
	}
	rec := do(mux, "GET", base+"/state", session, ``)
	if rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{"state":{"answers":{"q1":"yes"}}}` {
		t.Fatalf("state: %d %s", rec.Code, rec.Body)
	}
	do(mux, "DELETE", base+"/state/answers", session, ``)
	if st, _ := svc.State(ctx, a.ID, owner); len(st) != 0 {
		t.Fatalf("state after delete: %v", st)
	}
}

// replace_all of a short string by a long one multiplies the page; it must be
// refused before the result is built.
func TestApplyEditsRefusesAmplification(t *testing.T) {
	page := strings.Repeat("a", MaxHTMLLength)
	huge := strings.Repeat("b", 1<<20)
	if _, err := ApplyEdits(page, []Edit{{Old: "a", New: huge, ReplaceAll: true}}); err == nil {
		t.Fatal("amplifying edit accepted")
	}
	if got, err := ApplyEdits("<p>a</p>", []Edit{{Old: "a", New: "bb", ReplaceAll: true}}); err != nil || got != "<p>bb</p>" {
		t.Errorf("small edit = %q, %v", got, err)
	}
}

func TestListSearchAndPages(t *testing.T) {
	m, mux := setup(t)
	ctx := t.Context()
	for _, title := range []string{"Sales report", "Weekly 100% report", "Roadmap", "snake_case notes"} {
		if _, err := m.svc.Create(ctx, owner, title, "<p>x</p>", nil); err != nil {
			t.Fatal(err)
		}
	}
	titles := func(o ListOptions) []string {
		list, err := m.svc.List(ctx, owner, o)
		if err != nil {
			t.Fatal(err)
		}
		out := []string{}
		for _, a := range list {
			out = append(out, a.Title)
		}
		return out
	}
	if got := titles(ListOptions{Query: "REPORT"}); len(got) != 2 {
		t.Fatalf("search: %v", got)
	}
	// LIKE wildcards in the query match literally.
	if got := titles(ListOptions{Query: "100%"}); len(got) != 1 || got[0] != "Weekly 100% report" {
		t.Fatalf("percent: %v", got)
	}
	if got := titles(ListOptions{Query: "e_c"}); len(got) != 1 {
		t.Fatalf("underscore: %v", got)
	}
	first, second := titles(ListOptions{Limit: 3}), titles(ListOptions{Limit: 3, Offset: 3})
	if len(first) != 3 || len(second) != 1 {
		t.Fatalf("pages: %v %v", first, second)
	}

	// A pinned artifact leads the list and keeps its version and updated_at.
	session, _ := sessionToken(t, m, owner)
	all, _ := m.svc.List(ctx, owner, ListOptions{})
	last := all[len(all)-1]
	if rec := do(mux, "PATCH", "/api/v1/artifacts/"+last.ID, session, `{"pinned":true}`); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"pinned_at":"`) {
		t.Fatalf("pin: %d %s", rec.Code, rec.Body)
	}
	pinned, _ := m.svc.Get(ctx, last.ID, owner)
	if got := titles(ListOptions{}); got[0] != last.Title || pinned.Version != last.Version || pinned.UpdatedAt != last.UpdatedAt {
		t.Fatalf("pinned order: %v %+v", got, pinned)
	}
	if rec := do(mux, "PATCH", "/api/v1/artifacts/"+last.ID, session, `{"pinned":false}`); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"pinned_at":null`) {
		t.Fatalf("unpin: %d %s", rec.Code, rec.Body)
	}
	if rec := do(mux, "GET", "/api/v1/artifacts?q=road&limit=20", session, ``); rec.Code != 200 || !strings.Contains(rec.Body.String(), "Roadmap") || strings.Contains(rec.Body.String(), "Sales") {
		t.Fatalf("http search: %d %s", rec.Code, rec.Body)
	}
	if rec := do(mux, "GET", "/api/v1/artifacts?limit=0", session, ``); rec.Code != 422 {
		t.Fatalf("bad limit: %d", rec.Code)
	}
}

// Agents send several edits of one page in the same step; none may be lost.
func TestParallelEditsAllLand(t *testing.T) {
	m, _ := setup(t)
	ctx := context.Background()
	const n = 8
	html := ""
	for i := range n {
		html += fmt.Sprintf("<p>old-%d</p>", i)
	}
	a, err := m.svc.Create(ctx, owner, "Page", html, nil)
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := m.svc.Edit(ctx, a.ID, owner, []Edit{{Old: fmt.Sprintf("old-%d", i), New: fmt.Sprintf("new-%d", i)}}, nil); err != nil {
				t.Errorf("edit %d: %v", i, err)
			}
		}()
	}
	wg.Wait()
	got, err := m.svc.Get(ctx, a.ID, owner)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(got.HTML, "old-") || got.Version != n+1 {
		t.Fatalf("version %d, html %s", got.Version, got.HTML)
	}
}

func BenchmarkListArtifacts(b *testing.B) {
	d, err := db.Open(b.TempDir() + "/t.db")
	if err != nil {
		b.Fatal(err)
	}
	defer d.Close()
	now := db.Now()
	if _, err := d.Exec(`INSERT INTO users (id, email, username, hashed_password, created_at, updated_at) VALUES (?, 'a@b.c', 'a', 'x', ?, ?)`, owner, now, now); err != nil {
		b.Fatal(err)
	}
	s := &Service{DB: d}
	page := strings.Repeat("<p>hello</p>", 40_000)
	for i := range 60 {
		if _, err := s.Create(context.Background(), owner, fmt.Sprint("Page ", i), page, nil); err != nil {
			b.Fatal(err)
		}
	}
	b.ReportAllocs()
	for b.Loop() {
		if _, err := s.List(context.Background(), owner, ListOptions{Limit: 20}); err != nil {
			b.Fatal(err)
		}
	}
}
