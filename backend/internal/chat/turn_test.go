package chat

import (
	"context"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"agentrove/internal/claude"
	"agentrove/internal/db"
	"agentrove/internal/models"
)

const (
	testUser = "11111111-1111-1111-1111-111111111111"
	testWS   = "22222222-2222-2222-2222-222222222222"
	testChat = "33333333-3333-3333-3333-333333333333"
	testMsg  = "44444444-4444-4444-4444-444444444444"
)

// newTestModule returns a Module backed by a temp DB holding one chat with
// an in-progress assistant message. It has no App: tests stay off paths
// that need sandboxes or the hub.
func newTestModule(t *testing.T) (*Module, *db.DB) {
	t.Helper()
	d, err := db.Open(t.TempDir() + "/t.db")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	now := db.Now()
	for _, q := range []string{
		`INSERT INTO users (id, email, username, hashed_password, created_at, updated_at) VALUES ('` + testUser + `', 'a@b.c', 'a', 'x', ?, ?)`,
		`INSERT INTO workspaces (id, name, user_id, sandbox_id, workspace_path, created_at, updated_at) VALUES ('` + testWS + `', 'ws', '` + testUser + `', 'sb', '/tmp', ?, ?)`,
		`INSERT INTO chats (id, title, user_id, workspace_id, created_at, updated_at) VALUES ('` + testChat + `', 'c', '` + testUser + `', '` + testWS + `', ?, ?)`,
		`INSERT INTO messages (id, chat_id, role, stream_status, created_at, updated_at) VALUES ('` + testMsg + `', '` + testChat + `', 'assistant', 'in_progress', ?, ?)`,
	} {
		if _, err := d.Exec(q, now, now); err != nil {
			t.Fatal(err)
		}
	}
	m := &Module{
		st: &store{db: d}, sessions: newSessions(), subs: newSubagentTracker(),
		turns: map[string]*turn{}, attached: map[string]*turn{}, starting: map[string]bool{}, stopStarting: map[string]bool{},
		bgTasks: map[string][]backgroundTask{}, bgOwner: map[string]string{}, pending: map[string][]claude.Message{},
		live: map[string]*claude.Session{},
	}
	m.subs.load = m.subagentByTask
	return m, d
}

// newTestTurn builds a turn whose emits never publish to the hub.
func newTestTurn(m *Module) *turn {
	// The settings of queued() messages, so they can steer into it.
	effort, _ := claude.Effort(nil)
	t := newTurn(m, &turnRequest{chat: &models.Chat{ID: testChat}, userID: testUser, messageID: testMsg,
		modelID: "sonnet", permissionMode: "bypassPermissions", personaName: DefaultPersona, effort: effort})
	t.publish = ""
	return t
}

func storedKinds(t *testing.T, d *db.DB) []string {
	t.Helper()
	rows, err := d.Query(`SELECT seq, event_type FROM message_events WHERE message_id = ? ORDER BY seq`, testMsg)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var seq int64
		var kind string
		if err := rows.Scan(&seq, &kind); err != nil {
			t.Fatal(err)
		}
		out = append(out, fmt.Sprintf("%d:%s", seq, kind))
	}
	return out
}

func waitFor(t *testing.T, timeout time.Duration, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func bufLen(tr *turn) int {
	tr.mu.Lock()
	defer tr.mu.Unlock()
	return len(tr.buf)
}

// A tool_started right before a long tool run must reach clients without
// waiting for the next event.
func TestFlushTimerSendsLoneBufferedEvent(t *testing.T) {
	m, d := newTestModule(t)
	tr := newTestTurn(m)
	tr.emit("tool_started", map[string]any{"tool": map[string]any{"id": "toolu_1", "name": "Bash"}})
	if n := bufLen(tr); n != 1 {
		t.Fatalf("buffered = %d, want the event held for batching", n)
	}
	waitFor(t, 2*time.Second, "timed flush", func() bool { return len(storedKinds(t, d)) == 1 })

	tr.mu.Lock()
	tr.closeLocked()
	armed := tr.flushTimer != nil
	tr.mu.Unlock()
	if armed {
		t.Fatal("flush timer still armed after close")
	}
	// After close, snapshot kinds flush inline: no timer would send them.
	tr.emit("assistant_text", map[string]any{"text": "late"})
	if got := storedKinds(t, d); len(got) != 2 {
		t.Fatalf("events after close = %v", got)
	}
}

func failEventWrites(t *testing.T, d *db.DB) func() {
	t.Helper()
	if _, err := d.Exec(`CREATE TRIGGER fail_events BEFORE INSERT ON message_events BEGIN SELECT RAISE(ABORT, 'disk on fire'); END`); err != nil {
		t.Fatal(err)
	}
	return func() {
		if _, err := d.Exec(`DROP TRIGGER fail_events`); err != nil {
			t.Fatal(err)
		}
	}
}

func TestFailedEventWriteIsRetriedInOrder(t *testing.T) {
	m, d := newTestModule(t)
	tr := newTestTurn(m)
	heal := failEventWrites(t, d)

	tr.emit("stream_started", map[string]any{"status": "started"})
	tr.emit("assistant_text", map[string]any{"text": "a"})
	tr.emit("permission_request", map[string]any{"request_id": "r1"})
	if got := storedKinds(t, d); len(got) != 0 {
		t.Fatalf("stored while failing: %v", got)
	}
	if n := bufLen(tr); n != 3 {
		t.Fatalf("buffered = %d, want 3 kept for retry", n)
	}
	heal()
	waitFor(t, 3*time.Second, "retry", func() bool { return len(storedKinds(t, d)) == 3 })
	want := []string{"1:stream_started", "2:assistant_text", "3:permission_request"}
	if got := storedKinds(t, d); fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("stored = %v, want %v", got, want)
	}
	var seq int64
	_ = d.QueryRow(`SELECT last_event_seq FROM chats WHERE id = ?`, testChat).Scan(&seq)
	if seq != 3 {
		t.Fatalf("last_event_seq = %d, want 3 (failed writes must not burn seqs)", seq)
	}
}

func TestRetryBufferDropsOldestBeyondCap(t *testing.T) {
	m, d := newTestModule(t)
	tr := newTestTurn(m)
	heal := failEventWrites(t, d)
	extra := 10
	for i := range maxBufferedEvents + extra {
		tr.emit("assistant_text", map[string]any{"text": fmt.Sprint(i)})
	}
	// The next (timed) retry fails too and trims the buffer to the cap.
	waitFor(t, 3*time.Second, "trim", func() bool { return bufLen(tr) == maxBufferedEvents })
	heal()
	waitFor(t, 3*time.Second, "retry", func() bool { return bufLen(tr) == 0 })
	var n int
	var first string
	_ = d.QueryRow(`SELECT COUNT(1) FROM message_events WHERE message_id = ?`, testMsg).Scan(&n)
	_ = d.QueryRow(`SELECT json_extract(render_payload, '$.text') FROM message_events WHERE message_id = ? ORDER BY seq LIMIT 1`, testMsg).Scan(&first)
	if n != maxBufferedEvents || first != fmt.Sprint(extra) {
		t.Fatalf("stored %d events starting at %q, want %d starting at %q", n, first, maxBufferedEvents, fmt.Sprint(extra))
	}
	// The render snapshot still has every event.
	tr.mu.Lock()
	text := tr.contentText()
	tr.mu.Unlock()
	if want := maxBufferedEvents + extra; len(text) < want {
		t.Fatalf("snapshot text lost events: %d chars", len(text))
	}
}

func TestCheckpointDue(t *testing.T) {
	tr := &turn{}
	old := time.Now().Add(-time.Hour)
	cases := []struct {
		name string
		set  func()
		want bool
	}{
		{"unchanged render", func() { tr.lastCheckpoint = old }, false},
		{"changed render", func() { tr.renderVersion++ }, true},
		{"large render, recent", func() { tr.checkpointBytes = 10 << 20; tr.lastCheckpoint = time.Now().Add(-10 * time.Second) }, false},
		{"large render, past max interval", func() { tr.lastCheckpoint = time.Now().Add(-checkpointMaxInterval) }, true},
		{"unchanged render, replay lag", func() {
			tr.checkpointVersion = tr.renderVersion
			tr.lastCheckpoint = time.Now()
			tr.lastSeq = tr.checkpointSeq + checkpointMaxLag
		}, true},
	}
	for _, c := range cases {
		c.set()
		if got := tr.checkpointDueLocked(); got != c.want {
			t.Fatalf("%s: due = %v, want %v", c.name, got, c.want)
		}
	}
}

// Mid-turn checkpoints plus the event log after them must rebuild the turn
// after a crash (reconcileOrphans → finalizeDead).
func TestSkippedCheckpointsStillRecover(t *testing.T) {
	m, d := newTestModule(t)
	tr := newTestTurn(m)
	tr.emit("stream_started", map[string]any{})
	tr.mu.Lock()
	tr.checkpointLocked(StatusInProgress)
	tr.mu.Unlock()
	for _, s := range []string{"Hello", " ", "world"} {
		tr.emit("assistant_text", map[string]any{"text": s})
	}
	tr.mu.Lock()
	tr.flushLocked()
	tr.closeLocked()
	tr.mu.Unlock()

	m.finalizeDead(context.Background(), testMsg, StatusInterrupted, "", "")
	var content, status string
	if err := d.QueryRow(`SELECT content_text, stream_status FROM messages WHERE id = ?`, testMsg).Scan(&content, &status); err != nil {
		t.Fatal(err)
	}
	if content != "Hello world" || status != StatusInterrupted {
		t.Fatalf("recovered %q (%s)", content, status)
	}
	msg, err := m.st.getMessage(context.Background(), testMsg)
	if err != nil {
		t.Fatal(err)
	}
	if msg.StreamError != nil {
		t.Fatalf("interrupted turn has stream_error %q", *msg.StreamError)
	}
}

// A failed turn records its reason in stream_error for the UI instead of
// rendering it as reply text; content_text still carries it for text readers.
func TestFailedTurnRecordsStreamError(t *testing.T) {
	m, _ := newTestModule(t)
	tr := newTestTurn(m)
	tr.emit("stream_started", map[string]any{})
	tr.emit("assistant_text", map[string]any{"text": "Partial answer"})
	tr.finish(StatusFailed, "rate limited")

	msg, err := m.st.getMessage(context.Background(), testMsg)
	if err != nil {
		t.Fatal(err)
	}
	if msg.StreamStatus != StatusFailed || db.Deref(msg.StreamError) != "rate limited" {
		t.Fatalf("status %q, stream_error %v", msg.StreamStatus, msg.StreamError)
	}
	if msg.ContentText != "Partial answer\n\nError: rate limited" {
		t.Fatalf("content_text = %q", msg.ContentText)
	}
	events, _ := msg.ContentRender["events"].([]any)
	for _, e := range events {
		if ev, _ := e.(map[string]any); ev["type"] == "assistant_text" && ev["text"] != "Partial answer" {
			t.Fatalf("error leaked into the render: %v", ev)
		}
	}
}

// Stop while the turn is still starting (waking the box) has no turn to
// cancel yet; the turn must still end interrupted without running the agent.
func TestStopWhileStartingInterruptsTurn(t *testing.T) {
	m, d := newTestModule(t)
	if !m.reserve(testChat) {
		t.Fatal("reserve failed")
	}
	m.cancelTurn(testChat, time.Second)
	tr := newTestTurn(m)
	m.launch(tr) // m.a is nil: running the agent would panic, not interrupt
	<-tr.done
	var status string
	if err := d.QueryRow(`SELECT stream_status FROM messages WHERE id = ?`, testMsg).Scan(&status); err != nil {
		t.Fatal(err)
	}
	if status != StatusInterrupted {
		t.Fatalf("status = %q, want %q", status, StatusInterrupted)
	}
	waitFor(t, time.Second, "release", func() bool { return !m.busy(testChat) })
	// The stop belonged to that start only.
	if !m.reserve(testChat) {
		t.Fatal("chat still held")
	}
	m.unreserve(testChat)
	if m.stopStarting[testChat] {
		t.Fatal("stop flag left behind")
	}
}

func TestSnapshotEventsCarryWhenTheyStarted(t *testing.T) {
	tr := &turn{}
	tr.applySnapshot("assistant_thinking", map[string]any{"thinking": "a", "ts": int64(100)})
	tr.applySnapshot("assistant_thinking", map[string]any{"thinking": "b", "ts": int64(200)})
	tr.applySnapshot("tool_started", map[string]any{"tool": map[string]any{"id": "t1"}, "ts": int64(300)})
	if len(tr.render) != 2 {
		t.Fatalf("render = %v, want a merged thought and a tool", tr.render)
	}
	if got := tr.render[0]; got["thinking"] != "ab" || got["ts"] != int64(100) {
		t.Fatalf("merged thought = %v, want text ab at ts 100", got)
	}
	if got := tr.render[1]["ts"]; got != int64(300) {
		t.Fatalf("tool ts = %v, want 300", got)
	}
}

// A task update changes the translator's own list only: a plan event already
// buffered (or in the render) is encoded on the flush timer's goroutine, and a
// map written meanwhile would crash the whole API.
func TestPlanEventsDoNotShareTheTaskList(t *testing.T) {
	m, d := newTestModule(t)
	tr := newTestTurn(m)
	msg := func(typ, body string) claude.Message {
		return claude.Message{Type: typ, Message: json.RawMessage(body)}
	}
	run := func(cm claude.Message) {
		evs, _ := tr.tr.Handle(cm)
		for _, e := range evs {
			tr.process(e)
		}
	}
	run(msg("assistant", `{"content":[{"type":"tool_use","id":"t1","name":"TaskCreate","input":{"subject":"Build"}}]}`))
	run(msg("user", `{"content":[{"type":"tool_result","tool_use_id":"t1","content":"Created task #1"}]}`))
	stop := time.Now().Add(2 * flushInterval)
	for i := 0; time.Now().Before(stop); i++ {
		status := []string{"in_progress", "completed"}[i%2]
		run(msg("assistant", `{"content":[{"type":"tool_use","id":"u","name":"TaskUpdate","input":{"taskId":"1","status":"`+status+`"}}]}`))
		time.Sleep(5 * time.Millisecond)
	}
	tr.mu.Lock()
	defer tr.mu.Unlock()
	tr.flushLocked()
	tr.closeLocked()
	var first string
	if err := d.QueryRow(`SELECT json_extract(render_payload, '$.data.entries[0].status') FROM message_events WHERE message_id = ? ORDER BY seq LIMIT 1`, testMsg).Scan(&first); err != nil {
		t.Fatal(err)
	}
	if first != "pending" {
		t.Fatalf("first plan event says %q, want the status it was sent with", first)
	}
	entry := tr.render[0]["data"].(map[string]any)["entries"].([]map[string]any)[0]
	if entry["status"] != "pending" {
		t.Fatalf("render's first plan says %q", entry["status"])
	}
}
